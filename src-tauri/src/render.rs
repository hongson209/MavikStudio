//! Chèn chữ lên ảnh (typesetting) — bản Rust của `modules/rendering/render.py`.
//!
//! Hai hàm gốc được dựng lại đúng logic:
//!
//! * `pil_word_wrap` — thu nhỏ cỡ chữ từng 0.75pt cho tới khi khối chữ vừa khung.
//!   Bản gốc còn thử tách từ bằng gạch nối và chọn phương án "ít lệch khung nhất"
//!   bằng brute force; ở đây giữ phần chính (thu cỡ + ngắt dòng theo từ) và thêm
//!   ngắt theo ký tự cho tiếng Nhật/Trung không có dấu cách.
//! * `draw_text` — vẽ viền trắng quanh chữ bằng cách in lại chuỗi theo 8 hướng
//!   lệch 1–2px rồi mới in chữ chính. Đây là thứ làm chữ nổi trên nền truyện.
//!
//! Font: ưu tiên font hệ thống có đủ dấu tiếng Việt (Segoe UI, Arial, Tahoma…),
//! cho phép người dùng nạp thêm font riêng.

use std::path::{Path, PathBuf};

use ab_glyph::{Font, FontArc, FontVec, PxScale, ScaleFont};
use image::{Pixel, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use crate::db::{self, BlockRow};
use crate::import::Db;

// ---------------------------------------------------------------------------
// Font
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    /// Font hệ thống hay do người dùng nạp.
    pub builtin: bool,
}

/// Font hệ thống hay dùng cho truyện Việt — có đủ dấu.
const SYSTEM_FONTS: &[(&str, &str)] = &[
    ("Segoe UI", "C:/Windows/Fonts/segoeui.ttf"),
    ("Segoe UI Bold", "C:/Windows/Fonts/segoeuib.ttf"),
    ("Arial", "C:/Windows/Fonts/arial.ttf"),
    ("Arial Bold", "C:/Windows/Fonts/arialbd.ttf"),
    ("Tahoma", "C:/Windows/Fonts/tahoma.ttf"),
    ("Tahoma Bold", "C:/Windows/Fonts/tahomabd.ttf"),
    ("Verdana", "C:/Windows/Fonts/verdana.ttf"),
    ("Verdana Bold", "C:/Windows/Fonts/verdanab.ttf"),
    ("Calibri", "C:/Windows/Fonts/calibri.ttf"),
    ("Comic Sans", "C:/Windows/Fonts/comic.ttf"),
];

pub fn fonts_dir() -> Result<PathBuf, String> {
    let dir = db::data_dir()?.join("fonts");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn list_fonts() -> Vec<FontInfo> {
    let mut out: Vec<FontInfo> = SYSTEM_FONTS
        .iter()
        .filter(|(_, p)| Path::new(p).exists())
        .map(|(name, p)| FontInfo {
            id: (*name).to_string(),
            name: (*name).to_string(),
            path: (*p).to_string(),
            builtin: true,
        })
        .collect();

    let installed = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
        .map(|dir| dir.join("Microsoft").join("Windows").join("Fonts"));
    for dir in [fonts_dir().ok(), installed].into_iter().flatten() {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                let is_font = p
                    .extension()
                    .and_then(|x| x.to_str())
                    .map(|x| matches!(x.to_ascii_lowercase().as_str(), "ttf" | "otf"))
                    .unwrap_or(false);
                if is_font {
                    let name = p
                        .file_stem()
                        .map(|s| s.to_string_lossy().to_string())
                        .unwrap_or_else(|| "Font".into());
                    if out.iter().any(|font| font.name.eq_ignore_ascii_case(&name)) {
                        continue;
                    }
                    out.push(FontInfo {
                        id: name.clone(),
                        name,
                        path: p.to_string_lossy().to_string(),
                        builtin: false,
                    });
                }
            }
        }
    }
    out
}

