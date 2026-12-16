//! Gọi API nhà cung cấp AI thật (OpenAI-compatible, Anthropic, Gemini).
//!
//! Không có "giả lập": mọi lỗi mạng / sai key đều trả về nguyên văn để UI hiển thị.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Auth {
    #[default]
    Bearer,
    XApiKey,
    None,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInput {
    pub base_url: String,
    #[serde(default)]
    pub key: String,
    pub auth: Auth,
    #[serde(default)]
    pub preset_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub models: Vec<String>,
    pub message: String,
}

fn client() -> Result<&'static reqwest::Client, String> {
    static HTTP_CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> = std::sync::OnceLock::new();
    match HTTP_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(45))
            .user_agent("MavikStudio/2.0")
            .build()
            .map_err(|e| format!("Không tạo được HTTP client: {e}"))
    }) {
        Ok(c) => Ok(c),
        Err(e) => Err(e.clone()),
    }
}

fn trim_end(s: &str) -> &str {
    s.trim_end_matches('/')
}

fn apply_auth(
    req: reqwest::RequestBuilder,
    auth: Auth,
    key: &str,
) -> reqwest::RequestBuilder {
    match auth {
        Auth::Bearer => req.bearer_auth(key),
        Auth::XApiKey => req
            .header("x-api-key", key)
            .header("anthropic-version", "2023-06-01"),
        Auth::None => req,
    }
}

/// Liệt kê model khả dụng. Trả kèm độ trễ thật để UI hiển thị.
#[tauri::command]
pub async fn provider_probe(p: ProviderInput) -> Result<ProbeResult, String> {
    let started = Instant::now();
    let base = trim_end(&p.base_url);
    if base.is_empty() {
        return Err("Chưa có endpoint".into());
    }

    // Gemini có endpoint danh sách model riêng.
    let url = if p.preset_id == "gemini" && !base.contains("/openai") {
        format!("{base}/models?key={}", p.key)
    } else {
        format!("{base}/models")
    };

    let req = apply_auth(client()?.get(&url), p.auth, &p.key);
    let res = req.send().await.map_err(|e| format!("Không kết nối được: {e}"))?;
    let latency_ms = started.elapsed().as_millis() as u64;
    let status = res.status();
    let body: Value = res
        .json()
        .await
        .map_err(|e| format!("Phản hồi không phải JSON: {e}"))?;

    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("Máy chủ từ chối yêu cầu");
        return Ok(ProbeResult {
            ok: false,
            latency_ms,
            models: vec![],
            message: format!("HTTP {} — {msg}", status.as_u16()),
        });
    }

    // Ba dạng phổ biến: data[].id (OpenAI), models[].name (Gemini), models[] (Ollama).
    let mut models: Vec<String> = Vec::new();
    if let Some(arr) = body.get("data").and_then(Value::as_array) {
        for m in arr {
            if let Some(id) = m.get("id").and_then(Value::as_str) {
                models.push(id.to_string());
            }
        }
    }
    if let Some(arr) = body.get("models").and_then(Value::as_array) {
        for m in arr {
            let id = m
                .get("name")
                .or_else(|| m.get("model"))
                .or_else(|| m.get("id"))
                .and_then(Value::as_str);
            if let Some(id) = id {
                models.push(id.trim_start_matches("models/").to_string());
            }
        }
    }
    models.sort();
    models.dedup();

    Ok(ProbeResult {
        ok: true,
        latency_ms,
        message: if models.is_empty() {
            "Kết nối OK nhưng endpoint không trả danh sách model — nhập tay tên model.".into()
        } else {
            format!("Kết nối OK · {} model", models.len())
        },
        models,
    })
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub base_url: String,
    #[serde(default)]
    pub key: String,
    pub auth: Auth,
    pub model: String,
    pub system: String,
    pub user: String,
    #[serde(default = "default_temp")]
    pub temperature: f32,
}

fn default_temp() -> f32 {
    0.3
}

/// Kết quả một lần gọi chat completion, kèm thông tin cần cho việc giãn nhịp.
#[derive(Debug, Clone)]
pub struct ChatOutcome {
    pub text: String,
    /// Mã HTTP khi máy chủ từ chối; `None` khi thành công.
    pub status: Option<u16>,
    /// Máy chủ yêu cầu chờ bao lâu (`Retry-After` / `x-ratelimit-reset-*`).
    pub retry_after: Option<Duration>,
    /// Số request còn lại trong cửa sổ hiện tại, nếu máy chủ có báo.
    pub remaining: Option<u32>,
}

