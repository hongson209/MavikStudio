//! Nhập truyện: quét thư mục, lọc ảnh, sắp xếp tự nhiên, ghi vào SQLite.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::db::{self, BlockRow, ChapterRow, PageRow, ProjectRow};
use crate::models;

const IMAGE_EXT: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"];

pub fn is_image(p: &Path) -> bool {    p.extension()
        .and_then(|e| e.to_str())
        .map(|e| IMAGE_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// Sắp xếp tự nhiên: `page2` đứng trước `page10`.
pub fn natural_key(name: &str) -> Vec<(u8, String)> {
    let mut out = Vec::new();
    let mut num = String::new();
    let mut text = String::new();
    for ch in name.chars() {
        if ch.is_ascii_digit() {
            if !text.is_empty() {
                out.push((1, text.to_lowercase()));
                text.clear();
            }
            num.push(ch);
        } else {
            if !num.is_empty() {
                out.push((0, format!("{:012}", num.parse::<u64>().unwrap_or(0))));
                num.clear();
            }
            text.push(ch);
        }
    }
    if !num.is_empty() {
        out.push((0, format!("{:012}", num.parse::<u64>().unwrap_or(0))));
    }
    if !text.is_empty() {
        out.push((1, text.to_lowercase()));
    }
    out
}

fn collect_images(dir: &Path, recursive: bool, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            if recursive {
                collect_images(&p, recursive, out);
            }
        } else if is_image(&p) {
            out.push(p);
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    /// Thư mục con (mỗi thư mục coi là một chương) — rỗng nếu nhập phẳng.
    pub chapters: Vec<ScanChapter>,
    pub images: Vec<String>,
    pub total: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanChapter {
    pub name: String,
    pub dir: String,
    pub count: usize,
}

/// Quét một thư mục. Nếu có thư mục con chứa ảnh thì mỗi thư mục con là một chương.
#[tauri::command]
pub fn scan_folder(dir: String, recursive: bool) -> Result<ScanResult, String> {
    let root = PathBuf::from(&dir);
    if !root.exists() {
        return Err(format!("Không tìm thấy thư mục: {dir}"));
    }

    let mut chapters = Vec::new();
    let mut loose: Vec<PathBuf> = Vec::new();
    let mut total = 0usize;

    if let Ok(rd) = std::fs::read_dir(&root) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p.is_dir() && recursive {
                let mut imgs = Vec::new();
                collect_images(&p, true, &mut imgs);
                if !imgs.is_empty() {
                    imgs.sort_by_key(|x| {
                        natural_key(&x.file_name().unwrap_or_default().to_string_lossy())
                    });
                    total += imgs.len();
                    chapters.push(ScanChapter {
                        name: p
                            .file_name()
                            .unwrap_or_default()
                            .to_string_lossy()
                            .to_string(),
                        dir: p.to_string_lossy().to_string(),
                        count: imgs.len(),
                    });
                }
            } else if is_image(&p) {
                loose.push(p);
            }
        }
    }
    loose.sort_by_key(|x| natural_key(&x.file_name().unwrap_or_default().to_string_lossy()));
    total += loose.len();
    chapters.sort_by_key(|c| natural_key(&c.name));

    Ok(ScanResult {
        chapters,
        images: loose.iter().map(|p| p.to_string_lossy().to_string()).collect(),
        total,
    })
}

#[tauri::command]
pub fn scan_paths(paths: Vec<String>) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for p in paths {
        let path = PathBuf::from(&p);
        if path.is_dir() {
            collect_images(&path, false, &mut out);
        } else if is_image(&path) {
            out.push(path);
        }
    }
    out.sort_by_key(|x| natural_key(&x.file_name().unwrap_or_default().to_string_lossy()));
    Ok(out.iter().map(|p| p.to_string_lossy().to_string()).collect())
}

// ---------------------------------------------------------------------------
// Dự án / chương
// ---------------------------------------------------------------------------

pub struct Db(pub std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>);

