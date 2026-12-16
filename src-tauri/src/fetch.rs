//! Tải model AI thật về đĩa.
//!
//! Ứng dụng không nhúng model nào vào EXE. Mỗi model là một thư mục trong
//! `%APPDATA%/MavikStudio/models/<id>/`; tải về xong thì tính năng tương ứng
//! mới bật. Nhờ vậy bản cài vẫn nhẹ và "đã cài" luôn đúng với thực tế trên đĩa.
//!
//! Trước khi tải, UI hiển thị license + nguồn để người dùng đồng ý — không tải
//! ngầm sau lưng.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::Emitter;

use crate::models;

/// Một tệp cần tải cho một model.
pub struct FileSpec {
    /// Đường dẫn tương đối trong thư mục model (có thể có thư mục con).
    pub name: &'static str,
    /// Tên tệp trên máy chủ nếu khác `name`.
    pub remote: Option<&'static str>,
}

pub struct ModelSpec {
    pub id: &'static str,
    pub title: &'static str,
    pub purpose: &'static str,
    /// Thư mục con dưới `models/` — trùng `id` trong `models.rs`.
    pub dir: &'static str,
    pub base_url: &'static str,
    pub files: &'static [FileSpec],
    /// Tệp "chốt": có tệp này nghĩa là dùng được.
    pub probe: &'static str,
    pub size_mb: u32,
    pub license: &'static str,
    pub source: &'static str,
}

const LAMA: ModelSpec = ModelSpec {
    id: "inpaint",
    title: "LaMa Manga",
    purpose: "Xoá chữ và vá lại nền phía sau",
    dir: "inpaint",
    base_url: "https://huggingface.co/ogkalu/lama-manga-onnx-dynamic/resolve/main/",
    files: &[FileSpec {
        name: "lama-manga-dynamic.onnx",
        remote: None,
    }],
    probe: "lama-manga-dynamic.onnx",
    size_mb: 197,
    license: "Apache-2.0 (LaMa — Samsung AI Center)",
    source: "https://github.com/advimman/lama",
};

const DETECTOR: ModelSpec = ModelSpec {
    id: "detect",
    title: "RT-DETR Comic Text Detector",
    purpose: "Tìm bong bóng thoại và vùng chữ trên trang",
    dir: "detect",
    base_url: "https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/main/",
    files: &[FileSpec {
        name: "detector.onnx",
        remote: Some("detector-v4-s_int8.onnx"),
    }],
    probe: "detector.onnx",
    size_mb: 11,
    license: "Apache-2.0 (RT-DETR — Baidu / ogkalu)",
    source: "https://huggingface.co/ogkalu/comic-text-and-bubble-detector",
};

const MANGA_OCR: ModelSpec = ModelSpec {
    id: "ocr-jp",
    title: "Manga OCR Mobile",
    purpose: "Đọc chữ Nhật trong bong bóng thoại",
    dir: "ocr-jp",
    base_url: "https://huggingface.co/ogkalu/manga-ocr-mobile/resolve/main/",
    files: &[
        FileSpec {
            name: "encoder.onnx",
            remote: None,
        },
        FileSpec {
            name: "decoder_init.onnx",
            remote: None,
        },
        FileSpec {
            name: "decoder_step.onnx",
            remote: None,
        },
        FileSpec {
            name: "vocab.txt",
            remote: None,
        },
    ],
    probe: "encoder.onnx",
    size_mb: 62,
    license: "Apache-2.0 (Manga OCR — kha-white)",
    source: "https://huggingface.co/ogkalu/manga-ocr-mobile",
};

const LATIN_OCR: ModelSpec = ModelSpec {
    id: "ocr-latin",
    title: "PP-OCR Latin",
    purpose: "Đọc tiếng Anh, tiếng Việt và các ngôn ngữ dùng chữ Latin",
    dir: "ocr-latin",
    base_url: "https://huggingface.co/ogkalu/ppocr-v5-onnx/resolve/main/",
    files: &[
        FileSpec { name: "latin_PP-OCRv5_rec_mobile_infer.onnx", remote: None },
        FileSpec { name: "ppocrv5_latin_dict.txt", remote: None },
    ],
    probe: "latin_PP-OCRv5_rec_mobile_infer.onnx",
    size_mb: 8,
    license: "Apache-2.0 (PaddleOCR)",
    source: "https://huggingface.co/ogkalu/ppocr-v5-onnx",
};

