//! Nhận diện chữ thật bằng engine của MavikStudio cũ (đã có model trên máy).
//!
//! Bản Tauri trước đây chỉ có UI chọn "Manga OCR" nhưng không gọi suy luận —
//! pipeline dịch chỉ đọc block có sẵn. Module này nối phần detect + OCR đã chạy
//! tốt ở bản Python vào DB của app mới, rồi để `page_erase` lo việc vá bằng LaMa.

use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::db::{self, BlockInput};
use crate::import::Db;

const BRIDGE: &str = include_str!("../resources/ocr_bridge.py");

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DetectedBlock {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    text: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrDetectResult {
    pub count: usize,
    pub page_id: String,
    pub blocks: Vec<String>,
    pub ms: u64,
}

fn legacy_root() -> Result<PathBuf, String> {
    if let Ok(p) = std::env::var("MAVIK_LEGACY_ROOT") {
        let root = PathBuf::from(p);
        if root.is_dir() {
            return Ok(root);
        }
    }
    let home = std::env::var("USERPROFILE")
        .or_else(|_| std::env::var("HOME"))
        .unwrap_or_default();
    let root = PathBuf::from(home)
        .join("Documents")
        .join("Project")
        .join("Mavik")
        .join("MavikStudio");
    if !root.is_dir() {
        return Err(
            "Không tìm thấy MavikStudio cũ để mượn engine OCR. Đặt thư mục đó vào \
             Documents\\Project\\Mavik\\MavikStudio hoặc đặt MAVIK_LEGACY_ROOT.".into(),
        );
    }
    Ok(root)
}

fn python_exe(root: &std::path::Path) -> PathBuf {
    root.join(".venv")
        .join("Scripts")
        .join("python.exe")
}

/// Dựng ảnh mẫu có chữ Nhật để kiểm tra engine OCR xử lý Unicode đúng.
///
/// Vẽ bằng font hệ thống (`Yu Gothic` / `MS Gothic` / `Meiryo`) — cùng kiểu
/// chữ mà Manga OCR thực sự gặp. Nếu không có font Nhật nào thì vẽ hộp đen
/// vì vẫn đủ để chạy đường code, chỉ là không đòi hỏi đọc đúng nội dung.
pub(crate) fn write_japanese_sample(path: &std::path::Path) -> Result<(), String> {
    use image::{Rgb, RgbImage};

    let (w, h) = (900u32, 400u32);
    let mut img = RgbImage::from_pixel(w, h, Rgb([255, 255, 255]));

    // Tìm một font Nhật có sẵn trên Windows.
    let font_dir = std::env::var("WINDIR")
        .map(|d| std::path::PathBuf::from(d).join("Fonts"))
        .unwrap_or_else(|_| std::path::PathBuf::from("C:/Windows/Fonts"));
    let candidates = ["YuGothM.ttc", "msgothic.ttc", "meiryo.ttc", "YuGothR.ttc"];
    let font_path = candidates.iter().map(|f| font_dir.join(f)).find(|p| p.exists());

    let mut drew = false;
    if let Some(fp) = font_path {
        if let Ok(data) = std::fs::read(&fp) {
            if let Ok(font) = ab_glyph::FontArc::try_from_vec(data) {
                imageproc::drawing::draw_text_mut(
                    &mut img,
                    Rgb([0, 0, 0]),
                    60,
                    150,
                    ab_glyph::PxScale::from(72.0),
                    &font,
                    "変身！急急",
                );
                drew = true;
            }
        }
    }

    // Nét đậm dựng sẵn để chắc chắn detector tìm thấy vùng chữ dù font hỏng.
    for (x0, y0, x1) in [(40u32, 40u32, w - 40), (40, 340, w - 40)] {
        for x in x0..x1 {
            for dy in 0..4 {
                let y = y0 + dy;
                if y < h {
                    img.put_pixel(x, y, Rgb([0, 0, 0]));
                }
            }
        }
    }

    if !drew {
        // Không có font Nhật: vẽ hộp đen để detector vẫn có mục tiêu.
        for x in 60..700 {
            for y in 150..230 {
                img.put_pixel(x, y, Rgb([20, 20, 20]));
            }
        }
    }

    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    img.save(path).map_err(|e| format!("Không lưu được ảnh mẫu: {e}"))
}

/// Chạy engine OCR trên một tệp ảnh và trả về các khối chữ đã nhận diện.
///
/// Tách riêng khỏi lệnh Tauri để self-test gọi được đúng đường code mà UI dùng.
pub(crate) fn run_bridge(src: &str) -> Result<(Vec<BlockInput>, u64), String> {
    let started = std::time::Instant::now();
    let root = legacy_root()?;
    let python = python_exe(&root);
    if !python.exists() {
        return Err(format!(
            "Thiếu Python của MavikStudio cũ: {}",
            python.display()
        ));
    }

    // Ghi script vào thư mục dữ liệu của app — không sửa gì trong bản cũ.
    let dir = db::data_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let script = dir.join("ocr_bridge.py");
    if std::fs::read_to_string(&script).ok().as_deref() != Some(BRIDGE) {
        std::fs::write(&script, BRIDGE).map_err(|e| format!("Không ghi được script OCR: {e}"))?;
    }

    let mut cmd = Command::new(&python);
    cmd.arg(&script).arg(&root).arg(src);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW — không popup đen
    }
    let out = cmd
        .output()
        .map_err(|e| format!("Không chạy được engine OCR: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout);
    let line = stdout
        .lines()
        .find(|l| l.starts_with("MAVIK_JSON") || l.starts_with("MAVIK_ERR|"))
        .unwrap_or("");

    let detected: Vec<DetectedBlock> = if let Some(err) = line.strip_prefix("MAVIK_ERR|") {
        return Err(format!("Engine OCR báo lỗi: {err}"));
    } else if let Some(json) = line.strip_prefix("MAVIK_JSON") {
        serde_json::from_str(json).map_err(|e| format!("OCR trả dữ liệu lạ: {e}"))?
    } else {
        return Err(format!(
            "Engine OCR không trả kết quả. {}",
            String::from_utf8_lossy(&out.stderr).chars().take(300).collect::<String>()
        ));
    };

    let inputs: Vec<BlockInput> = detected
        .into_iter()
        .map(|b| BlockInput {
            id: Some(uuid::Uuid::new_v4().to_string()),
            x: b.x,
            y: b.y,
            w: b.w,
            h: b.h,
            source_text: b.text,
            target_text: String::new(),
            font: String::new(),
            style: "dialogue".into(),
            angle: 0.0,
            kind: "text".into(),
        })
        .collect();
    Ok((inputs, started.elapsed().as_millis() as u64))
}

pub(crate) fn read_page(src: &str) -> Result<(Vec<BlockInput>, u64), String> {
    read_page_for_language(src, "auto")
}

pub(crate) fn read_page_for_language(src: &str, language: &str) -> Result<(Vec<BlockInput>, u64), String> {
    read_page_for_scope(src, language, false)
}

pub(crate) fn read_page_for_scope(src: &str, language: &str, dialogue_only: bool) -> Result<(Vec<BlockInput>, u64), String> {
    let started = std::time::Instant::now();
    if matches!(language, "en" | "zh") && crate::ocr_native::model_directory("ocr-server").is_some() {
        match crate::ocr_native::read_ppocr(src, true, dialogue_only) {
            Ok((blocks, _)) if !blocks.is_empty() || language == "zh" => return Ok((blocks, started.elapsed().as_millis() as u64)),
            Err(error) if language == "zh" => return Err(error),
            _ => {}
        }
    }
    if matches!(language, "en" | "vi" | "fr" | "de" | "es" | "it" | "pt" | "id" | "tr") {
        let (blocks, _) = crate::ocr_native::read_ppocr(src, false, dialogue_only)?;
        return Ok((blocks, started.elapsed().as_millis() as u64));
    }
    if language == "auto" && crate::ocr_native::model_directory("ocr-latin").is_some() {
        if let Ok((blocks, confidence)) = crate::ocr_native::read_ppocr(src, false, dialogue_only) {
            let letters = blocks.iter().flat_map(|b| b.source_text.chars()).filter(char::is_ascii_alphabetic).count();
            if (confidence >= 0.78 && letters >= 5) || crate::ocr_native::model_directory("ocr-jp").is_none() {
                return Ok((blocks, started.elapsed().as_millis() as u64));
            }
        }
    }
    if !matches!(language, "auto" | "ja") {
        return Err("Hãy chọn tiếng Nhật hoặc một ngôn ngữ dùng chữ Latin để chạy OCR tự động.".into());
    }
    match crate::ocr_native::read_page(src, dialogue_only) {
        Ok(blocks) => Ok((blocks, started.elapsed().as_millis() as u64)),
        Err(native) if legacy_root().map(|root| python_exe(&root).is_file()).unwrap_or(false) => {
            run_bridge(src).map_err(|legacy| format!("{native} Cầu nối cũ: {legacy}"))
        }
        Err(error) => Err(error),
    }
}

/// Keep existing block IDs and manual edits when a page is scanned again.
pub(crate) fn store_detections(
    conn: &mut rusqlite::Connection,
    page_id: &str,
    detected: Vec<BlockInput>,
) -> Result<Vec<String>, String> {
    let existing = db::list_blocks(conn, page_id)?;
    let mut blocks: Vec<_> = existing.iter().map(|b| crate::translate::block_to_input(b, &b.target_text)).collect();
    let mut ids = Vec::new();
    for candidate in detected {
        let found = blocks.iter_mut().find(|b| {
            let w = (b.x + b.w).min(candidate.x + candidate.w) - b.x.max(candidate.x);
            let h = (b.y + b.h).min(candidate.y + candidate.h) - b.y.max(candidate.y);
            w.max(0.0) * h.max(0.0) > 0.7 * (b.w * b.h).max(candidate.w * candidate.h)
        });
        if let Some(block) = found {
            if block.source_text.trim().is_empty() {
                block.source_text = candidate.source_text;
            }
            if let Some(id) = &block.id {
                ids.push(id.clone());
            }
        } else if let Some(id) = &candidate.id {
            ids.push(id.clone());
            blocks.push(candidate);
        }
    }
    if !ids.is_empty() {
        db::replace_blocks(conn, page_id, &blocks)?;
    }
    Ok(ids)
}

#[tauri::command]
pub async fn ocr_detect_page(
    db: State<'_, Db>,
    page_id: String,
    language: Option<String>,
    dialogue_only: Option<bool>,
) -> Result<OcrDetectResult, String> {
    let src: String = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT path FROM pages WHERE id = ?1",
            rusqlite::params![page_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Không tìm thấy trang: {e}"))?
    };

    let dialogue_only = dialogue_only.unwrap_or(false);
    let (mut inputs, ms) = tauri::async_runtime::spawn_blocking(move || {
        read_page_for_scope(&src, language.as_deref().unwrap_or("auto"), dialogue_only)
    })
        .await
        .map_err(|e| e.to_string())??;
    if dialogue_only {
        inputs.retain(|block| is_dialogue(&block.kind, &block.style));
    }

    // Ghi DB trên luồng async — chỉ khoá SQLite trong vài mili-giây.
    let ids = {
        let mut conn = db.0.lock().map_err(|e| e.to_string())?;
        store_detections(&mut conn, &page_id, inputs)?
    };

    Ok(OcrDetectResult {
        count: ids.len(),
        page_id,
        blocks: ids,
        ms,
    })
}

pub(crate) fn is_dialogue(kind: &str, style: &str) -> bool {
    if kind != "bubble" { return false; }
    let Ok(style) = serde_json::from_str::<serde_json::Value>(style) else { return false };
    style.get("bubbleBox").and_then(serde_json::Value::as_array).is_some_and(|bounds| {
        bounds.len() == 4 && bounds.iter().all(|part| part.as_f64().is_some())
    })
}
