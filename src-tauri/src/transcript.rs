use std::collections::{BTreeMap, HashSet};
use std::fmt::Write as _;
use std::io::Read as _;
use std::path::Path;

use serde::Serialize;
use tauri::State;

use crate::{db, import::Db, inpaint, ocr};

const SIGNATURE: &str = "MAVIK-TXT 1";
const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptResult {
    blocks: usize,
    pages: usize,
    warnings: Vec<String>,
}

#[tauri::command]
pub async fn export_transcript(
    db: State<'_, Db>,
    chapter_id: String,
    dest: String,
    source_lang: String,
    target_lang: String,
    dialogue_only: bool,
) -> Result<TranscriptResult, String> {
    validate_path(Path::new(&dest))?;
    let pages = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        db::list_pages(&conn, &chapter_id)?
    };
    let mut output = format!("{SIGNATURE}\nCHAPTER {chapter_id}\nTARGET {target_lang}\n");
    let mut blocks = 0;
    let mut page_count = 0;
    for (index, page) in pages.into_iter().enumerate() {
        let mut existing = {
            let conn = db.0.lock().map_err(|e| e.to_string())?;
            db::list_blocks(&conn, &page.id)?
        };
        if existing.iter().all(|block| block.source_text.trim().is_empty()) {
            let path = page.path.clone();
            let language = source_lang.clone();
            let (mut detected, _) = tauri::async_runtime::spawn_blocking(move || {
                ocr::read_page_for_scope(&path, &language, dialogue_only)
            }).await.map_err(|error| error.to_string())?
              .map_err(|error| format!("Trang {}: {error}", index + 1))?;
            if dialogue_only {
                detected.retain(|block| ocr::is_dialogue(&block.kind, &block.style));
            }
            let mut conn = db.0.lock().map_err(|e| e.to_string())?;
            ocr::store_detections(&mut conn, &page.id, detected)?;
            existing = db::list_blocks(&conn, &page.id)?;
        }
        let rtl = source_lang == "ja" || (source_lang == "auto" && existing.iter().any(|block|
            block.source_text.chars().any(|ch| matches!(ch, '\u{3041}'..='\u{30ff}'))
        ));
        existing.sort_by(|a, b| {
            let row = |y: f64| (y / 32.0).floor();
            row(a.y).total_cmp(&row(b.y)).then_with(|| {
                if rtl { b.x.total_cmp(&a.x) } else { a.x.total_cmp(&b.x) }
            }).then_with(|| a.y.total_cmp(&b.y))
        });
        let before = blocks;
        for block in existing.iter().filter(|block| !block.source_text.trim().is_empty()) {
            blocks += 1;
            let source = serde_json::to_string(&block.source_text).map_err(|e| e.to_string())?;
            writeln!(
                output, "\n[{blocks:04}|{}]\nTRANG {}\nGOC {source}\nDICH:\n{}",
                block.id, index + 1, block.target_text.trim()
            ).map_err(|error| error.to_string())?;
        }
        if blocks != before { page_count += 1; }
    }
    if blocks == 0 { return Err("Chương chưa có lời thoại để xuất TXT.".into()); }
    let path = Path::new(&dest);
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let written = std::fs::write(&temp, output).and_then(|_| std::fs::rename(&temp, path));
    if let Err(error) = written {
        let _ = std::fs::remove_file(&temp);
        return Err(format!("Không lưu được TXT: {error}"));
    }
    Ok(TranscriptResult { blocks, pages: page_count, warnings: Vec::new() })
}

fn validate_path(path: &Path) -> Result<(), String> {
    if path.extension().and_then(|ext| ext.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("txt")) {
        Ok(())
    } else {
        Err("Chọn tệp lời thoại có đuôi .txt.".into())
    }
}

struct Cue {
    id: String,
    source: String,
    target: String,
}

fn cue_id(line: &str) -> Option<&str> {
    let (number, id) = line.trim().strip_prefix('[')?.strip_suffix(']')?.split_once('|')?;
    if number.is_empty() || !number.bytes().all(|c| c.is_ascii_digit()) ||
        id.is_empty() || !id.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')) {
        return None;
    }
    Some(id)
}

