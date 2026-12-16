//! Chia lô + giãn nhịp gọi API để không bị 429 và không phí request.
//!
//! Bài học đo được trên endpoint miễn phí của Google (xem `docs/RATE-LIMITS.md`):
//! - Giữ nguyên dấu xuống dòng trong **một** request là được, nên một trang 40
//!   dòng thoại chỉ tốn **1 request** thay vì 40.
//! - Nhưng có trần: ~17 KB vẫn trả đủ dòng, ~30 KB thì máy chủ **im lặng** trả
//!   về một dòng duy nhất (không báo lỗi) — mất 600 dòng mà không ai biết.
//!   Vì vậy phải chặn theo **byte** chứ không chỉ theo số dòng, và phải kiểm
//!   lại số dòng nhận được, lệch thì chia nhỏ ra gọi lại.
//! - Với API có tính tiền, gom nhiều trang vào một request là cách giảm số
//!   request nhiều nhất, miễn là không vượt trần token.
//!
//! Module này không gọi mạng — chỉ quyết định chia thế nào, chờ bao lâu, và
//! đọc `Retry-After`. Nhờ vậy self-test kiểm được mà không cần mạng.

use std::time::Duration;

/// Trần số byte cho một lô. Đo thực tế: 17 KB ổn, 30 KB thì máy chủ cắt âm thầm.
/// Lấy 12 KB để còn dư địa cho phần trăm nghìn ký tự tiếng Nhật/Hàn.
pub const MAX_BYTES: usize = 12 * 1024;

/// Trần số dòng cho một lô — chặn trường hợp hàng nghìn dòng một chữ.
pub const MAX_LINES: usize = 150;

/// Số request tối đa mỗi phút khi người dùng chưa đặt gì. Đo trên endpoint
/// miễn phí: ~1 request/giây là an toàn, nhanh hơn thì bắt đầu thấy 429.
pub const DEFAULT_RPM: u32 = 60;

/// Số lần thử lại tối đa cho một lô (không tính lần đầu).
pub const MAX_RETRIES: u32 = 4;

/// Chờ tối đa khi máy chủ yêu cầu giãn nhịp — quá lâu thì báo lỗi còn hơn treo.
pub const MAX_WAIT: Duration = Duration::from_secs(60);

/// Một lô: các dòng liên tiếp được gửi chung một request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Chỉ số dòng đầu tiên trong lô.
    pub start: usize,
    /// Số dòng của lô.
    pub len: usize,
    /// Tổng byte của lô khi nối bằng `\n`.
    pub bytes: usize,
}

/// Chia danh sách dòng thành các lô, không lô nào vượt trần byte hoặc trần dòng.
///
/// Dòng rỗng vẫn được tính vào lô (giữ đúng vị trí khi ghép lại). Dòng dài hơn
/// trần tự nó thành một lô riêng — không cắt dòng, vì cắt giữa câu sẽ làm hỏng
/// nghĩa và không ghép lại được.
pub fn plan(lines: &[String], max_bytes: usize, max_lines: usize) -> Vec<Batch> {
    let max_bytes = max_bytes.max(1);
    let max_lines = max_lines.max(1);
    let mut out: Vec<Batch> = Vec::new();
    let mut start = 0usize;
    let mut bytes = 0usize;

    for (i, line) in lines.iter().enumerate() {
        let cost = line.len() + 1; // +1 cho dấu \n nối
        let count = i - start + 1;
        let overflow = bytes + cost > max_bytes || count > max_lines;
        if overflow && i > start {
            out.push(Batch {
                start,
                len: i - start,
                bytes,
            });
            start = i;
            bytes = 0;
        }
        bytes += cost;
    }
    if start < lines.len() {
        out.push(Batch {
            start,
            len: lines.len() - start,
            bytes,
        });
    }
    out
}

/// Chia theo cấu hình mặc định.
pub fn plan_default(lines: &[String]) -> Vec<Batch> {
    plan(lines, MAX_BYTES, MAX_LINES)
}