const SERVER_OCR: ModelSpec = ModelSpec {
    id: "ocr-server", title: "PP-OCRv5 Server", purpose: "Tuỳ chọn nhận dạng tiếng Anh và tiếng Trung",
    dir: "ocr-server", base_url: "https://huggingface.co/PaddlePaddle/PP-OCRv5_server_rec_onnx/resolve/main/",
    files: &[
        FileSpec { name: "inference.onnx", remote: None },
        FileSpec { name: "ppocrv5_dict.txt", remote: Some("https://raw.githubusercontent.com/PaddlePaddle/PaddleOCR/main/ppocr/utils/dict/ppocrv5_dict.txt") },
    ],
    probe: "inference.onnx", size_mb: 85, license: "Apache-2.0 (PaddleOCR)",
    source: "https://huggingface.co/PaddlePaddle/PP-OCRv5_server_rec_onnx",
};

const BIG_LAMA: ModelSpec = ModelSpec {
    id: "inpaint-big", title: "Big-LaMa", purpose: "Tuỳ chọn vá nền tổng quát cho vùng rộng hoặc nền nhiều chi tiết",
    dir: "inpaint-big", base_url: "https://huggingface.co/smile-forge/big-lama-onnx/resolve/main/",
    files: &[FileSpec { name: "inpainter.onnx", remote: Some("inpainter/inpainter.onnx") }],
    probe: "inpainter.onnx", size_mb: 198, license: "Apache-2.0 (LaMa)",
    source: "https://huggingface.co/smile-forge/big-lama-onnx",
};

const CUDA_RUNTIME: ModelSpec = ModelSpec {
    id: "runtime-cuda", title: "ONNX Runtime NVIDIA (CUDA 13)",
    purpose: "Tăng tốc trên GPU NVIDIA từ 6 GB. Cần CUDA 13, cuDNN 9 và khởi động lại app.",
    dir: "runtime-cuda", base_url: "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/",
    files: &[
        FileSpec { name: "onnxruntime.dll", remote: None },
        FileSpec { name: "onnxruntime_providers_shared.dll", remote: None },
        FileSpec { name: "onnxruntime_providers_cuda.dll", remote: None },
    ],
    probe: "onnxruntime.dll", size_mb: 322, license: "MIT (ONNX Runtime — Microsoft)",
    source: "https://github.com/microsoft/onnxruntime/releases/tag/v1.32.0",
};

pub const SPECS: &[ModelSpec] = &[LAMA, DETECTOR, MANGA_OCR, LATIN_OCR, SERVER_OCR, BIG_LAMA, CUDA_RUNTIME];

/// ONNX Runtime — thư viện suy luận, tải riêng vì nặng.
pub const ORT_VERSION: &str = "1.32.0";
pub const ORT_URL: &str =
    "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-win-x64-1.32.0.zip";
pub const ORT_LICENSE: &str = "MIT (ONNX Runtime — Microsoft)";

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    SPECS.iter().find(|s| s.id == id)
}

