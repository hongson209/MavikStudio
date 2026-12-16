//! Pipeline dịch một chương.
//!
//! Thứ tự thật sự chạy được trên máy người dùng:
//!   1. Đọc từng trang → OCR nếu có gói model (nếu không, dùng block đã lưu).
//!   2. Gom text → gọi AI (provider người dùng) hoặc dịch miễn phí.
//!   3. Ghi bản dịch trở lại `text_blocks`, bắn tiến độ về UI.
//!
//! Không bước nào bịa kết quả: thiếu model thì báo thiếu, lỗi mạng thì báo lỗi.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, State};

use crate::db::{self, BlockRow};
use crate::import::Db;
use crate::provider::{self, Auth};
use crate::ratelimit;
use crate::LANG_LABEL;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobConfig {
    pub chapter_id: String,
    pub source_lang: String,
    pub target_lang: String,
    pub style: String,
    /// "ai" hoặc "free"
    pub mode: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub key: String,
    #[serde(default)]
    pub auth: Auth,
    #[serde(default)]
    pub model: String,
    /// "google" | "mymemory" | "bing"
    #[serde(default)]
    pub free_engine: String,
    /// Thuật ngữ cố định: "Tên gốc=Giữ nguyên" hoặc "源=đích", mỗi dòng một cặp.
    #[serde(default)]
    pub glossary: String,
    /// Bối cảnh truyện ("school" / "wuxia" / "fantasy" / …) để chọn giọng.
    #[serde(default)]
    pub context: String,
    /// Giới hạn request/phút. `0` = dùng mức an toàn mặc định (60).
    #[serde(default)]
    pub rpm: u32,
    /// Trang chưa có khối chữ thì tự chạy OCR trước khi dịch (như bản Python cũ).
    #[serde(default = "yes")]
    pub auto_ocr: bool,
    /// Dịch xong thì vá chữ gốc bằng LaMa rồi chèn bản dịch — trọn pipeline.
    #[serde(default = "yes")]
    pub auto_render: bool,
    #[serde(default = "yes")]
    pub dialogue_only: bool,
    /// Kiểu chữ khi chèn: font, màu, viền.
    #[serde(default)]
    pub font: String,
    #[serde(default)]
    pub text_format: String,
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
pub struct Progress {
    pub job_id: String,
    pub stage: String,
    pub percent: f32,
    pub page: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub clean_path: Option<String>,
    pub total: usize,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Default)]
pub struct CancelFlag(std::sync::Mutex<Option<Arc<AtomicBool>>>);

struct RunningJob<'a>(&'a CancelFlag);

impl Drop for RunningJob<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.0.0.lock() {
            *active = None;
        }
    }
}

fn lang_name(code: &str) -> &str {
    LANG_LABEL
        .iter()
        .find(|(c, _)| *c == code)
        .map(|(_, n)| *n)
        .unwrap_or(code)
}

fn style_hint(style: &str) -> &'static str {
    match style {
        "literal" => "Dịch sát nghĩa, giữ đúng cấu trúc câu gốc.",
        "casual" => "Dịch thoát ý theo khẩu ngữ đời thường, câu ngắn như lời nói.",
        "formal" => "Dịch trang trọng, cổ trang, dùng từ Hán-Việt hợp bối cảnh.",
        "humor" => "Dịch hài hước, dùng cách nói meme Việt, giữ tinh thần gây cười.",
        _ => "Dịch văn học: tự nhiên, mượt, đúng giọng nhân vật.",
    }
}

fn context_hint(ctx: &str) -> &'static str {
    match ctx {
        "school" => "Bối cảnh học đường: xưng hô cậu/tớ, thầy/cô, giữ từ ngữ đời thường.",
        "wuxia" => "Bối cảnh kiếm hiệp/cổ trang: dùng từ Hán-Việt, xưng hô ta/ngươi/huynh/muội.",
        "fantasy" => "Bối cảnh dị giới/ma pháp: giữ tên kỹ năng ngắn, dùng đại từ trung tính.",
        "action" => "Bối cảnh hành động: câu ngắn, dứt khoát, hạn chế từ nối.",
        "romance" => "Bối cảnh tình cảm: giữ sắc thái mềm, chú ý đại từ thân mật.",
        _ => "",
    }
}