/// Gọi chat completion, trả về đúng chuỗi text của model.
#[tauri::command]
pub async fn chat_completion(p: ChatRequest) -> Result<String, String> {
    match chat_once(&p).await? {
        Ok((text, _)) => Ok(text),
        Err(o) => Err(o.text),
    }
}

/// Gọi một lần, **không** ném lỗi HTTP — trả `Ok(Err(msg))` để tầng trên đọc
/// được mã trạng thái và `Retry-After` mà quyết định thử lại hay không.
/// Chỉ trả `Err` khi không thể gửi request (cấu hình sai, mạng đứt).
pub async fn chat_once(p: &ChatRequest) -> Result<Result<(String, Option<u32>), ChatOutcome>, String> {
    let base = trim_end(&p.base_url);
    if base.is_empty() || p.model.trim().is_empty() {
        return Err("Thiếu endpoint hoặc model".into());
    }

    // Anthropic dùng /messages với schema riêng.
    let anthropic = p.auth == Auth::XApiKey;
    let (url, body) = if anthropic {
        (
            format!("{base}/messages"),
            json!({
                "model": p.model,
                "max_tokens": 8192,
                "temperature": p.temperature,
                "system": p.system,
                "messages": [{ "role": "user", "content": p.user }]
            }),
        )
    } else {
        (
            format!("{base}/chat/completions"),
            json!({
                "model": p.model,
                "temperature": p.temperature,
                "messages": [
                    { "role": "system", "content": p.system },
                    { "role": "user", "content": p.user }
                ]
            }),
        )
    };

    let res = apply_auth(client()?.post(url), p.auth, &p.key)
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Không kết nối được: {e}"))?;

    let status = res.status();
    let meta = RateMeta::from_headers(res.headers());
    let v: Value = res
        .json()
        .await
        .map_err(|e| format!("Phản hồi không đọc được: {e}"))?;

    if !status.is_success() {
        let msg = crate::ratelimit::with_retry_hint(
            extract_error(&v, status.as_u16()),
            meta.retry_after,
        );
        return Ok(Err(ChatOutcome {
            text: msg,
            status: Some(status.as_u16()),
            retry_after: meta.retry_after,
            remaining: meta.remaining,
        }));
    }

    let text = if anthropic {
        let blocks = v.get("content").and_then(Value::as_array);
        blocks
            .and_then(|a| {
                a.iter()
                    .find(|c| c.get("type").and_then(Value::as_str) == Some("text"))
                    .or_else(|| a.first())
            })
            .and_then(|c| c.get("text"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    } else {
        v.get("choices")
            .and_then(Value::as_array)
            .and_then(|a| a.first())
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    Ok(Ok((text, meta.remaining)))
}

/// Thông tin giãn nhịp đọc từ header của máy chủ.
#[derive(Debug, Default, Clone, Copy)]
pub struct RateMeta {
    pub retry_after: Option<Duration>,
    pub remaining: Option<u32>,
}

impl RateMeta {
    fn from_headers(h: &reqwest::header::HeaderMap) -> Self {
        let get = |k: &str| h.get(k).and_then(|v| v.to_str().ok());
        let retry_after = crate::ratelimit::retry_after(get("retry-after"))
            .or_else(|| crate::ratelimit::retry_after(get("x-ratelimit-reset-requests")))
            .or_else(|| crate::ratelimit::retry_after(get("x-ratelimit-reset-tokens")));
        let remaining = get("x-ratelimit-remaining-requests")
            .or_else(|| get("x-ratelimit-remaining"))
            .and_then(|s| s.trim().parse::<u32>().ok());
        Self {
            retry_after,
            remaining,
        }
    }
}

fn extract_error(v: &Value, code: u16) -> String {
    let msg = v
        .get("error")
        .and_then(|e| e.get("message"))
        .and_then(Value::as_str)
        .or_else(|| v.get("message").and_then(Value::as_str))
        .unwrap_or("Yêu cầu bị từ chối");
    format!("HTTP {code} — {msg}")
}

// ---------------------------------------------------------------------------
// Dịch miễn phí (không cần key) — endpoint công khai của Google / MyMemory
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeTranslation {
    pub text: String,
    pub engine: String,
    pub detected: Option<String>,
}

/// Dịch một đoạn ngắn qua endpoint miễn phí (dùng cho self-test và ô thử).
#[tauri::command]
pub async fn translate_free(
    text: String,
    from: String,
    to: String,
    engine: String,
) -> Result<FreeTranslation, String> {
    if text.trim().is_empty() {
        return Ok(FreeTranslation {
            text,
            engine,
            detected: None,
        });
    }
    match translate_free_once(&text, &from, &to, &engine).await? {
        Ok(r) => Ok(r),
        Err(e) => Err(e.text),
    }
}

/// Kết quả gọi dịch miễn phí, kèm mã lỗi + `Retry-After` để tầng trên quyết định.
pub struct FreeOutcome {
    pub text: String,
    pub detected: Option<String>,
    pub status: Option<u16>,
    pub retry_after: Option<Duration>,
}

/// Gọi một endpoint Google Translate.
///
/// Trả `Ok(Err(outcome))` khi máy chủ từ chối — **không** ném lỗi — để
/// `translate_batch` đọc được mã 429 và chờ đúng `Retry-After`.
async fn google_call(url: &str, text: &str) -> Result<Result<FreeOutcome, FreeOutcome>, String> {
    let http = client()?;
    let request = if text.len() <= 1000 {
        http.get(url).query(&[("q", text)])
    } else {
        http.post(url).form(&[("q", text)])
    };
    let res = request
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|e| format!("Không gọi được dịch miễn phí: {e}"))?;
    let status = res.status();
    let meta = RateMeta::from_headers(res.headers());
    let body = res.text().await.map_err(|e| e.to_string())?;

    if !status.is_success() {
        return Ok(Err(FreeOutcome {
            text: crate::ratelimit::with_retry_hint(
                format!("HTTP {}", status.as_u16()),
                meta.retry_after,
            ),
            detected: None,
            status: Some(status.as_u16()),
            retry_after: meta.retry_after,
        }));
    }

    let v: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return Ok(Err(FreeOutcome {
                text: format!("JSON lạ: {e}"),
                detected: None,
                status: None,
                retry_after: None,
            }))
        }
    };

    // Dạng A: ["câu dịch"] hoặc ["câu 1","câu 2"] (clients5).
    let Some(arr) = v.as_array() else {
        return Ok(Err(FreeOutcome {
            text: "Phản hồi không đúng dạng".into(),
            detected: None,
            status: None,
            retry_after: None,
        }));
    };
    let (out, detected) = if url.contains("/single?") {
        let segments = arr.first().and_then(Value::as_array);
        let out = segments.into_iter().flatten()
            .filter_map(|segment| segment.get(0)?.as_str()).collect::<String>();
        (out, arr.get(2).and_then(Value::as_str))
    } else {
        let out = arr.iter().filter_map(|item| item.as_str().or_else(|| item.get(0)?.as_str()))
            .collect::<Vec<_>>().join("\n");
        let detected = arr.first().and_then(|item| item.get(1)).and_then(Value::as_str);
        (out, detected)
    };
    if out.trim().is_empty() {
        return Ok(Err(FreeOutcome {
            text: "Máy chủ trả về rỗng".into(),
            detected: None,
            status: None,
            retry_after: None,
        }));
    }
    Ok(Ok(FreeOutcome {
        text: out.nfc().collect(),
        detected: detected.map(str::to_owned),
        status: None,
        retry_after: None,
    }))
}

