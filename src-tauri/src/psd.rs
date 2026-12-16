//! PSD — xuất nhiều layer và nhập ảnh gộp.
//!
//! **Xuất:** tệp PSD 1.0 thật, 3 kênh màu + alpha, hai layer:
//! `Nền` (ảnh đã vá chữ) và `Chữ` (bản dịch vẽ trên canvas trong suốt), cộng
//! ảnh gộp ở phần image data để trình đọc nào không đọc layer vẫn thấy trang.
//! Kênh ghi **không nén** (compression 0) — tệp lớn hơn nhưng không phụ thuộc
//! thuật toán PackBits khi ghi; Photoshop / GIMP / Krita đều mở.
//!
//! **Nhập:** đọc ảnh gộp (flattened) từ PSD — hỗ trợ cả raw và RLE — rồi thêm
//! thành một trang mới trong chương. Layer rời không nhập vì mỗi layer PSD chỉ
//! là một phần của trang, ghép lại cần quy tắc blend của Photoshop.

use std::io::Cursor;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::db;
use crate::import::Db;
use crate::render::{self, RenderRequest};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdExportRequest {
    pub page_id: String,
    /// Thư mục đích; rỗng = ghi cạnh tệp trang.
    #[serde(default)]
    pub dest: String,
    #[serde(default = "yes")]
    pub use_cleaned: bool,
    /// Vẽ bản dịch thành layer `Chữ`.
    #[serde(default = "yes")]
    pub bake_text: bool,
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
pub struct PsdExportResult {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub layers: usize,
    pub bytes: u64,
    pub ms: u128,
}

// ---------------------------------------------------------------------------
// Ghi PSD
// ---------------------------------------------------------------------------

fn be16(v: u16, out: &mut Vec<u8>) {
    out.extend_from_slice(&v.to_be_bytes());
}

fn be32(v: u32, out: &mut Vec<u8>) {
    out.extend_from_slice(&v.to_be_bytes());
}

fn be16s(v: i16, out: &mut Vec<u8>) {
    out.extend_from_slice(&v.to_be_bytes());
}

fn be32s(v: i32, out: &mut Vec<u8>) {
    out.extend_from_slice(&v.to_be_bytes());
}

/// Chuỗi Pascal đệm cho đủ bội số 4 byte (đúng yêu cầu layer name của PSD).
fn pascal4(name: &str, out: &mut Vec<u8>) {
    let bytes = name.as_bytes();
    let take = bytes.len().min(255);
    out.push(take as u8);
    out.extend_from_slice(&bytes[..take]);
    let written = 1 + take;
    let pad = (4 - (written % 4)) % 4;
    for _ in 0..pad {
        out.push(0);
    }
}

fn channels_of(img: &image::RgbaImage) -> Vec<(i16, Vec<u8>)> {
    let (w, h) = (img.width() as usize, img.height() as usize);
    let mut r = Vec::with_capacity(w * h);
    let mut g = Vec::with_capacity(w * h);
    let mut b = Vec::with_capacity(w * h);
    let mut a = Vec::with_capacity(w * h);
    for p in img.pixels() {
        r.push(p.0[0]);
        g.push(p.0[1]);
        b.push(p.0[2]);
        a.push(p.0[3]);
    }
    vec![(0, r), (1, g), (2, b), (-1, a)]
}

/// Dựng tệp PSD từ danh sách layer (dưới → trên) + ảnh gộp.
pub fn build_psd(
    width: u32,
    height: u32,
    layers: &[(String, image::RgbaImage)],
    composite: &image::RgbaImage,
) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("Kích thước ảnh không hợp lệ.".into());
    }
    let mut out: Vec<u8> = Vec::with_capacity(1024 * 1024);
    // --- header
    out.extend_from_slice(b"8BPS");
    be16(1, &mut out); // version
    out.extend_from_slice(&[0u8; 6]); // reserved
    be16(4, &mut out); // channels
    be32(height, &mut out);
    be32(width, &mut out);
    be16(8, &mut out); // depth
    be16(3, &mut out); // RGB

    // --- color mode data / image resources: rỗng
    be32(0, &mut out);
    be32(0, &mut out);

    // --- layer and mask info
    let mut layer_records: Vec<u8> = Vec::new();
    let mut channel_data: Vec<u8> = Vec::new();
    for (name, img) in layers {
        if img.width() != width || img.height() != height {
            return Err("Layer không cùng kích thước với trang.".into());
        }
        let chans = channels_of(img);
        // record
        be32s(0, &mut layer_records); // top
        be32s(0, &mut layer_records); // left
        be32s(height as i32, &mut layer_records); // bottom
        be32s(width as i32, &mut layer_records); // right
        be16(chans.len() as u16, &mut layer_records);
        for (id, _) in &chans {
            be16s(*id, &mut layer_records);
            be32(2 + width * height, &mut layer_records); // u16 compression + raw
        }
        layer_records.extend_from_slice(b"8BIM");
        layer_records.extend_from_slice(b"norm");
        layer_records.push(255); // opacity
        layer_records.push(0); // clipping
        layer_records.push(0); // flags
        layer_records.push(0); // filler
        // extra data: mask (0), blending ranges (0), name
        let mut extra: Vec<u8> = Vec::new();
        be32(0, &mut extra);
        be32(0, &mut extra);
        pascal4(name, &mut extra);
        be32(extra.len() as u32, &mut layer_records);
        layer_records.extend_from_slice(&extra);
        // channel data
        for (_, plane) in chans {
            be16(0, &mut channel_data); // compression = raw
            channel_data.extend_from_slice(&plane);
        }
    }

    let mut layer_info: Vec<u8> = Vec::new();
    be16s(layers.len() as i16, &mut layer_info);
    layer_info.extend_from_slice(&layer_records);
    layer_info.extend_from_slice(&channel_data);

    let mut layer_and_mask: Vec<u8> = Vec::new();
    be32(layer_info.len() as u32, &mut layer_and_mask);
    layer_and_mask.extend_from_slice(&layer_info);
    be32(0, &mut layer_and_mask); // global layer mask info

    be32(layer_and_mask.len() as u32, &mut out);
    out.extend_from_slice(&layer_and_mask);

    // --- image data (ảnh gộp, raw, planar)
    be16(0, &mut out);
    for (_, plane) in channels_of(composite) {
        out.extend_from_slice(&plane);
    }
    Ok(out)
}

