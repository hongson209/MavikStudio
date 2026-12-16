//! Mavik Studio — lõi ứng dụng (Tauri 2 + Rust).
//!
//! Lớp này giữ những việc mà JS không làm tốt: I/O ảnh, SQLite, quét thư mục,
//! gọi HTTP tới nhà cung cấp AI. Toàn bộ giao diện nằm ở lớp React.

mod db;
mod draw;
mod export;
mod fetch;
mod import;
mod inpaint;
mod models;
mod ocr;
mod ocr_native;
mod pages;
mod provider;
mod psd;
mod qc;
mod ratelimit;
mod render;
mod selftest;
mod thumb;
mod translate;
mod transcript;

use std::sync::Mutex;

use serde::Serialize;
use tauri::Manager;

use import::Db;
use translate::CancelFlag;

/// Nhãn ngôn ngữ dùng cho prompt dịch.
pub const LANG_LABEL: &[(&str, &str)] = &[
    ("ja", "tiếng Nhật"),
    ("ko", "tiếng Hàn"),
    ("zh", "tiếng Trung"),
    ("en", "tiếng Anh"),
    ("vi", "tiếng Việt"),
    ("th", "tiếng Thái"),
    ("id", "tiếng Indonesia"),
    ("es", "tiếng Tây Ban Nha"),
    ("fr", "tiếng Pháp"),
    ("de", "tiếng Đức"),
    ("ru", "tiếng Nga"),
    ("pt", "tiếng Bồ Đào Nha"),
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
    pub platform: &'static str,
    pub data_dir: String,
    pub models_dir: String,
    pub nvidia: Option<NvidiaGpu>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NvidiaGpu { name: String, memory_mib: u32, device: i32 }

fn nvidia_gpu() -> Option<&'static NvidiaGpu> {
    static GPU: std::sync::OnceLock<Option<NvidiaGpu>> = std::sync::OnceLock::new();
    GPU.get_or_init(|| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            use std::path::PathBuf;
            let paths = [
                std::env::var_os("SystemRoot").map(|root| PathBuf::from(root).join("System32/nvidia-smi.exe")),
                std::env::var_os("ProgramFiles").map(|root| PathBuf::from(root).join("NVIDIA Corporation/NVSMI/nvidia-smi.exe")),
            ];
            let binary = paths.into_iter().flatten().find(|path| path.is_file())?;
            let output = std::process::Command::new(binary).creation_flags(0x08000000)
                .args(["--query-gpu=index,name,memory.total,compute_cap", "--format=csv,noheader,nounits"]).output().ok()?;
            if !output.status.success() { return None; }
            return String::from_utf8_lossy(&output.stdout).lines().filter_map(|line| {
                let mut values = line.splitn(4, ',').map(str::trim);
                let gpu = NvidiaGpu { device: values.next()?.parse().ok()?, name: values.next()?.to_owned(), memory_mib: values.next()?.parse().ok()? };
                (values.next()?.parse::<f32>().ok()? >= 7.5).then_some(gpu)
            }).filter(|gpu| gpu.memory_mib >= 6144).max_by_key(|gpu| gpu.memory_mib);
        }
        #[cfg(not(windows))]
        None
    }).as_ref()
}

fn cuda_path() -> Option<std::path::PathBuf> {
    nvidia_gpu()?;
    let spec = fetch::spec("runtime-cuda")?;
    let dir = models::models_dir().ok()?.join(spec.dir);
    spec.files.iter().all(|file| dir.join(file.name).is_file()).then(|| dir.join(spec.probe))
}

/// Môi trường ONNX Runtime dùng chung cho mọi session.
///
/// `ort` 2.x (load-dynamic) chỉ nạp DLL một lần cho cả tiến trình. Ta nạp đúng
/// tệp trong thư mục model của app — không phụ thuộc biến môi trường của máy.
static ORT_ENV: std::sync::OnceLock<ort::environment::Environment> = std::sync::OnceLock::new();
static CUDA_IN_USE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn cuda_in_use() -> bool { CUDA_IN_USE.load(std::sync::atomic::Ordering::Relaxed) }

