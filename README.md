<p align="center">
  <img src="public/assets/mavik-mark.png" width="88" height="88" alt="Mavik Studio">
</p>

<h1 align="center">Mavik Studio</h1>

<p align="center">
  <strong>Dịch và dàn trang truyện tranh chạy cục bộ trên Windows.</strong><br>
  Nhận diện bong bóng, OCR, dịch theo ngữ cảnh, xoá chữ bằng LaMa, dàn chữ tiếng Việt và xuất bản — trong một ứng dụng desktop.
</p>

<p align="center">
  <img alt="Phiên bản 2.0.0" src="https://img.shields.io/badge/version-2.0.0-0b7fd4?style=flat-square">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0a0d12">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-B7410E?style=flat-square&logo=rust&logoColor=white">
  <img alt="Windows 10/11 x64" src="https://img.shields.io/badge/Windows-10%2F11%20x64-0078D4?style=flat-square&logo=windows11&logoColor=white">
  <img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-0a0d12?style=flat-square">
</p>

![Màn hình Dự án truyện của Mavik Studio 2.0](docs/preview-home.png)

## Giới thiệu

Mavik Studio đưa một trang truyện (manga, manhwa, webtoon) từ bản gốc đến bản dịch tiếng Việt hoàn chỉnh trong cùng một quy trình. Ảnh xử lý ngay trên máy, dữ liệu dự án nằm trong SQLite cục bộ, model AI tải theo nhu cầu.

Đây là bản viết lại (v2) từ MavikStudio PySide6, kế thừa pipeline của KŌMA Studio và bộ công cụ chữ của TD Manga Studio. Lõi Rust + Tauri 2; giao diện React 19 + TypeScript + Tailwind CSS 4.

## Tính năng

- **Nhập truyện** — ảnh rời, thư mục, ZIP/CBZ hoặc URL; tự bỏ qua logo, watermark, trang trắng; cắt trang đôi hoặc webtoon dài và ghép trang, khối chữ dời theo toạ độ.
- **OCR và dịch** — RT-DETR tìm bong bóng và vùng chữ; Manga OCR Mobile (tiếng Nhật), PP-OCR Latin, PP-OCRv5 Server (tuỳ chọn). Tám nhà cung cấp AI (OpenAI, Gemini, Claude, DeepSeek, OpenRouter, Ollama, LM Studio, tùy chỉnh) và hai engine miễn phí không cần key (Google Translate, MyMemory). Dịch theo ngữ cảnh cả trang với 5 giọng văn, bảng thuật ngữ và ngữ cảnh bộ truyện; tự chia lô, thử lại khi bị giới hạn tần suất; không ghi đè bản đã sửa tay.
- **Xoá chữ và vẽ** — LaMa Manga (hoặc Big-LaMa) chạy cục bộ với cọ xoá AI; bốn chế độ vùng chọn (chữ nhật, elip, đa giác/Lasso, bút thông minh); cọ vẽ, cọ sao chép, đũa thần AI, đường & cong, chuyển sắc, bong bóng, SFX, chèn ảnh, hút màu; hoàn tác nhiều bước.
- **Dàn chữ** — 8 font preset đủ dấu tiếng Việt (Playpen Sans, Shantell Sans Bouncy, Patrick Hand, Be Vietnam Pro, Bangers, Dela Gothic One, Vina Sans, Sigmar One), thêm font riêng không cần build lại; gradient, viền, bóng, uốn cong, preset SFX; bảng Chữ, AI, Model và danh sách thoại.
- **Xuất bản và kiểm tra** — WebP, PNG, CBZ, PDF, CSV, PSD; soát lỗi bản dịch, tìm và thay thế, chạy hàng loạt nhiều chương, transcript TXT để dịch ngoài rồi ghép lại.

## Model

Bản cài không kèm model. Mở tab **Model** để tải gói cần dùng:

| Gói | Cỡ | Dùng cho |
| :--- | ---: | :--- |
| LaMa Manga | 197 MB | Xoá chữ, vá nền (mặc định) |
| Big-LaMa | 198 MB | Vá vùng rộng, nền nhiều chi tiết |
| RT-DETR Comic Text Detector | 11 MB | Tìm bong bóng và vùng chữ |
| Manga OCR Mobile | 62 MB | Đọc chữ Nhật |
| PP-OCR Latin | 8 MB | Đọc chữ Latin (Anh, Việt…) |
| PP-OCRv5 Server | 85 MB | Tuỳ chọn: tiếng Anh, tiếng Trung |
| ONNX Runtime NVIDIA (CUDA 13) | 322 MB | Tuỳ chọn: tăng tốc GPU NVIDIA từ 6 GB |

