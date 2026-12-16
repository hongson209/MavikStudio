//! Ảnh thu nhỏ cho dải trang.
//!
//! Dải trang cuộn qua lại liên tục, nếu mỗi ô 54px đều trỏ vào tệp PNG gốc
//! 1500×2200 (2–4 MB) thì WebView phải giải mã cả chục MB cho một lần cuộn —
//! đó là nguồn giật lớn nhất khi đọc truyện. Ở đây sinh một JPEG 200px, nhớ lại
//! trên đĩa, và chỉ sinh khi thiếu.

use std::path::{Path, PathBuf};

use image::imageops::FilterType;
use image::ImageEncoder;

/// Chiều rộng ảnh thu nhỏ. Ô trong dải trang rộng 54px, màn hình 2x cần 108px —
/// 200px còn dư cho màn 3x và cho việc phóng to nhẹ.
const THUMB_W: u32 = 200;

pub fn thumbs_dir() -> Result<PathBuf, String> {
    Ok(crate::db::data_dir()?.join("thumbs"))
}

pub fn thumb_path(page_id: &str) -> Result<PathBuf, String> {
    Ok(thumbs_dir()?.join(format!("{page_id}.jpg")))
}

/// Sinh ảnh thu nhỏ nếu chưa có (hoặc ảnh gốc mới hơn). Trả về đường dẫn.
pub fn ensure(src: &Path, page_id: &str) -> Result<PathBuf, String> {
    let out = thumb_path(page_id)?;
    let fresh = match (std::fs::metadata(&out), std::fs::metadata(src)) {
        (Ok(t), Ok(s)) => match (t.modified().ok(), s.modified().ok()) {
            (Some(tm), Some(sm)) => tm >= sm,
            _ => true,
        },
        _ => false,
    };
    if fresh {
        return Ok(out);
    }

    let img = image::open(src).map_err(|e| format!("Không đọc được ảnh trang: {e}"))?;
    let (w, h) = (img.width().max(1), img.height().max(1));
    let tw = THUMB_W.min(w);
    let th = ((h as f64 * tw as f64 / w as f64).round() as u32).max(1);
    let small = img.resize_exact(tw, th, FilterType::Triangle).to_rgb8();

    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục ảnh nhỏ: {e}"))?;
    }
    let file = std::fs::File::create(&out).map_err(|e| format!("Không ghi được ảnh nhỏ: {e}"))?;
    let writer = std::io::BufWriter::new(file);
    image::codecs::jpeg::JpegEncoder::new_with_quality(writer, 82)
        .write_image(
            small.as_raw(),
            tw,
            th,
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("Không ghi được ảnh nhỏ: {e}"))?;

    Ok(out)
}

/// Sinh ảnh nhỏ cho cả một chương ở luồng nền — cuộn dải trang sau đó là tức thì.
pub fn warm(page_ids: Vec<(String, String)>) {
    if page_ids.is_empty() {
        return;
    }
    tauri::async_runtime::spawn_blocking(move || {
        for (id, src) in page_ids {
            let _ = ensure(Path::new(&src), &id);
        }
    });
}

/// Dung lượng thư mục ảnh nhỏ (byte) + số tệp.
fn usage() -> (u64, usize) {
    let Ok(dir) = thumbs_dir() else {
        return (0, 0);
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (0, 0);
    };
    let mut bytes = 0u64;
    let mut count = 0usize;
    for e in entries.flatten() {
        if let Ok(m) = e.metadata() {
            if m.is_file() {
                bytes += m.len();
                count += 1;
            }
        }
    }
    (bytes, count)
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    pub thumb_bytes: u64,
    pub thumb_files: usize,
    pub data_dir: String,
}

#[tauri::command]
pub fn cache_info() -> CacheInfo {
    let (thumb_bytes, thumb_files) = usage();
    CacheInfo {
        thumb_bytes,
        thumb_files,
        data_dir: crate::db::data_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
    }
}

/// Xoá ảnh nhỏ đã sinh. Lần mở chương sau sẽ sinh lại (rất nhanh).
///
/// Chạy ở luồng nền: xoá vài nghìn tệp trên Windows có thể mất cả giây, không
/// được để nó chặn luồng giao diện.
#[tauri::command]
pub async fn cache_clear() -> Result<CacheInfo, String> {
    tauri::async_runtime::spawn_blocking(|| -> Result<CacheInfo, String> {
        let dir = thumbs_dir()?;
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| format!("Không xoá được cache: {e}"))?;
        }
        Ok(cache_info())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn page_thumb(
    db: tauri::State<'_, crate::import::Db>,
    page_id: String,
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
    let id = page_id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        ensure(Path::new(&src), &id).map(|p| p.to_string_lossy().to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