fn load_font(id_or_path: &str) -> Result<FontArc, String> {
    let path = if id_or_path.contains('/') || id_or_path.contains('\\') {
        PathBuf::from(id_or_path)
    } else {
        let fonts = list_fonts();
        let normalize = |s: &str| s.replace(['-', '_'], " ").trim().to_ascii_lowercase();
        let target = normalize(id_or_path);
        // Tên preset trên panel (Playpen Sans Bold, …) không trùng tên file
        // Google Fonts — thử thêm family gốc trước khi bỏ cuộc.
        let aliases: &[&str] = match id_or_path {
            "Playpen Sans Bold" => &["Playpen Sans"],
            "Shantell Sans Bouncy" => &["Shantell Sans"],
            "Be Vietnam Pro Bold" => &["Be Vietnam Pro"],
            _ => &[],
        };
        fonts
            .iter()
            .find(|font| normalize(&font.name) == target)
            .or_else(|| {
                fonts.iter().find(|font| {
                    aliases.iter().any(|alias| normalize(&font.name) == normalize(alias))
                })
            })
            .map(|font| PathBuf::from(&font.path))
            .unwrap_or_else(|| {
                fonts_dir().unwrap_or_default().join(format!("{id_or_path}.ttf"))
            })
    };
    let data = std::fs::read(&path)
        .map_err(|e| format!("Không đọc được font {}: {e}", path.display()))?;
    FontVec::try_from_vec(data)
        .map(FontArc::new)
        .map_err(|e| format!("Font không hợp lệ: {e}"))
}

// ---------------------------------------------------------------------------
// Đo chữ + ngắt dòng
// ---------------------------------------------------------------------------

/// Một dòng đã ngắt, kèm bề rộng thật.
struct Line {
    text: String,
    width: f32,
}

/// Bề rộng một chuỗi ở cỡ `size` (không tính kerning — đủ chính xác cho khung chữ).
fn text_width(font: &FontArc, size: f32, text: &str) -> f32 {
    let scaled = font.as_scaled(PxScale::from(size));
    let mut w = 0.0f32;
    let mut prev: Option<ab_glyph::GlyphId> = None;
    for ch in text.chars() {
        let g = scaled.scaled_glyph(ch);
        if let Some(p) = prev {
            w += scaled.kern(p, g.id);
        }
        w += scaled.h_advance(g.id);
        prev = Some(g.id);
    }
    w
}

fn balanced_lines(font: &FontArc, size: f32, paragraph: &str, max_w: f32) -> Option<Vec<Line>> {
    let words: Vec<_> = paragraph.split_whitespace().collect();
    if !(2..=80).contains(&words.len()) {
        return None;
    }
    let widths: Vec<_> = words.iter().map(|word| text_width(font, size, word)).collect();
    if widths.iter().any(|&width| width > max_w) {
        return None;
    }
    let space = text_width(font, size, " ");
    let n = words.len();
    let mut cost = vec![f32::INFINITY; n + 1];
    let mut next = vec![n; n];
    cost[n] = 0.0;
    for i in (0..n).rev() {
        let mut width = 0.0;
        for j in i..n {
            width += widths[j] + if j == i { 0.0 } else { space };
            if width > max_w {
                break;
            }
            let candidate = 2.0 + (1.0 - width / max_w).powi(2) + cost[j + 1];
            if candidate < cost[i] {
                cost[i] = candidate;
                next[i] = j + 1;
            }
        }
    }
    let mut lines = Vec::new();
    let mut i = 0;
    while i < n {
        let end = next[i];
        let text = words[i..end].join(" ");
        lines.push(Line { width: text_width(font, size, &text), text });
        i = end;
    }
    Some(lines)
}