fn parse_transcript(chapter_id: &str, input: &str) -> Result<Vec<Cue>, String> {
    let mut lines = input.trim_start_matches('\u{feff}').lines().peekable();
    if lines.next().map(str::trim) != Some(SIGNATURE) {
        return Err("TXT không có dòng MAVIK-TXT 1.".into());
    }
    if lines.next().and_then(|line| line.strip_prefix("CHAPTER ")).map(str::trim) != Some(chapter_id) {
        return Err("TXT thuộc chương khác. Hãy mở đúng chương đã xuất.".into());
    }
    if !lines.next().is_some_and(|line| line.starts_with("TARGET ")) {
        return Err("TXT thiếu dòng TARGET.".into());
    }
    let mut seen = HashSet::new();
    let mut cues = Vec::new();
    while let Some(line) = lines.next() {
        if line.trim().is_empty() { continue; }
        let id = cue_id(line).ok_or("Số thứ tự hoặc mã khối trong TXT không hợp lệ.")?;
        if !seen.insert(id) { return Err(format!("Mã khối bị lặp: {id}.")); }
        if !lines.next().is_some_and(|line| line.starts_with("TRANG ")) {
            return Err(format!("Khối {id} thiếu dòng TRANG."));
        }
        let source = lines.next().and_then(|line| line.strip_prefix("GOC "))
            .ok_or_else(|| format!("Khối {id} thiếu dòng GOC."))?;
        let source = serde_json::from_str(source).map_err(|_| format!("Dòng GOC của khối {id} đã bị đổi."))?;
        let first = lines.next().and_then(|line| line.strip_prefix("DICH:"))
            .ok_or_else(|| format!("Khối {id} thiếu dòng DICH:."))?;
        let mut target = first.trim().to_owned();
        while let Some(next) = lines.next_if(|line| cue_id(line).is_none()) {
            target.push('\n');
            target.push_str(next);
        }
        cues.push(Cue { id: id.into(), source, target: target.trim().to_owned() });
    }
    Ok(cues)
}

pub(crate) fn apply_transcript(
    conn: &mut rusqlite::Connection,
    chapter_id: &str,
    input: &str,
    font: &str,
) -> Result<BTreeMap<String, HashSet<String>>, String> {
    let cues = parse_transcript(chapter_id, input)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let mut pages = BTreeMap::<String, HashSet<String>>::new();
    for cue in cues {
        let (page, source): (String, String) = tx.query_row(
            "SELECT p.id, COALESCE(b.source_text, '') FROM text_blocks b
             JOIN pages p ON p.id = b.page_id WHERE b.id = ?1 AND p.chapter_id = ?2",
            [&cue.id, chapter_id], |row| Ok((row.get(0)?, row.get(1)?)),
        ).map_err(|_| format!("Không còn khối {} trong chương này.", cue.id))?;
        if source != cue.source {
            return Err(format!("Chữ gốc của khối {} đã thay đổi. Hãy xuất lại TXT.", cue.id));
        }
        if cue.target.is_empty() { continue; }
        tx.execute(
            "UPDATE text_blocks SET target_text = ?1,
             font = CASE WHEN trim(COALESCE(font, '')) = '' THEN ?2 ELSE font END WHERE id = ?3",
            [&cue.target, font, &cue.id],
        ).map_err(|e| e.to_string())?;
        pages.entry(page).or_default().insert(cue.id);
    }
    if pages.is_empty() { return Err("TXT chưa có bản dịch bên dưới dòng DICH:.".into()); }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(pages)
}

#[tauri::command]
pub async fn import_transcript(
    db: State<'_, Db>,
    chapter_id: String,
    path: String,
    font: String,
    clean_dialogue: bool,
) -> Result<TranscriptResult, String> {
    validate_path(Path::new(&path))?;
    let mut input = String::new();
    std::fs::File::open(path).map_err(|e| e.to_string())?
        .take(MAX_FILE_BYTES + 1).read_to_string(&mut input)
        .map_err(|_| "Không đọc được TXT. Hãy lưu tệp với mã hóa UTF-8.".to_owned())?;
    if input.len() as u64 > MAX_FILE_BYTES { return Err("TXT lớn hơn 16 MB.".into()); }
    let applied = {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        apply_transcript(&mut conn, &chapter_id, &input, &font)?
    };
    let mut result = TranscriptResult {
        blocks: applied.values().map(HashSet::len).sum(),
        pages: applied.len(),
        warnings: Vec::new(),
    };
    if clean_dialogue {
        let pages = {
            let conn = db.0.lock().map_err(|e| e.to_string())?;
            db::list_pages(&conn, &chapter_id)?
        };
        for (index, page) in pages.into_iter().enumerate() {
            let Some(ids) = applied.get(&page.id) else { continue };
            let blocks = {
                let conn = db.0.lock().map_err(|e| e.to_string())?;
                db::list_blocks(&conn, &page.id)?
            };
            let erase: Vec<_> = blocks.into_iter().filter(|block|
                ids.contains(&block.id) && ocr::is_dialogue(&block.kind, &block.style)
            ).collect();
            if erase.is_empty() { continue; }
            let clean = tauri::async_runtime::spawn_blocking(move ||
                inpaint::erase_blocks_on_page(Path::new(&page.path), &page.id, &erase, Some("auto"))
            ).await.map_err(|error| error.to_string()).and_then(|value| value);
            if let Err(error) = clean {
                result.warnings.push(format!("Trang {}: {error}", index + 1));
            }
        }
    }
    Ok(result)
}
