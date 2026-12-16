# Giới hạn request khi dịch

Số liệu đo trên máy này ngày 2026-12-13, endpoint miễn phí của Google
(`clients5.google.com/translate_a/t`), nội dung tiếng Nhật. Mục đích: biết
**trần thật** để không đoán mò khi chia lô.

## Một request giữ được nhiều dòng

Gửi nhiều dòng thoại nối bằng `\n` trong **một** request, máy chủ trả về đúng
từng ấy dòng theo đúng thứ tự. Đây là lý do chính khiến số request giảm mạnh.

| Số dòng gửi | Byte | Dòng nhận về | Đúng? |
| ---: | ---: | ---: | :--- |
| 10 | 270 | 10 | ✅ |
| 30 | 830 | 30 | ✅ |
| 120 | 3 900 | 120 | ✅ |
| 200 | 8 489 | 200 | ✅ |
| 400 | 17 089 | 400 | ✅ |
| 700 | 29 989 | **1** | ❌ |
| 1 000 | 42 889 | **1** | ❌ |

**Nguy hiểm:** từ khoảng 30 KB trở lên, máy chủ **không báo lỗi** — nó trả
HTTP 200 với một dòng duy nhất. Nếu tin vào phản hồi đó thì 600 dòng thoại biến
thành một dòng, và bản dịch bị ghi đè im lặng.

Vì vậy `ratelimit::plan` chặn ở **12 KB** một lô (dư địa cho tiếng Nhật/Hàn
3 byte mỗi ký tự), và `send_with_retry` **đếm lại số dòng** sau mỗi request:
thiếu dòng thì tách đôi lô rồi gửi lại, không ghi kết quả sai vào truyện.

## Chi phí thời gian

| Cách | Thời gian (40 dòng) |
| :--- | ---: |
| 1 request gom 40 dòng | **0,23 s** |
| 40 request riêng lẻ (ngoại suy từ 5 mẫu) | **8,6 s** |

→ nhanh hơn **~38×**, và ít có nguy cơ chạm 429 hơn 40 lần.

## Nhịp an toàn

Đo thực tế: ~1 request/giây là thoải mái. Nhanh hơn bắt đầu thấy 429.

| Gói | Nhịp đặt trong app |
| :--- | :--- |
| Miễn phí / dùng thử | 20 req/phút |
| Mặc định (không đặt gì) | 60 req/phút |
| Gói trả phí phổ thông | 180 req/phút |
| Gói cao (OpenAI tier 3+) | 600 req/phút |

Người dùng đổi ở **panel Dịch → Nhịp gửi API**.

## Khi bị chặn

1. Đọc `Retry-After` (hoặc `x-ratelimit-reset-requests` của OpenAI, dạng
   `1.5s` / `2m30s`) và chờ **đúng** khoảng đó — không đoán.
2. Không có header thì lùi cấp số nhân 1 → 2 → 4 → 8 s, cộng nhiễu.
3. Bị chặn thì **cả job** giãn nhịp gấp đôi (tối đa 5 s/request), chạy êm lại
   thì thu về dần — tránh vòng lặp "vừa chạy lại đã bị chặn".
4. Nếu máy chủ báo còn ≤ 10 request trong cửa sổ, giãn ra 1,5 s; ≤ 3 thì 3 s.
   Chậm hơn một chút nhưng không bị chặn giữa chừng.
5. Mã **không** thử lại: 400/401/403/404/422 — sai key hay sai tham số thì gửi
   lại chỉ tốn request. Báo lỗi luôn.
6. Tối đa 4 lần thử lại một lô; quá thì bỏ lô đó, đếm vào "trang lỗi", **không**
   giả vờ thành công.

## Chỗ dễ hiểu sai

- `translate.googleapis.com/translate_a/single` trả về **một** chuỗi chứa cả
  khối, không tách theo từng dòng gửi — dùng nó thì mất cấu trúc dòng. Chỉ dùng
  làm dự phòng khi `clients5` hỏng, và khi đó vẫn đếm lại số dòng.
- POST phải là `application/x-www-form-urlencoded` (`q=...`). Gửi raw body thì
  máy chủ trả `[]` — im lặng, không lỗi.
- MyMemory báo hết hạn mức bằng HTTP 200 + chuỗi rỗng. Phải coi đó là lỗi 429,
  không phải "bản dịch rỗng".