/// Ngắt dòng theo từ; nếu một "từ" dài hơn khung (tiếng Nhật không có dấu cách)
/// thì cắt theo ký tự. Trả về `None` khi không thể nhét nổi trong `max_w`.
fn wrap(font: &FontArc, size: f32, text: &str, max_w: f32) -> Option<Vec<Line>> {
    let mut lines: Vec<Line> = Vec::new();
    for paragraph in text.split('\n') {
        if paragraph.trim().is_empty() {
            lines.push(Line {
                text: String::new(),
                width: 0.0,
            });
            continue;
        }
        if let Some(balanced) = balanced_lines(font, size, paragraph, max_w) {
            lines.extend(balanced);
            continue;
        }
        let mut current = String::new();
        let mut current_w = 0.0f32;

        // Tách theo khoảng trắng trước; mỗi mảnh có thể còn quá dài.
        for word in paragraph.split_whitespace() {
            let word_w = text_width(font, size, word);
            let space_w = if current.is_empty() {
                0.0
            } else {
                text_width(font, size, " ")
            };

            if current_w + space_w + word_w <= max_w {
                if !current.is_empty() {
                    current.push(' ');
                }
                current.push_str(word);
                current_w += space_w + word_w;
                continue;
            }

            // Không vừa: đóng dòng hiện tại.
            if !current.is_empty() {
                lines.push(Line {
                    text: std::mem::take(&mut current),
                    width: current_w,
                });
                current_w = 0.0;
            }

            if word_w <= max_w {
                current.push_str(word);
                current_w = word_w;
                continue;
            }

            // Từ dài hơn cả khung → cắt theo ký tự.
            for ch in word.chars() {
                let cw = text_width(font, size, &ch.to_string());
                if current_w + cw > max_w && !current.is_empty() {
                    lines.push(Line {
                        text: std::mem::take(&mut current),
                        width: current_w,
                    });
                    current_w = 0.0;
                }
                current.push(ch);
                current_w += cw;
            }
        }
        lines.push(Line {
            text: current,
            width: current_w,
        });
    }

    let line_h = size * 1.18;
    let total_h = line_h * lines.len() as f32;
    if total_h > max_w.max(1.0) * 1000.0 {
        return None;
    }
    Some(lines)
}

/// Kết quả dò cỡ chữ.
struct Fitted {
    size: f32,
    lines: Vec<Line>,
    line_h: f32,
}

/// Thu cỡ chữ cho tới khi vừa khung — tương đương `pil_word_wrap`.
fn fit(
    font: &FontArc,
    text: &str,
    box_w: f32,
    box_h: f32,
    max_size: f32,
    min_size: f32,
    bend: f32,
) -> Option<Fitted> {
    let mut size = max_size;
    while size >= min_size {
        if let Some(lines) = wrap(font, size, text, box_w) {
            let line_h = size * 1.18;
            if line_h * lines.len() as f32 + size * bend * 2.0 <= box_h
                && lines.iter().all(|line| line.width <= box_w) {
                return Some(Fitted {
                    size,
                    lines,
                    line_h,
                });
            }
        }
        size -= 0.75;
    }
    None
}

// ---------------------------------------------------------------------------
// Vẽ chữ có viền
// ---------------------------------------------------------------------------

/// Vẽ một dòng chữ đã căn, có viền bao quanh (nếu `outline > 0`).
#[allow(clippy::too_many_arguments)]
fn draw_line(
    img: &mut RgbaImage,
    font: &FontArc,
    text: &str,
    x: f32,
    y: f32,
    size: f32,
    fill: Rgba<u8>,
    outline: Rgba<u8>,
    outline_w: f32,
) {
    if text.is_empty() {
        return;
    }
    let scaled = font.as_scaled(PxScale::from(size));
    let ascent = scaled.ascent();

    // Viền: in lại 8 hướng lệch quanh vị trí thật rồi mới in chữ chính — cách
    // bản Python làm, cho ra viền đều và không bị "gai".
    if outline_w > 0.0 {
        let offsets = [-outline_w, 0.0, outline_w];
        for dy in offsets {
            for dx in offsets {
                if dx == 0.0 && dy == 0.0 {
                    continue;
                }
                imageproc::drawing::draw_text_mut(
                    img,
                    outline,
                    (x + dx).round() as i32,
                    (y + dy + ascent).round() as i32,
                    PxScale::from(size),
                    font,
                    text,
                );
            }
        }
    }
    imageproc::drawing::draw_text_mut(
        img,
        fill,
        x.round() as i32,
        (y + ascent).round() as i32,
        PxScale::from(size),
        font,
        text,
    );
}

pub(crate) fn hex_rgb(hex: &str) -> Option<[u8; 3]> {
    let h = hex.trim().trim_start_matches('#');
    if !h.is_ascii() || (h.len() != 6 && h.len() != 8) {
        return None;
    }
    let r = u8::from_str_radix(&h[0..2], 16).ok()?;
    let g = u8::from_str_radix(&h[2..4], 16).ok()?;
    let b = u8::from_str_radix(&h[4..6], 16).ok()?;
    Some([r, g, b])
}

// ---------------------------------------------------------------------------
// Kiểu chữ theo `style`
// ---------------------------------------------------------------------------