/// Khoảng cách tối thiểu giữa hai request để giữ đúng `rpm` request/phút.
pub fn min_gap(rpm: u32) -> Duration {
    let rpm = rpm.max(1);
    Duration::from_millis(60_000 / rpm as u64)
}

/// Đọc `Retry-After` (giây) hoặc `x-ratelimit-reset-requests` (kiểu "1.5s",
/// "2m30s") từ header. Trả `None` nếu không có hoặc không hiểu.
pub fn retry_after(value: Option<&str>) -> Option<Duration> {
    let v = value?.trim();
    if v.is_empty() {
        return None;
    }
    if let Ok(secs) = v.parse::<f64>() {
        if secs.is_finite() && secs >= 0.0 {
            return Some(Duration::from_secs_f64(secs.min(3600.0)));
        }
        return None;
    }
    parse_go_duration(v)
}

/// Dạng "1.5s", "500ms", "2m30s", "1m" — kiểu thời lượng của Go, dùng bởi
/// `x-ratelimit-reset-requests` của OpenAI.
fn parse_go_duration(s: &str) -> Option<Duration> {
    let mut total = 0f64;
    let mut num = String::new();
    let mut matched = false;
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_ascii_digit() || c == '.' {
            num.push(c);
            continue;
        }
        let unit = match c {
            'h' => 3600.0,
            // "ms" phải xét trước "m", nếu không 500ms bị đọc thành 500 phút.
            'm' if chars.peek() == Some(&'s') => {
                chars.next();
                1e-3
            }
            'm' => 60.0,
            's' => 1.0,
            'u' if chars.peek() == Some(&'s') => {
                chars.next();
                1e-6
            }
            'n' if chars.peek() == Some(&'s') => {
                chars.next();
                1e-9
            }
            _ => return None,
        };
        let n: f64 = num.parse().ok()?;
        num.clear();
        total += n * unit;
        matched = true;
    }
    if matched {
        Some(Duration::from_secs_f64(total.clamp(0.0, 3600.0)))
    } else {
        None
    }
}

/// Thời gian chờ trước lần thử lại thứ `attempt` (1 = sau lần đầu).
///
/// Ưu tiên `retry_after` của máy chủ; không có thì lùi theo cấp số nhân
/// 1s → 2s → 4s → 8s, cộng nhiễu để nhiều trang không dồn cùng một nhịp.
pub fn backoff(attempt: u32, retry_after: Option<Duration>) -> Duration {
    if let Some(d) = retry_after {
        return d.min(MAX_WAIT);
    }
    let exp = 1u64 << attempt.min(6);
    let jitter_ms = (attempt as u64 * 137) % 500;
    Duration::from_millis((exp * 1000 + jitter_ms).min(MAX_WAIT.as_millis() as u64))
}

/// Lỗi có đáng thử lại không (theo mã HTTP).
pub fn retryable(status: u16) -> bool {
    matches!(status, 408 | 409 | 425 | 429 | 500 | 502 | 503 | 504 | 529)
}

/// Mã HTTP có nghĩa "chậm lại" (nên giãn nhịp cho các request sau).
pub fn is_throttle(status: u16) -> bool {
    matches!(status, 429 | 503 | 529)
}