#[tauri::command]
pub async fn psd_export(
    db: tauri::State<'_, Db>,
    req: PsdExportRequest,
) -> Result<PsdExportResult, String> {
    let (src, blocks) = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        let src: String = conn
            .query_row(
                "SELECT path FROM pages WHERE id = ?1",
                rusqlite::params![req.page_id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Không tìm thấy trang: {e}"))?;
        (src, db::list_blocks(&conn, &req.page_id)?)
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<PsdExportResult, String> {
        let started = std::time::Instant::now();
        let src_path = PathBuf::from(&src);
        if !src_path.exists() {
            return Err(format!("Tệp trang không còn ở đĩa: {src}"));
        }
        let clean = crate::inpaint::page_clean_path(&req.page_id)?;
        let base_path = if req.use_cleaned && clean.exists() {
            clean.clone()
        } else {
            src_path.clone()
        };
        let base = image::open(&base_path)
            .map_err(|e| format!("Không đọc được ảnh trang: {e}"))?
            .to_rgba8();
        let (w, h) = (base.width(), base.height());

        let mut overlay = image::RgbaImage::from_pixel(w, h, image::Rgba([0, 0, 0, 0]));
        let mut has_text = false;
        if req.bake_text {
            let rreq = RenderRequest {
                page_id: req.page_id.clone(),
                use_cleaned: false,
                font: req.font.clone(),
                color: req.color.clone(),
                outline: req.outline.clone(),
                outline_width: 2.0,
                include_untranslated: false,
            };
            let (drawn, _) = render::draw_blocks(&mut overlay, &blocks, &rreq)?;
            has_text = drawn > 0;
        }

        let mut composite = base.clone();
        image::imageops::overlay(&mut composite, &overlay, 0, 0);

        let mut layers: Vec<(String, image::RgbaImage)> = vec![("Nen".to_string(), base)];
        if has_text {
            layers.push(("Chu".to_string(), overlay));
        }
        let data = build_psd(w, h, &layers, &composite)?;

        let stem = src_path
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_else(|| "page".into());
        let dir = if req.dest.trim().is_empty() {
            src_path.parent().unwrap_or(Path::new(".")).to_path_buf()
        } else {
            PathBuf::from(&req.dest)
        };
        std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục: {e}"))?;
        let path = dir.join(format!("{stem}.psd"));
        std::fs::write(&path, &data).map_err(|e| format!("Không ghi được PSD: {e}"))?;

        Ok(PsdExportResult {
            path: path.to_string_lossy().to_string(),
            width: w,
            height: h,
            layers: layers.len(),
            bytes: data.len() as u64,
            ms: started.elapsed().as_millis(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Đọc PSD (chỉ ảnh gộp)
// ---------------------------------------------------------------------------

fn read_u16(c: &mut Cursor<Vec<u8>>) -> Result<u16, String> {
    let mut b = [0u8; 2];
    std::io::Read::read_exact(c, &mut b).map_err(|e| format!("PSD cụt: {e}"))?;
    Ok(u16::from_be_bytes(b))
}

fn read_u32(c: &mut Cursor<Vec<u8>>) -> Result<u32, String> {
    let mut b = [0u8; 4];
    std::io::Read::read_exact(c, &mut b).map_err(|e| format!("PSD cụt: {e}"))?;
    Ok(u32::from_be_bytes(b))
}

fn read_exact(c: &mut Cursor<Vec<u8>>, n: usize) -> Result<Vec<u8>, String> {
    let mut buf = vec![0u8; n];
    std::io::Read::read_exact(c, &mut buf).map_err(|e| format!("PSD cụt: {e}"))?;
    Ok(buf)
}

/// Giải nén một hàng PackBits (RLE của PSD).
fn unpack_row(src: &[u8], out: &mut Vec<u8>, width: usize) {
    let mut i = 0usize;
    while i < src.len() && out.len() < width {
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let count = n as usize + 1;
            let end = (i + count).min(src.len());
            out.extend_from_slice(&src[i..end]);
            i = end;
        } else if n != -128 {
            let count = (1 - n as i32) as usize;
            if i < src.len() {
                let v = src[i];
                i += 1;
                for _ in 0..count {
                    if out.len() >= width {
                        break;
                    }
                    out.push(v);
                }
            }
        }
    }
}

/// Đọc ảnh gộp của PSD thành RGBA.
pub fn decode_psd(data: &[u8]) -> Result<image::RgbaImage, String> {
    let mut c = Cursor::new(data.to_vec());
    let sig = read_exact(&mut c, 4)?;
    if &sig != b"8BPS" {
        return Err("Không phải tệp PSD (thiếu chữ ký 8BPS).".into());
    }
    let version = read_u16(&mut c)?;
    if version != 1 {
        return Err(format!("Chỉ hỗ trợ PSD version 1 (gặp {version})."));
    }
    read_exact(&mut c, 6)?; // reserved
    let channels = read_u16(&mut c)? as usize;
    let height = read_u32(&mut c)?;
    let width = read_u32(&mut c)?;
    let depth = read_u16(&mut c)?;
    let mode = read_u16(&mut c)?;
    if depth != 8 {
        return Err(format!("Chỉ hỗ trợ PSD 8-bit/kênh (gặp {depth}-bit)."));
    }
    if mode != 3 {
        return Err("Chỉ hỗ trợ PSD hệ màu RGB.".into());
    }
    if width == 0 || height == 0 || channels < 3 {
        return Err("PSD không có kênh màu hợp lệ.".into());
    }
    // color mode data
    let len = read_u32(&mut c)? as usize;
    read_exact(&mut c, len)?;
    // image resources
    let len = read_u32(&mut c)? as usize;
    read_exact(&mut c, len)?;
    // layer and mask info
    let len = read_u32(&mut c)? as usize;
    read_exact(&mut c, len)?;

    let compression = read_u16(&mut c)?;
    let (w, h) = (width as usize, height as usize);
    let mut planes: Vec<Vec<u8>> = Vec::with_capacity(channels);
    match compression {
        0 => {
            for _ in 0..channels {
                planes.push(read_exact(&mut c, w * h)?);
            }
        }
        1 => {
            // Bảng độ dài từng hàng của từng kênh.
            let mut counts: Vec<Vec<usize>> = Vec::with_capacity(channels);
            for _ in 0..channels {
                let mut row = Vec::with_capacity(h);
                for _ in 0..h {
                    row.push(read_u16(&mut c)? as usize);
                }
                counts.push(row);
            }
            for ch in 0..channels {
                let mut plane = Vec::with_capacity(w * h);
                for y in 0..h {
                    let n = counts[ch][y];
                    let row = read_exact(&mut c, n)?;
                    let mut out_row: Vec<u8> = Vec::with_capacity(w);
                    unpack_row(&row, &mut out_row, w);
                    if out_row.len() < w {
                        out_row.resize(w, 255);
                    }
                    plane.extend_from_slice(&out_row);
                }
                planes.push(plane);
            }
        }
        other => return Err(format!("Kiểu nén PSD chưa hỗ trợ: {other}")),
    }

    let mut img = image::RgbaImage::new(width, height);
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let r = planes[0][i];
            let g = planes[1][i];
            let b = planes[2][i];
            let a = if channels >= 4 { planes[3][i] } else { 255 };
            img.put_pixel(x as u32, y as u32, image::Rgba([r, g, b, a]));
        }
    }
    Ok(img)
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdImportRequest {
    pub path: String,
    pub chapter_id: String,
    /// Chèn ngay sau trang này; rỗng = cuối chương.
    #[serde(default)]
    pub after_page_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdImportResult {
    pub page_id: String,
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub ms: u128,
}

#[tauri::command]
pub async fn psd_import(
    db: tauri::State<'_, Db>,
    req: PsdImportRequest,
) -> Result<PsdImportResult, String> {
    let started = std::time::Instant::now();
    let data = std::fs::read(&req.path).map_err(|e| format!("Không đọc được tệp: {e}"))?;
    let img = decode_psd(&data)?;
    let (w, h) = (img.width(), img.height());

    let dir = db::data_dir()?.join("imports");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục: {e}"))?;
    let page_id = uuid::Uuid::new_v4().to_string();
    let out = dir.join(format!("{page_id}.png"));
    img.save(&out)
        .map_err(|e| format!("Không ghi được ảnh trang: {e}"))?;

    let conn = db.0.lock().map_err(|e| e.to_string())?;
    let position: i64 = if req.after_page_id.is_empty() {
        conn.query_row(
            "SELECT COALESCE(MAX(position) + 1, 0) FROM pages WHERE chapter_id = ?1",
            rusqlite::params![req.chapter_id],
            |r| r.get(0),
        )
        .unwrap_or(0)
    } else {
        let base: i64 = conn
            .query_row(
                "SELECT position FROM pages WHERE id = ?1",
                rusqlite::params![req.after_page_id],
                |r| r.get(0),
            )
            .unwrap_or(-1);
        conn.execute(
            "UPDATE pages SET position = position + 1 WHERE chapter_id = ?1 AND position > ?2",
            rusqlite::params![req.chapter_id, base],
        )
        .map_err(|e| e.to_string())?;
        base + 1
    };
    db::insert_page(&conn, &page_id, &req.chapter_id, position, &out.to_string_lossy(), w, h)?;
    let n: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM pages WHERE chapter_id = ?1",
            rusqlite::params![req.chapter_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    conn.execute(
        "UPDATE chapters SET page_count = ?2 WHERE id = ?1",
        rusqlite::params![req.chapter_id, n],
    )
    .ok();

    Ok(PsdImportResult {
        page_id,
        path: out.to_string_lossy().to_string(),
        width: w,
        height: h,
        ms: started.elapsed().as_millis(),
    })
}
