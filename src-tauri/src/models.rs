//! Thư viện model trên đĩa.
//!
//! Ứng dụng không kèm model AI nào. Mỗi gói là một thư mục trong
//! `%APPDATA%/MavikStudio/models/<id>/`; chỉ cần người dùng đặt tệp vào đó
//! (tải tay hoặc qua công cụ) là app nhận ra và bật tính năng tương ứng.
//! Nhờ vậy bản cài luôn nhẹ, và "đã cài" phản ánh đúng thực tế trên đĩa.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::db;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Chạy bằng mã có sẵn trong app (ví dụ Tesseract qua sidecar, hoặc OCR đám mây).
    Bundle,
    /// Phải có tệp trên đĩa mới dùng được.
    Download,
    /// Chạy trên máy chủ của nhà cung cấp, không tốn đĩa.
    Cloud,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSpec {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    pub tag: &'static str,
    /// Dung lượng ước tính khi tải (MB) — dùng cho nhãn "180 MB".
    pub mb: u32,
    pub source: Source,
    /// Tên tệp "chốt" — có tệp này nghĩa là gói đã sẵn sàng.
    pub probe: Option<&'static str>,
    /// Gợi ý tải về (repo / trang chủ).
    pub url: Option<&'static str>,
    /// Bật tính năng nào: ocr / inpaint / detect.
    pub feature: &'static str,
}

pub const PACKS: &[PackSpec] = &[
    PackSpec {
        id: "detect",
        name: "RT-DETR v2",
        kind: "Phát hiện bong bóng thoại",
        tag: "Nhẹ",
        mb: 42,
        source: Source::Bundle,
        probe: None,
        url: None,
        feature: "detect",
    },
    PackSpec {
        id: "segment",
        name: "CTD Text Mask",
        kind: "Tách vùng chữ",
        tag: "Nhẹ",
        mb: 60,
        source: Source::Bundle,
        probe: None,
        url: None,
        feature: "segment",
    },
    PackSpec {
        id: "ocr-jp",
        name: "Manga OCR",
        kind: "Nhận diện chữ Nhật (offline)",
        tag: "Nhẹ",
        mb: 180,
        source: Source::Download,
        probe: Some("config.json"),
        url: Some("https://huggingface.co/kha-white/manga-ocr-base"),
        feature: "ocr",
    },
    PackSpec {
        id: "ocr-tess",
        name: "Tesseract",
        kind: "OCR đa ngữ (offline)",
        tag: "Miễn phí",
        mb: 32,
        source: Source::Download,
        probe: Some("tesseract.exe"),
        url: Some("https://github.com/UB-Mannheim/tesseract/wiki"),
        feature: "ocr",
    },
    PackSpec {
        id: "ocr-rapid",
        name: "RapidOCR",
        kind: "OCR ONNX nhẹ cho CPU yếu",
        tag: "Nhẹ",
        mb: 48,
        source: Source::Download,
        probe: Some("ch_PP-OCRv4_det_infer.onnx"),
        url: Some("https://github.com/RapidAI/RapidOCR/releases"),
        feature: "ocr",
    },
    PackSpec {
        id: "ocr-pp",
        name: "PP-OCRv5",
        kind: "Nhận diện đa ngữ, chính xác cao",
        tag: "Mạnh",
        mb: 620,
        source: Source::Download,
        probe: Some("inference.json"),
        url: Some("https://github.com/PaddlePaddle/PaddleOCR"),
        feature: "ocr",
    },
    PackSpec {
        id: "inpaint",
        name: "LaMa Manga",
        kind: "Xoá chữ / vá nền",
        tag: "Mạnh",
        mb: 210,
        source: Source::Download,
        probe: Some("lama-manga-dynamic.onnx"),
        url: Some("https://github.com/advimman/lama"),
        feature: "inpaint",
    },
    PackSpec {
        id: "migan",
        name: "MI-GAN",
        kind: "Xoá chữ tốc độ cao",
        tag: "Nhẹ",
        mb: 90,
        source: Source::Download,
        probe: Some("migan.onnx"),
        url: Some("https://github.com/Picsart-AI-Research/MI-GAN"),
        feature: "inpaint",
    },
    PackSpec {
        id: "webgem",
        name: "AI Web Gem",
        kind: "Xoá SFX 3D qua Gemini",
        tag: "Đám mây",
        mb: 0,
        source: Source::Cloud,
        probe: None,
        url: None,
        feature: "inpaint",
    },
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: &'static str,
    pub tag: &'static str,
    pub mb: u32,
    pub source: Source,
    pub installed: bool,
    /// Dung lượng thật trên đĩa (MB, 1 chữ số thập phân).
    pub disk_mb: f64,
    pub path: String,
    pub probe: Option<&'static str>,
    pub url: Option<&'static str>,
    pub feature: &'static str,
}

pub fn models_dir() -> Result<PathBuf, String> {
    let dir = db::data_dir()?.join("models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn pack_dir(id: &str) -> Result<PathBuf, String> {
    let dir = models_dir()?.join(id);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(rd) = std::fs::read_dir(path) else {
        return 0;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() {
            total += dir_size(&p);
        } else if let Ok(meta) = entry.metadata() {
            total += meta.len();
        }
    }
    total
}

pub fn status(spec: &PackSpec) -> PackStatus {
    let dir = models_dir().map(|d| d.join(spec.id)).unwrap_or_default();
    let (installed, disk) = match spec.source {
        Source::Bundle => (true, 0),
        Source::Cloud => (true, 0),
        Source::Download => {
            let probe_ok = spec.probe.map(|p| dir.join(p).exists()).unwrap_or(false);
            // Không có tên tệp chốt thì chỉ cần thư mục có dữ liệu là đủ.
            let has_data = dir_size(&dir) > 0;
            let ok = if spec.probe.is_some() { probe_ok } else { has_data };
            (ok, if ok { dir_size(&dir) } else { 0 })
        }
    };
    PackStatus {
        id: spec.id,
        name: spec.name,
        kind: spec.kind,
        tag: spec.tag,
        mb: spec.mb,
        source: spec.source,
        installed,
        disk_mb: (disk as f64 / 1_048_576.0 * 10.0).round() / 10.0,
        path: dir.to_string_lossy().to_string(),
        probe: spec.probe,
        url: spec.url,
        feature: spec.feature,
    }
}

pub fn all_status() -> Vec<PackStatus> {
    PACKS.iter().map(status).collect()
}