fn cleanup_page_artifacts(page_ids: &[String]) {
    for pid in page_ids {
        if let Ok(thumb) = crate::thumb::thumb_path(pid) {
            if thumb.exists() {
                if let Err(e) = std::fs::remove_file(&thumb) {
                    tracing::warn!(%e, page_id = %pid, "Không xoá được thumb trang");
                }
            }
        }
        if let Ok(clean) = crate::inpaint::page_clean_path(pid) {
            if let Some(dir) = clean.parent() {
                if dir.exists() {
                    if let Err(e) = std::fs::remove_dir_all(dir) {
                        tracing::warn!(%e, page_id = %pid, "Không dọn được thư mục sửa trang");
                    }
                }
            }
        }
    }
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn title_from(dir: &str) -> String {
    Path::new(dir)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Bộ truyện mới".into())
}

/// So sánh đường dẫn trên Windows (không phân biệt hoa thường, chuẩn hoá `\`).
fn same_path(a: &str, b: &str) -> bool {
    let norm = |s: &str| {
        s.replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase()
    };
    norm(a) == norm(b)
}

#[tauri::command]
pub fn list_projects(db: tauri::State<'_, Db>) -> Result<Vec<ProjectRow>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::list_projects(&conn)
}

#[tauri::command]
pub fn delete_project(db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    let page_ids = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let ids = {
            let mut stmt = conn
                .prepare("SELECT g.id FROM pages g JOIN chapters c ON c.id = g.chapter_id WHERE c.project_id = ?1")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(rusqlite::params![id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
        };
        db::delete_project(&conn, &id)?;
        ids
    };
    cleanup_page_artifacts(&page_ids);
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub project: ProjectRow,
    pub chapters: Vec<ChapterRow>,
    /// Số chương thực sự được thêm trong lần gọi này (0 = đã nhập trước đó).
    pub added: usize,
}

/// Nhập một thư mục thành dự án: mỗi thư mục con là một chương.
///
/// Nếu `root` đã được nhập trước đó, dự án cũ được dùng lại và chỉ những chương
/// chưa có mới được thêm vào — nhập lại cùng một thư mục không sinh bản trùng.
#[tauri::command]
pub fn import_folder(
    db: tauri::State<'_, Db>,
    dir: String,
    name: Option<String>,
    recursive: bool,
) -> Result<ImportResult, String> {
    let scan = scan_folder(dir.clone(), recursive)?;
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let ts = now();

    let existing = db::list_projects(&conn)?
        .into_iter()
        .find(|p| !p.root.is_empty() && same_path(&p.root, &dir));

    if existing.is_none() && scan.chapters.is_empty() && scan.images.is_empty() {
        return Err("Thư mục không có ảnh nào (PNG / JPG / WEBP).".into());
    }

    let project_id = existing
        .as_ref()
        .map(|p| p.id.clone())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let title = name
        .or_else(|| existing.as_ref().map(|p| p.name.clone()))
        .unwrap_or_else(|| title_from(&dir));

    // Tên chương đã có trong dự án — để bỏ qua khi nhập lại.
    let taken: Vec<String> = if existing.is_some() {
        db::list_chapters(&conn, &project_id)?
            .into_iter()
            .map(|c| c.name)
            .collect()
    } else {
        Vec::new()
    };
    let mut position = db::list_chapters(&conn, &project_id)
        .map(|c| c.len() as i64)
        .unwrap_or(0);

    // Bìa: ảnh đầu tiên tìm được.
    let cover = scan
        .chapters
        .first()
        .and_then(|c| {
            let mut imgs = Vec::new();
            collect_images(Path::new(&c.dir), false, &mut imgs);
            imgs.sort_by_key(|x| natural_key(&x.file_name().unwrap_or_default().to_string_lossy()));
            imgs.first().cloned()
        })
        .or_else(|| scan.images.first().map(PathBuf::from))
        .map(|p| p.to_string_lossy().to_string());

    let tx = conn.transaction().map_err(|e| e.to_string())?;

    db::upsert_project(
        &tx,
        &project_id,
        &title,
        &dir,
        cover.as_deref(),
        ts,
    )?;

    let mut chapters = Vec::new();

    let add_chapter = |conn: &rusqlite::Connection,
                           name: &str,
                           images: &[PathBuf],
                           position: i64|
     -> Result<ChapterRow, String> {
        let cid = uuid::Uuid::new_v4().to_string();
        db::insert_chapter(conn, &cid, &project_id, name, images.len(), position, ts)?;
        for (i, img) in images.iter().enumerate() {
            let (w, h) = image::image_dimensions(img).unwrap_or((0, 0));
            db::insert_page(
                conn,
                &uuid::Uuid::new_v4().to_string(),
                &cid,
                i as i64,
                &img.to_string_lossy(),
                w,
                h,
            )?;
        }
        Ok(ChapterRow {
            id: cid,
            project_id: project_id.clone(),
            name: name.to_string(),
            page_count: images.len(),
            position,
            updated_at: ts,
        })
    };

    if !scan.chapters.is_empty() {
        for c in &scan.chapters {
            if taken.iter().any(|t| t == &c.name) {
                continue;
            }
            let mut imgs = Vec::new();
            collect_images(Path::new(&c.dir), true, &mut imgs);
            imgs.sort_by_key(|x| natural_key(&x.file_name().unwrap_or_default().to_string_lossy()));
            if imgs.is_empty() {
                continue;
            }
            let row = add_chapter(&tx, &c.name, &imgs, position)?;
            chapters.push(row);
            position += 1;
        }
    }
    if !scan.images.is_empty() && !taken.iter().any(|t| t == &title) {
        let imgs: Vec<PathBuf> = scan.images.iter().map(PathBuf::from).collect();
        let row = add_chapter(&tx, &title, &imgs, position)?;
        chapters.push(row);
    }

    if chapters.is_empty() && existing.is_none() {
        return Err("Thư mục không có ảnh nào (PNG / JPG / WEBP).".into());
    }

    tx.commit().map_err(|e| e.to_string())?;

    let projects = db::list_projects(&conn)?;
    let project = projects
        .into_iter()
        .find(|p| p.id == project_id)
        .ok_or_else(|| "Không ghi được dự án".to_string())?;
    let all_chapters = db::list_chapters(&conn, &project_id)?;

    Ok(ImportResult {
        project,
        chapters: all_chapters,
        added: chapters.len(),
    })
}

/// Giải nén một tệp ZIP/CBZ ra thư mục làm việc rồi nhập như thư mục thường.
///
/// Chỉ lấy tệp ảnh; `enclosed_name()` của crate `zip` chặn đường dẫn thoát ra
/// ngoài thư mục đích (zip-slip).
fn extract_zip(path: &str) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("Không mở được tệp nén: {e}"))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("Tệp nén không hợp lệ: {e}"))?;
    let root = db::data_dir()?
        .join("extracted")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&root).map_err(|e| format!("Không tạo được thư mục giải nén: {e}"))?;

    let mut count = 0usize;
    for i in 0..archive.len() {
        let mut entry = match archive.by_index(i) {
            Ok(e) => e,
            Err(_) => continue,
        };
        if entry.is_dir() {
            continue;
        }
        let Some(rel) = entry.enclosed_name() else {
            continue;
        };
        if !is_image(&rel) {
            continue;
        }
        let dest = root.join(&rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("Không tạo được thư mục: {e}"))?;
        }
        let mut out =
            std::fs::File::create(&dest).map_err(|e| format!("Không ghi được ảnh: {e}"))?;
        std::io::copy(&mut entry, &mut out).map_err(|e| format!("Không ghi được ảnh: {e}"))?;
        count += 1;
    }
    if count == 0 {
        let _ = std::fs::remove_dir_all(&root);
        return Err("Tệp nén không có ảnh nào (PNG / JPG / WEBP).".into());
    }
    Ok(root.to_string_lossy().to_string())
}

