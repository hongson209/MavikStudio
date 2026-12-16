//! Xuất bản chương — PNG, CBZ, PDF, bảng tính CSV.
//!
//! Xuất ra **đúng ảnh người dùng thấy**: nền là `_clean.png` (đã vá chữ gốc),
//! chữ bản dịch được vẽ lại ngay lúc xuất nếu `bakeText` bật — không phụ thuộc
//! việc người dùng đã bấm "chèn chữ" cho từng trang hay chưa.
//!
//! PDF viết tay bằng DCTDecode (JPEG) — không kéo thêm crate PDF nào; mỗi
//! trang là một XObject ảnh, đúng chuẩn PDF 1.4 nên mọi trình đọc đều mở.

use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::db::{self, BlockRow};
use crate::import::Db;
use crate::render::{self, RenderRequest};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    pub chapter_id: String,
    /// `"png"` (thư mục ảnh) | `"cbz"` | `"pdf"` | `"csv"` (bảng song ngữ).
    pub format: String,
    /// Thư mục đích do người dùng chọn.
    pub dest: String,
    /// Vẽ chữ bản dịch lên ảnh trước khi xuất.
    #[serde(default = "yes")]
    pub bake_text: bool,
    /// Lấy nền `_clean.png` (đã xoá chữ gốc) thay vì ảnh gốc.
    #[serde(default = "yes")]
    pub use_cleaned: bool,
    /// Trang chưa dịch vẫn vẽ chữ gốc.
    #[serde(default)]
    pub include_untranslated: bool,
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub outline: String,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub path: String,
    pub files: usize,
    pub bytes: u64,
    pub pages: usize,
    /// Trang bị bỏ qua kèm lý do (thiếu tệp, ảnh hỏng…).
    pub skipped: Vec<String>,
    pub ms: u128,
}

struct PageJob {
    id: String,
    path: PathBuf,
    blocks: Vec<BlockRow>,
    index: usize,
}

/// Ảnh tốt nhất đang có cho một trang, không vẽ thêm gì.
fn best_source(src: &Path, page_id: &str) -> Result<PathBuf, String> {
    let clean = crate::inpaint::page_clean_path(page_id)?;
    let done = clean.with_file_name("done.png");
    Ok(if done.exists() { done } else if clean.exists() { clean } else { src.to_path_buf() })
}

fn safe_name(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_alphanumeric() || c == '-' || c == '_' || c == ' ' {
            out.push(c);
        } else {
            out.push('_');
        }
    }
    let trimmed = out.trim().trim_matches('_').to_string();
    if trimmed.is_empty() {
        "chuong".into()
    } else {
        trimmed
    }
}

/// Dựng ảnh cuối cùng của một trang theo tuỳ chọn xuất.
fn page_image(job: &PageJob, req: &ExportRequest) -> Result<image::RgbaImage, String> {
    if !req.bake_text {
        let src = if req.use_cleaned { best_source(&job.path, &job.id)? } else { job.path.clone() };
        return image::open(src)
            .map_err(|e| format!("Không đọc được ảnh trang {}: {e}", job.index + 1))
            .map(|i| i.to_rgba8());
    }
    let rreq = RenderRequest {
        page_id: job.id.clone(),
        use_cleaned: req.use_cleaned,
        font: req.font.clone(),
        color: req.color.clone(),
        outline: req.outline.clone(),
        outline_width: 2.0,
        include_untranslated: req.include_untranslated,
    };
    let mut img = if req.use_cleaned {
        let clean = crate::inpaint::page_clean_path(&job.id)?;
        if clean.exists() {
            image::open(&clean)
                .map_err(|e| format!("Không đọc được ảnh đã xoá chữ: {e}"))?
                .to_rgba8()
        } else {
            image::open(&job.path)
                .map_err(|e| format!("Không đọc được ảnh trang: {e}"))?
                .to_rgba8()
        }
    } else {
        image::open(&job.path)
            .map_err(|e| format!("Không đọc được ảnh trang: {e}"))?
            .to_rgba8()
    };
    // Trang không có bản dịch thì để nguyên ảnh — không vẽ chữ gốc đè lên.
    let has_text = job.blocks.iter().any(|b| !b.target_text.trim().is_empty());
    if has_text {
        render::draw_blocks(&mut img, &job.blocks, &rreq)?;
    }
    Ok(img)
}

fn to_rgb(img: &image::RgbaImage) -> image::RgbImage {
    let mut out = image::RgbImage::new(img.width(), img.height());
    for (x, y, p) in img.enumerate_pixels() {
        out.put_pixel(x, y, image::Rgb([p.0[0], p.0[1], p.0[2]]));
    }
    out
}

