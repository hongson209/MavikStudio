//! Cắt / ghép trang.
//!
//! Hai thao tác thật sự ghi ảnh ra đĩa và cập nhật SQLite:
//!
//! * **Cắt** một trang thành N phần theo chiều dọc (trái/phải — trang đôi scan)
//!   hoặc chiều ngang (webtoon dài). Khối chữ được **chia theo tâm khối** và
//!   dịch toạ độ về phần chứa nó, nên không mất bản dịch đã làm.
//! * **Ghép** nhiều trang thành một (cạnh nhau hoặc chồng dọc), khối chữ dời
//!   theo đúng độ lệch của trang gốc.
//!
//! Ảnh gốc **không bị xoá** — chỉ tệp mới được ghi thêm, dòng DB đổi sang tệp
//! mới. Người dùng vẫn còn bản gốc trong thư mục truyện.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::db::{self, BlockInput};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageOpResult {
    pub chapter_id: String,
    pub page_count: usize,
    /// Đường dẫn các tệp mới tạo.
    pub created: Vec<String>,
    /// Số khối chữ được giữ lại (đã dời toạ độ).
    pub blocks: usize,
    pub message: String,
    pub ms: u128,
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Ảnh nền để cắt/ghép: ưu tiên bản đã vá chữ (giữ nguyên công sức đã làm).
fn work_source(src: &Path, page_id: &str) -> Result<PathBuf, String> {
    let clean = crate::inpaint::page_clean_path(page_id)?;
    Ok(if clean.exists() { clean } else { src.to_path_buf() })
}

fn generated_path(operation: &str) -> Result<PathBuf, String> {
    let dir = crate::inpaint::work_dir()?.join("generated");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(format!("{operation}-{}.png", uuid::Uuid::new_v4())))
}

struct PageMeta {
    id: String,
    chapter_id: String,
    position: i64,
    path: String,
}

fn load_meta(conn: &rusqlite::Connection, page_id: &str) -> Result<PageMeta, String> {
    conn.query_row(
        "SELECT id, chapter_id, position, path FROM pages WHERE id = ?1",
        rusqlite::params![page_id],
        |r| {
            Ok(PageMeta {
                id: r.get(0)?,
                chapter_id: r.get(1)?,
                position: r.get(2)?,
                path: r.get(3)?,
            })
        },
    )
    .map_err(|e| format!("Không tìm thấy trang: {e}"))
}

fn refresh_page_count(conn: &rusqlite::Connection, chapter_id: &str) -> Result<usize, String> {
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pages WHERE chapter_id = ?1",
            rusqlite::params![chapter_id],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE chapters SET page_count = ?2, updated_at = ?3 WHERE id = ?1",
        rusqlite::params![chapter_id, n, now()],
    )
    .map_err(|e| e.to_string())?;
    Ok(n as usize)
}

fn drop_thumb(page_id: &str) {
    if let Ok(p) = crate::thumb::thumb_path(page_id) {
        let _ = std::fs::remove_file(p);
    }
}

fn shifted_style(style: &str, dx: f64, dy: f64) -> String {
    let Ok(mut formatted) = serde_json::from_str::<serde_json::Value>(style) else {
        return style.to_owned();
    };
    for key in ["sourceBox", "bubbleBox"] {
        if let Some(bounds) = formatted.get_mut(key).and_then(serde_json::Value::as_array_mut) {
            if bounds.len() == 4 {
                if let (Some(x), Some(y)) = (bounds[0].as_f64(), bounds[1].as_f64()) {
                    bounds[0] = (x + dx).into();
                    bounds[1] = (y + dy).into();
                }
            }
        }
    }
    formatted.to_string()
}

// ---------------------------------------------------------------------------
// Ghi DB (tách riêng để self-test chạy được trên SQLite thật)
// ---------------------------------------------------------------------------