fn system_prompt(cfg: &JobConfig) -> String {
    let ctx = context_hint(&cfg.context);
    let ctx_line = if ctx.is_empty() {
        String::new()
    } else {
        format!("{ctx}\n")
    };
    let glossary = cfg.glossary.trim();
    let glossary_line = if glossary.is_empty() {
        String::new()
    } else {
        format!(
            "Thuật ngữ bắt buộc (dạng nguồn=đích), luôn dùng đúng đích:\n{glossary}\n"
        )
    };
    let from = if cfg.source_lang == "auto" {
        "ngôn ngữ gốc của truyện".to_string()
    } else {
        lang_name(&cfg.source_lang).to_string()
    };
    format!(
        "Bạn là biên dịch truyện tranh chuyên nghiệp, dịch từ {from} sang {to}.\n\
         {style}\n\
         {ctx_line}{glossary_line}\
         Quy tắc bắt buộc:\n\
         - Giữ nguyên số dòng, mỗi dòng đầu vào là một dòng đầu ra, theo đúng thứ tự.\n\
         - Không thêm chú thích, không giải thích, không đánh số.\n\
         - Câu thoại ngắn gọn để vừa bong bóng; tiếng động giữ dạng ngắn.\n\
         - Giữ nguyên tên riêng nếu đã quen thuộc với độc giả Việt.",
        to = lang_name(&cfg.target_lang),
        style = style_hint(&cfg.style)
    )
}

/// Giãn nhịp dùng chung cho cả job: không request nào bắt đầu sớm hơn
/// `min_gap` so với request trước, và khi bị 429 thì cả job chậm lại.
pub struct Pacer {
    gap: Duration,
    last: Option<Instant>,
    /// Số lần liên tiếp bị máy chủ bắt chậm — dùng để tự giãn rộng ra.
    strikes: u32,
    /// Số request thực đã gửi, để báo lại cho người dùng.
    pub sent: usize,
}

impl Pacer {
    pub fn new(rpm: u32) -> Self {
        Self {
            gap: ratelimit::min_gap(rpm),
            last: None,
            strikes: 0,
            sent: 0,
        }
    }

    /// Chờ tới lượt rồi đánh dấu đã gửi.
    async fn tick(&mut self, cancel: &AtomicBool) {
        if let Some(last) = self.last {
            let elapsed = last.elapsed();
            if elapsed < self.gap {
                let wait = self.gap - elapsed;
                // Ngủ theo lát 100 ms để bấm Huỷ vẫn phản hồi ngay.
                sleep_cancellable(wait, cancel).await;
            }
        }
        self.last = Some(Instant::now());
        self.sent += 1;
    }

    /// Máy chủ báo chậm: giãn gấp đôi khoảng cách, tối đa 5 s.
    fn penalise(&mut self) {
        self.strikes = self.strikes.saturating_add(1);
        let grown = self.gap.as_millis() as u64 * 2;
        self.gap = Duration::from_millis(grown.min(5_000));
    }

    /// Máy chủ báo còn ít request: giãn nhịp ra tương ứng để số còn lại rải
    /// đều trong phút cuối thay vì đốt hết trong vài giây rồi bị chặn.
    fn reserve(&mut self, left: u32) {
        if left <= 3 {
            self.gap = self.gap.max(Duration::from_millis(3_000));
        } else if left <= 10 {
            self.gap = self.gap.max(Duration::from_millis(1_500));
        }
    }

    /// Chạy êm một lúc thì trả dần về nhịp ban đầu.
    fn reward(&mut self) {
        if self.strikes > 0 {
            self.strikes -= 1;
            let shrunk = (self.gap.as_millis() as u64 / 2).max(200);
            self.gap = Duration::from_millis(shrunk);
        }
    }
}

async fn sleep_cancellable(total: Duration, cancel: &AtomicBool) {
    let deadline = Instant::now() + total;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return;
        }
        tokio::time::sleep(left.min(Duration::from_millis(100))).await;
    }
}