fn jpeg_bytes(img: &image::RgbaImage, quality: u8) -> Result<Vec<u8>, String> {
    let rgb = to_rgb(img);
    let mut buf: Vec<u8> = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality);
    enc.encode_image(&image::DynamicImage::ImageRgb8(rgb))
        .map_err(|e| format!("Không nén được JPEG: {e}"))?;
    Ok(buf)
}

// ---------------------------------------------------------------------------
// PDF tối giản (mỗi trang một ảnh JPEG)
// ---------------------------------------------------------------------------

struct Pdf {
    objs: Vec<Vec<u8>>,
}

impl Pdf {
    fn new() -> Self {
        Pdf { objs: Vec::new() }
    }

    /// Thêm object, trả về số hiệu (bắt đầu từ 1).
    fn push(&mut self, body: Vec<u8>) -> usize {
        self.objs.push(body);
        self.objs.len()
    }

    fn set(&mut self, num: usize, body: Vec<u8>) {
        self.objs[num - 1] = body;
    }

    fn finish(self, root: usize) -> Vec<u8> {
        let mut out: Vec<u8> = Vec::new();
        out.extend_from_slice(b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
        let mut offsets: Vec<usize> = Vec::with_capacity(self.objs.len());
        for (i, body) in self.objs.iter().enumerate() {
            offsets.push(out.len());
            out.extend_from_slice(format!("{} 0 obj\n", i + 1).as_bytes());
            out.extend_from_slice(body);
            out.extend_from_slice(b"\nendobj\n");
        }
        let xref_at = out.len();
        let n = self.objs.len() + 1;
        out.extend_from_slice(format!("xref\n0 {n}\n").as_bytes());
        out.extend_from_slice(b"0000000000 65535 f \n");
        for off in &offsets {
            out.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
        }
        out.extend_from_slice(
            format!(
                "trailer\n<< /Size {n} /Root {root} 0 R >>\nstartxref\n{xref_at}\n%%EOF\n"
            )
            .as_bytes(),
        );
        out
    }
}

pub fn pdf_bytes(pages: &[image::RgbaImage], title: &str) -> Result<Vec<u8>, String> {
    let mut pdf = Pdf::new();
    // 1 catalog, 2 pages — giữ chỗ trước để biết số hiệu.
    let catalog = pdf.push(Vec::new());
    let pages_obj = pdf.push(Vec::new());

    let mut kids: Vec<String> = Vec::new();
    for img in pages {
        let (w, h) = (img.width(), img.height());
        let jpg = jpeg_bytes(img, 92)?;
        let mut img_obj: Vec<u8> = Vec::new();
        img_obj.extend_from_slice(
            format!(
                "<< /Type /XObject /Subtype /Image /Width {w} /Height {h} \
                 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length {} >>\nstream\n",
                jpg.len()
            )
            .as_bytes(),
        );
        img_obj.extend_from_slice(&jpg);
        img_obj.extend_from_slice(b"\nendstream");
        let img_num = pdf.push(img_obj);

        let content = format!("q\n{w} 0 0 {h} 0 0 cm\n/Im0 Do\nQ\n");
        let content_num = pdf.push(
            format!(
                "<< /Length {} >>\nstream\n{}\nendstream",
                content.len(),
                content
            )
            .into_bytes(),
        );

        let page_num = pdf.push(
            format!(
                "<< /Type /Page /Parent {pages_obj} 0 R /MediaBox [0 0 {w} {h}] \
                 /Resources << /XObject << /Im0 {img_num} 0 R >> >> /Contents {content_num} 0 R >>"
            )
            .into_bytes(),
        );
        kids.push(format!("{page_num} 0 R"));
    }

    pdf.set(
        catalog,
        format!("<< /Type /Catalog /Pages {pages_obj} 0 R >>").into_bytes(),
    );
    let info_num = pdf.push(
        format!(
            "<< /Title ({}) /Producer (Mavik Studio) >>",
            title.replace('(', "\\(").replace(')', "\\)")
        )
        .into_bytes(),
    );
    pdf.set(
        pages_obj,
        format!(
            "<< /Type /Pages /Kids [{}] /Count {} >>",
            kids.join(" "),
            kids.len()
        )
        .into_bytes(),
    );
    // Gắn /Info vào trailer bằng cách thêm vào catalog (trình đọc nào cũng nhận).
    let root = catalog;
    let mut bytes = pdf.finish(root);
    // Chèn /Info vào trailer nếu có — sửa trực tiếp chuỗi trailer vừa ghi.
    let needle = format!("/Root {root} 0 R >>").into_bytes();
    if let Some(pos) = find_bytes(&bytes, &needle) {
        let insert = format!("/Root {root} 0 R /Info {info_num} 0 R >>").into_bytes();
        bytes.splice(pos..pos + needle.len(), insert);
        // startxref trỏ tới xref — offset của xref không đổi vì trailer nằm sau nó.
    }
    Ok(bytes)
}

fn find_bytes(hay: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || hay.len() < needle.len() {
        return None;
    }
    (0..=hay.len() - needle.len()).find(|&i| &hay[i..i + needle.len()] == needle)
}

// ---------------------------------------------------------------------------
// CSV song ngữ
// ---------------------------------------------------------------------------

fn csv_cell(s: &str) -> String {
    let clean = s.replace(['\r', '\n'], " ");
    if clean.contains([',', '"', ';']) {
        format!("\"{}\"", clean.replace('"', "\"\""))
    } else {
        clean
    }
}

/// Bảng song ngữ: mỗi khối chữ một dòng, có toạ độ để đối chiếu với ảnh.
pub fn csv_bytes(pages: &[(usize, Vec<BlockRow>)]) -> Vec<u8> {
    let mut out = String::new();
    // BOM để Excel nhận đúng UTF-8 tiếng Việt.
    out.push('\u{feff}');
    out.push_str("Trang,Thứ tự,X,Y,Rộng,Cao,Loại,Chữ gốc,Bản dịch\n");
    for (index, blocks) in pages {
        for (i, b) in blocks.iter().enumerate() {
            out.push_str(&format!(
                "{},{},{},{},{},{},{},{},{}\n",
                index + 1,
                i + 1,
                b.x.round() as i64,
                b.y.round() as i64,
                b.w.round() as i64,
                b.h.round() as i64,
                csv_cell(&b.kind),
                csv_cell(&b.source_text),
                csv_cell(&b.target_text),
            ));
        }
    }
    out.into_bytes()
}

// ---------------------------------------------------------------------------
// Lệnh
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn export_chapter(
    db: tauri::State<'_, Db>,
    req: ExportRequest,
) -> Result<ExportResult, String> {
    let (chapter_name, jobs) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let name: String = conn
            .query_row(
                "SELECT name FROM chapters WHERE id = ?1",
                rusqlite::params![req.chapter_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Không tìm thấy chương: {e}"))?;
        let pages = db::list_pages(&conn, &req.chapter_id)?;
        let mut jobs = Vec::with_capacity(pages.len());
        for (i, p) in pages.iter().enumerate() {
            jobs.push(PageJob {
                id: p.id.clone(),
                path: PathBuf::from(&p.path),
                blocks: db::list_blocks(&conn, &p.id)?,
                index: i,
            });
        }
        (name, jobs)
    };

    if jobs.is_empty() {
        return Err("Chương này không có trang nào.".into());
    }

    tauri::async_runtime::spawn_blocking(move || -> Result<ExportResult, String> {
        let started = std::time::Instant::now();
        let dest_root = PathBuf::from(&req.dest);
        if req.dest.trim().is_empty() {
            return Err("Chưa chọn thư mục xuất.".into());
        }
        std::fs::create_dir_all(&dest_root)
            .map_err(|e| format!("Không tạo được thư mục đích: {e}"))?;
        let folder = safe_name(&chapter_name);
        let mut skipped: Vec<String> = Vec::new();
        let mut files = 0usize;
        let mut bytes = 0u64;

        match req.format.as_str() {
            "csv" => {
                let rows: Vec<(usize, Vec<BlockRow>)> = jobs
                    .iter()
                    .map(|j| (j.index, j.blocks.clone()))
                    .collect();
                let data = csv_bytes(&rows);
                let path = dest_root.join(format!("{folder}-ban-dich.csv"));
                std::fs::write(&path, &data)
                    .map_err(|e| format!("Không ghi được CSV: {e}"))?;
                bytes = data.len() as u64;
                files = 1;
                Ok(ExportResult {
                    path: path.to_string_lossy().to_string(),
                    files,
                    bytes,
                    pages: jobs.len(),
                    skipped,
                    ms: started.elapsed().as_millis(),
                })
            }
            "webp" | "png" | "cbz" | "pdf" => {
                // Dựng ảnh từng trang trước (lỗi một trang không làm hỏng cả chương).
                let mut images: Vec<(usize, image::RgbaImage)> = Vec::new();
                for job in &jobs {
                    if !job.path.exists() {
                        skipped.push(format!("Trang {}: thiếu tệp", job.index + 1));
                        continue;
                    }
                    match page_image(job, &req) {
                        Ok(img) => images.push((job.index, img)),
                        Err(e) => skipped.push(format!("Trang {}: {e}", job.index + 1)),
                    }
                }
                if images.is_empty() {
                    return Err("Không dựng được ảnh trang nào để xuất.".into());
                }
                match req.format.as_str() {
                    "webp" | "png" => {
                        let dir = dest_root.join(&folder);
                        std::fs::create_dir_all(&dir)
                            .map_err(|e| format!("Không tạo được thư mục ảnh: {e}"))?;
                        for (i, img) in &images {
                            let path = dir.join(format!("{:03}.{}", i + 1, req.format));
                            img.save(&path)
                                .map_err(|e| format!("Không ghi được {}: {e}", req.format))?;
                            bytes += std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                            files += 1;
                        }
                        Ok(ExportResult {
                            path: dir.to_string_lossy().to_string(),
                            files,
                            bytes,
                            pages: jobs.len(),
                            skipped,
                            ms: started.elapsed().as_millis(),
                        })
                    }
                    "cbz" => {
                        let path = dest_root.join(format!("{folder}.cbz"));
                        let file = std::fs::File::create(&path)
                            .map_err(|e| format!("Không tạo được CBZ: {e}"))?;
                        let mut zip = zip::ZipWriter::new(file);
                        let opts: zip::write::SimpleFileOptions = zip::write::SimpleFileOptions::default()
                            .compression_method(zip::CompressionMethod::Deflated);
                        for (i, img) in &images {
                            let jpg = jpeg_bytes(img, 92)?;
                            zip.start_file(format!("{:03}.jpg", i + 1), opts)
                                .map_err(|e| format!("Lỗi ghi CBZ: {e}"))?;
                            zip.write_all(&jpg)
                                .map_err(|e| format!("Lỗi ghi CBZ: {e}"))?;
                        }
                        let info = format!(
                            "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n\
                             <ComicInfo><Title>{}</Title><PageCount>{}</PageCount>\
                             <Notes>Xuất bởi Mavik Studio</Notes></ComicInfo>\n",
                            xml_escape(&chapter_name),
                            images.len()
                        );
                        zip.start_file("ComicInfo.xml", opts)
                            .map_err(|e| format!("Lỗi ghi CBZ: {e}"))?;
                        zip.write_all(info.as_bytes())
                            .map_err(|e| format!("Lỗi ghi CBZ: {e}"))?;
                        zip.finish().map_err(|e| format!("Lỗi đóng CBZ: {e}"))?;
                        bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                        files = images.len() + 1;
                        Ok(ExportResult {
                            path: path.to_string_lossy().to_string(),
                            files,
                            bytes,
                            pages: jobs.len(),
                            skipped,
                            ms: started.elapsed().as_millis(),
                        })
                    }
                    _ => {
                        let path = dest_root.join(format!("{folder}.pdf"));
                        let imgs: Vec<image::RgbaImage> =
                            images.into_iter().map(|(_, i)| i).collect();
                        let data = pdf_bytes(&imgs, &chapter_name)?;
                        std::fs::write(&path, &data)
                            .map_err(|e| format!("Không ghi được PDF: {e}"))?;
                        Ok(ExportResult {
                            path: path.to_string_lossy().to_string(),
                            files: 1,
                            bytes: data.len() as u64,
                            pages: jobs.len(),
                            skipped,
                            ms: started.elapsed().as_millis(),
                        })
                    }
                }
            }
            other => Err(format!("Định dạng xuất chưa hỗ trợ: {other}")),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

// ---------------------------------------------------------------------------
// Kiểm tra bằng self-test: PDF/CBZ/CSV phải đúng cấu trúc tệp
// ---------------------------------------------------------------------------

/// Đọc ngược tệp PDF do ta vừa ghi: kiểm tra header, số trang và xref.
pub fn verify_pdf(bytes: &[u8]) -> Result<usize, String> {
    if !bytes.starts_with(b"%PDF-1.4") {
        return Err("PDF thiếu header".into());
    }
    if !bytes.ends_with(b"%%EOF\n") {
        return Err("PDF thiếu %%EOF".into());
    }
    let text = String::from_utf8_lossy(bytes);
    let count = text
        .split("/Type /Page /Parent")
        .count()
        .saturating_sub(1);
    let startxref = text
        .rfind("startxref")
        .ok_or("PDF thiếu startxref")?;
    let tail = &text[startxref + 9..];
    let offset: usize = tail
        .trim_start()
        .split_whitespace()
        .next()
        .and_then(|s| s.parse().ok())
        .ok_or("startxref không phải số")?;
    if offset >= bytes.len() {
        return Err("startxref trỏ ngoài tệp".into());
    }
    if !bytes[offset..].starts_with(b"xref") {
        return Err("startxref không trỏ tới bảng xref".into());
    }
    Ok(count)
}