## Cài đặt

**Người dùng** — tải bộ cài Windows x64 (NSIS) ở mục Releases. Cần Windows 10/11 x64; WebView2 có sẵn trên Windows 11, bản cài tự cài nếu thiếu. GPU không bắt buộc.

**Từ mã nguồn** — cần Node.js 20.19+ (hoặc 22+), Rust stable ≥ 1.77, MSVC Build Tools + Windows SDK, WebView2 Runtime.

```bash
git clone https://github.com/hongson209/MavikStudio.git
cd MavikStudio
npm install
npm run dev        # giao diện tại http://localhost:5178
npx tauri dev      # ứng dụng desktop đầy đủ
npx tauri build    # tạo bộ cài trong src-tauri/target/release/bundle/
```

## Kiến trúc

```
src/                    React 19 + TypeScript + Tailwind CSS 4
  features/shell/       TitleBar, NavRail, ToolRail
  features/workspace/   CanvasStage, PageStrip, ChapterBar, thanh công cụ, danh sách thoại
  features/inspector/   RightPanel: Dịch, Chữ, AI, Model
  features/tools/       Xuất bản, Cắt/ghép trang, Soát lỗi, PSD, Chạy hàng loạt
  features/views/       Dự án truyện, Nhập, Thư viện, Công cụ, Cài đặt, Giới thiệu
  lib/ store/           bridge Tauri, persist, text-format, Zustand

src-tauri/src/          Lõi Rust: SQLite (db.rs), nhập & tải model (import.rs, fetch.rs),
                        OCR & phát hiện (ocr.rs, ocr_native.rs), vá nền (inpaint.rs), vẽ (draw.rs),
                        dàn chữ (render.rs), dịch (translate.rs, provider.rs, ratelimit.rs),
                        xuất bản (export.rs, psd.rs), trang & soát lỗi (pages.rs, qc.rs)
```

- React chỉ giữ trạng thái hiển thị; dự án, chương, trang, khối chữ và lịch sử nằm trong SQLite do Rust quản lý.
- Mọi I/O — ảnh, SQLite, mạng, ONNX — chạy trong lõi Rust; giao diện gọi qua lệnh Tauri.
- Không có kết quả giả: thiếu model thì báo thiếu, lỗi mạng thì báo lỗi, pipeline chỉ ghi bản dịch khi dữ liệu trả về đủ.

Dữ liệu người dùng nằm trong `%APPDATA%/MavikStudio/`: `mavik.db` (SQLite WAL), `models/`, `fonts/`, `history/` (hoàn tác), `thumbs/`.

## Kiểm thử

```powershell
cargo run --manifest-path src-tauri/Cargo.toml -- --selftest testdata
```

Self-test chạy không cần giao diện: lệnh Tauri, SQLite, nhập thư mục, khối chữ, gói model, chia lô dịch, vá nền, dàn chữ, xuất bản, cắt–ghép trang, soát lỗi, PSD và OCR. Hai lệnh phụ trợ: `--ocr-bench` (vẽ khung phát hiện, in chữ OCR) và `--review-pages` (chạy thử OCR → dịch → LaMa → dàn chữ trên vài trang). Trước khi gửi pull request, chạy `npm run typecheck` và `npm run build`.

## Giới hạn đã biết

- Bản phát hành chính thức chỉ có cho Windows x64.
- OCR mặc định cho tiếng Nhật và chữ Latin; tiếng Trung cần PP-OCRv5 Server.
- Hai engine miễn phí (Google Translate, MyMemory) dùng endpoint công khai, có thể bị giới hạn tần suất.
- ONNX chạy trên CPU vẫn dùng được nhưng chậm hơn rõ rệt so với GPU.

## Giấy phép và ghi công

Phát hành theo [Apache License 2.0](LICENSE).

| Dự án tiền nhiệm | Đóng góp |
| :--- | :--- |
| MavikStudio (Python/PySide6) | Pipeline dịch, nhập đa nguồn, PSD, webtoon, bộ nhận diện |
| KŌMA Studio (Tauri 2) | Kiến trúc shell, pipeline nhiều chặng, typesetter |
| TD Manga Studio (DLTOOL) | Bộ công cụ chữ: font tiếng Việt, SFX, AI Web Gem, cọ xoá AI |

Model tải từ Hugging Face và giữ giấy phép gốc (LaMa — Samsung AI Center, RT-DETR — Baidu / ogkalu, Manga OCR — kha-white, PaddleOCR). Font preset thuộc Google Fonts, dùng theo SIL Open Font License. Tài liệu thêm: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/RATE-LIMITS.md`](docs/RATE-LIMITS.md).