/// Tên dự án gợi ý từ tên tệp (bỏ đuôi + phần "Chuong 01" ở cuối).
fn title_from_file(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Truyện mới".into())
}

#[tauri::command]
pub async fn import_archive(
    db: tauri::State<'_, Db>,
    path: String,
    name: Option<String>,
) -> Result<ImportResult, String> {
    let title = name.or_else(|| Some(title_from_file(&path)));
    let dir = tauri::async_runtime::spawn_blocking(move || extract_zip(&path))
        .await
        .map_err(|e| e.to_string())??;
    import_folder(db, dir, title, true)
}

/// Ghép đường dẫn tương đối với trang gốc (xử lý `//`, `/`, `../`).
fn image_url(base: &reqwest::Url, raw: &str) -> Option<String> {
    let mut url = base.join(&raw.trim().replace("&amp;", "&")).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    url.set_fragment(None);
    Some(url.into())
}

fn attributes(tag: &str) -> std::collections::HashMap<String, &str> {
    let mut attrs = std::collections::HashMap::new();
    let mut tail = tag;
    while !tail.is_empty() {
        tail = tail.trim_start_matches(|ch: char| ch.is_ascii_whitespace() || ch == '/');
        let end = tail.find(|ch: char| ch.is_ascii_whitespace() || ch == '=').unwrap_or(tail.len());
        if end == 0 {
            tail = tail.get(1..).unwrap_or_default();
            continue;
        }
        let key = tail[..end].to_ascii_lowercase();
        tail = tail[end..].trim_start();
        let Some(rest) = tail.strip_prefix('=') else { continue };
        tail = rest.trim_start();
        let value = match tail.as_bytes().first() {
            Some(quote @ (b'"' | b'\'')) => {
                let rest = &tail[1..];
                let end = rest.find(char::from(*quote)).unwrap_or(rest.len());
                tail = rest.get(end + 1..).unwrap_or_default();
                &rest[..end]
            }
            _ => {
                let end = tail.find(char::is_whitespace).unwrap_or(tail.len());
                let (value, rest) = tail.split_at(end);
                tail = rest;
                value
            }
        };
        attrs.entry(key).or_insert(value);
    }
    attrs
}