/// Các mã lỗi nằm trong chuỗi `"HTTP 429 — …"` do `provider` trả về.
pub fn status_of(err: &str) -> Option<u16> {
    let idx = err.find("HTTP ")?;
    let rest = &err[idx + 5..];
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// Lỗi có đáng thử lại không, xét từ chuỗi lỗi.
pub fn retryable_err(err: &str) -> bool {
    match status_of(err) {
        Some(code) => retryable(code),
        // Lỗi mạng thường không có mã — đáng thử lại.
        None => {
            err.contains("Không kết nối được")
                || err.contains("Không gọi được")
                || err.contains("timeout")
                || err.contains("Timed out")
                || err.contains("dns")
        }
    }
}

/// Gắn `Retry-After` của máy chủ vào cuối chuỗi lỗi, dạng `… [retry=2.500]`.
///
/// Đi qua chuỗi lỗi vì tầng `provider` trả `String` cho UI (nguyên văn thông
/// báo của máy chủ), nhưng tầng dịch vẫn cần biết chờ bao lâu. Không dùng
/// tham số thứ hai để không phải đổi toàn bộ chữ ký hàm.
pub fn with_retry_hint(msg: String, wait: Option<Duration>) -> String {
    match wait {
        Some(d) if !d.is_zero() => format!("{msg} [retry={:.3}]", d.as_secs_f64()),
        _ => msg,
    }
}

/// Đọc lại `Retry-After` đã gắn bằng [`with_retry_hint`].
pub fn retry_after_hint(err: &str) -> Option<Duration> {
    let idx = err.rfind("[retry=")?;
    let rest = &err[idx + 7..];
    let end = rest.find(']')?;
    let secs: f64 = rest[..end].parse().ok()?;
    if secs.is_finite() && secs >= 0.0 {
        Some(Duration::from_secs_f64(secs.min(3600.0)))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(n: usize, each: usize) -> Vec<String> {
        (0..n).map(|i| "あ".repeat(each + i % 3)).collect()
    }

    #[test]
    fn giu_nguyen_thu_tu_va_du_dong() {
        let ls = lines(500, 20);
        let plan = plan_default(&ls);
        let mut at = 0;
        for b in &plan {
            assert_eq!(b.start, at);
            at += b.len;
        }
        assert_eq!(at, ls.len());
    }

    #[test]
    fn khong_lo_nao_vuot_tran() {
        let ls = lines(900, 40);
        for b in plan_default(&ls) {
            assert!(b.bytes <= MAX_BYTES, "lô {} byte", b.bytes);
            assert!(b.len <= MAX_LINES);
        }
    }

    #[test]
    fn mot_dong_qua_dai_van_thanh_lo_rieng() {
        // Dòng rỗng đứng riêng vì dòng kế tiếp đã vượt trần ngay.
        let ls = vec![
            String::new(),
            "x".repeat(MAX_BYTES * 2),
            "b".to_string(),
        ];
        let plan = plan_default(&ls);
        assert_eq!(plan.len(), 3, "{plan:?}");
        assert_eq!((plan[1].start, plan[1].len), (1, 1));
        // Không dòng nào bị mất, không dòng nào bị cắt.
        let total: usize = plan.iter().map(|b| b.len).sum();
        assert_eq!(total, ls.len());
    }

    #[test]
    fn danh_sach_rong_khong_co_lo() {
        assert!(plan_default(&[]).is_empty());
    }

    #[test]
    fn doc_retry_after() {
        assert_eq!(retry_after(Some("2")), Some(Duration::from_secs(2)));
        assert_eq!(retry_after(Some("1.5s")), Some(Duration::from_millis(1500)));
        assert_eq!(retry_after(Some("2m30s")), Some(Duration::from_secs(150)));
        assert_eq!(retry_after(Some("500ms")), Some(Duration::from_millis(500)));
        assert_eq!(retry_after(None), None);
        assert_eq!(retry_after(Some("")), None);
    }

    #[test]
    fn backoff_tang_dan_va_ton_trong_may_chu() {
        assert_eq!(backoff(0, None), Duration::from_secs(1));
        assert!(backoff(2, None) > backoff(1, None));
        assert_eq!(
            backoff(3, Some(Duration::from_secs(7))),
            Duration::from_secs(7)
        );
        assert_eq!(backoff(9, Some(Duration::from_secs(999))), MAX_WAIT);
    }

    #[test]
    fn phan_loai_loi() {
        assert!(retryable_err("HTTP 429 — rate limit"));
        assert!(retryable_err("Không kết nối được: timeout"));
        assert!(!retryable_err("HTTP 401 — Incorrect API key"));
        assert_eq!(status_of("HTTP 503 — busy"), Some(503));
    }

    #[test]
    fn nhip_toi_thieu() {
        assert_eq!(min_gap(60), Duration::from_secs(1));
        assert_eq!(min_gap(600), Duration::from_millis(100));
        assert_eq!(min_gap(0), Duration::from_secs(60));
    }
}
