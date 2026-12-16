//! Vẽ hình lên trang: bong bóng thoại, đường/đường cong, chuyển sắc, dán ảnh.
//!
//! Tất cả đều là phép vẽ pixel thường (không AI, không model) nên chạy trong
//! vài mili giây và **hoàn tác được** như mọi bước khác: trước khi ghi đè
//! `_clean.png`, bản cũ được chụp vào lịch sử của trang.
//!
//! Toạ độ nhận vào là px của ảnh trang (không phải px màn hình) — lớp canvas ở
//! UI đã quy đổi theo zoom trước khi gọi.

use std::path::PathBuf;

use image::{RgbaImage, imageops::FilterType};
use serde::Deserialize;

use crate::inpaint::{self, EraseResult};

/// Một lệnh vẽ. `points` là px trang; ý nghĩa tuỳ `kind`:
///
/// * `ellipse` / `rect` / `gradient`: 2 điểm là hai góc đối của hộp bao.
/// * `line`: danh sách đỉnh (nối tiếp nhau).
/// * `image`: điểm 0 là góc trên-trái, điểm 1 là góc dưới-phải của khung dán.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawOp {
    pub kind: String,
    #[serde(default)]
    pub points: Vec<[f64; 2]>,
    /// Màu viền (hoặc màu đầu của chuyển sắc).
    #[serde(default)]
    pub color: String,
    /// Màu cuối của chuyển sắc.
    #[serde(default)]
    pub color2: String,
    /// Màu ruột, rỗng = không tô.
    #[serde(default)]
    pub fill: String,
    #[serde(default = "default_width")]
    pub width: f64,
    #[serde(default = "default_alpha")]
    pub alpha: f64,
    /// Bo góc cho hình chữ nhật.
    #[serde(default)]
    pub radius: f64,
    /// Tệp ảnh cần dán.
    #[serde(default)]
    pub src: String,
    /// Nối các đỉnh bằng đường cong (Catmull-Rom) thay vì đoạn thẳng.
    #[serde(default)]
    pub smooth: bool,
}

fn default_width() -> f64 {
    2.0
}

fn default_alpha() -> f64 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DrawRequest {
    pub page_id: String,
    pub ops: Vec<DrawOp>,
    #[serde(default)]
    pub base: Option<String>,
}

// ---------------------------------------------------------------------------
// Tiện ích màu + hoà trộn
// ---------------------------------------------------------------------------

fn hex_rgb(c: &str) -> Option<[u8; 3]> {
    let s = c.trim();
    if s.len() != 7 || !s.starts_with('#') {
        return None;
    }
    let p = |a: usize| u8::from_str_radix(&s[a..a + 2], 16).ok();
    Some([p(1)?, p(3)?, p(5)?])
}

fn lerp(a: [u8; 3], b: [u8; 3], t: f32) -> [u8; 3] {
    let f = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    [f(a[0], b[0]), f(a[1], b[1]), f(a[2], b[2])]
}

/// Trộn một pixel với độ phủ `cov` (khử răng cưa) và độ đục `alpha`.
fn blend(img: &mut RgbaImage, x: i32, y: i32, rgb: [u8; 3], cov: f32, alpha: f32) -> bool {
    let (w, h) = img.dimensions();
    if x < 0 || y < 0 || x as u32 >= w || y as u32 >= h {
        return false;
    }
    let a = (cov * alpha).clamp(0.0, 1.0);
    if a <= 0.002 {
        return false;
    }
    let p = img.get_pixel_mut(x as u32, y as u32);
    let d = p.0;
    let mix = |c: u8, n: u8| (c as f32 * (1.0 - a) + n as f32 * a).clamp(0.0, 255.0) as u8;
    let na = (a * 255.0) as u8;
    p.0 = [mix(d[0], rgb[0]), mix(d[1], rgb[1]), mix(d[2], rgb[2]), d[3].max(na)];
    true
}

fn dist_seg(px: f64, py: f64, a: [f64; 2], b: [f64; 2]) -> f64 {
    let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
    let len2 = dx * dx + dy * dy;
    if len2 <= 1e-9 {
        return ((px - a[0]).powi(2) + (py - a[1]).powi(2)).sqrt();
    }
    let t = (((px - a[0]) * dx + (py - a[1]) * dy) / len2).clamp(0.0, 1.0);
    let (qx, qy) = (a[0] + dx * t, a[1] + dy * t);
    ((px - qx).powi(2) + (py - qy).powi(2)).sqrt()
}

/// Khoảng cách có dấu tới hình chữ nhật bo góc (âm = bên trong).
fn sd_round_rect(px: f64, py: f64, x: f64, y: f64, w: f64, h: f64, r: f64) -> f64 {
    let (hw, hh) = (w.abs() / 2.0, h.abs() / 2.0);
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let rr = r.min(hw).min(hh).max(0.0);
    let dx = (px - cx).abs() - (hw - rr);
    let dy = (py - cy).abs() - (hh - rr);
    let outside = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt();
    outside + dx.max(dy).min(0.0) - rr
}