/// Gọi Google `clients5` với nhiều tham số `q` để trả về đúng 1-1 từng khối thoại,
/// tránh việc ghép `\n` bị Google tự tách câu hoặc gộp hai bong bóng làm một.
async fn google_multi(url: &str, lines: &[String]) -> Result<Result<Vec<String>, FreeOutcome>, String> {
    let http = client()?;
    let pairs: Vec<(&str, &str)> = lines.iter().map(|s| ("q", s.as_str())).collect();
    let total_len: usize = lines.iter().map(String::len).sum();
    let request = if total_len <= 900 {
        http.get(url).query(&pairs)
    } else {
        http.post(url).form(&pairs)
    };
    let res = request
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Không gọi được dịch miễn phí: {e}"))?;
    let status = res.status();
    let meta = RateMeta::from_headers(res.headers());
    let body = res.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Ok(Err(FreeOutcome {
            text: crate::ratelimit::with_retry_hint(
                format!("HTTP {}", status.as_u16()),
                meta.retry_after,
            ),
            detected: None,
            status: Some(status.as_u16()),
            retry_after: meta.retry_after,
        }));
    }
    let v: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return Ok(Err(FreeOutcome {
                text: format!("JSON lạ: {e}"),
                detected: None,
                status: None,
                retry_after: None,
            }))
        }
    };
    let Some(arr) = v.as_array() else {
        return Ok(Err(FreeOutcome {
            text: "Phản hồi không đúng dạng".into(),
            detected: None,
            status: None,
            retry_after: None,
        }));
    };
    if arr.len() != lines.len() {
        return Ok(Err(FreeOutcome {
            text: format!("Số dòng lệch ({} != {})", arr.len(), lines.len()),
            detected: None,
            status: None,
            retry_after: None,
        }));
    }
    let mut out = Vec::with_capacity(lines.len());
    for item in arr {
        let s = item
            .as_str()
            .or_else(|| item.get(0).and_then(Value::as_str))
            .unwrap_or("")
            .trim()
            .nfc()
            .collect::<String>();
        if s.is_empty() {
            return Ok(Err(FreeOutcome {
                text: "Máy chủ trả về dòng rỗng".into(),
                detected: None,
                status: None,
                retry_after: None,
            }));
        }
        out.push(s);
    }
    Ok(Ok(out))
}