fn srcset_image(srcset: &str) -> Option<&str> {
    srcset.split(',').filter_map(|element| {
        let mut parts = element.split_whitespace();
        let url = parts.next()?;
        let size = parts.next().and_then(|size| {
            size.trim_end_matches(['x','w']).parse::<f64>().ok()
        }).unwrap_or(1.0);
        Some((url, size))
    }).max_by(|a,b| a.1.total_cmp(&b.1)).map(|(url,_)| url)
}

fn collect_page_images(html: &str, base: &reqwest::Url) -> Vec<String> {
    let lower = html.to_ascii_lowercase();
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    let mut offset = 0;
    while let Some(index) = lower[offset..].find("<img") {
        let start = offset + index + 4;
        let Some(end) = lower[start..].find('>').map(|end| start + end) else { break };
        offset = end + 1;
        if !lower.as_bytes().get(start).is_some_and(|byte| byte.is_ascii_whitespace()) {
            continue;
        }
        let attrs = attributes(&html[start..end]);
        let direct = ["data-original", "data-src", "data-lazy-src"].into_iter()
            .filter_map(|attr| attrs.get(attr).copied());
        let responsive = ["data-srcset", "srcset"].into_iter()
            .filter_map(|attr| attrs.get(attr).and_then(|value| srcset_image(value)));
        let src = attrs.get("src").copied();
        if let Some(url) = direct.chain(responsive).chain(src).filter_map(|value| image_url(base, value)).next() {
            if seen.insert(url.clone()) {
                out.push(url);
            }
        }
    }
    out
}

async fn read_download(mut response: reqwest::Response, maximum: usize) -> Result<Vec<u8>, String> {
    if response.content_length().is_some_and(|length| length > maximum as u64) {
        return Err("Tệp tải vượt quá giới hạn dung lượng.".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|e| format!("Không đọc được dữ liệu: {e}"))? {
        if bytes.len() + chunk.len() > maximum {
            return Err("Tệp tải vượt quá giới hạn dung lượng.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}
fn is_private_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
        }
        std::net::IpAddr::V6(v6) => {
            let seg = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg[0] & 0xfe00) == 0xfc00
                || (seg[0] & 0xffc0) == 0xfe80
                || v6.to_ipv4_mapped().is_some_and(|v4| is_private_ip(std::net::IpAddr::V4(v4)))
        }
    }
}

fn validate_public_url(url: &reqwest::Url) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Chỉ nhập được đường dẫn http(s).".into());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "URL thiếu tên miền.".to_string())?
        .trim_matches(['[', ']'])
        .to_ascii_lowercase();
    if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
        return Err("Không cho phép tải từ địa chỉ nội bộ.".into());
    }
    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        if is_private_ip(ip) {
            return Err("Không cho phép tải từ địa chỉ mạng nội bộ.".into());
        }
    }
    Ok(())
}