// ---------------------------------------------------------------------------
// Hình cơ bản
// ---------------------------------------------------------------------------

fn fill_ellipse(img: &mut RgbaImage, cx: f64, cy: f64, rx: f64, ry: f64, rgb: [u8; 3], alpha: f32) -> usize {
    if rx <= 0.0 || ry <= 0.0 {
        return 0;
    }
    let m = rx.min(ry).max(0.5);
    let x0 = (cx - rx - 1.0).floor() as i32;
    let x1 = (cx + rx + 1.0).ceil() as i32;
    let y0 = (cy - ry - 1.0).floor() as i32;
    let y1 = (cy + ry + 1.0).ceil() as i32;
    let mut n = 0;
    for y in y0..=y1 {
        for x in x0..=x1 {
            let dx = (x as f64 + 0.5 - cx) / rx;
            let dy = (y as f64 + 0.5 - cy) / ry;
            let d = (dx * dx + dy * dy).sqrt();
            let cov = ((1.0 - d) * m + 0.5).clamp(0.0, 1.0) as f32;
            if blend(img, x, y, rgb, cov, alpha) {
                n += 1;
            }
        }
    }
    n
}

fn stroke_ellipse(
    img: &mut RgbaImage,
    cx: f64,
    cy: f64,
    rx: f64,
    ry: f64,
    width: f64,
    rgb: [u8; 3],
    alpha: f32,
) -> usize {
    let half = (width * 0.5).max(0.35);
    let m = rx.min(ry).max(0.5);
    let x0 = (cx - rx - half - 1.0).floor() as i32;
    let x1 = (cx + rx + half + 1.0).ceil() as i32;
    let y0 = (cy - ry - half - 1.0).floor() as i32;
    let y1 = (cy + ry + half + 1.0).ceil() as i32;
    let mut n = 0;
    for y in y0..=y1 {
        for x in x0..=x1 {
            let dx = (x as f64 + 0.5 - cx) / rx.max(0.001);
            let dy = (y as f64 + 0.5 - cy) / ry.max(0.001);
            let d = (dx * dx + dy * dy).sqrt();
            // Xấp xỉ khoảng cách tới đường elip: (d - 1) * bán kính nhỏ.
            let sd = (d - 1.0) * m;
            let cov = (half + 0.5 - sd.abs()).clamp(0.0, 1.0) as f32;
            if blend(img, x, y, rgb, cov, alpha) {
                n += 1;
            }
        }
    }
    n
}

fn fill_round_rect(
    img: &mut RgbaImage,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    r: f64,
    rgb: [u8; 3],
    alpha: f32,
) -> usize {
    let x0 = (x - 1.0).floor() as i32;
    let x1 = (x + w + 1.0).ceil() as i32;
    let y0 = (y - 1.0).floor() as i32;
    let y1 = (y + h + 1.0).ceil() as i32;
    let mut n = 0;
    for py in y0..=y1 {
        for px in x0..=x1 {
            let sd = sd_round_rect(px as f64 + 0.5, py as f64 + 0.5, x, y, w, h, r);
            let cov = (0.5 - sd).clamp(0.0, 1.0) as f32;
            if blend(img, px, py, rgb, cov, alpha) {
                n += 1;
            }
        }
    }
    n
}

fn stroke_round_rect(
    img: &mut RgbaImage,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    r: f64,
    width: f64,
    rgb: [u8; 3],
    alpha: f32,
) -> usize {
    let half = (width * 0.5).max(0.35);
    let x0 = (x - half - 1.0).floor() as i32;
    let x1 = (x + w + half + 1.0).ceil() as i32;
    let y0 = (y - half - 1.0).floor() as i32;
    let y1 = (y + h + half + 1.0).ceil() as i32;
    let mut n = 0;
    for py in y0..=y1 {
        for px in x0..=x1 {
            let sd = sd_round_rect(px as f64 + 0.5, py as f64 + 0.5, x, y, w, h, r);
            let cov = (half + 0.5 - sd.abs()).clamp(0.0, 1.0) as f32;
            if blend(img, px, py, rgb, cov, alpha) {
                n += 1;
            }
        }
    }
    n
}

