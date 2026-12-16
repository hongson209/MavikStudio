//! Xoá chữ bằng LaMa (ONNX) — bản Rust của `modules/inpainting/lama.py` bên Python.
//!
//! Toàn bộ phép tiền xử lý ở đây bám đúng bản gốc để kết quả khớp từng pixel:
//!
//!   1. Ảnh → tensor `[1,3,H,W]`, RGB, chia 255.
//!   2. Mask → tensor `[1,1,H,W]`, nhị phân `> 0` (giá trị 0 hoặc 1).
//!   3. Pad cả hai về bội số 8 bằng chế độ `symmetric` (lặp mép, không phải 0).
//!   4. Chạy session, cắt bỏ phần pad, `clip(res*255)`.
//!   5. Ghép lại: `kết quả*mask + ảnh gốc*(1-mask)` để vùng ngoài mask không đổi.
//!
//! Mask được dựng từ hai nguồn như UI vẫn cho phép: hình chữ nhật của từng khối
//! chữ và nét cọ người dùng tô tay. Cả hai cùng nới thêm vài pixel vì LaMa cần
//! thấy mép chữ mới xoá sạch được.
//!
//! # Vì sao có ba thứ "tối ưu" ở đây
//!
//! Cọ gom các nét vào cùng một mask trước khi vá. Để tránh tải lại model
//! 197 MB và xử lý cả trang cho mỗi lần vá:
//!
//! * **Session dùng lại** (`LAMA`): nạp model một lần cho cả tiến trình.
//! * **Chỉ chạy trên hộp bao của mask** + 96px ngữ cảnh: nét cọ nhỏ chỉ tốn
//!   ~0,2–0,6 giây thay vì vá cả trang.
//! * **Ảnh nền nhớ lại** (`BASE`): nét thứ hai đọc tiếp từ RAM, không giải mã lại
//!   PNG và không mất kết quả nét thứ nhất.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use image::{GrayImage, Luma, RgbaImage};
use ndarray::{Array3, Array4, Axis};
use serde::{Deserialize, Serialize};

use crate::fetch;

/// Bội số mà LaMa yêu cầu (kiến trúc encoder giảm 8 lần).
const MOD: u32 = 8;

/// Nới mask thêm quanh mỗi khối — chữ thường có viền/khử răng cưa lan ra ngoài
/// hình chữ nhật phát hiện được. 3px ở trang 1500px là đủ mà không ăn vào nét vẽ.
const BLOCK_GROW: i32 = 3;

/// Ngữ cảnh lấy thêm quanh hộp bao của mask khi chạy theo vùng. LaMa là mô hình
/// inpaint theo ngữ cảnh: quá ít nền xung quanh thì nó bịa tông màu.
const CONTEXT: u32 = 96;

/// Một nét cọ người dùng tô (toạ độ trang, bán kính px).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub points: Vec<[f64; 2]>,
    pub radius: f64,
}

/// Vùng chọn hình học: chữ nhật, elip hoặc đa giác (toạ độ trang).
///
/// `rect`/`ellipse` dùng đúng 2 điểm (hai góc đối); `polygon` dùng n điểm đỉnh.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Shape {
    pub kind: String,
    pub points: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EraseRequest {
    pub page_id: String,
    #[serde(default)]
    pub fill_white: bool,
    /// Các khối cần xoá. Rỗng nghĩa là xoá mọi khối của trang.
    #[serde(default)]
    pub block_ids: Vec<String>,
    /// Nét cọ thêm (tuỳ chọn).
    #[serde(default)]
    pub strokes: Vec<Stroke>,
    /// Vùng chọn hình học (chữ nhật / elip / đa giác).
    #[serde(default)]
    pub shapes: Vec<Shape>,
    /// Mask PNG do bút thông minh sinh ra (alpha > 0 là vùng cần vá).
    #[serde(default)]
    pub mask_file: Option<String>,
    #[serde(default)]
    pub mask_origin: Option<[u32; 2]>,
    /// Nếu `false` thì bỏ qua khối, chỉ dùng nét cọ.
    #[serde(default = "yes")]
    pub use_blocks: bool,
    /// Ảnh nền để vá: `"auto"` (mặc định — nối tiếp `_clean.png` nếu có),
    /// `"src"` (luôn từ ảnh gốc) hoặc `"clean"` (bắt buộc từ `_clean.png`).
    #[serde(default)]
    pub base: Option<String>,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EraseResult {
    /// Ảnh kết quả, ghi ra đĩa cạnh tệp gốc dưới `_clean.png`.
    pub path: String,
    pub width: u32,
    pub height: u32,
    /// Số pixel thực sự bị vá.
    pub erased_px: u64,
    /// Số khối đã đưa vào mask.
    pub blocks: usize,
    /// Vùng thực sự đưa vào model: `[x, y, w, h]` theo px của trang.
    pub region: [u32; 4],
    /// Mốc thời gian ghi tệp — UI dùng để phá cache ảnh.
    pub stamp: u64,
    /// Số mức hoàn tác còn lại sau bước này (Ctrl+Z bấm được bao nhiêu lần).
    pub undo: u32,
    pub ms: u128,
}

// ---------------------------------------------------------------------------
// Session dùng lại
// ---------------------------------------------------------------------------

static LAMA: OnceLock<Mutex<Option<ort::session::Session>>> = OnceLock::new();

fn session_slot() -> &'static Mutex<Option<ort::session::Session>> {
    LAMA.get_or_init(|| Mutex::new(None))
}

fn model_path() -> Result<PathBuf, String> {
    let spec = fetch::spec("inpaint").ok_or("Thiếu khai báo model LaMa")?;
    let p = fetch::dir_for("inpaint")?.join(spec.probe);
    if !p.exists() {
        return Err("Chưa có model LaMa. Mở mục Model → LaMa Manga để tải về (197 MB).".into());
    }
    Ok(p)
}

fn build_session() -> Result<ort::session::Session, String> {
    let big = fetch::dir_for("inpaint-big")?.join("inpainter.onnx");
    if big.is_file() {
        match crate::load_onnx(&big) {
            Ok(session) => return Ok(session),
            Err(error) => tracing::warn!(%error, "Big-LaMa unavailable; trying LaMa Manga"),
        }
    }
    crate::load_onnx(&model_path()?)
}

/// Chạy `f` với session đã nạp. Lần đầu sẽ nạp model (một lần duy nhất).
fn with_session<T>(
    f: impl FnOnce(&mut ort::session::Session) -> Result<T, String>,
) -> Result<T, String> {
    let slot = session_slot();
    let mut guard = slot
        .lock()
        .map_err(|_| "LaMa đang bận, thử lại sau.".to_string())?;
    if guard.is_none() {
        *guard = Some(build_session()?);
    }
    let session = guard.as_mut().ok_or("Không giữ được session LaMa")?;
    f(session)
}

/// Giải phóng model khỏi RAM (dùng khi người dùng xoá gói model).
pub fn unload() {
    if let Ok(mut guard) = session_slot().lock() {
        *guard = None;
    }
}


// ---------------------------------------------------------------------------
// Tiền xử lý — bám sát `modules/utils/inpainting.py`
// ---------------------------------------------------------------------------

/// HWC u8 → CHW f32 trong [0,1].
fn norm(img: &RgbaImage) -> Array3<f32> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut out = Array3::<f32>::zeros((3, h, w));
    for (x, y, p) in img.enumerate_pixels() {
        let (x, y) = (x as usize, y as usize);
        for c in 0..3 {
            out[[c, y, x]] = p.0[c] as f32 / 255.0;
        }
    }
    out
}

/// Chỉ số nguồn cho phép pad `symmetric` của numpy: phần vượt biên phản chiếu
/// **kể cả** hàng/cột mép (… 2 1 | 0 1 2 … 2 1), khác `reflect` là bỏ mép.
/// Viền 0 sẽ làm LaMa lem màu xám vào vùng vá nên phải đúng kiểu này.
fn mirror(i: usize, n: usize) -> usize {
    if n <= 1 {
        return 0;
    }
    let period = 2 * n;
    let k = i % period;
    if k < n {
        k
    } else {
        period - 1 - k
    }
}

/// Pad CHW về bội số `mod` — tương đương `pad_img_to_modulo(..., mode="symmetric")`.
fn pad_to_modulo(src: &Array3<f32>, pad_h: u32, pad_w: u32) -> Array3<f32> {
    let (c, h, w) = (src.shape()[0], src.shape()[1], src.shape()[2]);
    let nh = h + pad_h as usize;
    let nw = w + pad_w as usize;
    let mut out = Array3::<f32>::zeros((c, nh, nw));
    for ci in 0..c {
        for y in 0..nh {
            let sy = mirror(y, h);
            for x in 0..nw {
                out[[ci, y, x]] = src[[ci, sy, mirror(x, w)]];
            }
        }
    }
    out
}