/// Tải lần lượt một danh sách ảnh về thư mục tạm rồi nhập thành một chương.
async fn import_urls(
    db: &tauri::State<'_, Db>,
    urls: Vec<String>,
    title: Option<String>,
    referer: &str,
) -> Result<ImportResult, String> {
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (MavikStudio/2)")
        .timeout(std::time::Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if validate_public_url(attempt.url()).is_err() || attempt.previous().len() >= 10 {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| format!("Không tạo được kết nối: {e}"))?;
    let dir = db::data_dir()?
        .join("downloads")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục tải: {e}"))?;

    let mut files: Vec<String> = Vec::new();
    let total = urls.len();
    for (i, u) in urls.iter().enumerate() {
        let Ok(parsed) = reqwest::Url::parse(u) else { continue };
        if validate_public_url(&parsed).is_err() {
            continue;
        }
        let res = match client.get(parsed).header(reqwest::header::REFERER, referer).send().await {
            Ok(r) if r.status().is_success() && validate_public_url(r.url()).is_ok() => r,
            // Một ảnh lỗi không nên làm hỏng cả chương.
            _ => continue,
        };
        let Ok(bytes) = read_download(res, 40 * 1024 * 1024).await else { continue };
        let Ok(format) = image::guess_format(&bytes) else { continue };
        let Some(ext) = format.extensions_str().first() else { continue };
        let reader = image::ImageReader::with_format(std::io::Cursor::new(&bytes), format);
        let Ok((w, h)) = reader.into_dimensions() else { continue };
        if w < 96 || h < 96 {
            continue;
        }
        let path = dir.join(format!("{:04}.{ext}", i + 1));
        if std::fs::write(&path, &bytes).is_ok() {
            files.push(path.to_string_lossy().to_string());
        }
    }

    if files.is_empty() {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(format!("Không tải được ảnh nào trong {total} ảnh tìm thấy."));
    }
    import_images_impl(&db, files, title, None)
}

/// Nhập từ một đường dẫn: ảnh lẻ, hoặc tệp nén (ZIP/CBZ) tải về rồi giải nén.
#[tauri::command]
pub async fn import_url(
    db: tauri::State<'_, Db>,
    url: String,
    name: Option<String>,
) -> Result<ImportResult, String> {
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Đường dẫn không hợp lệ.".to_string())?;
    validate_public_url(&parsed)?;
    let client = reqwest::Client::builder()
        .user_agent("MavikStudio/2")
        .timeout(std::time::Duration::from_secs(120))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if validate_public_url(attempt.url()).is_err() || attempt.previous().len() >= 10 {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|e| format!("Không tạo được kết nối: {e}"))?;
    let res = client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("Không tải được: {e}"))?;
    validate_public_url(res.url())?;
    if !res.status().is_success() {
        return Err(format!("Máy chủ trả về {}", res.status()));
    }
    let base = res.url().clone();
    let is_html = res.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|ct| ct.to_str().ok()).is_some_and(|ct| ct.to_ascii_lowercase().contains("text/html"));
    let bytes = read_download(res, 400 * 1024 * 1024).await?;

    // Trang HTML: lấy toàn bộ ảnh trong trang (dùng cho trang đọc truyện đơn giản).
    let head = &bytes[..bytes.len().min(1024)];
    let looks_html = bytes.starts_with(b"<!DOCTYPE")
        || bytes.starts_with(b"<!doctype")
        || head.windows(5).any(|w| w.eq_ignore_ascii_case(b"<html"))
        || head.windows(4).any(|w| w.eq_ignore_ascii_case(b"<img"));
    if looks_html || is_html {
        let html = String::from_utf8_lossy(&bytes).to_string();
        let imgs = collect_page_images(&html, &base);
        if imgs.is_empty() {
            return Err("Trang này không có ảnh nào đọc trực tiếp được (có thể chặn tải hoặc tải bằng JS).".into());
        }
        let title = name.or_else(|| Some(title_from_file(&url)));
        let referer = format!("{}/", base.origin().ascii_serialization());
        return import_urls(&db, imgs, title, &referer).await;
    }

    // Đoán loại tệp: chữ ký ZIP "PK\x03\x04" hoặc đuôi tệp trên URL.
    let is_zip = bytes.starts_with(b"PK\x03\x04")
        || url.to_ascii_lowercase().ends_with(".zip")
        || url.to_ascii_lowercase().ends_with(".cbz");

    let stem = url
        .split(['?', '#'])
        .next()
        .and_then(|u| u.rsplit('/').next())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "download".into());

    let dir = db::data_dir()?
        .join("downloads")
        .join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục tải: {e}"))?;
    let extension = if is_zip {
        "zip"
    } else {
        image::guess_format(&bytes).ok().and_then(|format| format.extensions_str().first().copied())
            .ok_or("Đường dẫn không trả về ảnh hoặc ZIP/CBZ hợp lệ.")?
    };
    let file = dir.join(format!("page.{extension}"));
    std::fs::write(&file, &bytes).map_err(|e| format!("Không ghi được tệp tải: {e}"))?;
    let file_str = file.to_string_lossy().to_string();

    if is_zip {
        let title = name.or_else(|| Some(title_from_file(&stem)));
        let extracted = tauri::async_runtime::spawn_blocking(move || extract_zip(&file_str))
            .await
            .map_err(|e| e.to_string())?;
        if let Err(e) = std::fs::remove_dir_all(&dir) {
            tracing::warn!(%e, "Không dọn được thư mục zip tạm");
        }
        let dir_out = extracted?;
        import_folder(db, dir_out, title, true)
    } else {
        if !is_image(&file) {
            if let Err(e) = std::fs::remove_dir_all(&dir) {
                tracing::warn!(%e, "Không dọn được thư mục tải tạm");
            }
            return Err("Đường dẫn không phải ảnh hay tệp nén.".into());
        }
        let title = name.or_else(|| Some(title_from_file(&stem)));
        import_images_impl(&db, vec![file_str], title, None)
    }
}