/// Làm mượt danh sách đỉnh bằng Catmull-Rom (mỗi đoạn thêm 8 điểm).
fn catmull(pts: &[[f64; 2]]) -> Vec<[f64; 2]> {
    if pts.len() < 3 {
        return pts.to_vec();
    }
    let mut out = vec![pts[0]];
    for i in 0..pts.len() - 1 {
        let p0 = pts[i.saturating_sub(1)];
        let p1 = pts[i];
        let p2 = pts[i + 1];
        let p3 = pts[(i + 2).min(pts.len() - 1)];
        for s in 1..=8 {
            let t = s as f64 / 8.0;
            let t2 = t * t;
            let t3 = t2 * t;
            let f = |a: f64, b: f64, c: f64, d: f64| -> f64 {
                0.5 * ((2.0 * b)
                    + (-a + c) * t
                    + (2.0 * a - 5.0 * b + 4.0 * c - d) * t2
                    + (-a + 3.0 * b - 3.0 * c + d) * t3)
            };
            out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
        }
    }
    out
}

fn stroke_path(
    img: &mut RgbaImage,
    pts: &[[f64; 2]],
    width: f64,
    rgb: [u8; 3],
    alpha: f32,
    smooth: bool,
) -> usize {
    let half = (width * 0.5).max(0.35);
    let path = if smooth { catmull(pts) } else { pts.to_vec() };
    let mut n = 0;
    if path.is_empty() {
        return 0;
    }
    if path.len() == 1 {
        return fill_ellipse(img, path[0][0], path[0][1], half, half, rgb, alpha);
    }
    for i in 0..path.len() - 1 {
        let (a, b) = (path[i], path[i + 1]);
        let x0 = (a[0].min(b[0]) - half - 1.0).floor() as i32;
        let x1 = (a[0].max(b[0]) + half + 1.0).ceil() as i32;
        let y0 = (a[1].min(b[1]) - half - 1.0).floor() as i32;
        let y1 = (a[1].max(b[1]) + half + 1.0).ceil() as i32;
        for y in y0..=y1 {
            for x in x0..=x1 {
                let d = dist_seg(x as f64 + 0.5, y as f64 + 0.5, a, b);
                let cov = (half + 0.5 - d).clamp(0.0, 1.0) as f32;
                if blend(img, x, y, rgb, cov, alpha) {
                    n += 1;
                }
            }
        }
    }
    n
}

fn linear_gradient(
    img: &mut RgbaImage,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    c1: [u8; 3],
    c2: [u8; 3],
    angle: f64,
    alpha: f32,
) -> usize {
    if w <= 0.0 || h <= 0.0 {
        return 0;
    }
    let (s, c) = angle.to_radians().sin_cos();
    let (cx, cy) = (x + w / 2.0, y + h / 2.0);
    let span = (w * c.abs() + h * s.abs()).max(1.0);
    let x0 = x.floor() as i32;
    let x1 = (x + w).ceil() as i32;
    let y0 = y.floor() as i32;
    let y1 = (y + h).ceil() as i32;
    let mut n = 0;
    for py in y0..=y1 {
        for px in x0..=x1 {
            let fx = px as f64 + 0.5;
            let fy = py as f64 + 0.5;
            // Khử răng cưa ở mép hộp.
            let edge = sd_round_rect(fx, fy, x, y, w, h, 0.0);
            let cov = (0.5 - edge).clamp(0.0, 1.0) as f32;
            if cov <= 0.0 {
                continue;
            }
            let t = ((((fx - cx) * c + (fy - cy) * s) / span) + 0.5).clamp(0.0, 1.0) as f32;
            if blend(img, px, py, lerp(c1, c2, t), cov, alpha) {
                n += 1;
            }
        }
    }
    n
}

fn paste_image(
    img: &mut RgbaImage,
    src: &str,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    alpha: f32,
) -> Result<usize, String> {
    let p = PathBuf::from(src);
    if !p.exists() {
        return Err(format!("Không thấy tệp ảnh: {src}"));
    }
    let im = image::open(&p)
        .map_err(|e| format!("Không đọc được ảnh chèn: {e}"))?
        .to_rgba8();
    let (tw, th) = (w.round().max(1.0) as u32, h.round().max(1.0) as u32);
    let scaled = if im.width() == tw && im.height() == th {
        im
    } else {
        image::imageops::resize(&im, tw, th, FilterType::Lanczos3)
    };
    let (ox, oy) = (x.round() as i32, y.round() as i32);
    let mut n = 0;
    for (px, py, sp) in scaled.enumerate_pixels() {
        let a = sp.0[3] as f32 / 255.0 * alpha;
        if a <= 0.002 {
            continue;
        }
        if blend(img, ox + px as i32, oy + py as i32, [sp.0[0], sp.0[1], sp.0[2]], 1.0, a) {
            n += 1;
        }
    }
    Ok(n)
}

// ---------------------------------------------------------------------------
// Áp một lệnh
// ---------------------------------------------------------------------------