pub fn ort_env() -> Result<&'static ort::environment::Environment, String> {
    if let Some(env) = ORT_ENV.get() {
        return Ok(env);
    }
    let cpu = fetch::ort_dll()?;
    let dll = cuda_path().unwrap_or_else(|| cpu.clone());
    if !dll.exists() {
        return Err(
            "Chưa có ONNX Runtime. Hãy tải trong mục Model trước khi chạy tính năng này.".into(),
        );
    }
    let (init, cuda) = match ort::init_from(&dll) {
        Ok(init) => (Ok(init), dll != cpu),
        Err(_) if dll != cpu && cpu.is_file() => (ort::init_from(&cpu), false),
        Err(error) => (Err(error), false),
    };
    let built = init
        .map_err(|e| format!("Không nạp được ONNX Runtime ({}): {e}", dll.display()))?
        .build()
        .map_err(|e| format!("Khởi tạo ONNX Runtime lỗi: {e}"))?;
    // Nếu một luồng khác vừa thắng cuộc đua thì vẫn dùng cái đã có.
    if ORT_ENV.set(built).is_ok() { CUDA_IN_USE.store(cuda, std::sync::atomic::Ordering::Relaxed); }
    ORT_ENV
        .get()
        .ok_or_else(|| "Không giữ được ONNX Runtime".to_string())
}

pub(crate) fn load_onnx(path: &std::path::Path) -> Result<ort::session::Session, String> {
    use ort::session::Session;
    let env = ort_env()?;
    let builder = || Session::builder(env).map_err(|e| e.to_string())?
        .with_intra_threads(2).map_err(|e| e.to_string());
    if let Some(gpu) = nvidia_gpu().filter(|_| cuda_in_use()) {
        let provider = ort::ep::CUDA::default().with_device_id(gpu.device).with_memory_limit(2 * 1024 * 1024 * 1024).build().error_on_failure();
        let attempt = builder()?.with_execution_providers([provider]).map_err(|e| e.to_string())
            .and_then(|mut builder| builder.commit_from_file(path).map_err(|e| e.to_string()));
        match attempt {
            Ok(session) => return Ok(session),
            Err(error) => tracing::warn!(%error, "CUDA unavailable for this model; using CPU"),
        }
    }
    builder()?.commit_from_file(path).map_err(|e| format!("{}: {e}", path.display()))
}

#[tauri::command]
async fn app_info() -> Result<AppInfo, String> {
    tauri::async_runtime::spawn_blocking(|| AppInfo {
        name: "Mavik Studio",
        version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        data_dir: db::data_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        models_dir: models::models_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default(),
        nvidia: nvidia_gpu().cloned(),
    }).await.map_err(|e| e.to_string())
}

/// Mở thư mục dữ liệu trong Explorer / Finder.
#[tauri::command]
fn open_data_dir(app: tauri::AppHandle) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = db::data_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// Giải mã data URL PNG do frontend cắt từ atlas bong bóng — không cần dependency base64.
fn decode_b64(s: &str) -> Result<Vec<u8>, String> {
    let clean: Vec<u8> = s
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
        .collect();
    if clean.len() % 4 == 1 {
        return Err("base64 không hợp lệ".into());
    }
    let val = |c: u8| -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity(clean.len() * 3 / 4);
    for chunk in clean.chunks(4) {
        let mut v = [0u8; 4];
        let mut n = 0;
        for (i, &c) in chunk.iter().enumerate() {
            v[i] = val(c).ok_or_else(|| "base64 không hợp lệ".to_string())?;
            n = i + 1;
        }
        let bits = ((v[0] as u32) << 18)
            | ((v[1] as u32) << 12)
            | ((v[2] as u32) << 6)
            | (v[3] as u32);
        out.push((bits >> 16) as u8);
        if n > 2 {
            out.push((bits >> 8) as u8);
        }
        if n > 3 {
            out.push(bits as u8);
        }
    }
    Ok(out)
}