/// Nhập danh sách ảnh lẻ thành một chương mới trong dự án hiện có (hoặc dự án mới).
///
/// Tên lệnh phải khớp chính xác với phía frontend gọi (`import_images`).
#[tauri::command]
pub fn import_images(
    db: tauri::State<'_, Db>,
    paths: Vec<String>,
    project_name: Option<String>,
    project_id: Option<String>,
) -> Result<ImportResult, String> {
    import_images_impl(&db, paths, project_name, project_id)
}

pub fn import_images_impl(
    db: &tauri::State<'_, Db>,
    paths: Vec<String>,
    project_name: Option<String>,
    project_id: Option<String>,
) -> Result<ImportResult, String> {
    let images: Vec<PathBuf> = scan_paths(paths)?.into_iter().map(PathBuf::from).collect();
    if images.is_empty() {
        return Err("Không có ảnh hợp lệ trong danh sách.".into());
    }
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    let ts = now();
    let pid = project_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let title = project_name.unwrap_or_else(|| "Bộ truyện mới".into());
    let existing = db::list_projects(&conn)?.into_iter().find(|p| p.id == pid);
    let root = existing.as_ref().map(|p| p.root.clone()).unwrap_or_default();
    let cover = images
        .first()
        .map(|p| p.to_string_lossy().to_string());
    let display_name = existing
        .as_ref()
        .map(|p| p.name.clone())
        .unwrap_or_else(|| title.clone());
    let position = db::list_chapters(&conn, &pid)?.len() as i64;

    let tx = conn.transaction().map_err(|e| e.to_string())?;
    db::upsert_project(
        &tx,
        &pid,
        &display_name,
        &root,
        cover.as_deref(),
        ts,
    )?;

    let chapter_name = images
        .first()
        .and_then(|p| p.parent())
        .and_then(|p| p.file_name())
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Chương mới".into());
    let cid = uuid::Uuid::new_v4().to_string();
    db::insert_chapter(&tx, &cid, &pid, &chapter_name, images.len(), position, ts)?;
    for (i, img) in images.iter().enumerate() {
        let (w, h) = image::image_dimensions(img).unwrap_or((0, 0));
        db::insert_page(
            &tx,
            &uuid::Uuid::new_v4().to_string(),
            &cid,
            i as i64,
            &img.to_string_lossy(),
            w,
            h,
        )?;
    }
    tx.commit().map_err(|e| e.to_string())?;

    let project = db::list_projects(&conn)?
        .into_iter()
        .find(|p| p.id == pid)
        .ok_or_else(|| "Không ghi được dự án".to_string())?;
    let chapters = db::list_chapters(&conn, &pid)?;
    Ok(ImportResult {
        project,
        chapters,
        added: 1,
    })
}