/// Thư mục chứa tệp của một model (tạo nếu chưa có).
pub fn dir_for(id: &str) -> Result<PathBuf, String> {
    let spec = spec(id).ok_or_else(|| format!("Model không tồn tại: {id}"))?;
    let dir = models::models_dir()?.join(spec.dir);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Đường dẫn tới DLL ONNX Runtime. `ort` đọc biến môi trường này khi khởi tạo.
pub fn ort_dll() -> Result<PathBuf, String> {
    Ok(models::models_dir()?.join("runtime").join("onnxruntime.dll"))
}

pub fn ort_ready() -> bool {
    ort_dll().map(|p| p.exists()).unwrap_or(false)
}

/// Đảm bảo `ort` tìm thấy DLL trước lần tạo session đầu tiên.
pub fn prepare_ort() -> Result<(), String> {
    let dll = ort_dll()?;
    if !dll.exists() {
        return Err(
            "Chưa có ONNX Runtime. Hãy tải trong mục Model trước khi chạy tính năng này.".into(),
        );
    }
    // `ort` (load-dynamic) tìm theo biến môi trường; đặt mỗi lần để chắc chắn.
    std::env::set_var("ORT_DYLIB_PATH", &dll);
    Ok(())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    pub id: &'static str,
    pub title: &'static str,
    pub purpose: &'static str,
    pub size_mb: u32,
    pub license: &'static str,
    pub source: &'static str,
    pub installed: bool,
    pub path: String,
    /// Số tệp đã có / tổng số tệp.
    pub have: usize,
    pub total: usize,
    /// Dung lượng thật trên đĩa (MB).
    pub disk_mb: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub version: &'static str,
    pub license: &'static str,
    pub installed: bool,
    pub size_mb: u32,
    pub path: String,
}

fn file_count(dir: &Path) -> u64 {
    fn walk(p: &Path, total: &mut u64) {
        let Ok(rd) = std::fs::read_dir(p) else { return };
        for e in rd.flatten() {
            let path = e.path();
            if path.is_dir() {
                walk(&path, total);
            } else if let Ok(m) = e.metadata() {
                *total += m.len();
            }
        }
    }
    let mut t = 0u64;
    walk(dir, &mut t);
    t
}

pub fn info(id: &str) -> Option<ModelInfo> {
    let spec = spec(id)?;
    let dir = crate::ocr_native::model_directory(id).or_else(|| dir_for(id).ok())?;
    let have = spec
        .files
        .iter()
        .filter(|f| dir.join(f.name).is_file() || f.remote.is_some_and(|name| dir.join(name).is_file()))
        .count();
    let total = spec.files.len();
    let installed = have == total;
    Some(ModelInfo {
        id: spec.id,
        title: spec.title,
        purpose: spec.purpose,
        size_mb: spec.size_mb,
        license: spec.license,
        source: spec.source,
        installed,
        path: dir.to_string_lossy().to_string(),
        have,
        total,
        disk_mb: (file_count(&dir) as f64 / 1_048_576.0 * 10.0).round() / 10.0,
    })
}

pub fn all_info() -> Vec<ModelInfo> {
    SPECS.iter().filter_map(|s| info(s.id)).collect()
}

pub fn runtime_info() -> RuntimeInfo {
    let path = ort_dll().unwrap_or_default();
    let installed = path.exists();
    RuntimeInfo {
        version: ORT_VERSION,
        license: ORT_LICENSE,
        installed,
        size_mb: 12,
        path: path.to_string_lossy().to_string(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub id: String,
    /// "runtime" | "model"
    pub kind: String,
    pub file: String,
    pub file_index: usize,
    pub file_total: usize,
    pub received: u64,
    pub total: u64,
    pub percent: f32,
    pub message: String,
}

fn emit(app: &tauri::AppHandle, p: DownloadProgress) {
    let _ = app.emit("mavik://download", p);
}

/// Dung lượng còn trống của ổ chứa `dir` (byte).
///
/// std không có API này; trên Windows đọc qua `GetDiskFreeSpaceExW` của kernel32
/// (không spawn process), nơi khác dùng `df`. Lỗi thì trả `None` và bỏ kiểm tra.
fn free_bytes(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(
                dir: *const u16,
                free: *mut u64,
                total: *mut u64,
                total_free: *mut u64,
            ) -> i32;
        }
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = dir
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let (mut free, mut total, mut total_free) = (0u64, 0u64, 0u64);
        // SAFETY: con trỏ đến buffer hợp lệ, chuỗi kết thúc bằng NUL.
        let ok = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, &mut total, &mut total_free)
        };
        if ok == 0 {
            None
        } else {
            Some(free)
        }
    }
    #[cfg(not(windows))]
    {
        let out = std::process::Command::new("df").arg("-B1").arg(dir).output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        text.lines().nth(1)?.split_whitespace().nth(3)?.parse().ok()
    }
}