/// Hệ số cỡ chữ mặc định theo kiểu — bản Python cũng dùng bảng tương tự để chữ
/// "hét" to hơn chữ "thì thầm".
fn style_scale(style: &str) -> f32 {
    match style {
        "shout" => 1.08,
        "fear" => 1.02,
        "thought" => 0.94,
        "narration" => 0.9,
        "moan" => 0.96,
        _ => 1.0,
    }
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct TextFormat {
    size: f32,
    align: String,
    vertical: bool,
    color: String,
    outline: bool,
    stroke_color: String,
    stroke_width: f32,
    shadow: bool,
    glow: bool,
    depth: f32,
    material_image: Option<String>,
    material_scale: f32,
    material_offset_x: f32,
    material_offset_y: f32,
    material_rotate: f32,
    fill: TextFill,
    bubble_box: Option<[f64; 4]>,
    /// Độ cong chữ [mép trái, giữa, mép phải] — % cỡ chữ, âm cong lên.
    curve: Option<[f32; 3]>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct TextFill {
    mode: String,
    from: String,
    to: String,
    angle: Option<f32>,
}

impl TextFormat {
    fn texture(&self) -> Option<RgbaImage> {
        let (_, encoded) = self.material_image.as_deref()?.split_once(";base64,")?;
        if encoded.len() > 3_000_000 {
            return None;
        }
        let bytes = crate::decode_b64(encoded).ok()?;
        let mut reader = image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(512);
        limits.max_image_height = Some(512);
        reader.limits(limits);
        Some(reader.decode().ok()?.into_rgba8())
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_formatted_block(
    image: &mut RgbaImage,
    block_x: f64,
    block_y: f64,
    block_w: f64,
    block_h: f64,
    angle_deg: f64,
    font: &FontArc,
    fitted: &Fitted,
    format: &TextFormat,
    content_width: f32,
    curve: [f32; 3],
) {
    let padding = 18.0;
    let w = (block_w + padding * 2.0).ceil().clamp(1.0, 4096.0) as u32;
    let h = (block_h + padding * 2.0).ceil().clamp(1.0, 4096.0) as u32;
    let angle = (angle_deg as f32).to_radians();
    let (width, height) = if angle.abs() > 0.001 {
        let (sin, cos) = angle.sin_cos();
        (
            w.max((w as f32 * cos.abs() + h as f32 * sin.abs()).ceil() as u32),
            h.max((w as f32 * sin.abs() + h as f32 * cos.abs()).ceil() as u32),
        )
    } else {
        (w, h)
    };
    let mut layer = RgbaImage::new(width, height);
    let mut glyphs = RgbaImage::new(width, height);
    let white = Rgba([255, 255, 255, 255]);
    let color = hex_rgb(&format.color).unwrap_or([0, 0, 0]);
    let stroke = ink(hex_rgb(&format.stroke_color).unwrap_or([255, 255, 255]));
    let stroke_width = if format.outline { format.stroke_width.clamp(0.0, 16.0) } else { 0.0 };
    let cx = width as f32 / 2.0;
    let cy = height as f32 / 2.0;
    let half_w = content_width * 0.5;
    if curve.iter().any(|v| v.abs() >= 0.5) {
        draw_curved_text(
            &mut layer, &mut glyphs, font, fitted, format, content_width, curve, cx, cy, stroke_width, stroke,
        );
    } else {
        let ascent = font.as_scaled(PxScale::from(fitted.size)).ascent();
        let mut y = cy - fitted.line_h * fitted.lines.len() as f32 / 2.0 - ascent;
        for line in &fitted.lines {
            let x = match format.align.as_str() {
                "left" => cx - half_w,
                "right" => cx + half_w - line.width,
                _ => cx - line.width / 2.0,
            };
            if format.glow {
                let glow = Rgba([124, 182, 255, 150]);
                draw_line(&mut layer, font, &line.text, x, y, fitted.size, glow, glow, stroke_width + 2.0);
            }
            let depth = format.depth.clamp(0.0, 14.0).round() as i32;
            for offset in (1..=depth).rev() {
                let face = Rgba([22, 21, 30, 255]);
                draw_line(&mut layer, font, &line.text, x + offset as f32 * 0.70, y + offset as f32,
                    fitted.size, face, face, stroke_width);
            }
            if format.shadow {
                let shadow = Rgba([0, 0, 0, 160]);
                draw_line(&mut layer, font, &line.text, x + 2.0, y + 3.0, fitted.size, shadow, shadow, stroke_width);
            }
            if stroke_width > 0.0 {
                draw_line(&mut layer, font, &line.text, x, y, fitted.size, stroke, stroke, stroke_width);
            }
            draw_line(&mut glyphs, font, &line.text, x, y, fitted.size, white, white, 0.0);
            y += fitted.line_h;
        }
    }

    let texture = format.texture();
    let (sin, cos) = format.material_rotate.to_radians().sin_cos();
    let zoom = (format.material_scale / 100.0).clamp(0.4, 4.0);
    let from = hex_rgb(&format.fill.from).unwrap_or(color);
    let to = hex_rgb(&format.fill.to).unwrap_or(color);
    // Gradient tuyến tính thật kiểu CSS: 0° = lên, 90° = sang phải.
    let grad_angle = format.fill.angle.unwrap_or(90.0).to_radians();
    let grad_dx = grad_angle.sin();
    let grad_dy = -grad_angle.cos();
    let grad_len = (w as f32 * grad_dx.abs() + h as f32 * grad_dy.abs()).max(0.001);
    for (x, y, glyph) in glyphs.enumerate_pixels().filter(|(_, _, p)| p[3] != 0) {
        let dx = x as f32 - cx;
        let dy = y as f32 - cy;
        let mut pixel = match (format.fill.mode.as_str(), &texture) {
            ("image", Some(texture)) => {
                let u = ((dx * cos + dy * sin) / w as f32 / zoom + 0.5 - format.material_offset_x / 100.0).rem_euclid(1.0);
                let v = ((dy * cos - dx * sin) / h as f32 / zoom + 0.5 - format.material_offset_y / 100.0).rem_euclid(1.0);
                *texture.get_pixel(
                    ((u * texture.width() as f32) as u32).min(texture.width() - 1),
                    ((v * texture.height() as f32) as u32).min(texture.height() - 1),
                )
            }
            ("stripes", _) => ink(if ((x + y) / 6) % 2 == 0 { from } else { to }),
            ("linear", _) => {
                let t = (0.5 + (grad_dx * dx + grad_dy * dy) / grad_len).clamp(0.0, 1.0);
                ink(std::array::from_fn(|i| {
                    (from[i] as f32 * (1.0 - t) + to[i] as f32 * t).round() as u8
                }))
            }
            ("conic", _) => {
                let phase = (dy.atan2(dx) / std::f32::consts::TAU + 0.25 - format.fill.angle.unwrap_or(210.0) / 360.0).rem_euclid(1.0);
                let mix = 1.0 - (phase * 2.0 - 1.0).abs();
                ink(std::array::from_fn(|i| (from[i] as f32 * (1.0 - mix) + to[i] as f32 * mix).round() as u8))
            }
            _ => ink(color),
        };
        pixel[3] = (u16::from(pixel[3]) * u16::from(glyph[3]) / 255) as u8;
        layer.get_pixel_mut(x, y).blend(&pixel);
    }
    if angle.abs() > 0.001 {
        use imageproc::geometric_transformations::{rotate_about_center, Interpolation};
        layer = rotate_about_center(&layer, angle, Interpolation::Bilinear, Rgba([0, 0, 0, 0]));
    }
    image::imageops::overlay(
        image, &layer,
        (block_x + block_w / 2.0 - f64::from(cx)).round() as i64,
        (block_y + block_h / 2.0 - f64::from(cy)).round() as i64,
    );
}

/// Vẽ một ký tự vào ảnh tạm (có thể kèm viền 8 hướng) để xoay theo tiếp tuyến.
#[allow(clippy::too_many_arguments)]
fn char_image(
    font: &FontArc,
    ch: char,
    size: f32,
    cw: f32,
    line_h: f32,
    pad: f32,
    fill: Rgba<u8>,
    outline: Option<(Rgba<u8>, f32)>,
) -> RgbaImage {
    let tw = (cw.ceil() + pad * 2.0).max(1.0) as u32;
    let th = (line_h.ceil() + pad * 2.0).max(1.0) as u32;
    let mut img = RgbaImage::new(tw, th);
    let mut buf = [0u8; 4];
    let text: &str = ch.encode_utf8(&mut buf);
    let px = PxScale::from(size);
    if let Some((ocol, ow)) = outline {
        for dy in [-ow, 0.0, ow] {
            for dx in [-ow, 0.0, ow] {
                if dx == 0.0 && dy == 0.0 {
                    continue;
                }
                imageproc::drawing::draw_text_mut(
                    &mut img, ocol, (pad + dx).round() as i32, (pad + dy).round() as i32, px, font, text,
                );
            }
        }
    }
    imageproc::drawing::draw_text_mut(&mut img, fill, pad.round() as i32, pad.round() as i32, px, font, text);
    img
}

/// Chữ cong: từng ký tự đặt theo đường cong [trái, giữa, phải] và xoay theo
/// tiếp tuyến — cùng công thức với `curveOffset`/`curveSlope` ở frontend.
///
/// Mỗi lớp (sáng / nổi khối / bóng / viền / lòng chữ) chỉ dựng và xoay ảnh ký
/// tự **một lần** rồi dán nhiều lần cho các bước đùn — trước đây lớp nổi khối
/// dựng lại ảnh và xoay lại từng bước (tối đa 14 lần/ký tự).
#[allow(clippy::too_many_arguments)]
fn draw_curved_text(
    layer: &mut RgbaImage,
    glyphs: &mut RgbaImage,
    font: &FontArc,
    fitted: &Fitted,
    format: &TextFormat,
    content_width: f32,
    curve: [f32; 3],
    cx: f32,
    cy: f32,
    stroke_width: f32,
    stroke: Rgba<u8>,
) {
    use imageproc::geometric_transformations::{rotate_about_center, Interpolation};

    let size = fitted.size;
    let line_h = fitted.line_h;
    let top = cy - line_h * fitted.lines.len() as f32 / 2.0;
    let content_left = cx - content_width / 2.0;
    let mid = curve[1] - (curve[0] + curve[2]) / 2.0;
    let depth = format.depth.clamp(0.0, 14.0).round() as i32;
    let white = Rgba([255u8, 255, 255, 255]);
    let face = Rgba([22u8, 21, 30, 255]);
    let shadow = Rgba([0u8, 0, 0, 160]);
    let glow = Rgba([124u8, 182, 255, 150]);
    let pad = (stroke_width + 6.0).max(4.0);

    for (li, line) in fitted.lines.iter().enumerate() {
        if line.text.trim().is_empty() {
            continue;
        }
        let chars: Vec<char> = line.text.chars().collect();
        let mut buf = [0u8; 4];
        let widths: Vec<f32> = chars
            .iter()
            .map(|c| text_width(font, size, c.encode_utf8(&mut buf)))
            .collect();
        let total: f32 = widths.iter().sum();
        if total <= 0.0 {
            continue;
        }
        let line_left = match format.align.as_str() {
            "left" => content_left,
            "right" => cx + content_width / 2.0 - total,
            _ => cx - total / 2.0,
        };
        let line_cy = top + line_h * (li as f32 + 0.5);
        let mut acc = 0.0f32;
        for (ch, &cw) in chars.iter().zip(widths.iter()) {
            let char_cx = line_left + acc + cw / 2.0;
            acc += cw;
            if ch.is_whitespace() {
                continue;
            }
            let t = ((char_cx - content_left) / content_width.max(1.0)).clamp(0.0, 1.0);
            let off = ((1.0 - t) * curve[0] + t * curve[2] + 4.0 * t * (1.0 - t) * mid) / 100.0 * size;
            let slope = ((curve[2] - curve[0]) + 4.0 * (1.0 - 2.0 * t) * mid) / 100.0
                * size
                / content_width.max(1.0);
            let angle = slope.atan();
            let bx = (char_cx - (cw + pad * 2.0) / 2.0).round() as i64;
            let by = (line_cy + off - (line_h + pad * 2.0) / 2.0).round() as i64;

            // Dựng + xoay ký tự một lần cho mỗi tổ hợp màu/viền, dùng lại cho mọi bước đùn.
            let rotated = |fill: Rgba<u8>, outline: Option<(Rgba<u8>, f32)>| -> RgbaImage {
                let img = char_image(font, *ch, size, cw, line_h, pad, fill, outline);
                rotate_about_center(&img, angle, Interpolation::Bilinear, Rgba([0, 0, 0, 0]))
            };

            if format.glow {
                let img = rotated(glow, Some((glow, stroke_width + 2.0)));
                image::imageops::overlay(layer, &img, bx, by);
            }
            if depth > 0 {
                let img = rotated(face, Some((face, stroke_width)));
                for offset in (1..=depth).rev() {
                    image::imageops::overlay(
                        layer,
                        &img,
                        bx + (offset as f64 * 0.70).round() as i64,
                        by + offset as i64,
                    );
                }
            }
            if format.shadow {
                let img = rotated(shadow, Some((shadow, stroke_width)));
                image::imageops::overlay(layer, &img, bx + 2, by + 3);
            }
            if stroke_width > 0.0 {
                let img = rotated(stroke, Some((stroke, stroke_width)));
                image::imageops::overlay(layer, &img, bx, by);
            }
            let img = rotated(white, None);
            image::imageops::overlay(glyphs, &img, bx, by);
        }
    }
}

fn ink([red, green, blue]: [u8; 3]) -> Rgba<u8> {
    Rgba([red, green, blue, 255])
}

// ---------------------------------------------------------------------------
// Lệnh
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderRequest {
    pub page_id: String,
    /// Dùng ảnh đã xoá chữ làm nền (nếu có). Mặc định `true`.
    #[serde(default = "yes")]
    pub use_cleaned: bool,
    /// Ghi đè font cho toàn trang (rỗng = dùng font của từng khối).
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub outline: String,
    #[serde(default = "default_outline_w")]
    pub outline_width: f32,
    /// Vẽ cả khối chưa có bản dịch (lấy text nguồn).
    #[serde(default)]
    pub include_untranslated: bool,
}

fn yes() -> bool {
    true
}

fn default_outline_w() -> f32 {
    2.0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderResult {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub drawn: usize,
    pub skipped: usize,
    pub ms: u128,
}

fn base_image(src: &Path, clean: &Path, use_cleaned: bool) -> Result<RgbaImage, String> {
    if use_cleaned && clean.is_file() {
        return image::open(clean)
            .map_err(|e| format!("Không đọc được ảnh đã xoá chữ: {e}"))
            .map(|i| i.to_rgba8());
    }
    image::open(src)
        .map_err(|e| format!("Không đọc được ảnh trang: {e}"))
        .map(|i| i.to_rgba8())
}

/// Vẽ chữ của các khối lên **một ảnh bất kỳ** — ảnh trang, hoặc canvas trong
/// suốt khi xuất PSD nhiều layer. Trả về `(số khối vẽ được, số khối bỏ qua)`.
pub fn draw_blocks(
    img: &mut RgbaImage,
    blocks: &[BlockRow],
    req: &RenderRequest,
) -> Result<(usize, usize), String> {
    // Nạp font theo nhu cầu, nhớ lại để không đọc đĩa mỗi khối.
    let mut cache: Vec<(String, FontArc)> = Vec::new();
    let mut font_for = |id: &str| -> Result<FontArc, String> {
        if let Some((_, f)) = cache.iter().find(|(k, _)| k == id) {
            return Ok(f.clone());
        }
        let f = load_font(id)?;
        cache.push((id.to_string(), f.clone()));
        Ok(f)
    };

    let mut drawn = 0usize;
    let mut skipped = 0usize;

    for b in blocks {
        let text = if !b.target_text.trim().is_empty() {
            b.target_text.clone()
        } else if req.include_untranslated {
            b.source_text.clone()
        } else {
            skipped += 1;
            continue;
        };
        if text.trim().is_empty() {
            skipped += 1;
            continue;
        }
        let text: String = text.nfc().collect();

        let font_id = if !b.font.is_empty() {
            b.font.clone()
        } else if !req.font.is_empty() {
            req.font.clone()
        } else {
            "MTO Astro City".to_string()
        };
        let font = match font_for(&font_id) {
            Ok(f) => f,
            Err(_) => match font_for("Segoe UI") {
                Ok(f) => f,
                Err(e) => return Err(e),
            },
        };

        // Khung chữ: chừa lề trong để chữ không chạm mép bong bóng. Chỉ giữ
        // toạ độ trong biến cục bộ, không clone cả dòng (style có thể chứa ảnh
        // chất liệu base64 rất lớn).
        let mut format = serde_json::from_str::<TextFormat>(&b.style).unwrap_or_default();
        let text = if format.vertical {
            let mut stacked = String::new();
            for ch in text.chars().filter(|ch| !ch.is_whitespace()) {
                if !stacked.is_empty() { stacked.push('\n'); }
                stacked.push(ch);
            }
            stacked
        } else { text };
        if format.color.is_empty() {
            format.color = req.color.clone();
            format.stroke_color = req.outline.clone();
            format.stroke_width = req.outline_width;
            format.outline = req.outline_width > 0.0;
        }
        let (mut gx, mut gy, mut gw, mut gh) = (b.x, b.y, b.w, b.h);
        if let Some([x, y, w, h]) = format.bubble_box.filter(|bounds| bounds.iter().all(|v| v.is_finite())) {
            if w > 12.0 && h > 12.0 {
                gx = x;
                gy = y;
                gw = w;
                gh = h;
            }
        }
        let border = if format.outline { f64::from(format.stroke_width.clamp(0.0, 16.0)) } else { 0.0 };
        let pad = (gw.min(gh) * 0.08).clamp(2.0, 12.0) + border + f64::from(format.depth.clamp(0.0, 14.0));
        let box_w = (gw - pad * 2.0) as f32;
        let curve = format.curve.unwrap_or([0.0; 3]).map(|v| v.clamp(-60.0, 60.0));
        let bend = curve.iter().fold(0.0f32, |m, v| m.max(v.abs())) / 100.0;
        let box_h = (gh - pad * 2.0) as f32;
        let max_size = if format.size > 0.0 { format.size.clamp(8.0, 320.0) }
            else { (box_h * 0.76 * style_scale(&b.style)).clamp(8.0, 72.0) };
        let min_size = 8.0f32;

        let Some(fitted) = fit(&font, &text, box_w, box_h, max_size, min_size, bend) else {
            skipped += 1;
            continue;
        };
        draw_formatted_block(img, gx, gy, gw, gh, b.angle, &font, &fitted, &format, box_w, curve);
        drawn += 1;
    }

    Ok((drawn, skipped))
}

pub fn render_page(
    src: &Path,
    blocks: &[BlockRow],
    req: &RenderRequest,
) -> Result<RenderResult, String> {
    let started = std::time::Instant::now();
    let clean = if req.page_id.is_empty() {
        crate::inpaint::cleaned_path(src)?
    } else {
        crate::inpaint::page_clean_path(&req.page_id)?
    };
    let mut img = base_image(src, &clean, req.use_cleaned)?;
    let (w, h) = (img.width(), img.height());
    let (drawn, skipped) = draw_blocks(&mut img, blocks, req)?;

    let out = clean.with_file_name("done.png");
    crate::inpaint::save_png_fast(&img, &out)?;

    Ok(RenderResult {
        path: out.to_string_lossy().to_string(),
        width: w,
        height: h,
        drawn,
        skipped,
        ms: started.elapsed().as_millis(),
    })
}


#[tauri::command]
pub async fn page_render(
    db: tauri::State<'_, Db>,
    req: RenderRequest,
) -> Result<RenderResult, String> {
    let (src, blocks) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let src: String = conn
            .query_row(
                "SELECT path FROM pages WHERE id = ?1",
                rusqlite::params![req.page_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Không tìm thấy trang: {e}"))?;
        let blocks = db::list_blocks(&conn, &req.page_id)?;
        (src, blocks)
    };

    tauri::async_runtime::spawn_blocking(move || render_page(Path::new(&src), &blocks, &req))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn font_list() -> Vec<FontInfo> {
    list_fonts()
}

/// Nạp một font từ đĩa vào thư viện riêng của app.
#[tauri::command]
pub fn font_upload(path: String) -> Result<Vec<FontInfo>, String> {
    let src = PathBuf::from(&path);
    if !src.exists() {
        return Err(format!("Không tìm thấy font: {path}"));
    }
    let name = src
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .ok_or("Tên font không hợp lệ")?;
    let dest = fonts_dir()?.join(&name);
    std::fs::copy(&src, &dest).map_err(|e| format!("Không chép được font: {e}"))?;
    Ok(list_fonts())
}