#[tauri::command]
pub fn list_chapters(db: tauri::State<'_, Db>, project_id: String) -> Result<Vec<ChapterRow>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::list_chapters(&conn, &project_id)
}

#[tauri::command]
pub fn list_pages(db: tauri::State<'_, Db>, chapter_id: String) -> Result<Vec<PageRow>, String> {
    let mut rows = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        db::list_pages(&conn, &chapter_id)?
    };
    for row in &mut rows {
        let clean = crate::inpaint::page_clean_path(&row.id)?;
        if clean.is_file() {
            row.clean_path = Some(clean.to_string_lossy().into_owned());
        }
    }
    // Sinh ảnh nhỏ ở luồng nền: dải trang chỉ tải JPEG 200px thay vì cả trang.
    crate::thumb::warm(
        rows.iter()
            .map(|p| (p.id.clone(), p.path.clone()))
            .collect(),
    );
    Ok(rows)
}

#[tauri::command]
pub fn delete_chapter(db: tauri::State<'_, Db>, id: String) -> Result<(), String> {
    let page_ids = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let ids: Vec<String> = db::list_pages(&conn, &id)?.into_iter().map(|p| p.id).collect();
        db::delete_chapter(&conn, &id)?;
        ids
    };
    cleanup_page_artifacts(&page_ids);
    Ok(())
}

// ---------------------------------------------------------------------------
// Khối chữ
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_blocks(db: tauri::State<'_, Db>, page_id: String) -> Result<Vec<BlockRow>, String> {
    let conn = db.0.lock().map_err(|e| e.to_string())?;
    db::list_blocks(&conn, &page_id)
}

#[tauri::command]
pub fn save_blocks(
    db: tauri::State<'_, Db>,
    page_id: String,
    blocks: Vec<db::BlockInput>,
) -> Result<Vec<BlockRow>, String> {
    let mut conn = db.0.lock().map_err(|e| e.to_string())?;
    db::replace_blocks(&mut conn, &page_id, &blocks)?;
    db::list_blocks(&conn, &page_id)
}

// ---------------------------------------------------------------------------
// Model trên đĩa
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn model_packs() -> Vec<models::PackStatus> {
    models::all_status()
}

#[tauri::command]
pub fn model_open_folder(app: tauri::AppHandle, id: String) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = if id.trim().is_empty() {
        models::models_dir()?
    } else if crate::fetch::spec(&id).is_some() {
        crate::fetch::dir_for(&id)?
    } else {
        models::pack_dir(&id)?
    };
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn model_remove(id: String) -> Result<Vec<models::PackStatus>, String> {
    if crate::fetch::spec(&id).is_some() {
        if id == "runtime-cuda" && crate::cuda_in_use() {
            return Err("Khởi động lại Mavik rồi gỡ gói CUDA trước khi chạy OCR hoặc xoá chữ.".into());
        }
        if matches!(id.as_str(), "inpaint" | "inpaint-big") { crate::inpaint::unload(); }
        crate::ocr_native::unload(&id);
        let dir = crate::fetch::dir_for(&id)?;
        std::fs::remove_dir_all(dir).map_err(|e| format!("Không xoá được: {e}"))?;
        return Ok(models::all_status());
    }
    let spec = models::PACKS
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| format!("Gói không tồn tại: {id}"))?;
    if spec.source != models::Source::Download {
        return Err("Gói lõi và gói đám mây không xoá được.".into());
    }
    let dir = models::pack_dir(&id)?;
    if dir.exists() {
        // Nhả model khỏi RAM trước khi xoá tệp, nếu không Windows giữ khoá tệp.
        if id == "inpaint" {
            crate::inpaint::unload();
        }
        std::fs::remove_dir_all(&dir).map_err(|e| format!("Không xoá được: {e}"))?;
    }
    Ok(models::all_status())
}