/// Mask u8 (0/255) → `[1,1,H,W]` f32 nhị phân 0/1, pad cùng chế độ.
fn mask_tensor(mask: &GrayImage, pad_h: u32, pad_w: u32) -> Array4<f32> {
    let (w, h) = (mask.width() as usize, mask.height() as usize);
    let nh = h + pad_h as usize;
    let nw = w + pad_w as usize;
    let mut out = Array4::<f32>::zeros((1, 1, nh, nw));
    for y in 0..nh {
        let sy = mirror(y, h) as u32;
        for x in 0..nw {
            let sx = mirror(x, w) as u32;
            out[[0, 0, y, x]] = if mask.get_pixel(sx, sy).0[0] > 0 {
                1.0
            } else {
                0.0
            };
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Dựng mask
// ---------------------------------------------------------------------------

/// Vẽ hình chữ nhật đặc (đã nới) vào mask.
fn fill_rect(mask: &mut GrayImage, x: f64, y: f64, w: f64, h: f64, grow: i32) {
    let (mw, mh) = (mask.width() as i64, mask.height() as i64);
    let x0 = (x.floor() as i64 - grow as i64).clamp(0, mw);
    let y0 = (y.floor() as i64 - grow as i64).clamp(0, mh);
    let x1 = ((x + w).ceil() as i64 + grow as i64).clamp(0, mw);
    let y1 = ((y + h).ceil() as i64 + grow as i64).clamp(0, mh);
    for py in y0..y1 {
        for px in x0..x1 {
            mask.put_pixel(px as u32, py as u32, Luma([255]));
        }
    }
}

/// Bản dùng cho self-test: dựng mask đúng như lệnh `page_erase` làm.
pub fn fill_rect_pub(mask: &mut GrayImage, x: f64, y: f64, w: f64, h: f64) {
    fill_rect(mask, x, y, w, h, BLOCK_GROW);
}

/// Khoảng cách bỏ qua khi dò nét chữ — ảnh nhiễu JPEG/webp nên so sánh lệch
/// màu một chút vẫn tính là chữ.
const GLYPH_TOLERANCE: i32 = 28;

/// Khoảng nới quanh nét chữ khi dựng mask ôm sát chữ.
const GLYPH_GROW: i32 = 4;

/// Dựng mask ôm sát nét chữ thật trong từng khối.
///
/// Vẽ đầy hình chữ nhật là quá thô: một khối chữ tiêu đề khổng lồ (chữ
/// trang bìa) sẽ xoá sạch cả dải ảnh phía trên — đúng cái lỗi làm trang bìa
/// trắng bệch. Ở đây ta dò trong khối xem pixel nào "khác hậu cảnh" thì mới
/// đánh dấu, nên mask bám sát nét chữ.
///
/// Cách dò: mỗi khối lấy màu ở viền làm nền, rồi giữ lại pixel khác nền đủ
/// xa; sau đó loại bỏ nhiễu rời rạc bằng cách chỉ giữ các pixel thuộc cụm
/// lớn. Vùng thiếu dấu hiệu rõ ràng được giữ lại để sửa tay.
pub(crate) fn build_block_mask(
    page: &RgbaImage,
    mask: &mut GrayImage,
    blocks: &[crate::db::BlockRow],
) {
    let (mw, mh) = (mask.width() as i64, mask.height() as i64);
    for b in blocks {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct SourceBounds { source_box: Option<[f64; 4]> }
        let [x, y, w, h] = serde_json::from_str::<SourceBounds>(&b.style).ok()
            .and_then(|bounds| bounds.source_box).unwrap_or([b.x, b.y, b.w, b.h]);
        let x0 = (x.floor() as i64).clamp(0, mw);
        let y0 = (y.floor() as i64).clamp(0, mh);
        let x1 = ((x + w).ceil() as i64).clamp(0, mw);
        let y1 = ((y + h).ceil() as i64).clamp(0, mh);
        if x1 <= x0 || y1 <= y0 {
            continue;
        }

        // Nền = màu phổ biến nhất trong khối (chữ trên nền phẳng là phổ biến
        // nhất ở các vùng nền; nếu nền chiếm ít thì lấy trung vị).
        let mut hist = [0u32; 32];
        for py in y0..y1 {
            for px in x0..x1 {
                let p = page.get_pixel(px as u32, py as u32).0;
                let q = (p[0] as u32 * 30 + p[1] as u32 * 59 + p[2] as u32 * 11) / 100;
                hist[(q / 8) as usize] += 1;
            }
        }
        let total = ((x1 - x0) * (y1 - y0)) as u32;
        let mut best = 0usize;
        for (i, c) in hist.iter().enumerate() {
            if *c > hist[best] {
                best = i;
            }
        }
        // A textured detection is not a safe rectangular erase target.
        if hist[best] * 4 < total {
            continue;
        }
        let bg_luma = (best * 8 + 4) as i32;

        // Tập pixel ứng viên là nét chữ.
        let mut cand: Vec<(i64, i64)> = Vec::new();
        for py in y0..y1 {
            for px in x0..x1 {
                let p = page.get_pixel(px as u32, py as u32).0;
                let luma = (p[0] as i32 * 30 + p[1] as i32 * 59 + p[2] as i32 * 11) / 100;
                if (luma - bg_luma).abs() > GLYPH_TOLERANCE {
                    cand.push((px, py));
                }
            }
        }
        if cand.is_empty() {
            continue;
        }

        // Giữ lại các pixel nằm trong cụm lớn: nét chữ liền nhau, nhiễu thì lạc
        // lõm. Dùng BFS trên lưới nhị phân thay vì so từng cặp để khỏi O(n²)
        // trên khối chữ lớn (tiêu đề trang bìa có hàng chục nghìn pixel).
        let protect_border = b.kind == "bubble" && bg_luma >= 220;
        let cw = (x1 - x0) as usize;
        let ch = (y1 - y0) as usize;
        let mut grid = vec![false; cw * ch];
        for &(px, py) in &cand {
            grid[((py - y0) as usize) * cw + (px - x0) as usize] = true;
        }
        let mut seen = vec![false; cw * ch];
        let mut keep = vec![false; cw * ch];
        let mut stack: Vec<usize> = Vec::new();
        let mut component: Vec<usize> = Vec::new();
        for start in 0..cw * ch {
            if !grid[start] || seen[start] {
                continue;
            }
            seen[start] = true;
            stack.push(start);
            component.clear();
            let mut edge = false;
            let (mut min_cx, mut max_cx) = (i64::MAX, i64::MIN);
            let (mut min_cy, mut max_cy) = (i64::MAX, i64::MIN);
            while let Some(cur) = stack.pop() {
                let cy = (cur / cw) as i64;
                let cx = (cur % cw) as i64;
                component.push(cur);
                min_cx = min_cx.min(cx);
                max_cx = max_cx.max(cx);
                min_cy = min_cy.min(cy);
                max_cy = max_cy.max(cy);
                edge |= cx == 0 || cy == 0 || cx + 1 == cw as i64 || cy + 1 == ch as i64;
                for dy in -1..=1 {
                    for dx in -1..=1 {
                        let nx = cx + dx;
                        let ny = cy + dy;
                        if nx < 0 || ny < 0 || nx >= cw as i64 || ny >= ch as i64 {
                            continue;
                        }
                        let ni = ny as usize * cw + nx as usize;
                        if grid[ni] && !seen[ni] {
                            seen[ni] = true;
                            stack.push(ni);
                        }
                    }
                }
            }
            let span_x = (max_cx - min_cx + 1) as usize;
            let span_y = (max_cy - min_cy + 1) as usize;
            let is_border = protect_border
                && edge
                && (span_x * 3 >= cw * 2 || span_y * 3 >= ch * 2)
                && component.len() >= cw.min(ch).max(12);
            if !is_border {
                for &index in &component { keep[index] = true; }
            }
        }

        // Nếu chữ tràn ra ngoài sourceBox (chạm biên trái/phải/trên/dưới), nối
        // theo nét chữ ra ngoài một khoảng hợp lý để không khoét cụt đầu/đuôi chữ.
        let mut overflow_seeds: Vec<(i64, i64)> = Vec::new();
        for &(px, py) in &cand {
            let gi = ((py - y0) as usize) * cw + (px - x0) as usize;
            if !keep[gi] {
                continue;
            }
            if px == x0 || px + 1 == x1 || py == y0 || py + 1 == y1 {
                overflow_seeds.push((px, py));
            }
            for dy in -GLYPH_GROW..=GLYPH_GROW {
                for dx in -GLYPH_GROW..=GLYPH_GROW {
                    let qx = px + dx as i64;
                    let qy = py + dy as i64;
                    if qx >= 0 && qy >= 0 && qx < mw && qy < mh {
                        if protect_border && (qx < x0 || qx >= x1 || qy < y0 || qy >= y1) { continue; }
                        mask.put_pixel(qx as u32, qy as u32, Luma([255]));
                    }
                }
            }
        }

        if !overflow_seeds.is_empty() {
            let ext_x = (cw as i64 / 2).clamp(24, 96);
            let ext_y = (ch as i64 / 3).clamp(12, 48);
            let ox0 = (x0 - ext_x).max(0);
            let oy0 = (y0 - ext_y).max(0);
            let ox1 = (x1 + ext_x).min(mw);
            let oy1 = (y1 + ext_y).min(mh);
            let ow = (ox1 - ox0) as usize;
            let oh = (oy1 - oy0) as usize;
            let mut visited = vec![false; ow * oh];
            let mut q: Vec<(i64, i64)> = Vec::new();
            for (sx, sy) in overflow_seeds {
                let idx = ((sy - oy0) as usize) * ow + (sx - ox0) as usize;
                if !visited[idx] {
                    visited[idx] = true;
                    q.push((sx, sy));
                }
            }
            let dark_glyph = bg_luma >= 180;
            let mut extra: Vec<(i64, i64)> = Vec::new();
            while let Some((px, py)) = q.pop() {
                if extra.len() >= 8000 {
                    break;
                }
                for dy in -1..=1 {
                    for dx in -1..=1 {
                        let nx = px + dx;
                        let ny = py + dy;
                        if nx < ox0 || nx >= ox1 || ny < oy0 || ny >= oy1 {
                            continue;
                        }
                        let idx = ((ny - oy0) as usize) * ow + (nx - ox0) as usize;
                        if visited[idx] {
                            continue;
                        }
                        visited[idx] = true;
                        let in_inner = nx >= x0 && nx < x1 && ny >= y0 && ny < y1;
                        if in_inner {
                            continue;
                        }
                        let p = page.get_pixel(nx as u32, ny as u32).0;
                        let luma = (p[0] as i32 * 30 + p[1] as i32 * 59 + p[2] as i32 * 11) / 100;
                        let matches_glyph = if dark_glyph {
                            luma < 110
                        } else {
                            (luma - bg_luma).abs() > GLYPH_TOLERANCE
                        };
                        if matches_glyph {
                            extra.push((nx, ny));
                            q.push((nx, ny));
                        }
                    }
                }
            }
            for (px, py) in extra {
                for dy in -GLYPH_GROW..=GLYPH_GROW {
                    for dx in -GLYPH_GROW..=GLYPH_GROW {
                        let qx = px + dx as i64;
                        let qy = py + dy as i64;
                        if qx >= 0 && qy >= 0 && qx < mw && qy < mh {
                            mask.put_pixel(qx as u32, qy as u32, Luma([255]));
                        }
                    }
                }
            }
        }
    }
}

/// Elip nội tiếp hình chữ nhật tạo bởi hai điểm.
fn fill_ellipse(mask: &mut GrayImage, a: [f64; 2], b: [f64; 2]) {
    let (mw, mh) = (mask.width() as f64, mask.height() as f64);
    let x0 = a[0].min(b[0]);
    let x1 = a[0].max(b[0]);
    let y0 = a[1].min(b[1]);
    let y1 = a[1].max(b[1]);
    let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let (rx, ry) = ((x1 - x0) / 2.0, (y1 - y0) / 2.0);
    if rx < 0.5 || ry < 0.5 {
        fill_rect(mask, x0, y0, x1 - x0, y1 - y0, 0);
        return;
    }
    let py0 = (cy - ry).floor().max(0.0) as u32;
    let py1 = (cy + ry).ceil().min(mh) as u32;
    for py in py0..py1 {
        let dy = (py as f64 + 0.5 - cy) / ry;
        if dy.abs() > 1.0 {
            continue;
        }
        let half = rx * (1.0 - dy * dy).max(0.0).sqrt();
        let sx = (cx - half).floor().max(0.0) as u32;
        let ex = (cx + half).ceil().min(mw) as u32;
        for px in sx..ex {
            mask.put_pixel(px, py, Luma([255]));
        }
    }
}

/// Đa giác đặc theo luật chẵn-lẻ (scanline) — đúng cách người dùng "chấm từng
/// đỉnh rồi bấm lại điểm đầu" để khoanh một vùng khép kín.
fn fill_polygon(mask: &mut GrayImage, pts: &[[f64; 2]]) {
    if pts.len() < 3 {
        return;
    }
    let (mw, mh) = (mask.width() as f64, mask.height() as f64);
    let min_y = pts.iter().map(|p| p[1]).fold(f64::MAX, f64::min).floor().max(0.0) as u32;
    let max_y = pts.iter().map(|p| p[1]).fold(f64::MIN, f64::max).ceil().min(mh) as u32;
    let mut xs: Vec<f64> = Vec::with_capacity(8);
    for py in min_y..max_y {
        let yc = py as f64 + 0.5;
        xs.clear();
        for i in 0..pts.len() {
            let a = pts[i];
            let b = pts[(i + 1) % pts.len()];
            if (a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc) {
                let t = (yc - a[1]) / (b[1] - a[1]);
                xs.push(a[0] + t * (b[0] - a[0]));
            }
        }
        if xs.len() < 2 {
            continue;
        }
        xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
        for pair in xs.chunks_exact(2) {
            let sx = pair[0].floor().max(0.0) as u32;
            let ex = pair[1].ceil().min(mw) as u32;
            for px in sx..ex {
                mask.put_pixel(px, py, Luma([255]));
            }
        }
    }
}

/// Nới mask thêm `n` lớp 3×3 (dùng cho vùng chọn — bắt viền khử răng cưa).
fn dilate(mask: &mut GrayImage, n: u32) {
    if n == 0 {
        return;
    }
    let (w, h) = mask.dimensions();
    for _ in 0..n {
        let src = mask.clone();
        for y in 0..h {
            for x in 0..w {
                let mut hit = src.get_pixel(x, y).0[0] > 0;
                if !hit {
                    'outer: for dy in -1i32..=1 {
                        for dx in -1i32..=1 {
                            let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                            if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                                continue;
                            }
                            if src.get_pixel(nx as u32, ny as u32).0[0] > 0 {
                                hit = true;
                                break 'outer;
                            }
                        }
                    }
                }
                mask.put_pixel(x, y, Luma([if hit { 255 } else { 0 }]));
            }
        }
    }
}

/// Vẽ một vùng chọn hình học vào mask.
fn fill_shape(mask: &mut GrayImage, s: &Shape) {
    match s.kind.as_str() {
        "ellipse" if s.points.len() >= 2 => fill_ellipse(mask, s.points[0], s.points[1]),
        "polygon" if s.points.len() >= 3 => fill_polygon(mask, &s.points),
        _ if s.points.len() >= 2 => {
            let (a, b) = (s.points[0], s.points[1]);
            let (x0, y0) = (a[0].min(b[0]), a[1].min(b[1]));
            let (x1, y1) = (a[0].max(b[0]), a[1].max(b[1]));
            fill_rect(mask, x0, y0, x1 - x0, y1 - y0, 0);
        }
        _ => {}
    }
    // Mép khử răng cưa của nét chữ nằm ngoài đường bao người dùng khoanh.
    dilate(mask, 2);
}

/// Vẽ nét cọ: nối các điểm bằng chấm tròn dày đặc (không cần Bresenham vì
/// bán kính luôn > 1 nên chấm liền nhau là đủ kín).
fn draw_stroke(mask: &mut GrayImage, s: &Stroke) {
    draw_brush_mask(mask, s, 1.0);
}

fn draw_brush_mask(mask: &mut GrayImage, s: &Stroke, hardness: f64) {
    let r = s.radius.clamp(1.0, 1024.0);
    let ri = r.ceil() as i64;
    let (mw, mh) = (mask.width() as i64, mask.height() as i64);
    // Bảng tra sẵn theo dy để khỏi bình phương trong vòng lặp nóng.
    let mut span = vec![0i64; (ri * 2 + 1) as usize];
    for dy in -ri..=ri {
        let rest = r * r - (dy * dy) as f64;
        span[(dy + ri) as usize] = if rest <= 0.0 {
            -1
        } else {
            rest.sqrt().floor() as i64
        };
    }
    let stamp = |mask: &mut GrayImage, cx: f64, cy: f64| {
        let cx = cx.round() as i64;
        let cy = cy.round() as i64;
        for dy in -ri..=ri {
            let dx = span[(dy + ri) as usize];
            if dx < 0 {
                continue;
            }
            let py = cy + dy;
            if py < 0 || py >= mh {
                continue;
            }
            let x0 = (cx - dx).max(0);
            let x1 = (cx + dx).min(mw - 1);
            for px in x0..=x1 {
                let coverage = if hardness >= 1.0 {
                    255
                } else {
                    let distance = ((px - cx) as f64).hypot(dy as f64) / r;
                    ((1.0 - distance) / (1.0 - hardness) * 255.0).clamp(0.0, 255.0) as u8
                };
                let alpha = mask.get_pixel_mut(px as u32, py as u32);
                alpha.0[0] = alpha.0[0].max(coverage);
            }
        }
    };
    match s.points.len() {
        0 => {}
        1 => stamp(mask, s.points[0][0], s.points[0][1]),
        _ => {
            for pair in s.points.windows(2) {
                let (a, b) = (pair[0], pair[1]);
                let dist = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
                // Bước 1/3 bán kính để không có khe giữa hai chấm.
                let steps = (dist / (r / 3.0).max(1.0)).ceil() as usize;
                for i in 0..=steps {
                    let t = if steps == 0 { 0.0 } else { i as f64 / steps as f64 };
                    stamp(mask, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Vùng cần vá
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy)]
struct Region {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

impl Region {
    fn as_array(self) -> [u32; 4] {
        [self.x, self.y, self.w, self.h]
    }
}

/// Hộp bao của pixel khác 0 trong mask.
fn mask_bounds(mask: &GrayImage) -> Option<Region> {
    let (mw, mh) = mask.dimensions();
    let (mut x0, mut y0, mut x1, mut y1) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for (x, y, p) in mask.enumerate_pixels() {
        if p.0[0] > 0 {
            if x < x0 {
                x0 = x;
            }
            if y < y0 {
                y0 = y;
            }
            if x >= x1 {
                x1 = x + 1;
            }
            if y >= y1 {
                y1 = y + 1;
            }
        }
    }
    if x0 == u32::MAX {
        return None;
    }
    Some(Region {
        x: x0.min(mw),
        y: y0.min(mh),
        w: x1.min(mw).saturating_sub(x0),
        h: y1.min(mh).saturating_sub(y0),
    })
}

/// Nới hộp bao thêm ngữ cảnh, kẹp trong biên ảnh.
fn expand(r: Region, w: u32, h: u32, pad: u32) -> Region {
    let x0 = r.x.saturating_sub(pad);
    let y0 = r.y.saturating_sub(pad);
    let x1 = (r.x + r.w).saturating_add(pad).min(w);
    let y1 = (r.y + r.h).saturating_add(pad).min(h);
    Region {
        x: x0,
        y: y0,
        w: x1.saturating_sub(x0).max(1),
        h: y1.saturating_sub(y0).max(1),
    }
}

fn erase_mask_in_bands(page: &mut RgbaImage, mask: &GrayImage) -> Result<(), String> {
    let (w, h) = mask.dimensions();
    let mut band: Option<Region> = None;
    for (y, row) in mask.as_raw().chunks_exact(w.max(1) as usize).enumerate() {
        let Some(left) = row.iter().position(|&pixel| pixel != 0) else { continue };
        let right = row.iter().rposition(|&pixel| pixel != 0).unwrap_or(left) as u32 + 1;
        let (left, y) = (left as u32, y as u32);
        if let Some(current) = band.as_mut() {
            if y < current.y + current.h + CONTEXT {
                let max_right = right.max(current.x + current.w);
                current.x = left.min(current.x);
                current.w = max_right - current.x;
                current.h = y + 1 - current.y;
                continue;
            }
            inpaint_region(page, mask, expand(*current, w, h, CONTEXT / 2))?;
        }
        band = Some(Region { x: left, y, w: right - left, h: 1 });
    }
    if let Some(current) = band {
        inpaint_region(page, mask, expand(current, w, h, CONTEXT / 2))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Suy luận
// ---------------------------------------------------------------------------

/// Chạy LaMa trên một cặp ảnh/mask cùng kích thước. Vùng ngoài mask giữ nguyên
/// từng bit của ảnh gốc.
fn infer(
    session: &mut ort::session::Session,
    page: &RgbaImage,
    mask: &GrayImage,
) -> Result<RgbaImage, String> {
    let (w, h) = (page.width(), page.height());
    let pad_h = h.max(64).div_ceil(MOD) * MOD - h;
    let pad_w = w.max(64).div_ceil(MOD) * MOD - w;

    let img = norm(page);
    let img = pad_to_modulo(&img, pad_h, pad_w);
    let image_t = img
        .insert_axis(Axis(0))
        .into_dimensionality::<ndarray::Ix4>()
        .map_err(|e| e.to_string())?;
    let mask_t = mask_tensor(mask, pad_h, pad_w);

    let image_v =
        ort::value::Tensor::from_array(image_t).map_err(|e| format!("Tensor ảnh: {e}"))?;
    let mask_v = ort::value::Tensor::from_array(mask_t).map_err(|e| format!("Tensor mask: {e}"))?;

    let outputs = session
        .run(ort::inputs![image_v, mask_v])
        .map_err(|e| format!("LaMa lỗi: {e}"))?;
    let first = outputs
        .iter()
        .next()
        .ok_or("LaMa không trả về kết quả")?
        .1;
    let (shape, data) = first
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("Đọc kết quả: {e}"))?;
    let (oh, ow) = ((h + pad_h) as usize, (w + pad_w) as usize);
    if shape.as_ref() != [1, 3, oh as i64, ow as i64] {
        return Err(format!("Kích thước đầu ra LaMa không hợp lệ: {shape:?}"));
    }

    // ONNX xuất NCHW: mỗi kênh RGB nằm trên một mặt phẳng H × W.
    let channel_stride = oh * ow;
    let mut res = RgbaImage::new(w, h);
    for y in 0..h as usize {
        for x in 0..w as usize {
            let orig = page.get_pixel(x as u32, y as u32).0;
            let inside = mask.get_pixel(x as u32, y as u32).0[0];
            let px = if inside == 0 {
                orig
            } else {
                let pixel = y * ow + x;
                let mut p = [0u8; 4];
                for k in 0..3 {
                    let v = data[k * channel_stride + pixel] * 255.0;
                    p[k] = v.clamp(0.0, 255.0) as u8;
                }
                p[3] = orig[3];
                p
            };
            res.put_pixel(x as u32, y as u32, image::Rgba(px));
        }
    }
    Ok(res)
}

/// Làm mờ một dòng tại chỗ (dùng cửa sổ trượt, biên lặp lại).
fn blur_line(line: &mut [f32], r: usize, scratch: &mut Vec<f32>) {
    let n = line.len();
    if n == 0 || r == 0 {
        return;
    }
    scratch.clear();
    scratch.extend_from_slice(line);
    let last = n as isize - 1;
    let mut sum = 0.0f32;
    for i in -(r as isize)..=(r as isize) {
        sum += scratch[i.clamp(0, last) as usize];
    }
    let denom = (2 * r + 1) as f32;
    for x in 0..n {
        line[x] = sum / denom;
        let out_idx = (x as isize - r as isize).clamp(0, last) as usize;
        let in_idx = (x as isize + 1 + r as isize).clamp(0, last) as usize;
        sum -= scratch[out_idx];
        sum += scratch[in_idx];
    }
}

/// Hệ số trộn mềm cho vùng vá: 1 ở giữa, giảm dần về 0 ở sát mép mask.
///
/// LaMa luôn trả về một miếng vá có **mép cứng** đúng bằng mask. Với mask hình
/// chữ nhật (khối chữ) hay nét cọ to, mép đó lộ thành một đường thẳng thấy rõ.
/// Nhân hệ số này vào lúc ghép thì mép tan dần vào ảnh gốc. Pixel ngoài mask vẫn
/// giữ nguyên từng bit — hệ số chỉ áp cho pixel nằm trong mask.
fn feather_alpha(mask: &GrayImage, radius: usize) -> Vec<f32> {
    let (w, h) = (mask.width() as usize, mask.height() as usize);
    let mut a: Vec<f32> = mask
        .pixels()
        .map(|p| if p.0[0] > 0 { 1.0 } else { 0.0 })
        .collect();
    if radius == 0 || w == 0 || h == 0 {
        return a;
    }

    let mut scratch: Vec<f32> = Vec::with_capacity(w.max(h));
    // Ngang
    let mut row = vec![0.0f32; w];
    for y in 0..h {
        row.copy_from_slice(&a[y * w..y * w + w]);
        blur_line(&mut row, radius, &mut scratch);
        a[y * w..y * w + w].copy_from_slice(&row);
    }
    // Dọc
    let mut col = vec![0.0f32; h];
    for x in 0..w {
        for y in 0..h {
            col[y] = a[y * w + x];
        }
        blur_line(&mut col, radius, &mut scratch);
        for y in 0..h {
            a[y * w + x] = col[y];
        }
    }

    // Ngoài mask: không đụng tới ảnh gốc.
    for (i, p) in mask.pixels().enumerate() {
        if p.0[0] == 0 {
            a[i] = 0.0;
        }
    }
    a
}

/// Vá đúng vùng `r` của `page` (sửa tại chỗ), chỉ những pixel có trong mask.
/// Vùng vượt giới hạn LaMa sẽ được tự chia thành các ô lõi nhỏ, mỗi ô vá với
/// ngữ cảnh viền đủ lớn rồi ghép lại — truyện dài dạng strip không còn chết
/// với lỗi "vùng quá lớn".
fn inpaint_region(page: &mut RgbaImage, mask: &GrayImage, r: Region) -> Result<(), String> {
    // Chặn vùng quá lớn cho một lần infer: LaMa giữ cả ảnh/mask/kết quả dạng
    // f32, một vùng 6000×6000 là ~430 MB mỗi tensor — đủ để bị OOM và abort
    // cả tiến trình (abort thì không có Result nào bắt được).
    const MAX_SIDE: u32 = 3072;
    const MAX_PIXELS: u64 = 3072 * 3072;
    /// Ngữ cảnh giữa các ô: mỗi ô lõi được vá cùng viền này nhưng chỉ pixel
    /// nằm trong lõi mới được ghi trả — nét vá không lộ đường ghép.
    const TILE_PAD: u32 = 128;

    let fits = r.w <= MAX_SIDE && r.h <= MAX_SIDE && (r.w as u64 * r.h as u64) <= MAX_PIXELS;
    if fits {
        return inpaint_region_once(page, mask, r, None);
    }

    // Ô lõi nhỏ hơn giới hạn đúng 2×TILE_PAD để khi nới viền vẫn vừa khung.
    let core_w = (MAX_SIDE - 2 * TILE_PAD).max(512);
    let core_h = (MAX_SIDE - 2 * TILE_PAD).max(512);
    let mut y = r.y;
    let y_limit = r.y + r.h;
    while y < y_limit {
        let y_end = (y + core_h).min(y_limit);
        let mut x = r.x;
        let x_limit = r.x + r.w;
        while x < x_limit {
            let x_end = (x + core_w).min(x_limit);
            let core = Region { x, y, w: x_end - x, h: y_end - y };
            let crop = expand(core, mask.width(), mask.height(), TILE_PAD);
            inpaint_region_once(page, mask, crop, Some(core))?;
            x = x_end;
        }
        y = y_end;
    }
    Ok(())
}

/// Một lần vá thật sự. `write = Some(core)` thì chỉ ghi trả pixel nằm trong
/// `core` (dùng khi vá theo ô lõi), `None` thì ghi toàn bộ vùng `r`.
fn inpaint_region_once(
    page: &mut RgbaImage,
    mask: &GrayImage,
    r: Region,
    write: Option<Region>,
) -> Result<(), String> {
    const MAX_SIDE: u32 = 3072;
    const MAX_PIXELS: u64 = 3072 * 3072;
    if r.w > MAX_SIDE || r.h > MAX_SIDE || (r.w as u64 * r.h as u64) > MAX_PIXELS {
        return Err(format!(
            "Vùng vá quá lớn ({}×{}). Hãy chia thành vài nét nhỏ hơn.",
            r.w, r.h
        ));
    }
    let crop = image::imageops::crop_imm(page, r.x, r.y, r.w, r.h).to_image();
    let cmask = image::imageops::crop_imm(mask, r.x, r.y, r.w, r.h).to_image();
    let patched = with_session(|s| infer(s, &crop, &cmask))?;

    // Mép vá mềm 2px — nét cọ không còn lộ viền vuông.
    let alpha = feather_alpha(&cmask, 2);
    let cw = r.w as usize;
    let (wx0, wy0, wx1, wy1) = match write {
        Some(c) => (
            (c.x.saturating_sub(r.x)) as usize,
            (c.y.saturating_sub(r.y)) as usize,
            ((c.x + c.w).saturating_sub(r.x)) as usize,
            ((c.y + c.h).saturating_sub(r.y)) as usize,
        ),
        None => (0, 0, r.w as usize, r.h as usize),
    };
    for y in wy0..wy1.min(r.h as usize) {
        for x in wx0..wx1.min(cw) {
            let (fx, fy) = (x as u32, y as u32);
            if cmask.get_pixel(fx, fy).0[0] == 0 {
                continue;
            }
            let a = alpha[y * cw + x];
            let p = patched.get_pixel(fx, fy).0;
            let o = crop.get_pixel(fx, fy).0;
            let blend = |k: usize| -> u8 {
                if a >= 1.0 {
                    p[k]
                } else {
                    (p[k] as f32 * a + o[k] as f32 * (1.0 - a)).round() as u8
                }
            };
            let out = image::Rgba([blend(0), blend(1), blend(2), o[3]]);
            page.put_pixel(r.x + fx, r.y + fy, out);
        }
    }
    Ok(())
}

/// Chạy LaMa trên cả ảnh (giữ lại cho self-test).
pub fn run_lama(page: &RgbaImage, mask: &GrayImage) -> Result<RgbaImage, String> {
    let mut out = page.clone();
    let bounds = mask_bounds(mask).ok_or("Mask rỗng")?;
    let r = expand(bounds, page.width(), page.height(), CONTEXT);
    inpaint_region(&mut out, mask, r)?;
    Ok(out)
}

pub(crate) fn work_dir() -> Result<PathBuf, String> {
    Ok(crate::db::data_dir()?.join("work"))
}

pub(crate) fn source_key(src: &Path) -> String {
    let normalized = std::path::absolute(src).unwrap_or_else(|_| src.to_path_buf());
    let key = normalized.to_string_lossy();
    if cfg!(windows) { key.replace('/', "\\").to_lowercase() } else { key.into_owned() }
}

pub fn cleaned_path(src: &Path) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let key = Sha256::digest(source_key(src).as_bytes());
    Ok(work_dir()?.join("pages").join(format!("{key:x}")).join("clean.png"))
}

pub(crate) fn page_clean_path(page_id: &str) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let key = Sha256::digest(page_id.as_bytes());
    Ok(work_dir()?.join("page-edits").join(format!("{key:x}")).join("clean.png"))
}

/// Carry old path-based edits forward once. Every new page starts with its own
/// empty edit directory, even if it points at the same source file.
pub(crate) fn copy_legacy_page_edits(src: &Path, page_id: &str) -> Result<(), String> {
    let old = cleaned_path(src)?;
    let new = page_clean_path(page_id)?;
    let target = new.parent().ok_or("Thiếu thư mục bản sửa")?;
    if target.exists() { return Ok(()); }
    let mut copies = Vec::new();
    for name in ["clean.png", "done.png", "clean.bak.png"] {
        let path = old.with_file_name(name);
        if path.is_file() { copies.push((path, PathBuf::from(name))); }
    }
    for (_, entry) in hist_entries(&hist_dir(&old)) {
        if let Some(name) = entry.file_name() {
            copies.push((entry.clone(), Path::new("clean_hist").join(name)));
        }
    }
    if copies.is_empty() { return Ok(()); }
    let staging = target.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> std::io::Result<()> {
        for (source, relative) in copies {
            let file = staging.join(relative);
            if let Some(parent) = file.parent() { std::fs::create_dir_all(parent)?; }
            std::fs::copy(source, file)?;
        }
        std::fs::rename(&staging, target)
    })();
    if result.is_err() { let _ = std::fs::remove_dir_all(&staging); }
    result.map_err(|error| error.to_string())
}

pub(crate) fn migrate_sidecars(src: &Path, protected: &std::collections::HashSet<String>) -> Result<(), String> {
    let Some(stem) = src.file_stem() else { return Ok(()) };
    let stem = stem.to_string_lossy();
    let clean = cleaned_path(src)?;
    let files = [
        (src.with_file_name(format!("{stem}_clean.png")), clean.clone()),
        (src.with_file_name(format!("{stem}_done.png")), clean.with_file_name("done.png")),
        (src.with_file_name(format!("{stem}_clean.bak.png")), clean.with_file_name("clean.bak.png")),
        (src.with_file_name(format!("{stem}_clean_hist")), hist_dir(&clean)),
    ];
    for (old, new) in files {
        let Ok(meta) = std::fs::symlink_metadata(&old) else { continue };
        if meta.file_type().is_symlink() || new.exists() || protected.contains(&source_key(&old)) { continue; }
        if meta.is_dir() && protected.iter().any(|path| Path::new(path).starts_with(source_key(&old))) { continue; }
        if let Some(parent) = new.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        if let Err(error) = std::fs::rename(&old, &new) {
            // On another volume an exact copy keeps the original recoverable.
            if meta.is_file() {
                let temporary = new.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
                let copied = std::fs::copy(&old, &temporary).and_then(|_| std::fs::rename(&temporary, &new));
                if let Err(copy_error) = copied {
                    let _ = std::fs::remove_file(&temporary);
                    return Err(format!("{}: {copy_error}", old.display()));
                }
            } else {
                return Err(format!("{}: {error}", old.display()));
            }
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Lịch sử nhiều mức — Ctrl+Z lùi được nhiều bước, không chỉ một
// ---------------------------------------------------------------------------
//
// Mỗi bước là một bản PNG chụp lại `_clean.png` **trước** khi ghi đè. Ảnh chụp
// là `fs::copy` (không mã hoá lại) nên thêm một mức gần như miễn phí; giữ 12
// mức ~ vài chục MB cho một trang 1500×2200, đủ cho một lượt sửa cả khung.

/// Số mức hoàn tác giữ lại cho mỗi trang.
pub const HISTORY_MAX: usize = 12;

fn hist_dir(clean: &Path) -> PathBuf {
    let stem = clean
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "page".into());
    clean.with_file_name(format!("{stem}_hist"))
}

/// Các mức đang có, sắp xếp tăng dần theo số thứ tự.
fn hist_entries(dir: &Path) -> Vec<(u32, PathBuf)> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else {
        return out;
    };
    for e in rd.flatten() {
        let p = e.path();
        if p.extension().and_then(|s| s.to_str()) != Some("png") {
            continue;
        }
        let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        // `src.png` = mức "ảnh gốc", đứng trước mọi mức đánh số.
        if stem == "src" {
            out.push((0, p));
            continue;
        }
        if let Ok(n) = stem.parse::<u32>() {
            out.push((n, p));
        }
    }
    out.sort_by_key(|(n, _)| *n);
    out
}

/// Chụp `clean` vào lịch sử trước khi ghi đè. Trả về số mức còn lại.
pub(crate) fn push_history(clean: &Path) -> usize {
    if !clean.exists() {
        return 0;
    }
    let dir = hist_dir(clean);
    if std::fs::create_dir_all(&dir).is_err() {
        return 0;
    }
    let mut entries = hist_entries(&dir);
    while entries.len() >= HISTORY_MAX {
        if let Some((_, old)) = entries.first() {
            let _ = std::fs::remove_file(old);
        }
        entries.remove(0);
    }
    let next = entries.last().map(|(n, _)| *n + 1).unwrap_or(1);
    let slot = dir.join(format!("{next:03}.png"));
    if std::fs::copy(clean, &slot).is_err() {
        return entries.len();
    }
    entries.len() + 1
}

/// Chụp một ảnh bất kỳ vào lịch sử — dùng khi bước vẽ bắt đầu từ ảnh gốc chứ
/// không từ `_clean.png` (lần vẽ đầu tiên trên một trang chưa vá lần nào).
/// Không có mức này thì lần vẽ đầu không lùi được, `Ctrl+Z` rơi xuống nước.
pub(crate) fn push_history_from(from: &Path, clean: &Path) -> usize {
    if from == clean {
        return push_history(clean);
    }
    let dir = hist_dir(clean);
    if std::fs::create_dir_all(&dir).is_err() {
        return 0;
    }
    let mut entries = hist_entries(&dir);
    while entries.len() >= HISTORY_MAX {
        if let Some((_, old)) = entries.first() {
            let _ = std::fs::remove_file(old);
        }
        entries.remove(0);
    }
    let next = entries.last().map(|(n, _)| *n + 1).unwrap_or(1);
    // Mức đầu tiên khi nền là ảnh gốc mang tên `src.png`: `pop_history` dựa
    // vào tên để biết "hoàn tác tới đây là hết, bỏ `_clean.png`".
    let slot = if next <= 1 {
        dir.join("src.png")
    } else {
        dir.join(format!("{next:03}.png"))
    };
    if std::fs::copy(from, &slot).is_err() {
        return entries.len();
    }
    entries.len() + 1
}

/// Lùi một mức: chép ảnh chụp mới nhất trở lại `clean`. Trả về số mức còn lại.
///
/// Nếu mức vừa lấy là ảnh **gốc của trang** (bước vẽ đầu tiên trên một trang
/// chưa vá lần nào), thì hoàn tác nghĩa là bỏ hẳn `_clean.png` — để mọi thứ đọc
/// lại ảnh gốc. Chép ảnh gốc thành `_clean.png` cũng cho ra pixel đúng, nhưng
/// để lại một tệp thừa và làm các bước sau tưởng trang đã được vá.
pub(crate) fn pop_history(clean: &Path) -> Option<usize> {
    let dir = hist_dir(clean);
    let entries = hist_entries(&dir);
    let (_, last) = entries.last()?;
    // Ảnh chụp gốc nằm cùng thư mục với `_clean.png`, tên `src.png`.
    let origin = dir.join("src.png");
    let is_origin = last == &origin;
    if is_origin {
        let _ = std::fs::remove_file(clean);
    } else {
        std::fs::copy(last, clean).ok()?;
    }
    let _ = std::fs::remove_file(last);
    // Ảnh nền nhớ trong RAM giờ đã cũ — bỏ đi, kẻo nét cọ sau ghi tiếp lên
    // bản đã hoàn tác rồi "sống lại" phần vừa lùi.
    forget_base(clean);
    Some(entries.len() - 1)
}

/// Xoá sạch lịch sử của một trang.
pub(crate) fn clear_history(clean: &Path) {
    let dir = hist_dir(clean);
    if dir.exists() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

// ---------------------------------------------------------------------------
// Ảnh nền nhớ lại — nét cọ thứ N không phải giải mã lại PNG
// ---------------------------------------------------------------------------

static BASE: OnceLock<Mutex<Option<(PathBuf, RgbaImage)>>> = OnceLock::new();

fn base_slot() -> &'static Mutex<Option<(PathBuf, RgbaImage)>> {
    BASE.get_or_init(|| Mutex::new(None))
}

pub(crate) fn load_base(path: &Path) -> Result<RgbaImage, String> {
    if let Ok(guard) = base_slot().lock() {
        if let Some((p, img)) = guard.as_ref() {
            if p == path {
                return Ok(img.clone());
            }
        }
    }
    let img = image::open(path)
        .map_err(|e| format!("Không đọc được ảnh: {e}"))?
        .to_rgba8();
    store_base(path, &img);
    Ok(img)
}

pub(crate) fn store_base(path: &Path, img: &RgbaImage) {
    if let Ok(mut guard) = base_slot().lock() {
        *guard = Some((path.to_path_buf(), img.clone()));
    }
}

/// Bỏ ảnh nền đã nhớ (tệp bị đổi từ ngoài luồng vá).
pub(crate) fn forget_base(path: &Path) {
    if let Ok(mut guard) = base_slot().lock() {
        if guard.as_ref().map(|(p, _)| p == path).unwrap_or(false) {
            *guard = None;
        }
    }
}

/// Ghi PNG nhanh — ảnh `_clean.png` là tệp làm việc, không phải bản phát hành,
/// nên đổi dung lượng lấy độ trễ thấp (mỗi nét cọ đều ghi lại tệp này).
pub(crate) fn save_png_fast(img: &RgbaImage, out: &Path) -> Result<(), String> {
    use image::codecs::png::{CompressionType, FilterType, PngEncoder};
    use image::ImageEncoder;

    use std::io::Write;
    let temporary = out.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let write = || -> Result<(), Box<dyn std::error::Error>> {
        if let Some(parent) = out.parent() { std::fs::create_dir_all(parent)?; }
        let file = std::fs::File::create(&temporary)?;
        let mut writer = std::io::BufWriter::new(file);
        PngEncoder::new_with_quality(&mut writer, CompressionType::Fast, FilterType::NoFilter)
            .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            image::ExtendedColorType::Rgba8,
            )?;
        writer.flush()?;
        drop(writer);
        std::fs::rename(&temporary, out)?;
        Ok(())
    };
    write().map_err(|e| {
        let _ = std::fs::remove_file(temporary);
        format!("Không ghi được kết quả: {e}")
    })?;
    if out.file_name().is_some_and(|name| name == "clean.png") {
        let _ = std::fs::remove_file(out.with_file_name("done.png"));
    }
    Ok(())
}

pub(crate) static IMAGE_EDIT: Mutex<()> = Mutex::new(());

pub(crate) fn stamp_of(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

// ---------------------------------------------------------------------------
// Bút thông minh — quét cụm chữ quanh điểm bấm
// ---------------------------------------------------------------------------

/// Ngưỡng Otsu trên ảnh xám — tự tách chữ khỏi nền mà không cần model.
fn otsu(gray: &[u8]) -> u8 {
    let mut hist = [0u32; 256];
    for &v in gray {
        hist[v as usize] += 1;
    }
    let total = gray.len() as f64;
    if total == 0.0 {
        return 128;
    }
    let mut sum = 0.0f64;
    for (i, h) in hist.iter().enumerate() {
        sum += i as f64 * *h as f64;
    }
    let (mut w_b, mut sum_b, mut best, mut thr) = (0.0f64, 0.0f64, -1.0f64, 128u8);
    for i in 0..256 {
        w_b += hist[i] as f64;
        if w_b == 0.0 {
            continue;
        }
        let w_f = total - w_b;
        if w_f <= 0.0 {
            break;
        }
        sum_b += i as f64 * hist[i] as f64;
        let m_b = sum_b / w_b;
        let m_f = (sum - sum_b) / w_f;
        let between = w_b * w_f * (m_b - m_f) * (m_b - m_f);
        if between > best {
            best = between;
            thr = i as u8;
        }
    }
    thr
}

/// Một thành phần liên thông của lớp "chữ".
struct Blob {
    x0: u32,
    y0: u32,
    x1: u32,
    y1: u32,
    count: u32,
}

/// Quét cụm chữ quanh điểm bấm: nhị phân hoá cửa sổ quanh điểm, lấy thành phần
/// liên thông chứa điểm bấm làm "mẫu", rồi gom các thành phần cùng cỡ nằm gần
/// đó (một dòng chữ ngang, một cột chữ dọc, hoặc cả bong bóng).
pub(crate) fn scan_text(
    gray: &[u8],
    ww: u32,
    wh: u32,
    cx: u32,
    cy: u32,
) -> Result<(Vec<u8>, [u32; 4]), String> {
    let thr = otsu(gray);
    let click_v = gray[(cy * ww + cx) as usize];
    let dark = click_v <= thr;
    let first = match scan_text_polarity(gray, ww, wh, cx, cy, thr, dark) {
        Some((0, mask, bbox)) => return Ok((mask, bbox)),
        candidate => candidate,
    };
    first.into_iter()
        .chain(scan_text_polarity(gray, ww, wh, cx, cy, thr, !dark))
        .min_by_key(|(distance, ..)| *distance)
        .map(|(_, mask, bbox)| (mask, bbox))
        .ok_or_else(|| "Không thấy nét chữ gần điểm bấm.".into())
}

fn scan_text_polarity(
    gray: &[u8], ww: u32, wh: u32, cx: u32, cy: u32, thr: u8, dark: bool,
) -> Option<(u32, Vec<u8>, [u32; 4])> {
    let fg: Vec<bool> = gray
        .iter()
        .map(|v| if dark { *v <= thr } else { *v > thr })
        .collect();

    let n = (ww * wh) as usize;
    let mut label = vec![0u32; n];
    let mut blobs: Vec<Blob> = vec![Blob {
        x0: 0,
        y0: 0,
        x1: 0,
        y1: 0,
        count: 0,
    }];
    let mut stack: Vec<u32> = Vec::new();

    for start in 0..n {
        if label[start] != 0 || !fg[start] {
            continue;
        }
        let id = blobs.len() as u32;
        blobs.push(Blob {
            x0: u32::MAX,
            y0: u32::MAX,
            x1: 0,
            y1: 0,
            count: 0,
        });
        stack.clear();
        stack.push(start as u32);
        label[start] = id;
        let mut b = Blob {
            x0: u32::MAX,
            y0: u32::MAX,
            x1: 0,
            y1: 0,
            count: 0,
        };
        while let Some(idx) = stack.pop() {
            let x = idx % ww;
            let y = idx / ww;
            b.count += 1;
            b.x0 = b.x0.min(x);
            b.y0 = b.y0.min(y);
            b.x1 = b.x1.max(x + 1);
            b.y1 = b.y1.max(y + 1);
            // 4 hướng — 8 hướng làm dính nét vẽ tranh vào chữ.
            if x > 0 {
                let k = idx - 1;
                if label[k as usize] == 0 && fg[k as usize] {
                    label[k as usize] = id;
                    stack.push(k);
                }
            }
            if x + 1 < ww {
                let k = idx + 1;
                if label[k as usize] == 0 && fg[k as usize] {
                    label[k as usize] = id;
                    stack.push(k);
                }
            }
            if y > 0 {
                let k = idx - ww;
                if label[k as usize] == 0 && fg[k as usize] {
                    label[k as usize] = id;
                    stack.push(k);
                }
            }
            if y + 1 < wh {
                let k = idx + ww;
                if label[k as usize] == 0 && fg[k as usize] {
                    label[k as usize] = id;
                    stack.push(k);
                }
            }
        }
        blobs[id as usize] = b;
    }

    let usable = |id: u32| {
        if id == 0 { return false; }
        let b = &blobs[id as usize];
        let edges = u8::from(b.x0 == 0) + u8::from(b.y0 == 0)
            + u8::from(b.x1 == ww) + u8::from(b.y1 == wh);
        b.count >= 3 && (b.count as usize) < n / 12 && edges < 2
            && b.x1 - b.x0 <= ww.div_ceil(2) && b.y1 - b.y0 <= wh.div_ceil(2)
    };
    // A click in the gap between letters may land on the paper itself.
    const SNAP: u32 = 7;
    let mut nearest = None;
    for y in cy.saturating_sub(SNAP)..=(cy + SNAP).min(wh - 1) {
        for x in cx.saturating_sub(SNAP)..=(cx + SNAP).min(ww - 1) {
            let distance = cx.abs_diff(x).pow(2) + cy.abs_diff(y).pow(2);
            let id = label[(y * ww + x) as usize];
            if distance <= SNAP.pow(2) && nearest.is_none_or(|(best, _)| distance < best) && usable(id) {
                nearest = Some((distance, id));
            }
        }
    }
    let (distance, seed_id) = nearest?;
    let seed = &blobs[seed_id as usize];
    let seed_h = (seed.y1 - seed.y0).max(1) as f64;
    let seed_w = (seed.x1 - seed.x0).max(1) as f64;

    let seed_cx = (seed.x0 + seed.x1) as f64 / 2.0;
    let seed_cy = (seed.y0 + seed.y1) as f64 / 2.0;
    let reach = (seed_h.max(seed_w) * 4.0).clamp(24.0, 108.0);
    let vertical = blobs.iter().enumerate().skip(1)
        .filter(|(i, b)| *i as u32 != seed_id && b.count >= 6 && usable(*i as u32))
        .map(|(_, b)| (((b.x0 + b.x1) as f64 / 2.0 - seed_cx).abs(), ((b.y0 + b.y1) as f64 / 2.0 - seed_cy).abs()))
        .filter(|(dx, dy)| dx.hypot(*dy) < reach && dx.min(*dy) <= seed_h * 0.58)
        .min_by(|a, b| a.0.hypot(a.1).total_cmp(&b.0.hypot(b.1)))
        .is_some_and(|(dx, dy)| dy > dx);

    let mut keep = vec![false; blobs.len()];
    keep[seed_id as usize] = true;
    for (i, b) in blobs.iter().enumerate().skip(1) {
        if i as u32 == seed_id || b.count < 6 || !usable(i as u32) {
            continue;
        }
        let bh = (b.y1 - b.y0).max(1) as f64;
        // Cùng cỡ chữ (chữ nhỏ trong cùng bong bóng lệch chút vẫn nhận).
        if bh < seed_h * 0.3 || bh > seed_h * 3.2 {
            continue;
        }
        let dx = (b.x0 + b.x1) as f64 / 2.0 - seed_cx;
        let dy = (b.y0 + b.y1) as f64 / 2.0 - seed_cy;
        let (along, across) = if vertical { (dy, dx) } else { (dx, dy) };
        if across.abs() <= (seed_h * 0.7).max(5.0) && along.abs() <= reach {
            keep[i] = true;
        }
    }

    let mut mask = vec![0u8; n];
    let (mut mx0, mut my0, mut mx1, mut my1) = (u32::MAX, u32::MAX, 0u32, 0u32);
    for i in 0..n {
        if keep[label[i] as usize] {
            mask[i] = 255;
            let x = i as u32 % ww;
            let y = i as u32 / ww;
            mx0 = mx0.min(x);
            my0 = my0.min(y);
            mx1 = mx1.max(x + 1);
            my1 = my1.max(y + 1);
        }
    }
    Some((distance, mask, [mx0, my0, mx1, my1]))
}

/// Mask PNG cắt theo bbox để phần tô theo nét tải nhanh trên trang dài.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartMask {
    pub path: String,
    /// Vùng chữ quét được: `[x, y, w, h]` theo px của trang.
    pub bbox: [u32; 4],
    pub pixels: u64,
    pub stamp: u64,
    pub ms: u128,
}

fn smart_path(page_id: &str) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let key = Sha256::digest(page_id.as_bytes());
    Ok(crate::db::data_dir()?.join("smart").join(format!("{key:x}.png")))
}

/// Quét cụm chữ quanh điểm bấm và trả về ảnh mask đỏ để UI hiện lên.
#[tauri::command]
pub async fn smart_mask(
    db: tauri::State<'_, crate::import::Db>,
    page_id: String,
    x: f64,
    y: f64,
    reach: f64,
) -> Result<SmartMask, String> {
    let src: String = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT path FROM pages WHERE id = ?1",
            rusqlite::params![page_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Không tìm thấy trang: {e}"))?
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<SmartMask, String> {
        let started = std::time::Instant::now();
        let path = PathBuf::from(&src);
        let clean = page_clean_path(&page_id)?;
        let base = if clean.exists() { clean } else { path };
        let page = load_base(&base)?;
        let (w, h) = (page.width(), page.height());

        let reach = reach.clamp(48.0, 420.0);
        let wx0 = (x - reach).max(0.0) as u32;
        let wy0 = (y - reach).max(0.0) as u32;
        let wx1 = ((x + reach) as u32 + 1).min(w);
        let wy1 = ((y + reach) as u32 + 1).min(h);
        if wx1 <= wx0 + 2 || wy1 <= wy0 + 2 {
            return Err("Điểm bấm nằm ngoài trang.".into());
        }
        let (ww, wh) = (wx1 - wx0, wy1 - wy0);

        let mut gray = vec![0u8; (ww * wh) as usize];
        for yy in 0..wh {
            for xx in 0..ww {
                let p = page.get_pixel(wx0 + xx, wy0 + yy).0;
                let l = 0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32;
                gray[(yy * ww + xx) as usize] = l.clamp(0.0, 255.0) as u8;
            }
        }

        let cx = ((x as u32).saturating_sub(wx0)).min(ww - 1);
        let cy = ((y as u32).saturating_sub(wy0)).min(wh - 1);
        let (local, bbox_local) = scan_text(&gray, ww, wh, cx, cy)?;

        let [left, top, right, bottom] = bbox_local;
        let mut out = RgbaImage::new(right - left, bottom - top);
        let mut pixels = 0u64;
        for yy in top..bottom {
            for xx in left..right {
                if local[(yy * ww + xx) as usize] > 0 {
                    out.put_pixel(xx - left, yy - top, image::Rgba([53, 224, 212, 207]));
                    pixels += 1;
                }
            }
        }
        if pixels == 0 {
            return Err("Không quét được vùng chữ nào.".into());
        }

        let dest = smart_path(&page_id)?;
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Không tạo được thư mục mask: {e}"))?;
        }
        save_png_fast(&out, &dest)?;

        Ok(SmartMask {
            path: dest.to_string_lossy().to_string(),
            bbox: [
                wx0 + bbox_local[0],
                wy0 + bbox_local[1],
                bbox_local[2] - bbox_local[0],
                bbox_local[3] - bbox_local[1],
            ],
            pixels,
            stamp: stamp_of(&dest),
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn smart_read(page_id: String, stamp: u64, language: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = smart_path(&page_id)?;
        if stamp_of(&path) != stamp {
            return Err("Vùng chọn đã thay đổi.".into());
        }
        let mask = image::open(&path).map_err(|e| e.to_string())?.into_rgba8();
        if stamp_of(&path) != stamp {
            return Err("Vùng chọn đã thay đổi.".into());
        }
        let pad = 4;
        let crop = image::RgbImage::from_fn(mask.width() + pad * 2, mask.height() + pad * 2, |x, y| {
            let inside = x >= pad && y >= pad && x < mask.width() + pad && y < mask.height() + pad;
            if inside && mask.get_pixel(x - pad, y - pad)[3] > 0 {
                image::Rgb([0, 0, 0])
            } else {
                image::Rgb([255, 255, 255])
            }
        });
        crate::ocr_native::recognize_crop(&crop, &language)
    }).await.map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Lệnh cho UI
// ---------------------------------------------------------------------------

/// Xoá chữ của một trang: dựng mask từ khối + nét cọ, chạy LaMa, ghi PNG.
/// Vá nền theo đúng các khối chữ đã cho — dùng chung cho lệnh `page_erase`
/// và cho pipeline dịch (dịch xong thì vá chữ gốc rồi chèn bản dịch).
///
/// `base` chọn ảnh gốc nào để vá lên; `None` = tự chọn (đã có `_clean.png` thì
/// nối tiếp, chưa có thì bắt đầu từ ảnh gốc). Trả về đường dẫn ảnh đã vá.
fn clean_flat_bubbles(page: &mut RgbaImage, mask: &mut GrayImage, blocks: &[crate::db::BlockRow]) {
    for block in blocks {
        let Some([x, y, w, h]) = serde_json::from_str::<serde_json::Value>(&block.style).ok()
            .filter(|style| style.get("bubbleBox").is_some_and(|v| !v.is_null()))
            .and_then(|style| serde_json::from_value::<[f64; 4]>(style.get("sourceBox")?.clone()).ok())
        else { continue };
        let left = (x as u32).saturating_sub(2);
        let top = (y as u32).saturating_sub(2);
        let right = ((x + w).ceil() as u32).saturating_add(2).min(page.width());
        let bottom = ((y + h).ceil() as u32).saturating_add(2).min(page.height());
        let mut lit = Vec::new();
        let mut total = 0;
        for py in top..bottom {
            for px in left..right {
                if px != left && px + 1 != right && py != top && py + 1 != bottom { continue; }
                let pixel = page.get_pixel(px, py).0;
                total += 1;
                if pixel[0..3].iter().all(|&value| value >= 242) { lit.push(pixel[0]); }
            }
        }
        if total == 0 || lit.len() * 100 < total * 81 { continue; }
        let middle = lit.len() / 2;
        let (_, &mut shade, _) = lit.select_nth_unstable(middle);
        for py in top.saturating_sub(3)..bottom.saturating_add(3).min(page.height()) {
            for px in left.saturating_sub(3)..right.saturating_add(3).min(page.width()) {
                if mask.get_pixel(px, py)[0] == 0 { continue; }
                page.put_pixel(px, py, image::Rgba([shade, shade, shade, 255]));
                mask.put_pixel(px, py, Luma([0]));
            }
        }
    }
}

pub(crate) fn erase_blocks_on_page(
    src: &Path,
    page_id: &str,
    blocks: &[crate::db::BlockRow],
    base: Option<&str>,
) -> Result<EraseResult, String> {
    let _edit = IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
    let started = std::time::Instant::now();
    if !src.exists() {
        return Err(format!("Tệp trang không còn ở đĩa: {}", src.display()));
    }
    let clean = page_clean_path(page_id)?;

    let base_path = match base {
        Some("src") => src.to_path_buf(),
        Some("clean") => clean.clone(),
        _ => {
            if clean.exists() {
                clean.clone()
            } else {
                src.to_path_buf()
            }
        }
    };
    let mut page = load_base(&base_path)?;
    let (w, h) = (page.width(), page.height());

    let mut mask = GrayImage::new(w, h);
    build_block_mask(&page, &mut mask, blocks);

    let erased_px = mask.pixels().filter(|p| p.0[0] > 0).count() as u64;
    if erased_px == 0 {
        return Ok(EraseResult {
            path: base_path.to_string_lossy().into_owned(),
            width: w,
            height: h,
            erased_px: 0,
            blocks: blocks.len(),
            region: [0; 4],
            stamp: stamp_of(&base_path),
            undo: 0,
            ms: started.elapsed().as_millis(),
        });
    }

    let bounds = mask_bounds(&mask).ok_or("Mask rỗng")?;
    let region = expand(bounds, w, h, CONTEXT);
    clean_flat_bubbles(&mut page, &mut mask, blocks);
    erase_mask_in_bands(&mut page, &mask)?;

    let undo = push_history_from(&base_path, &clean);
    save_png_fast(&page, &clean)?;
    store_base(&clean, &page);

    Ok(EraseResult {
        path: clean.to_string_lossy().to_string(),
        width: w,
        height: h,
        erased_px,
        blocks: blocks.len(),
        region: region.as_array(),
        stamp: stamp_of(&clean),
        undo: undo as u32,
        ms: started.elapsed().as_millis(),
    })
}

#[tauri::command]
pub async fn page_erase(
    db: tauri::State<'_, crate::import::Db>,
    req: EraseRequest,
) -> Result<EraseResult, String> {
    let (src, blocks) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let src: String = conn
            .query_row(
                "SELECT path FROM pages WHERE id = ?1",
                rusqlite::params![req.page_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Không tìm thấy trang: {e}"))?;
        let all = crate::db::list_blocks(&conn, &req.page_id)?;
        let keep: Vec<crate::db::BlockRow> = if req.block_ids.is_empty() {
            all
        } else {
            all.into_iter()
                .filter(|b| req.block_ids.contains(&b.id))
                .collect()
        };
        (src, keep)
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<EraseResult, String> {
        let _edit = IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
        let started = std::time::Instant::now();
        let path = PathBuf::from(&src);
        if !path.exists() {
            return Err(format!("Tệp trang không còn ở đĩa: {src}"));
        }
        let clean = page_clean_path(&req.page_id)?;

        // Nối tiếp kết quả cũ để nhiều nét cọ chồng lên nhau vẫn đúng.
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
        let mut page = load_base(&base)?;
        let (w, h) = (page.width(), page.height());

        let mut mask = GrayImage::new(w, h);
        if req.use_blocks {
            // Ôm sát nét chữ, không tô đầy hình chữ nhật — tránh xoá nhầm cả
            // vùng ảnh lớn quanh một khối chữ tiêu đề.
            build_block_mask(&page, &mut mask, &blocks);
        }
        for s in &req.shapes {
            fill_shape(&mut mask, s);
        }
        for s in &req.strokes {
            draw_stroke(&mut mask, s);
        }
        // Mask của bút thông minh (PNG đỏ bán trong suốt): alpha > 0 là vùng vá.
        if let Some(file) = &req.mask_file {
            let m = image::open(file)
                .map_err(|e| format!("Không đọc được mask: {e}"))?
                .to_rgba8();
            let [left, top] = req.mask_origin.unwrap_or([0, 0]);
            if left.saturating_add(m.width()) > w || top.saturating_add(m.height()) > h ||
                (req.mask_origin.is_none() && m.dimensions() != (w, h)) {
                return Err("Kích thước mask không khớp với trang hiện tại.".into());
            }
            for (x, y, p) in m.enumerate_pixels() {
                if p.0[3] > 0 {
                    mask.put_pixel(left + x, top + y, Luma([255]));
                }
            }
        }

        let erased_px = mask.pixels().filter(|p| p.0[0] > 0).count() as u64;
        if erased_px == 0 {
            return Err("Chưa chọn vùng nào để xoá.".into());
        }

        let bounds = mask_bounds(&mask).ok_or("Mask rỗng")?;
        let region = expand(bounds, w, h, CONTEXT);
        if req.fill_white {
            for (x, y, pixel) in mask.enumerate_pixels() {
                if pixel[0] != 0 {
                    page.put_pixel(x, y, image::Rgba([255, 255, 255, 255]));
                }
            }
        } else {
            if req.use_blocks && req.shapes.is_empty() && req.strokes.is_empty() && req.mask_file.is_none() {
                clean_flat_bubbles(&mut page, &mut mask, &blocks);
            }
            if let Some(remaining) = mask_bounds(&mask) {
                inpaint_region(&mut page, &mask, expand(remaining, w, h, CONTEXT))?;
            }
        }

        // Chụp bản trước khi vá vào lịch sử (nhiều mức) để Ctrl+Z lùi được.
        let undo = push_history_from(&base, &clean);
        save_png_fast(&page, &clean)?;
        store_base(&clean, &page);

        Ok(EraseResult {
            path: clean.to_string_lossy().to_string(),
            width: w,
            height: h,
            erased_px,
            blocks: blocks.len(),
            region: region.as_array(),
            stamp: stamp_of(&clean),
            undo: undo as u32,
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Xoá kết quả vá của một trang (trả về ảnh gốc).
#[tauri::command]
pub async fn page_reset(db: tauri::State<'_, crate::import::Db>, page_id: String) -> Result<bool, String> {
    verify_page(&db, &page_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _edit = IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
        let clean = page_clean_path(&page_id)?;
        let existed = clean.exists();
        if existed {
            std::fs::remove_file(&clean).map_err(|e| format!("Không xoá được: {e}"))?;
        }
        let _ = std::fs::remove_file(clean.with_file_name("clean.bak.png"));
        let _ = std::fs::remove_file(clean.with_file_name("done.png"));
        clear_history(&clean);
        forget_base(&clean);
        Ok(existed)
    }).await.map_err(|e| e.to_string())?
}

/// Hoàn tác một bước (vá, tô, vẽ…). Trả về số mức còn lại; `-1` = không có gì để lùi.
#[tauri::command]
pub async fn page_undo(db: tauri::State<'_, crate::import::Db>, page_id: String) -> Result<i32, String> {
    verify_page(&db, &page_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _edit = IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
        let clean = page_clean_path(&page_id)?;
        let remaining = match pop_history(&clean) {
            Some(n) => n,
            None => {
                // An image left by an older version can have no history.
                if !clean.exists() {
                    return Ok(-1);
                }
                std::fs::remove_file(&clean).map_err(|e| format!("Không hoàn tác được: {e}"))?;
                0
            }
        };
        forget_base(&clean);
        let _ = std::fs::remove_file(clean.with_file_name("done.png"));
        Ok(remaining as i32)
    }).await.map_err(|e| e.to_string())?
}

fn verify_page(db: &crate::import::Db, page_id: &str) -> Result<(), String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    conn.query_row("SELECT 1 FROM pages WHERE id = ?1", [page_id], |_| Ok(()))
        .map_err(|e| format!("Không tìm thấy trang: {e}"))
}

/// Tô màu lên trang (cọ vẽ) — dùng đúng nét cọ của cọ xoá, không chạy AI.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaintRequest {
    pub page_id: String,
    pub strokes: Vec<Stroke>,
    /// `#rrggbb`
    pub color: String,
    #[serde(default = "full_brush")]
    pub hardness: f64,
    #[serde(default = "full_brush")]
    pub opacity: f64,
    #[serde(default)]
    pub clone_offset: Option<[i32; 2]>,
    #[serde(default)]
    pub base: Option<String>,
}

fn full_brush() -> f64 {
    100.0
}

#[tauri::command]
pub async fn page_paint(
    db: tauri::State<'_, crate::import::Db>,
    req: PaintRequest,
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

    tauri::async_runtime::spawn_blocking(move || run_paint(std::path::Path::new(&src), &req))
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) fn run_paint(path: &Path, req: &PaintRequest) -> Result<EraseResult, String> {
    use image::Pixel;
    let _edit = IMAGE_EDIT.lock().map_err(|e| e.to_string())?;
    let started = std::time::Instant::now();
    if !path.exists() {
        return Err(format!("Tệp trang không còn ở đĩa: {}", path.display()));
    }
    let clean = page_clean_path(&req.page_id)?;
    let base = match req.base.as_deref() {
        Some("src") => path.to_path_buf(),
        Some("clean") => clean.clone(),
        _ => {
            if clean.exists() {
                clean.clone()
            } else {
                path.to_path_buf()
            }
        }
    };
    let mut page = load_base(&base)?;
    let (w, h) = (page.width(), page.height());

    let mut mask = GrayImage::new(w, h);
    for s in &req.strokes {
        draw_brush_mask(&mut mask, s, req.hardness.clamp(0.0, 100.0) / 100.0);
    }
    let painted = mask.pixels().filter(|p| p.0[0] > 0).count() as u64;
    if painted == 0 {
        return Err("Chưa có nét nào để tô.".into());
    }

    let rgb = crate::render::hex_rgb(&req.color).ok_or("Màu cọ không hợp lệ.")?;
    let source = req.clone_offset.map(|offset| (page.clone(), offset));
    let opacity = req.opacity.clamp(0.0, 100.0) / 100.0;
    for (x, y, p) in mask.enumerate_pixels() {
        if p.0[0] > 0 {
            let mut ink = image::Rgba([rgb[0], rgb[1], rgb[2], 255]);
            if let Some((sample, [dx, dy])) = &source {
                let sx = i64::from(x) + i64::from(*dx);
                let sy = i64::from(y) + i64::from(*dy);
                if sx < 0 || sy < 0 || sx >= i64::from(w) || sy >= i64::from(h) {
                    continue;
                }
                ink = *sample.get_pixel(sx as u32, sy as u32);
            }
            ink.0[3] = (f64::from(ink.0[3]) * f64::from(p.0[0]) / 255.0 * opacity).round() as u8;
            page.get_pixel_mut(x, y).blend(&ink);
        }
    }

    let undo = push_history_from(&base, &clean);
    save_png_fast(&page, &clean)?;
    store_base(&clean, &page);

    Ok(EraseResult {
        path: clean.to_string_lossy().to_string(),
        width: w,
        height: h,
        erased_px: painted,
        blocks: 0,
        region: [0, 0, w, h],
        stamp: stamp_of(&clean),
        undo: undo as u32,
        ms: started.elapsed().as_millis(),
    })
}

/// Đọc màu một điểm trên trang (hút màu) — trả `#rrggbb`.
#[tauri::command]
pub async fn page_pick(
    db: tauri::State<'_, crate::import::Db>,
    page_id: String,
    x: f64,
    y: f64,
) -> Result<String, String> {
    let src: String = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT path FROM pages WHERE id = ?1",
            rusqlite::params![page_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Không tìm thấy trang: {e}"))?
    };
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let path = PathBuf::from(&src);
        let clean = page_clean_path(&page_id)?;
        let base = if clean.exists() { clean } else { path };
        let page = load_base(&base)?;
        let px = (x.max(0.0) as u32).min(page.width().saturating_sub(1));
        let py = (y.max(0.0) as u32).min(page.height().saturating_sub(1));
        let p = page.get_pixel(px, py).0;
        Ok(format!("#{:02x}{:02x}{:02x}", p[0], p[1], p[2]))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Nạp sẵn model vào RAM để nét cọ đầu tiên không phải chờ 197 MB.
#[tauri::command]
pub async fn inpaint_warm() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<bool, String> {
        with_session(|_| Ok(true))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Trạng thái sẵn sàng của LaMa (UI hỏi trước khi hiện nút Xoá).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InpaintStatus {
    pub ready: bool,
    pub runtime: bool,
    pub model: bool,
    /// Model đã nằm trong RAM (nét cọ đầu tiên sẽ nhanh).
    pub loaded: bool,
    pub message: String,
}

#[tauri::command]
pub fn inpaint_status() -> InpaintStatus {
    let runtime = fetch::ort_ready();
    let model = model_path().is_ok() || fetch::dir_for("inpaint-big").is_ok_and(|dir| dir.join("inpainter.onnx").is_file());
    // `try_lock`: nếu đang có nét cọ chạy thì **không** chặn lệnh này (nó là lệnh
    // đồng bộ, chặn ở đây là chặn luồng giao diện tới khi LaMa xong).
    let loaded = session_slot()
        .try_lock()
        .map(|g| g.is_some())
        .unwrap_or(true);
    let message = match (runtime, model) {
        (false, _) => "Chưa có ONNX Runtime — tải trong mục Model.".to_string(),
        (true, false) => "Chưa có model LaMa — tải trong mục Model.".to_string(),
        (true, true) if loaded => "LaMa đã nạp và sẵn sàng.".to_string(),
        (true, true) => "Đã có tệp LaMa. Model sẽ nạp khi dùng.".to_string(),
    };
    InpaintStatus {
        ready: runtime && model,
        runtime,
        model,
        loaded,
        message,
    }
}
