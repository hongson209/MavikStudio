//! Thư viện model trên đĩa.
//!
//! Ứng dụng không kèm model AI nào. Mỗi gói là một thư mục trong
//! `%APPDATA%/MavikStudio/models/<id>/`; chỉ cần người dùng đặt tệp vào đó
//! (tải tay hoặc qua công cụ) là app nhận ra và bật tính năng tương ứng.
//! Nhờ vậy bản cài luôn nhẹ, và "đã cài" phản ánh đúng thực tế trên đĩa.

use std::path::PathBuf;

use serde::Serialize;

use crate::db;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    /// Phải có tệp trên đĩa mới dùng được.
    Download,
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

pub const PACKS: &[PackSpec] = &[];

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

pub fn all_status() -> Vec<PackStatus> {
    crate::fetch::all_info()
        .into_iter()
        .map(|m| PackStatus {
            id: m.id,
            name: m.title,
            kind: m.purpose,
            tag: if m.installed { "Đã cài" } else { "Tải về" },
            mb: m.size_mb,
            source: Source::Download,
            installed: m.installed,
            disk_mb: m.disk_mb,
            path: m.path,
            probe: crate::fetch::spec(m.id).map(|s| s.probe),
            url: Some(m.source),
            feature: if m.id.starts_with("inpaint") {
                "inpaint"
            } else if m.id == "detect" {
                "detect"
            } else if m.id.starts_with("ocr") {
                "ocr"
            } else {
                "runtime"
            },
        })
        .collect()
}