/// Dịch một lô dòng bằng engine miễn phí, ưu tiên giữ khớp 1-1 theo từng dòng.
pub async fn translate_free_batch(
    lines: &[String],
    from: &str,
    to: &str,
    engine: &str,
) -> Result<Result<Vec<String>, FreeOutcome>, String> {
    if lines.is_empty() {
        return Ok(Ok(Vec::new()));
    }
    let src = if from == "auto" || from.is_empty() { "auto" } else { from };
    if engine != "mymemory" && lines.len() > 1 {
        let primary = format!(
            "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl={src}&tl={to}"
        );
        if let Ok(Ok(items)) = google_multi(&primary, lines).await {
            return Ok(Ok(items));
        }
    }
    let joined = lines.join("\n");
    match translate_free_once(&joined, from, to, engine).await? {
        Ok(r) if lines.len() == 1 => Ok(Ok(vec![r.text.trim().to_owned()])),
        Ok(r) => {
            let parts = r
                .text
                .lines()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .collect();
            Ok(Ok(parts))
        }
        Err(e) => Ok(Err(e)),
    }
}

/// Gọi dịch miễn phí một lần, trả mã lỗi thay vì ném (dùng cho vòng thử lại).
pub async fn translate_free_once(
    text: &str,
    from: &str,
    to: &str,
    engine: &str,
) -> Result<Result<FreeTranslation, FreeOutcome>, String> {
    let src = if from == "auto" || from.is_empty() {
        "auto"
    } else {
        from
    };
    let result = if engine == "mymemory" {
        return mymemory_once(text, src, to).await;
    } else {
        let primary = format!(
            "https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl={src}&tl={to}"
        );
        match google_call(&primary, text).await.unwrap_or_else(|text| Err(FreeOutcome {
            text, detected: None, status: None, retry_after: None,
        })) {
            Ok(o) => Ok(o),
            Err(first) => {
                // clients5 bị chặn/hết hạn mức → thử endpoint cũ trước khi bỏ cuộc.
                let fallback = format!(
                    "https://translate.googleapis.com/translate_a/single?client=gtx&sl={src}&tl={to}&dt=t"
                );
                match google_call(&fallback, text).await? {
                    Ok(o) => Ok(o),
                    Err(second) => Err(FreeOutcome {
                        text: format!("{}; {}", first.text, second.text),
                        detected: None,
                        status: first.status.or(second.status),
                        retry_after: first.retry_after.or(second.retry_after),
                    }),
                }
            }
        }
    };
    Ok(result.map(|o| FreeTranslation {
        text: o.text,
        engine: engine.into(),
        detected: o.detected,
    }))
}

async fn mymemory_once(
    text: &str,
    src: &str,
    to: &str,
) -> Result<Result<FreeTranslation, FreeOutcome>, String> {
    let s = if src == "auto" || src.is_empty() { "en" } else { src };
    let url = format!(
        "https://api.mymemory.translated.net/get?q={}&langpair={s}|{to}",
        urlencode(text)
    );
    let res = client()?
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Không gọi được MyMemory: {e}"))?;
    let status = res.status();
    let meta = RateMeta::from_headers(res.headers());
    let v: Value = res.json().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Ok(Err(FreeOutcome {
            text: crate::ratelimit::with_retry_hint(
                format!("HTTP {}", status.as_u16()),
                meta.retry_after,
            ),
            detected: None,
            status: Some(status.as_u16()),
            retry_after: meta.retry_after,
        }));
    }
    let out = v
        .get("responseData")
        .and_then(|d| d.get("translatedText"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    if out.is_empty() {
        // MyMemory báo hết hạn mức bằng 200 + chuỗi rỗng hoặc chuỗi cảnh báo.
        return Ok(Err(FreeOutcome {
            text: "MyMemory trả về rỗng (có thể hết hạn mức trong ngày)".into(),
            detected: None,
            status: Some(429),
            retry_after: None,
        }));
    }
    Ok(Ok(FreeTranslation {
        text: out,
        engine: "mymemory".into(),
        detected: None,
    }))
}

fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 3);
    for b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char)
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}