/// Lưu một mẫu bong bóng đã cắt về đĩa để lệnh `page_draw` dán ảnh đọc được.
#[tauri::command]
fn save_temp_image(data_url: String) -> Result<String, String> {
    let body = data_url.split(',').nth(1).unwrap_or(&data_url);
    let bytes = decode_b64(body)?;
    if bytes.is_empty() {
        return Err("Ảnh bong bóng rỗng.".into());
    }
    let dir = db::data_dir()?.join("bubbles");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("bubble-{}.png", uuid::Uuid::new_v4()));
    std::fs::write(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

/// Danh sách tên lệnh đã đăng ký cho frontend.
///
/// Lấy từ **cùng một danh sách** với `invoke_handler` nên không thể lệch —
/// self-test dùng hàm này để bắt lỗi đặt tên lệnh (frontend gọi tên không
/// tồn tại ⇒ lỗi chỉ hiện ra khi người dùng bấm nút).
pub fn registered_commands() -> Vec<String> {
    vec![
        "app_info",
        "open_data_dir",
        "save_temp_image",
        "scan_folder",
        "scan_paths",
        "import_folder",
        "import_images",
        "import_archive",
        "import_url",
        "list_projects",
        "delete_project",
        "list_chapters",
        "list_pages",
        "delete_chapter",
        "list_blocks",
        "save_blocks",
        "model_packs",
        "model_remove",
        "model_open_folder",
        "model_info",
        "model_list",
        "model_download",
        "runtime_status",
        "runtime_download",
        "page_erase",
        "ocr_detect_page",
        "page_reset",
        "page_undo",
        "smart_mask",
        "smart_read",
        "page_pick",
        "page_paint",
        "page_draw",
        "inpaint_status",
        "inpaint_warm",
        "page_render",
        "font_list",
        "font_upload",
        "page_thumb",
        "cache_info",
        "cache_clear",
        "provider_probe",
        "chat_completion",
        "translate_free",
        "translate_chapter",
        "export_transcript",
        "import_transcript",
        "cancel_translation",
        // xuất bản / trang / soát lỗi / PSD
        "export_chapter",
        "page_split",
        "page_merge",
        "page_delete",
        "qc_scan",
        "qc_replace",
        "psd_export",
        "psd_import",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

pub fn run() {
    // `--selftest [thư mục]` chạy kiểm tra lõi rồi thoát (không mở cửa sổ).
    let argv: Vec<String> = std::env::args().collect();
    if argv.iter().any(|a| a == "--demo-erase") {
        std::process::exit(selftest::run_demo_erase(&argv));
    }
    if let Some(index) = argv.iter().position(|arg| arg == "--review-pages") {
        let result = selftest::review_pages(&argv[index + 1..]);
        if let Err(error) = &result {
            eprintln!("{error}");
        }
        std::process::exit(i32::from(result.is_err()));
    }
    if let Some(dir) = selftest::is_selftest_arg(&argv) {
        std::process::exit(selftest::run(dir));
    }

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "mavik=info".into()),
        )
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let conn = db::open()?;
            app.manage(Db(std::sync::Arc::new(Mutex::new(conn))));
            app.manage(CancelFlag::default());
            if let Some(window) = app.get_webview_window("main") { let _ = window.center(); }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            open_data_dir,
            save_temp_image,
            // nhập truyện
            import::scan_folder,
            import::scan_paths,
            import::import_folder,
            import::import_images,
            import::import_archive,
            import::import_url,
            import::list_projects,
            import::delete_project,
            import::list_chapters,
            import::list_pages,
            import::delete_chapter,
            import::list_blocks,
            import::save_blocks,
            // model
            import::model_packs,
            import::model_remove,
            import::model_open_folder,
            // tải model thật
            fetch::model_info,
            fetch::model_list,
            fetch::model_download,
            fetch::runtime_status,
            fetch::runtime_download,
            // xoá chữ + chèn chữ
            inpaint::page_erase,
            ocr::ocr_detect_page,
            inpaint::page_reset,
            inpaint::page_undo,
            inpaint::smart_mask,
            inpaint::smart_read,
            inpaint::page_pick,
            inpaint::page_paint,
            draw::page_draw,
            inpaint::inpaint_status,
            inpaint::inpaint_warm,
            render::page_render,
            render::font_list,
            render::font_upload,
            // ảnh nhỏ + cache
            thumb::page_thumb,
            thumb::cache_info,
            thumb::cache_clear,
            // nhà cung cấp AI
            provider::provider_probe,
            provider::chat_completion,
            provider::translate_free,
            // dịch
            translate::translate_chapter,
            transcript::export_transcript,
            transcript::import_transcript,
            translate::cancel_translation,
            // xuất bản / cắt-ghép trang / soát lỗi / PSD
            export::export_chapter,
            pages::page_split,
            pages::page_merge,
            pages::page_delete,
            qc::qc_scan,
            qc::qc_replace,
            psd::psd_export,
            psd::psd_import,
        ])
        .run(tauri::generate_context!())
        .expect("Không khởi động được Mavik Studio");
}