fn apply(img: &mut RgbaImage, op: &DrawOp) -> Result<usize, String> {
    let alpha = op.alpha.clamp(0.0, 1.0) as f32;
    let pts = &op.points;
    let box_of = |pts: &Vec<[f64; 2]>| -> Option<(f64, f64, f64, f64)> {
        if pts.len() < 2 {
            return None;
        }
        let x0 = pts[0][0].min(pts[1][0]);
        let y0 = pts[0][1].min(pts[1][1]);
        let w = (pts[0][0] - pts[1][0]).abs();
        let h = (pts[0][1] - pts[1][1]).abs();
        Some((x0, y0, w, h))
    };

    match op.kind.as_str() {
        "ellipse" => {
            let Some((x, y, w, h)) = box_of(pts) else {
                return Ok(0);
            };
            let (cx, cy, rx, ry) = (x + w / 2.0, y + h / 2.0, w / 2.0, h / 2.0);
            let mut n = 0;
            if let Some(fill) = hex_rgb(&op.fill) {
                n += fill_ellipse(img, cx, cy, rx, ry, fill, alpha);
            }
            if op.width > 0.0 {
                if let Some(stroke) = hex_rgb(&op.color) {
                    n += stroke_ellipse(img, cx, cy, rx, ry, op.width, stroke, alpha);
                }
            }
            Ok(n)
        }
        "rect" => {
            let Some((x, y, w, h)) = box_of(pts) else {
                return Ok(0);
            };
            let mut n = 0;
            if let Some(fill) = hex_rgb(&op.fill) {
                n += fill_round_rect(img, x, y, w, h, op.radius, fill, alpha);
            }
            if op.width > 0.0 {
                if let Some(stroke) = hex_rgb(&op.color) {
                    n += stroke_round_rect(img, x, y, w, h, op.radius, op.width, stroke, alpha);
                }
            }
            Ok(n)
        }
        "line" => {
            let Some(rgb) = hex_rgb(&op.color) else {
                return Ok(0);
            };
            Ok(stroke_path(img, pts, op.width, rgb, alpha, op.smooth))
        }
        "gradient" => {
            let Some((x, y, w, h)) = box_of(pts) else {
                return Ok(0);
            };
            let c1 = hex_rgb(&op.color).unwrap_or([255, 255, 255]);
            let c2 = hex_rgb(&op.color2).unwrap_or([0, 0, 0]);
            Ok(linear_gradient(img, x, y, w, h, c1, c2, op.width, alpha))
        }
        "image" => {
            let Some((x, y, w, h)) = box_of(pts) else {
                return Ok(0);
            };
            paste_image(img, &op.src, x, y, w, h, alpha)
        }
        other => Err(format!("Kiểu vẽ không hỗ trợ: {other}")),
    }
}

/// Vẽ một loạt hình lên trang (một bước hoàn tác cho cả loạt).
#[tauri::command]
pub async fn page_draw(
    db: tauri::State<'_, crate::import::Db>,
    req: DrawRequest,
) -> Result<EraseResult, String> {
    let src: String = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT path FROM pages WHERE id = ?1",
            rusqlite::params![req.page_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Không tìm thấy trang: {e}"))?
    };

    tauri::async_runtime::spawn_blocking(move || run_draw(&src, &req))
        .await
        .map_err(|e| e.to_string())?
}

/// Phần thân của `page_draw`, tách ra để self-test gọi trực tiếp (không cần
/// `tauri::State`). Mọi lỗi đều trả `Err`, không panic.
pub fn run_draw(src: &str, req: &DrawRequest) -> Result<EraseResult, String> {
    let _edit = inpaint::IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
    {
        let started = std::time::Instant::now();
        let path = PathBuf::from(src);
        if !path.exists() {
            return Err(format!("Tệp trang không còn ở đĩa: {src}"));
        }
        let clean = inpaint::page_clean_path(&req.page_id)?;
        let base = match req.base.as_deref() {
            Some("src") => path.clone(),
            Some("clean") => clean.clone(),
            _ => {
                if clean.exists() {
                    clean.clone()
                } else {
                    path.clone()
                }
            }
        };
        let mut page = inpaint::load_base(&base)?;
        let (w, h) = page.dimensions();

        let mut drawn = 0u64;
        for op in &req.ops {
            drawn += apply(&mut page, op)? as u64;
        }
        if drawn == 0 {
            return Err("Chưa có gì để vẽ.".into());
        }

        let undo = inpaint::push_history_from(&base, &clean);
        inpaint::save_png_fast(&page, &clean)?;
        inpaint::store_base(&clean, &page);

        Ok(EraseResult {
            path: clean.to_string_lossy().to_string(),
            width: w,
            height: h,
            erased_px: drawn,
            blocks: 0,
            region: [0, 0, w, h],
            stamp: inpaint::stamp_of(&clean),
            undo: undo as u32,
            ms: started.elapsed().as_millis(),
        })
    }
}