/// Tải một URL về đích, phát tiến độ thật theo từng chunk.
fn download_one(
    app: &tauri::AppHandle,
    url: &str,
    dest: &Path,
    id: &str,
    kind: &str,
    file: &str,
    file_index: usize,
    file_total: usize,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let client = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(600))
        .user_agent("MavikStudio/2.0")
        .build()
        .map_err(|e| e.to_string())?;

    let mut res = client
        .get(url)
        .send()
        .map_err(|e| format!("Không kết nối được {url}: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("HTTP {} — {url}", res.status().as_u16()));
    }
    let total = res.content_length().unwrap_or(0);

    // Máy hết chỗ: báo trước khi ghi 200 MB rồi mới vỡ giữa chừng.
    if total > 0 {
        if let Some(dir) = dest.parent() {
            if let Some(free) = free_bytes(dir) {
                if free < total + 64 * 1024 * 1024 {
                    return Err(format!(
                        "Ổ đĩa còn {:.1} GB, cần thêm {:.1} GB để tải {}.",
                        free as f64 / 1e9,
                        total as f64 / 1e9,
                        file
                    ));
                }
            }
        }
    }

    // Ghi ra .part rồi đổi tên, để tệp dở không bị coi là đã cài.
    let part = dest.with_extension("part");
    let mut out = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut buf = vec![0u8; 256 * 1024];
    let mut received: u64 = 0;
    let mut last_emit = 0u64;

    loop {
        let n = match res.read(&mut buf) {
            Ok(n) => n,
            Err(e) => {
                // Bỏ tệp dở để lần sau không tưởng nhầm là đã có.
                let _ = std::fs::remove_file(&part);
                return Err(format!("Đọc dữ liệu lỗi: {e}"));
            }
        };
        if n == 0 {
            break;
        }
        if let Err(e) = out.write_all(&buf[..n]) {
            drop(out);
            if let Err(rm_err) = std::fs::remove_file(&part) {
                tracing::warn!(%rm_err, "Không xoá được tệp tải dở");
            }
            return Err(e.to_string());
        }
        received += n as u64;
        // Báo tiến độ ~2 lần/giây để UI không bị ngộp.
        if received - last_emit > 512 * 1024 {
            last_emit = received;
            emit(
                app,
                DownloadProgress {
                    id: id.into(),
                    kind: kind.into(),
                    file: file.into(),
                    file_index,
                    file_total,
                    received,
                    total,
                    percent: if total > 0 {
                        (received as f32 / total as f32) * 100.0
                    } else {
                        0.0
                    },
                    message: format!(
                        "{file} · {:.1}/{} MB",
                        received as f64 / 1_048_576.0,
                        if total > 0 {
                            format!("{:.1}", total as f64 / 1_048_576.0)
                        } else {
                            "?".into()
                        }
                    ),
                },
            );
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    std::fs::rename(&part, dest).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn model_info(id: String) -> Result<ModelInfo, String> {
    info(&id).ok_or_else(|| format!("Model không tồn tại: {id}"))
}

#[tauri::command]
pub async fn model_list() -> Vec<ModelInfo> {
    all_info()
}

#[tauri::command]
pub async fn runtime_status() -> RuntimeInfo {
    runtime_info()
}

/// Tải ONNX Runtime (giải nén lấy onnxruntime.dll).
#[tauri::command]
pub async fn runtime_download(app: tauri::AppHandle) -> Result<RuntimeInfo, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<RuntimeInfo, String> {
        let root = models::models_dir()?.join("runtime");
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let zip = root.join("onnxruntime.zip");

        download_one(&app, ORT_URL, &zip, "runtime", "runtime", "onnxruntime.zip", 0, 1)?;

        // Giải nén chỉ tệp DLL cần thiết.
        let file = std::fs::File::open(&zip).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| format!("ZIP lỗi: {e}"))?;
        let mut found = false;
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = entry.name().to_string();
            if name == "onnxruntime.dll" || name.ends_with("/onnxruntime.dll") || name.ends_with("\\onnxruntime.dll") {
                let target = root.join("onnxruntime.dll");
                let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
                found = true;
                break;
            }
        }
        if !found {
            return Err("Gói tải về không chứa onnxruntime.dll".into());
        }
        if let Err(e) = std::fs::remove_file(&zip) {
            tracing::warn!(%e, "Không xoá được gói runtime.zip tạm");
        }
        prepare_ort()?;
        Ok(runtime_info())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Tải một model. Trả về trạng thái sau khi xong.
#[tauri::command]
pub async fn model_download(app: tauri::AppHandle, id: String) -> Result<ModelInfo, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<ModelInfo, String> {
        let spec = spec(&id).ok_or_else(|| format!("Model không tồn tại: {id}"))?;
        let dir = dir_for(&id)?;
        let total = spec.files.len();

        if id == "runtime-cuda" && !spec.files.iter().all(|file| dir.join(file.name).is_file()) {
            let archive_name = "onnxruntime-win-x64-gpu_cuda13-1.32.0.zip";
            let path = dir.join(archive_name);
            download_one(&app, &format!("{}{archive_name}", spec.base_url), &path, &id, "model", archive_name, 0, 1)?;
            let mut archive = zip::ZipArchive::new(std::fs::File::open(&path).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            for spec_file in spec.files {
                let index = archive.file_names().position(|name| name.rsplit('/').next() == Some(spec_file.name))
                    .ok_or_else(|| format!("Thiếu {} trong gói CUDA", spec_file.name))?;
                let mut entry = archive.by_index(index).map_err(|e| e.to_string())?;
                let dest = dir.join(spec_file.name);
                let temporary = dest.with_extension("extracting");
                let mut output = std::fs::File::create(&temporary).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut output).map_err(|e| e.to_string())?;
                drop(output);
                std::fs::rename(temporary, dest).map_err(|e| e.to_string())?;
            }
            drop(archive);
            if let Err(e) = std::fs::remove_file(&path) {
                tracing::warn!(%e, "Không xoá được gói CUDA zip tạm");
            }
        }

        for (i, f) in spec.files.iter().enumerate() {
            let dest = dir.join(f.name);
            if dest.exists() {
                continue;
            }
            let remote = f.remote.unwrap_or(f.name);
            let url = if remote.starts_with("https://") { remote.to_owned() } else { format!("{}{remote}", spec.base_url) };
            download_one(&app, &url, &dest, &id, "model", f.name, i, total)?;
        }

        if id == "inpaint-big" { crate::inpaint::unload(); }
        // Tải xong: báo cho panel model biết trạng thái đã đổi.
        let _ = app.emit("mavik://models-changed", &id);
        info(&id).ok_or_else(|| "Không đọc được trạng thái sau khi tải".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
