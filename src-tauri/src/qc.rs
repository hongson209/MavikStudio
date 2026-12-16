//! Soát lỗi (QC) — quét toàn chương tìm chỗ bản dịch còn thiếu hoặc đáng ngờ,
//! và thay thế hàng loạt trên `target_text`.
//!
//! Chỉ báo những gì **kiểm được bằng dữ liệu**: thiếu bản dịch, bản dịch trùng
//! chữ gốc, lệch độ dài bất thường, trang không có khối chữ. Không đoán "câu
//! này dịch sai" — việc đó cần người đọc.

use serde::{Deserialize, Serialize};

use crate::db;
use crate::import::Db;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QcIssue {
    pub page_id: String,
    pub page_position: i64,
    pub page_path: String,
    pub block_id: String,
    /// `empty` | `same` | `long` | `short` | `no-blocks` | `no-source`
    pub kind: String,
    pub detail: String,
    pub source_text: String,
    pub target_text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QcReport {
    pub issues: Vec<QcIssue>,
    pub pages: usize,
    pub blocks: usize,
    pub translated: usize,
    pub empty_pages: usize,
    pub ms: u128,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QcReplaceRequest {
    pub chapter_id: String,
    pub find: String,
    pub replace: String,
    #[serde(default)]
    pub match_case: bool,
    /// Giới hạn trong một trang (rỗng = cả chương).
    #[serde(default)]
    pub page_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QcReplaceResult {
    pub replaced: usize,
    pub pages: usize,
    pub ms: u128,
}

fn char_len(s: &str) -> usize {
    s.chars().filter(|c| !c.is_whitespace()).count()
}

/// Chuẩn hoá để so "giống hệt" mà bỏ qua khoảng trắng và dấu câu ASCII.
fn norm(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && !c.is_ascii_punctuation())
        .collect::<String>()
        .to_lowercase()
}

/// Phân loại một khối: `Some((kind, detail))` nếu có vấn đề.
pub fn classify(src: &str, dst: &str) -> Option<(String, String)> {
    let src = src.trim();
    let dst = dst.trim();
    if dst.is_empty() {
        return Some((
            "empty".into(),
            if src.is_empty() {
                "Khối chữ không có cả chữ gốc lẫn bản dịch".into()
            } else {
                "Chưa có bản dịch".into()
            },
        ));
    }
    if src.is_empty() {
        return Some((
            "no-source".into(),
            "Có bản dịch nhưng thiếu chữ gốc — khó đối chiếu".into(),
        ));
    }
    if norm(src) == norm(dst) {
        return Some(("same".into(), "Bản dịch giống hệt chữ gốc".into()));
    }
    let (ls, ld) = (char_len(src), char_len(dst));
    // "Dài bất thường" so theo tỉ lệ + một khoảng dư tuyệt đối: câu gốc 2 chữ mà
    // bản dịch 40 chữ vẫn phải bắt, nhưng "Ối!" → "Chết rồi!" thì không.
    if ld as f64 > ls as f64 * 2.4 + 10.0 {
        return Some((
            "long".into(),
            format!(
                "Bản dịch dài gấp {:.1}× chữ gốc — dễ tràn bong bóng",
                ld as f64 / ls.max(1) as f64
            ),
        ));
    }
    if ls >= 10 && ld * 2 < ls {
        return Some((
            "short".into(),
            format!(
                "Bản dịch chỉ còn {:.0}% chữ gốc — có thể mất ý",
                ld as f64 / ls as f64 * 100.0
            ),
        ));
    }
    None
}

/// Thay thế chuỗi con, không phân biệt hoa/thường khi `match_case = false`.
/// Trả về `(chuỗi mới, số lần thay)`.
pub fn replace_in_text(
    text: &str,
    find: &str,
    replace: &str,
    match_case: bool,
) -> (String, usize) {
    if find.is_empty() || text.is_empty() {
        return (text.to_string(), 0);
    }
    if match_case {
        let n = text.matches(find).count();
        if n == 0 {
            return (text.to_string(), 0);
        }
        return (text.replace(find, replace), n);
    }
    // Không phân biệt hoa/thường: tìm trên bản lowercase (cùng độ dài byte với
    // tiếng Việt dựng sẵn) rồi cắt trên chuỗi gốc — giữ nguyên phần còn lại.
    let hay = text.to_lowercase();
    let needle = find.to_lowercase();
    if !hay.contains(&needle) {
        return (text.to_string(), 0);
    }
    let mut out = String::with_capacity(text.len());
    let mut from = 0usize;
    let mut count = 0usize;
    while let Some(pos) = hay[from..].find(&needle) {
        let at = from + pos;
        out.push_str(&text[from..at]);
        out.push_str(replace);
        count += 1;
        from = at + needle.len();
        if from >= hay.len() {
            break;
        }
    }
    out.push_str(&text[from..]);
    (out, count)
}

#[tauri::command]
pub async fn qc_scan(db: tauri::State<'_, Db>, chapter_id: String) -> Result<QcReport, String> {
    let started = std::time::Instant::now();
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let pages = db::list_pages(&conn, &chapter_id)?;
    let mut issues: Vec<QcIssue> = Vec::new();
    let mut blocks_total = 0usize;
    let mut translated = 0usize;
    let mut empty_pages = 0usize;

    for (i, p) in pages.iter().enumerate() {
        let blocks = db::list_blocks(&conn, &p.id)?;
        if blocks.is_empty() {
            empty_pages += 1;
            issues.push(QcIssue {
                page_id: p.id.clone(),
                page_position: i as i64 + 1,
                page_path: p.path.clone(),
                block_id: String::new(),
                kind: "no-blocks".into(),
                detail: "Trang chưa có khối chữ nào (chưa OCR?)".into(),
                source_text: String::new(),
                target_text: String::new(),
            });
            continue;
        }
        for b in &blocks {
            blocks_total += 1;
            if !b.target_text.trim().is_empty() {
                translated += 1;
            }
            if let Some((kind, detail)) = classify(&b.source_text, &b.target_text) {
                issues.push(QcIssue {
                    page_id: p.id.clone(),
                    page_position: i as i64 + 1,
                    page_path: p.path.clone(),
                    block_id: b.id.clone(),
                    kind,
                    detail,
                    source_text: b.source_text.trim().to_string(),
                    target_text: b.target_text.trim().to_string(),
                });
            }
        }
    }

    Ok(QcReport {
        issues,
        pages: pages.len(),
        blocks: blocks_total,
        translated,
        empty_pages,
        ms: started.elapsed().as_millis(),
    })
}

#[tauri::command]
pub async fn qc_replace(
    db: tauri::State<'_, Db>,
    req: QcReplaceRequest,
) -> Result<QcReplaceResult, String> {
    let started = std::time::Instant::now();
    if req.find.is_empty() {
        return Err("Chuỗi cần tìm đang rỗng.".into());
    }
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let pages = db::list_pages(&conn, &req.chapter_id)?;
    let mut replaced = 0usize;
    let mut touched_pages = 0usize;

    for p in &pages {
        if !req.page_id.is_empty() && p.id != req.page_id {
            continue;
        }
        let blocks = db::list_blocks(&conn, &p.id)?;
        let mut changed = false;
        let mut updated: Vec<db::BlockInput> = Vec::with_capacity(blocks.len());
        for b in &blocks {
            let (target, n) = replace_in_text(
                &b.target_text,
                &req.find,
                &req.replace,
                req.match_case,
            );
            if n > 0 {
                replaced += n;
                changed = true;
            }
            updated.push(db::BlockInput {
                id: Some(b.id.clone()),
                x: b.x,
                y: b.y,
                w: b.w,
                h: b.h,
                source_text: b.source_text.clone(),
                target_text: target,
                font: b.font.clone(),
                style: b.style.clone(),
                angle: b.angle,
                kind: b.kind.clone(),
            });
        }
        if changed {
            db::replace_blocks(&mut conn, &p.id, &updated)?;
            touched_pages += 1;
        }
    }

    Ok(QcReplaceResult {
        replaced,
        pages: touched_pages,
        ms: started.elapsed().as_millis(),
    })
}