fn insert_block(tx: &rusqlite::Transaction, page_id: &str, b: &BlockInput) -> Result<(), String> {
    tx.execute(
        "INSERT INTO text_blocks
           (id, page_id, x, y, w, h, source_text, target_text, font, style, angle, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        rusqlite::params![
            uuid::Uuid::new_v4().to_string(),
            page_id,
            b.x,
            b.y,
            b.w,
            b.h,
            b.source_text,
            b.target_text,
            b.font,
            b.style,
            b.angle,
            b.kind
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Thay một trang bằng N phần: dời các trang phía sau rồi chèn các phần mới.
/// Trả về id các trang mới (đúng thứ tự).
pub(crate) fn commit_split(
    conn: &rusqlite::Connection,
    chapter_id: &str,
    position: i64,
    old_page_id: &str,
    parts: usize,
    created: &[String],
    per_part_blocks: &[Vec<BlockInput>],
) -> Result<Vec<String>, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "UPDATE pages SET position = position + ?2 WHERE chapter_id = ?1 AND position > ?3",
        rusqlite::params![chapter_id, (parts - 1) as i64, position],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM text_blocks WHERE page_id = ?1",
        rusqlite::params![old_page_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM pages WHERE id = ?1", rusqlite::params![old_page_id])
        .map_err(|e| e.to_string())?;

    let mut ids = Vec::with_capacity(created.len());
    for (i, path) in created.iter().enumerate() {
        let id = uuid::Uuid::new_v4().to_string();
        let dims = image::image_dimensions(path).unwrap_or((0, 0));
        tx.execute(
            "INSERT INTO pages (id, chapter_id, position, path, width, height, ocr_done)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)",
            rusqlite::params![
                id,
                chapter_id,
                position + i as i64,
                path,
                dims.0 as i64,
                dims.1 as i64
            ],
        )
        .map_err(|e| e.to_string())?;
        for blk in per_part_blocks.get(i).map(|v| v.as_slice()).unwrap_or(&[]) {
            insert_block(&tx, &id, blk)?;
        }
        let n = per_part_blocks.get(i).map(|v| v.len()).unwrap_or(0) as i64;
        tx.execute(
            "UPDATE pages SET ocr_done = 1 WHERE id = ?1 AND ?2 > 0",
            rusqlite::params![id, n],
        )
        .ok();
        ids.push(id);
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(ids)
}

/// Ghép nhiều trang thành một: xoá các trang gốc, chèn trang ghép, dời khối chữ
/// theo `(dx, dy)` của trang chứa nó. Trả về số khối đã giữ.
#[allow(clippy::too_many_arguments)]
pub(crate) fn commit_merge(
    conn: &rusqlite::Connection,
    chapter_id: &str,
    position: i64,
    old_ids: &[String],
    new_id: &str,
    new_path: &str,
    width: u32,
    height: u32,
    moved: &[(f64, f64, db::BlockRow)],
) -> Result<usize, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    // Ghép k trang thành 1: các trang phía sau dồn lên (k-1) bậc, không phải +1.
    let mut max_pos = position;
    for id in old_ids {
        let p: i64 = tx
            .query_row(
                "SELECT position FROM pages WHERE id = ?1",
                rusqlite::params![id],
                |r| r.get(0),
            )
            .unwrap_or(position);
        max_pos = max_pos.max(p);
    }
    let shift = old_ids.len() as i64 - 1;
    if shift > 0 {
        tx.execute(
            "UPDATE pages SET position = position - ?2 WHERE chapter_id = ?1 AND position > ?3",
            rusqlite::params![chapter_id, shift, max_pos],
        )
        .map_err(|e| e.to_string())?;
    }
    for id in old_ids {
        tx.execute("DELETE FROM text_blocks WHERE page_id = ?1", rusqlite::params![id])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM pages WHERE id = ?1", rusqlite::params![id])
            .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "INSERT INTO pages (id, chapter_id, position, path, width, height, ocr_done)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)",
        rusqlite::params![new_id, chapter_id, position, new_path, width as i64, height as i64],
    )
    .map_err(|e| e.to_string())?;
    let mut count = 0usize;
    for (dx, dy, b) in moved {
        let shifted = BlockInput {
            id: None,
            x: b.x + dx,
            y: b.y + dy,
            w: b.w,
            h: b.h,
            source_text: b.source_text.clone(),
            target_text: b.target_text.clone(),
            font: b.font.clone(),
            style: shifted_style(&b.style, *dx, *dy),
            angle: b.angle,
            kind: b.kind.clone(),
        };
        insert_block(&tx, new_id, &shifted)?;
        count += 1;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(count)
}

// ---------------------------------------------------------------------------
// Toán ảnh thuần (không đụng DB) — self-test kiểm trực tiếp phần này
// ---------------------------------------------------------------------------

/// Một phần sau khi cắt: ảnh + vị trí bắt đầu trên trục cắt (px).
pub struct SplitPiece {
    pub image: image::RgbaImage,
    pub offset: u32,
}

/// Cắt ảnh thành `parts` phần bằng nhau theo trục `v` (dọc) hoặc `h` (ngang).
pub fn split_image(
    img: &image::RgbaImage,
    axis: &str,
    parts: u32,
) -> Result<Vec<SplitPiece>, String> {
    let parts = parts.clamp(2, 8);
    let (w, h) = (img.width(), img.height());
    let len = if axis == "v" { w } else { h };
    if (len as usize) < parts as usize * 8 {
        return Err(format!("Trang quá nhỏ để cắt {parts} phần ({len} px)."));
    }
    let mut out = Vec::with_capacity(parts as usize);
    for i in 0..parts {
        let a = (len as u64 * i as u64 / parts as u64) as u32;
        let b = (len as u64 * (i + 1) as u64 / parts as u64) as u32;
        let (cw, ch) = if axis == "v" { (b - a, h) } else { (w, b - a) };
        let (ox, oy) = if axis == "v" { (a, 0) } else { (0, a) };
        out.push(SplitPiece {
            image: image::imageops::crop_imm(img, ox, oy, cw, ch).to_image(),
            offset: a,
        });
    }
    Ok(out)
}

/// Ghép các ảnh cạnh nhau (`h`) hoặc chồng dọc (`v`), trả về ảnh + độ lệch từng
/// ảnh trên khung mới (dùng để dời khối chữ theo).
pub fn merge_images(
    imgs: &[image::RgbaImage],
    axis: &str,
    gap: u32,
) -> (image::RgbaImage, Vec<(i64, i64)>) {
    let n = imgs.len() as u32;
    let (cw, ch) = if axis == "h" {
        (
            imgs.iter().map(|i| i.width()).sum::<u32>() + gap * n.saturating_sub(1),
            imgs.iter().map(|i| i.height()).max().unwrap_or(0),
        )
    } else {
        (
            imgs.iter().map(|i| i.width()).max().unwrap_or(0),
            imgs.iter().map(|i| i.height()).sum::<u32>() + gap * n.saturating_sub(1),
        )
    };
    let mut canvas =
        image::RgbaImage::from_pixel(cw, ch, image::Rgba([255, 255, 255, 255]));
    let mut offsets = Vec::with_capacity(imgs.len());
    let (mut ox, mut oy) = (0i64, 0i64);
    for img in imgs {
        image::imageops::overlay(&mut canvas, img, ox, oy);
        offsets.push((ox, oy));
        if axis == "h" {
            ox += img.width() as i64 + gap as i64;
        } else {
            oy += img.height() as i64 + gap as i64;
        }
    }
    (canvas, offsets)
}

// ---------------------------------------------------------------------------
// Cắt trang
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitRequest {
    pub page_id: String,
    /// `"v"` = cắt dọc thành trái/phải; `"h"` = cắt ngang thành trên/dưới.
    pub axis: String,
    /// Số phần (2–8).
    pub parts: u32,
}

#[tauri::command]
pub async fn page_split(
    app: tauri::AppHandle,
    req: SplitRequest,
) -> Result<PageOpResult, String> {
    let parts = req.parts.clamp(2, 8) as usize;
    let axis = if req.axis == "h" { "h" } else { "v" };
    let meta = {
        let handle = crate::translate::db_handle(&app).ok_or("Không mở được cơ sở dữ liệu")?;
        let conn = handle.lock().map_err(|e| e.to_string())?;
        load_meta(&conn, &req.page_id)?
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<PageOpResult, String> {
        let started = std::time::Instant::now();
        let src = PathBuf::from(&meta.path);
        if !src.exists() {
            return Err(format!("Tệp trang không còn ở đĩa: {}", meta.path));
        }
        let img = image::open(work_source(&src, &meta.id)?)
            .map_err(|e| format!("Không đọc được ảnh trang: {e}"))?
            .to_rgba8();

        let pieces = split_image(&img, axis, parts as u32)?;

        let dbh = || -> Result<&'static std::sync::Mutex<rusqlite::Connection>, String> {
            crate::translate::db_handle(&app).ok_or_else(|| "Không mở được cơ sở dữ liệu".to_string())
        };
        let conn_blocks: Vec<db::BlockRow> = {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            db::list_blocks(&conn, &meta.id)?
        };

        let mut created: Vec<String> = Vec::new();
        let mut per_part_blocks: Vec<Vec<BlockInput>> = vec![Vec::new(); parts];
        for b in &conn_blocks {
            let cx = b.x + b.w / 2.0;
            let cy = b.y + b.h / 2.0;
            let probe = if axis == "v" { cx } else { cy };
            let idx = pieces
                .iter()
                .position(|p| {
                    let end = if axis == "v" {
                        (p.offset + p.image.width()) as f64
                    } else {
                        (p.offset + p.image.height()) as f64
                    };
                    probe >= p.offset as f64 && probe < end
                })
                .unwrap_or(parts - 1);
            let a = pieces[idx].offset as f64;
            let (dx, dy) = if axis == "v" { (-a, 0.0) } else { (0.0, -a) };
            per_part_blocks[idx].push(BlockInput {
                id: None,
                x: b.x + dx,
                y: b.y + dy,
                w: b.w,
                h: b.h,
                source_text: b.source_text.clone(),
                target_text: b.target_text.clone(),
                font: b.font.clone(),
                style: shifted_style(&b.style, dx, dy),
                angle: b.angle,
                kind: b.kind.clone(),
            });
        }

        for (i, piece) in pieces.iter().enumerate() {
            let path = generated_path(&format!("cat{}", i + 1))?;
            piece
                .image
                .save(&path)
                .map_err(|e| format!("Không ghi được ảnh cắt: {e}"))?;
            created.push(path.to_string_lossy().to_string());
        }

        // Cập nhật DB: dời các trang phía sau rồi thay trang gốc bằng các phần.
        {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            commit_split(
                &conn,
                &meta.chapter_id,
                meta.position,
                &meta.id,
                parts,
                &created,
                &per_part_blocks,
            )?;
        }

        drop_thumb(&meta.id);
        let kept: usize = per_part_blocks.iter().map(|v| v.len()).sum();
        let page_count = {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            refresh_page_count(&conn, &meta.chapter_id)?
        };
        Ok(PageOpResult {
            chapter_id: meta.chapter_id,
            page_count,
            created,
            blocks: kept,
            message: format!("Đã cắt thành {parts} trang · giữ {kept} khối chữ"),
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Ghép trang
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeRequest {
    /// Thứ tự ghép = đúng thứ tự trong mảng.
    pub page_ids: Vec<String>,
    /// `"h"` = cạnh nhau (trái → phải); `"v"` = chồng dọc (trên → dưới).
    pub axis: String,
    /// Khoảng trắng giữa các trang (px).
    #[serde(default)]
    pub gap: u32,
}

#[tauri::command]
pub async fn page_merge(
    app: tauri::AppHandle,
    req: MergeRequest,
) -> Result<PageOpResult, String> {
    if req.page_ids.len() < 2 {
        return Err("Cần ít nhất 2 trang để ghép.".into());
    }
    let axis = if req.axis == "v" { "v" } else { "h" };
    let metas = {
        let handle = crate::translate::db_handle(&app).ok_or("Không mở được cơ sở dữ liệu")?;
        let conn = handle.lock().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for id in &req.page_ids {
            out.push(load_meta(&conn, id)?);
        }
        if out.iter().any(|m| m.chapter_id != out[0].chapter_id) {
            return Err("Chỉ ghép được các trang trong cùng một chương.".into());
        }
        out
    };
    let gap = req.gap.min(200);

    tauri::async_runtime::spawn_blocking(move || -> Result<PageOpResult, String> {
        let started = std::time::Instant::now();
        let chapter_id = metas[0].chapter_id.clone();
        let position = metas.iter().map(|m| m.position).min().unwrap_or(0);

        // Nạp ảnh + khối chữ theo đúng thứ tự ghép.
        let dbh = || -> Result<&'static std::sync::Mutex<rusqlite::Connection>, String> {
            crate::translate::db_handle(&app).ok_or_else(|| "Không mở được cơ sở dữ liệu".to_string())
        };
        let mut images: Vec<(image::RgbaImage, Vec<db::BlockRow>)> = Vec::new();
        {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            for m in &metas {
                let src = PathBuf::from(&m.path);
                if !src.exists() {
                    return Err(format!("Tệp trang không còn ở đĩa: {}", m.path));
                }
                let img = image::open(work_source(&src, &m.id)?)
                    .map_err(|e| format!("Không đọc được ảnh trang: {e}"))?
                    .to_rgba8();
                images.push((img, db::list_blocks(&conn, &m.id)?));
            }
        }

        let flat: Vec<image::RgbaImage> = images.iter().map(|(i, _)| i.clone()).collect();
        let (canvas, offsets) = merge_images(&flat, axis, gap);
        let (canvas_w, canvas_h) = (canvas.width(), canvas.height());

        let path = generated_path("ghep")?;
        canvas
            .save(&path)
            .map_err(|e| format!("Không ghi được ảnh ghép: {e}"))?;
        let created = vec![path.to_string_lossy().to_string()];

        let new_id = uuid::Uuid::new_v4().to_string();
        // Dời khối chữ theo độ lệch của từng trang gốc.
        let mut moved: Vec<(f64, f64, db::BlockRow)> = Vec::new();
        for (i, (_, blocks)) in images.iter().enumerate() {
            let (dx, dy) = offsets[i];
            for b in blocks {
                moved.push((dx as f64, dy as f64, b.clone()));
            }
        }
        let blocks_total = {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            commit_merge(
                &conn,
                &chapter_id,
                position,
                &metas.iter().map(|m| m.id.clone()).collect::<Vec<_>>(),
                &new_id,
                &path.to_string_lossy(),
                canvas_w,
                canvas_h,
                &moved,
            )?
        };

        for m in &metas {
            drop_thumb(&m.id);
        }
        let page_count = {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            refresh_page_count(&conn, &chapter_id)?
        };
        Ok(PageOpResult {
            chapter_id,
            page_count,
            created,
            blocks: blocks_total,
            message: format!(
                "Đã ghép {} trang thành một · giữ {blocks_total} khối chữ",
                metas.len()
            ),
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Xoá trang
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteRequest {
    pub page_id: String,
}

/// Xoá một trang khỏi chương (ví dụ trang logo rác khi nhập bằng URL):
/// dồn vị trí các trang phía sau lên để không còn "khoảng hổng", xoá khối chữ
/// của trang và toàn bộ bản sửa (clean/undo) trong thư mục làm việc. Tệp ảnh
/// gốc trên đĩa **không bị xoá** — giống cắt/ghép, người dùng vẫn còn bản gốc.
#[tauri::command]
pub async fn page_delete(
    app: tauri::AppHandle,
    req: DeleteRequest,
) -> Result<PageOpResult, String> {
    let meta = {
        let handle = crate::translate::db_handle(&app).ok_or("Không mở được cơ sở dữ liệu")?;
        let conn = handle.lock().map_err(|e| e.to_string())?;
        load_meta(&conn, &req.page_id)?
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<PageOpResult, String> {
        let started = std::time::Instant::now();
        let dbh = || -> Result<&'static std::sync::Mutex<rusqlite::Connection>, String> {
            crate::translate::db_handle(&app).ok_or_else(|| "Không mở được cơ sở dữ liệu".to_string())
        };
        let (blocks_removed, page_count) = {
            let conn = dbh()?.lock().map_err(|e| e.to_string())?;
            let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
            let removed = tx.execute(
                "DELETE FROM text_blocks WHERE page_id = ?1",
                rusqlite::params![meta.id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM pages WHERE id = ?1",
                rusqlite::params![meta.id],
            )
            .map_err(|e| e.to_string())?;
            // Dồn các trang phía sau lên một bậc — danh sách liền mạch lại.
            tx.execute(
                "UPDATE pages SET position = position - 1 WHERE chapter_id = ?1 AND position > ?2",
                rusqlite::params![meta.chapter_id, meta.position],
            )
            .map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
            let count = refresh_page_count(&conn, &meta.chapter_id)?;
            (removed, count)
        };

        drop_thumb(&meta.id);
        // Dọn bản sửa + lịch sử undo của trang đã xoá (best-effort).
        if let Ok(clean) = crate::inpaint::page_clean_path(&meta.id) {
            if let Some(dir) = clean.parent() {
                let _ = std::fs::remove_dir_all(dir);
            }
        }

        Ok(PageOpResult {
            chapter_id: meta.chapter_id,
            page_count,
            created: vec![],
            blocks: blocks_removed,
            message: format!(
                "Đã xoá trang · dồn {page_count} trang còn lại · bỏ {blocks_removed} khối chữ"
            ),
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