/// Dịch một lô dòng; trả về đúng số dòng đầu vào.
///
/// Gồm ba lớp chống 429, theo thứ tự rẻ → đắt:
/// 1. **Gom dòng** — một trang 40 dòng thoại đi trong 1 request, không phải 40.
/// 2. **Giãn nhịp** (`Pacer`) — không vượt quá N request/phút.
/// 3. **Thử lại** — 429/5xx thì chờ theo `Retry-After` rồi gửi lại; mạng đứt
///    thì lùi theo cấp số nhân.
pub(crate) async fn translate_batch(
    cfg: &JobConfig,
    lines: &[String],
    pacer: &mut Pacer,
    cancel: &AtomicBool,
    meter: &mut Meter,
) -> Result<Vec<String>, String> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    let plan = ratelimit::plan_default(lines);
    let mut out: Vec<String> = Vec::with_capacity(lines.len());

    for batch in plan {
        if cancel.load(Ordering::SeqCst) {
            return Err("Đã huỷ".into());
        }
        let slice = &lines[batch.start..batch.start + batch.len];
        let done = match send_with_retry(cfg, slice, pacer, cancel, meter).await {
            Ok(v) => v,
            Err(e) => return Err(e),
        };
        out.extend(done);
    }
    Ok(out)
}

/// Gửi một lô, thử lại khi đáng. Tự tách đôi lô nếu máy chủ trả thiếu dòng.
///
/// Hàm đệ quy nên phải box: async fn đệ quy trực tiếp không xác định được
/// kích thước future.
fn send_with_retry<'a>(
    cfg: &'a JobConfig,
    lines: &'a [String],
    pacer: &'a mut Pacer,
    cancel: &'a AtomicBool,
    meter: &'a mut Meter,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<Vec<String>, String>> + Send + 'a>> {
    Box::pin(async move {
        send_with_retry_inner(cfg, lines, pacer, cancel, meter).await
    })
}

async fn send_with_retry_inner(
    cfg: &JobConfig,
    lines: &[String],
    pacer: &mut Pacer,
    cancel: &AtomicBool,
    meter: &mut Meter,
) -> Result<Vec<String>, String> {
    let mut attempt = 0u32;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("Đã huỷ".into());
        }
        pacer.tick(cancel).await;
        let res = tokio::select! {
            result = send_once(cfg, lines) => result,
            _ = wait_for_cancel(cancel) => return Err("Đã huỷ".into()),
        };
        meter.requests += 1;

        match res {
            Ok((v, quota)) => {
                if v.len() == lines.len() {
                    pacer.reward();
                    if let Some(left) = quota {
                        // Sắp hết hạn mức → giãn ra trước khi ăn 429, thay vì
                        // đâm vào tường rồi mới lùi.
                        pacer.reserve(left);
                    }
                    meter.ok += 1;
                    return Ok(v);
                }
                // Máy chủ trả về ít dòng hơn — dấu hiệu lô quá lớn bị cắt âm
                // thầm. Tách đôi rồi gửi lại, đừng ghi kết quả sai vào truyện.
                if lines.len() > 1 {
                    let mid = lines.len() / 2;
                    let mut left = send_with_retry(cfg, &lines[..mid], pacer, cancel, meter).await?;
                    let right =
                        send_with_retry(cfg, &lines[mid..], pacer, cancel, meter).await?;
                    left.extend(right);
                    return Ok(left);
                }
                meter.mismatch += 1;
                if v.is_empty() {
                    return Err("Nhà cung cấp không trả bản dịch.".into());
                }
                return Ok(vec![v.join("\n")]);
            }
            Err(e) => {
                if !e.retryable() || attempt >= ratelimit::MAX_RETRIES {
                    meter.failed += 1;
                    return Err(e.message);
                }
                if e.throttled() {
                    pacer.penalise();
                    if let Some(left) = e.remaining {
                        pacer.reserve(left);
                    }
                }
                attempt += 1;
                let wait = ratelimit::backoff(attempt, e.retry_after);
                sleep_cancellable(wait, cancel).await;
            }
        }
    }
}

async fn wait_for_cancel(cancel: &AtomicBool) {
    while !cancel.load(Ordering::SeqCst) {
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// Lỗi một lần gửi: giữ nguyên thông báo cho người dùng, kèm mã HTTP để
/// tầng thử lại quyết định (không phải dò chuỗi).
#[derive(Debug)]
struct SendError {
    message: String,
    status: Option<u16>,
    retry_after: Option<Duration>,
    /// Số request còn lại trong cửa sổ hiện tại (nếu máy chủ báo).
    remaining: Option<u32>,
}

impl SendError {
    fn plain(message: String) -> Self {
        let status = ratelimit::status_of(&message);
        let retry_after = ratelimit::retry_after_hint(&message);
        Self {
            message,
            status,
            retry_after,
            remaining: None,
        }
    }

    fn retryable(&self) -> bool {
        match self.status {
            Some(code) => ratelimit::retryable(code),
            None => ratelimit::retryable_err(&self.message),
        }
    }

    fn throttled(&self) -> bool {
        self.status.map(ratelimit::is_throttle).unwrap_or(false)
    }
}

/// Một request, không thử lại. Trả danh sách dòng đã dịch.
async fn send_once(
    cfg: &JobConfig,
    lines: &[String],
) -> Result<(Vec<String>, Option<u32>), SendError> {
    let joined = lines.join("\n");

    if cfg.mode == "free" {
        let engine = if cfg.free_engine.is_empty() {
            "google"
        } else {
            &cfg.free_engine
        };
        let out = provider::translate_free_once(
            &joined,
            &cfg.source_lang,
            &cfg.target_lang,
            engine,
        )
        .await
        .map_err(SendError::plain)?
        .map_err(|e| SendError {
            message: e.text,
            status: e.status,
            retry_after: e.retry_after,
            remaining: None,
        })?;
        let parts = out.text.lines().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned).collect();
        return Ok((parts, None));
    }

    let outcome = provider::chat_once(&provider::ChatRequest {
        base_url: cfg.base_url.clone(),
        key: cfg.key.clone(),
        auth: cfg.auth,
        model: cfg.model.clone(),
        system: system_prompt(cfg),
        user: joined,
        temperature: 0.3,
    })
    .await
    .map_err(SendError::plain)?;
    let (text, quota_left) = match outcome {
        Ok((t, left)) => (t, left),
        Err(o) => {
            return Err(SendError {
                message: o.text,
                status: o.status,
                retry_after: o.retry_after,
                remaining: o.remaining,
            })
        }
    };
    let parts: Vec<String> = text
        .lines()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    Ok((parts, quota_left))
}

/// Số liệu một lượt dịch — hiện ở dòng trạng thái để người dùng thấy
/// "tiết kiệm" bao nhiêu request so với gọi từng dòng.
#[derive(Debug, Default, Clone, Copy)]
pub struct Meter {
    pub requests: usize,
    pub ok: usize,
    pub failed: usize,
    pub mismatch: usize,
    /// Số dòng đã dịch — để so với số request.
    pub lines: usize,
}

impl Meter {
    fn summary(&self) -> String {
        if self.requests == 0 {
            return String::new();
        }
        let saved = self.lines.saturating_sub(self.requests);
        format!(
            "{} request cho {} dòng (tiết kiệm {})",
            self.requests, self.lines, saved
        )
    }
}

/// Ép kết quả về đúng số dòng: thiếu thì giữ nguyên gốc, thừa thì gộp lại.
fn emit(app: &tauri::AppHandle, p: Progress) {
    let _ = app.emit("mavik://progress", p);
}

#[tauri::command]
pub async fn translate_chapter(
    app: tauri::AppHandle,
    db: State<'_, Db>,
    cancel: State<'_, CancelFlag>,
    cfg: JobConfig,
    job_id: String,
    page_id: Option<String>,
) -> Result<Progress, String> {
    let flag = Arc::new(AtomicBool::new(false));
    {
        let mut active = cancel.0.lock().map_err(|e| e.to_string())?;
        if active.is_some() {
            return Err("Đang có một chương được xử lý.".into());
        }
        *active = Some(flag.clone());
    }
    let _running = RunningJob(&cancel);

    // Đọc toàn bộ trang + block trước khi vào async (giữ lock ngắn).
    let pages = {
        let conn = db.0.lock().map_err(|e| e.to_string())?;
        if !db::chapter_exists(&conn, &cfg.chapter_id)? {
            return Err("Chương không tồn tại — hãy nhập truyện lại.".into());
        }
        let pages = db::list_pages(&conn, &cfg.chapter_id)?;
        let mut with_blocks = Vec::with_capacity(pages.len());
        for p in pages {
            if page_id.as_ref().is_some_and(|id| id != &p.id) {
                continue;
            }
            let blocks = db::list_blocks(&conn, &p.id)?;
            with_blocks.push((p, blocks));
        }
        with_blocks
    };

    if pages.is_empty() {
        return Err("Không tìm thấy trang để dịch trong chương này.".into());
    }

    let total = pages.len();
    let mut done = 0;
    let mut failed = 0;
    let mut empty = 0;
    let rpm = if cfg.rpm == 0 { ratelimit::DEFAULT_RPM } else { cfg.rpm };
    let mut pacer = Pacer::new(rpm);
    let mut meter = Meter::default();
    let text_format = serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&cfg.text_format)
        .unwrap_or_default();
    let can_process = |block: &crate::db::BlockRow| {
        !cfg.dialogue_only || crate::ocr::is_dialogue(&block.kind, &block.style)
    };

    for (page, mut blocks) in pages {
        if flag.load(Ordering::SeqCst) {
            break;
        }
        let number = done + 1;
        let report = |stage: &str, message: &str, error: Option<String>, clean_path: Option<String>| {
            let page_progress = match stage {
                "translate" => 0.25,
                "erase" => 0.50,
                "render" => 0.75,
                "post" | "warn" => 1.0,
                _ => 0.0,
            };
            emit(&app, Progress {
                job_id: job_id.clone(),
                stage: stage.into(),
                percent: ((number - 1) as f32 + page_progress) / total as f32 * 100.0,
                page: number,
                page_id: Some(page.id.clone()),
                clean_path,
                total,
                message: format!("Trang {number}/{total} · {message}"),
                error,
            });
        };

        let result = async {
            let mut recognized = false;
            if cfg.auto_ocr && blocks.iter().all(|b| b.source_text.trim().is_empty()) {
                report("ocr", "nhận diện chữ", None, None);
                let path = page.path.clone();
                let language = cfg.source_lang.clone();
                let dialogue_only = cfg.dialogue_only;
                let (mut inputs, _) = tauri::async_runtime::spawn_blocking(move || crate::ocr::read_page_for_scope(&path, &language, dialogue_only))
                    .await.map_err(|e| e.to_string())??;
                if flag.load(Ordering::SeqCst) {
                    return Ok(false);
                }
                let mut conn = db.0.lock().map_err(|e| e.to_string())?;
                if cfg.dialogue_only {
                    inputs.retain(|block| crate::ocr::is_dialogue(&block.kind, &block.style));
                }
                crate::ocr::store_detections(&mut conn, &page.id, inputs)?;
                blocks = db::list_blocks(&conn, &page.id)?;
                recognized = true;
            }

            let sources: Vec<_> = blocks.iter()
                .filter(|b| can_process(b) && b.target_text.trim().is_empty() && !b.source_text.trim().is_empty())
                .map(|b| b.source_text.split_whitespace().collect::<Vec<_>>().join(" "))
                .collect();
            if sources.is_empty() && blocks.iter().all(|b| b.target_text.trim().is_empty()) {
                if recognized || cfg.dialogue_only && !blocks.is_empty() {
                    empty += 1;
                    return Ok(true);
                }
                return Err("Trang chưa có chữ gốc. Hãy nhận diện hoặc nhập chữ trong tab Chữ.".to_string());
            }
            if !sources.is_empty() {
                report("translate", "dịch", None, None);
                meter.lines += sources.len();
                let mut request = cfg.clone();
                if request.source_lang == "auto" && sources.iter().any(|text| {
                    text.chars().any(|ch| matches!(ch, '\u{3041}'..='\u{30ff}'))
                }) {
                    request.source_lang = "ja".into();
                }
                let mut translations = translate_batch(&request, &sources, &mut pacer, &flag, &mut meter)
                    .await?.into_iter();
                if flag.load(Ordering::SeqCst) {
                    return Ok(false);
                }
                for block in &mut blocks {
                    if can_process(block) && block.target_text.trim().is_empty() && !block.source_text.trim().is_empty() {
                        block.target_text = translations.next().ok_or("Thiếu bản dịch cho khối chữ.")?;
                        if block.font.trim().is_empty() {
                            block.font = if cfg.font.trim().is_empty() { "MTO Astro City".into() } else { cfg.font.clone() };
                            if !text_format.is_empty() {
                                let mut style = text_format.clone();
                                if let Ok(saved) = serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&block.style) {
                                    style.extend(saved);
                                }
                                block.style = serde_json::Value::Object(style).to_string();
                            }
                        }
                    }
                }
                let updates: Vec<_> = blocks.iter().map(|b| block_to_input(b, &b.target_text)).collect();
                let mut conn = db.0.lock().map_err(|e| e.to_string())?;
                db::replace_blocks(&mut conn, &page.id, &updates)?;
            }

            if cfg.auto_render {
                let erase: Vec<_> = blocks.iter()
                    .filter(|block| can_process(block) && !block.source_text.trim().is_empty() && !block.target_text.trim().is_empty())
                    .cloned().collect();
                let clean_path = if !erase.is_empty() {
                    report("erase", "xoá chữ gốc", None, None);
                    let src = page.path.clone();
                    let id = page.id.clone();
                    let result = tauri::async_runtime::spawn_blocking(move || {
                        crate::inpaint::erase_blocks_on_page(std::path::Path::new(&src), &id, &erase, Some("auto"))
                    }).await.map_err(|e| e.to_string())??;
                    Some(result.path)
                } else { None };
                if flag.load(Ordering::SeqCst) {
                    return Ok(false);
                }
                report("render", "dàn chữ", None, clean_path);
                let req = crate::render::RenderRequest {
                    page_id: page.id.clone(),
                    use_cleaned: true,
                    font: cfg.font.clone(),
                    color: cfg.color.clone(),
                    outline: cfg.outline.clone(),
                    outline_width: 2.0,
                    include_untranslated: false,
                };
                let expected = blocks.iter().filter(|block| !block.target_text.trim().is_empty()).count();
                let render = tauri::async_runtime::spawn_blocking(move || {
                    crate::render::render_page(std::path::Path::new(&page.path), &blocks, &req)
                }).await.map_err(|e| e.to_string())??;
                if render.drawn < expected {
                    return Err(format!("{} khối chữ không vừa khung. Hãy chỉnh kích thước hoặc vị trí trong tab Chữ.", expected - render.drawn));
                }
            }
            Ok(true)
        }.await;

        match result {
            Ok(false) => break,
            Ok(true) => {
                done += 1;
                report("post", "đã xử lý", None, None);
            }
            Err(_) if flag.load(Ordering::SeqCst) => break,
            Err(error) => {
                failed += 1;
                done += 1;
                report("warn", "cần xem lại", Some(error), None);
            }
        }
    }

    let cancelled = flag.load(Ordering::SeqCst);
    let message = if cancelled {
        format!("Đã huỷ sau {done}/{total} trang")
    } else {
        format!("Đã xử lý {total} trang · {failed} lỗi · {empty} trang không có chữ · {}", meter.summary())
    };
    Ok(Progress {
        job_id,
        stage: if cancelled { "cancelled" } else if failed > 0 { "error" } else { "done" }.into(),
        percent: done as f32 / total as f32 * 100.0,
        page: done,
        page_id: None,
        clean_path: None,
        total,
        error: None,
        message,
    })
}

pub(crate) fn block_to_input(b: &BlockRow, target: &str) -> db::BlockInput {
    db::BlockInput {
        id: Some(b.id.clone()),
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        source_text: b.source_text.clone(),
        target_text: target.to_string(),
        font: b.font.clone(),
        style: b.style.clone(),
        angle: b.angle,
        kind: b.kind.clone(),
    }
}

/// Lấy lại Mutex<Connection> từ AppHandle (vì State không move được vào async).
pub(crate) fn db_handle(app: &tauri::AppHandle) -> Option<&'static std::sync::Mutex<rusqlite::Connection>> {
    use tauri::Manager;
    let state = app.try_state::<Db>()?;
    let ptr: *const std::sync::Mutex<rusqlite::Connection> = &state.0;
    // AppState sống suốt vòng đời app; con trỏ này hợp lệ trong suốt job.
    Some(unsafe { &*ptr })
}

#[tauri::command]
pub fn cancel_translation(cancel: State<'_, CancelFlag>) {
    if let Ok(active) = cancel.0.lock() {
        if let Some(flag) = active.as_ref() {
            flag.store(true, Ordering::SeqCst);
        }
    }
}
