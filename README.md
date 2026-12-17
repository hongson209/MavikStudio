<p align="center">
  <img src="public/assets/mavik-mark.png" width="96" height="96" alt="Mavik Studio">
</p>

<h1 align="center">Mavik Studio</h1>

<p align="center">
  <strong>Dịch và dàn trang truyện tranh chạy cục bộ trên Windows.</strong><br>
  Từ ảnh gốc đến bản dịch tiếng Việt hoàn chỉnh: nhận diện bong bóng, OCR, dịch theo ngữ cảnh,<br>
  xoá chữ bằng LaMa, dàn chữ và xuất bản — trong một ứng dụng desktop.
</p>

<p align="center">
  <img alt="Phiên bản 2.0.0" src="https://img.shields.io/badge/version-2.0.0-0b9f8d?style=flat-square">
  <img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?style=flat-square&logo=tauri&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=0a0d12">
  <img alt="Rust" src="https://img.shields.io/badge/Rust-stable-B7410E?style=flat-square&logo=rust&logoColor=white">
  <img alt="Windows 10/11 x64" src="https://img.shields.io/badge/Windows-10%2F11%20x64-0078D4?style=flat-square&logo=windows11&logoColor=white">
  <img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-0a0d12?style=flat-square">
</p>

![Giao diện Mavik Studio 2.0](docs/preview-home.png)

## Mục lục

- [Giới thiệu](#giới-thiệu)
- [Ảnh chụp](#ảnh-chụp)
- [Tính năng](#tính-năng)
- [Yêu cầu hệ thống](#yêu-cầu-hệ-thống)
- [Cài đặt và chạy](#cài-đặt-và-chạy)
- [Kiến trúc](#kiến-trúc)
- [Kiểm thử](#kiểm-thử)
- [Giới hạn đã biết](#giới-hạn-đã-biết)
- [Đóng góp](#đóng-góp)
- [Giấy phép và ghi công](#giấy-phép-và-ghi-công)

## Giới thiệu

Mavik Studio là ứng dụng desktop mã nguồn mở giúp đưa một trang truyện (manga, manhwa, webtoon) từ bản gốc đến bản dịch tiếng Việt hoàn chỉnh trong cùng một quy trình. Ảnh được xử lý ngay trên máy; dữ liệu dự án nằm trong SQLite cục bộ; model AI được tải theo nhu cầu.

Đây là bản viết lại (v2) từ MavikStudio PySide6, kế thừa kiến trúc pipeline của KŌMA Studio và bộ công cụ chữ của TD Manga Studio. Lõi chạy bằng Rust + Tauri 2; giao diện bằng React 19 + TypeScript + Tailwind CSS 4.

Định hướng của dự án:

- **Tiếng Việt là mặc định.** Font được kiểm tra đủ dấu trước khi dùng, preset SFX và thông báo đều viết cho người làm truyện Việt Nam.
- **Cục bộ trước, cloud sau.** Phát hiện bong bóng, OCR, vá nền LaMa và dàn chữ chạy tại máy. API đám mây chỉ được gọi khi người dùng chủ động chọn.
- **Không khoá nhà cung cấp AI.** Dùng engine miễn phí, cắm key của riêng bạn hoặc trỏ tới model chạy cục bộ — tất cả qua cùng một luồng dịch.
- **Xuất bản thực dụng.** Sáu định dạng xuất, soát lỗi toàn chương, cắt/ghép trang và chạy hàng loạt nhiều chương.

## Ảnh chụp

| Dàn chữ | AI và vá nền | Model |
| :---: | :---: | :---: |
| <img src="docs/preview-text-style.png" width="230" alt="Bảng Chữ trong Mavik Studio"> | <img src="docs/preview-ai-tools.png" width="230" alt="Bảng AI trong Mavik Studio"> | <img src="docs/preview-models.png" width="230" alt="Bảng Model trong Mavik Studio"> |
| Font tiếng Việt, gradient, viền, bóng, uốn cong và preset SFX. | AI Web Gem, cọ xoá LaMa và tuỳ chọn tách chữ khỏi nền. | Gói model nhẹ đến mạnh, tải theo nhu cầu. |

## Tính năng

### Nhập liệu và thư viện

- Nhập thư mục ảnh, nhiều ảnh rời, tệp nén ZIP/CBZ hoặc URL (trang web chứa ảnh, ảnh trực tiếp). Bộ quét HTML nhận `data-original`, `data-src`, `data-srcset` và `src`.
- Thư viện lưu trong SQLite: dự án, chương, trang, khối chữ và lịch sử chỉnh sửa.
- Dải trang dùng ảnh thu nhỏ JPEG 200 px, sinh ở luồng nền khi mở chương.
- Bỏ qua ảnh rác theo tên tệp (logo, watermark, trang trắng) và báo lại số ảnh đã bỏ.
- Cắt trang đôi hoặc webtoon dài thành 2–8 phần, ghép nhiều trang; khối chữ dời theo toạ độ nên bản dịch đã làm không mất. Ảnh gốc không bị xoá.

### OCR và dịch

- **Phát hiện:** RT-DETR tìm bong bóng và vùng chữ trên trang.
- **OCR:** Manga OCR Mobile cho tiếng Nhật, PP-OCR Latin cho tiếng Anh và các ngôn ngữ chữ Latin, PP-OCRv5 Server (tuỳ chọn) cho tiếng Anh và tiếng Trung.
- **Nhà cung cấp:** 8 mục cấu hình gồm OpenAI, Google Gemini, Anthropic Claude, DeepSeek, OpenRouter, Ollama, LM Studio và endpoint tuỳ chỉnh tương thích OpenAI. Hai engine miễn phí không cần key là Google Translate và MyMemory.
- **Dịch theo ngữ cảnh:** gom cả trang vào một request, kèm bảng thuật ngữ và ngữ cảnh truyện. Có thể chọn giọng văn, giữ nguyên tên riêng và thuật ngữ.
- **Chia lô an toàn:** tối đa 12 KB hoặc 150 dòng mỗi request. Máy chủ trả thiếu dòng thì tách đôi lô và gửi lại; gặp 429/5xx thì đọc `Retry-After` trước khi thử lại. Tốc độ mặc định 60 request/phút, đổi được trong panel Dịch.
- **Không ghi đè bản sửa tay:** lần dịch lại chỉ điền vào các khối chưa có bản dịch. Muốn dịch lại một khối, xoá bản dịch hiện tại của khối đó trước.
- **Dịch cả chương, dịch trang hoặc chạy hàng loạt nhiều chương.** Lỗi ở một chương không dừng các chương còn lại.
- **Transcript TXT:** xuất và nhập lại bản ghi chữ (`MAVIK-TXT 1`) để đưa qua AI Web hoặc dịch ngoài rồi ghép lại vào dự án.
- **Soát lỗi (QC):** thiếu bản dịch, bản dịch trùng chữ gốc, dài bất thường, ngắn bất thường, trang không có khối chữ, khối có bản dịch mà thiếu chữ gốc. Kèm tìm và thay thế theo chương hoặc theo trang.

### Xoá chữ và xử lý ảnh

- **LaMa Manga ONNX** chạy cục bộ, nạp một lần cho cả phiên. Mỗi nét chỉ vá trên hộp bao của vùng chọn cộng 96 px ngữ cảnh; ảnh nền được giữ trong RAM nên nét sau không phải giải mã lại PNG.
- **Cọ xoá AI (E):** tô lên vùng cần xoá, nhả tay là vùng được vá. Có thể tô tiếp vùng khác trong lúc chờ.
- **Bốn chế độ vùng chọn:** chữ nhật, ellipse, đa giác (bấm từng đỉnh, `Ctrl+Z` lùi từng đỉnh) và bút thông minh (bấm vào một dòng chữ để tự dò các nét xung quanh).
- **Bộ vẽ:** cọ vẽ (B), cọ sao chép (K, `Alt` + bấm để lấy mẫu), bong bóng thoại, đường thẳng hoặc cong Catmull-Rom, khối chuyển sắc, SFX và dán ảnh.
- **Hoàn tác nhiều bước:** mỗi lần vá hoặc vẽ đẩy ảnh sạch trước đó vào `%APPDATA%/MavikStudio/history`. `Ctrl+Z` hoàn tác tức thì, `Ctrl+Shift+R` trả ảnh gốc.
- **42 mẫu bong bóng Comic atlas** tách theo vùng alpha thật (không cắt lưới) cùng 6 kiểu nét nhanh. Lệnh vẽ lại bong bóng vá nền bằng LaMa rồi dựng khung thoại mới đúng vị trí.

### Dàn chữ

- Font preset đều có đủ dấu tiếng Việt: Playpen Sans, Shantell Sans Bouncy, Patrick Hand, Be Vietnam Pro, Bangers, Dela Gothic One, Vina Sans, Sigmar One.
- Thêm font riêng bằng cách thả tệp `.ttf`/`.otf` vào `%APPDATA%/MavikStudio/fonts` rồi mở lại ứng dụng, hoặc dùng nút **Thêm font** trong Thư viện → Font chữ. Không cần build lại.
- Hiệu ứng chữ: gradient hai màu tuyến tính (đảo màu, đổi góc 0–360°), viền, bóng, phát sáng, uốn cong ba điểm (trái – giữa – phải), xoay và đổi cỡ trực tiếp trên canvas.
- 23 preset SFX. Chữ được vẽ bằng SVG trên canvas và dựng lại đúng các lớp đó trong Rust khi kết xuất.
- Khối chữ tự lưu sau 350 ms; bấm ra ngoài khối để bỏ chọn.

### Xuất bản

| Định dạng | Nội dung |
| :--- | :--- |
| **WebP** (mặc định) | Mỗi trang một ảnh WebP lossless |
| **PNG** | Thư mục ảnh `001.png`, `002.png`… đúng thứ tự trang |
| **CBZ** | Gói ZIP (JPEG chất lượng 92) kèm `ComicInfo.xml` cho trình đọc truyện |
| **PDF** | Một tệp PDF 1.4, mỗi trang một XObject ảnh |
| **CSV** | Bảng song ngữ: trang, toạ độ khối, chữ gốc, bản dịch (UTF-8 BOM cho Excel) |
| **PSD** | PSD 1.0 8-bit RGB hai layer `Nen` và `Chu`; nhập lại ảnh gộp từ PSD có sẵn |

Chữ bản dịch được vẽ ngay lúc xuất, không phụ thuộc việc người dùng đã bấm chèn bản dịch cho từng trang hay chưa. Trang thiếu tệp hoặc ảnh hỏng bị bỏ qua kèm lý do, không làm hỏng cả chương.

## Yêu cầu hệ thống

| Thành phần | Yêu cầu |
| :--- | :--- |
| Hệ điều hành | Windows 10/11 x64 (bản phát hành chính thức) |
| WebView2 | Có sẵn trên Windows 11; bản cài sẽ cài nếu thiếu |
| GPU | Không bắt buộc. Model ONNX chạy được trên CPU; GPU tăng tốc nếu ONNX Runtime hỗ trợ |
| Dung lượng | Vài trăm MB cho model đã tải (LaMa khoảng 197 MB, Manga OCR khoảng 62 MB, RT-DETR khoảng 11 MB…) |
| Mạng | Chỉ cần khi tải model hoặc dùng engine/API trực tuyến |

## Cài đặt và chạy

### Người dùng

Tải bản cài Windows x64 ở mục **Releases** của repository (repo không lưu tệp build). Bản cài không kèm model AI: sau khi cài, mở tab **Model** để tải gói bạn cần.

### Từ mã nguồn

Cần chuẩn bị:

- Node.js 20.19+ hoặc 22+
- Rust stable (tối thiểu 1.77) qua [rustup.rs](https://rustup.rs)
- MSVC Build Tools và Windows SDK
- WebView2 Runtime

```bash
git clone https://github.com/hongson209/MavikStudio.git
cd MavikStudio
npm install

npm run dev        # chỉ giao diện, tại http://localhost:5178 (không có lõi Rust)
npx tauri dev      # ứng dụng desktop đầy đủ
npm run typecheck  # kiểm tra kiểu TypeScript
npm run build      # typecheck + build frontend
npx tauri build    # tạo bộ cài trong src-tauri/target/release/bundle/
```

Lần build Rust đầu tiên biên dịch nhiều crate (`tauri`, `ort`, `rusqlite` bundled) nên mất vài phút.

## Kiến trúc

```
src/                       Giao diện React 19 + TypeScript + Tailwind CSS 4
  features/shell/          TitleBar, NavRail, ToolRail
  features/workspace/      CanvasStage, ChapterBar, PageStrip, ActionBar, HUD dịch
  features/inspector/      RightPanel và 4 tab: Dịch, Chữ, AI, Model
  features/tools/          Hộp thoại Xuất bản, Trang, QC, PSD, Chạy hàng loạt
  features/views/          Nhập truyện, Dự án, Thư viện, Cài đặt, Giới thiệu
  components/              TextArt (SVG), UI trên Radix
  lib/                     bridge (invoke Tauri), persist, text-format, desktop
  store/                   Trạng thái hiển thị (Zustand)

src-tauri/src/             Lõi Rust: I/O, SQLite, mạng, ONNX, kết xuất
  lib.rs                   Đăng ký lệnh Tauri và khởi động ứng dụng
  db.rs                    Schema và migrate SQLite
  import.rs / fetch.rs     Nhập thư mục, ZIP/CBZ, URL; tải model, kiểm tra dung lượng
  ocr.rs / ocr_native.rs   Cầu OCR và suy luận ONNX
  inpaint.rs               LaMa: session dùng lại, vá theo hộp bao, hoàn tác
  draw.rs                  Bong bóng, đường, chuyển sắc, SFX, dán ảnh
  render.rs                Dàn chữ, uốn cong, gradient, nạp font
  translate.rs             Pipeline dịch chương, ghi đè có kiểm soát
  ratelimit.rs             Chia lô, giãn nhịp, đọc Retry-After
  provider.rs              OpenAI-compatible, Gemini, Claude, DeepSeek, Ollama…
  export.rs                WebP, PNG, CBZ, PDF, CSV
  pages.rs / qc.rs / psd.rs  Cắt ghép trang, soát lỗi, PSD
  selftest.rs              Kiểm thử lõi không cần giao diện
  thumb.rs / transcript.rs / models.rs

docs/                      ARCHITECTURE.md, RATE-LIMITS.md và ảnh chụp
```

Nguyên tắc phân tầng:

1. **React chỉ giữ trạng thái hiển thị.** Chương, trang, khối chữ và lịch sử nằm trong SQLite do Rust quản lý.
2. **Rust sở hữu I/O.** Đọc/ghi ảnh, SQLite, tải mạng và suy luận ONNX đều chạy trong lõi Rust; frontend gọi qua lệnh Tauri.
3. **Model tải theo nhu cầu.** Bản cài không kèm model nặng. Thư mục `%APPDATA%/MavikStudio/models/<id>/` là nguồn sự thật: có tệp thì bật, thiếu thì báo thiếu.
4. **Không có kết quả giả.** Thiếu model thì báo thiếu, lỗi mạng thì báo lỗi; pipeline chỉ ghi bản dịch khi dữ liệu trả về đúng và đủ.

Dữ liệu người dùng nằm trong `%APPDATA%/MavikStudio/`:

```
mavik.db        SQLite (WAL, foreign_keys)
models/         Model ONNX đã tải
fonts/          Font người dùng thêm
history/        Ảnh sạch cho hoàn tác
thumbs/         Ảnh thu nhỏ 200 px cho dải trang
```

## Kiểm thử

Kiểm tra lõi Rust mà không cần mở giao diện:

```powershell
# Với bản build sẵn (nếu có)
& ".\dist-exe\Mavik Studio.exe" --selftest testdata

# Hoặc chạy trực tiếp từ mã nguồn
cargo run --manifest-path src-tauri/Cargo.toml -- --selftest testdata
```

Self-test chạy trên thư mục ảnh trong `testdata/` và kiểm tra: tên lệnh Tauri, SQLite và migrate, nhập thư mục, khối chữ, gói model, nhà cung cấp từ chối key rỗng, chia lô dịch, cô lập chỉnh sửa trang, vẽ bong bóng/đường/chuyển sắc, xuất bản (PDF/CBZ/CSV), cắt–ghép trang, soát lỗi, PSD, OCR, LaMa và pipeline cuối đến cuối. Một phần kiểm tra gọi mạng thật tới engine miễn phí; nên chạy trên bản sao của `testdata` nếu muốn giữ nguyên thư mục gốc.

Hai lệnh hỗ trợ khác:

```powershell
# Vẽ khung phát hiện và in chữ OCR đọc được để đối chiếu
mavik-studio.exe --ocr-bench ja .\out .\page01.png

# Chạy thử OCR → dịch → LaMa → dàn chữ trên vài trang
mavik-studio.exe --review-pages ja "Playpen Sans Bold" .\page01.png
```

Trước khi gửi pull request, chạy tối thiểu:

```bash
npm run typecheck
npm run build
```

## Giới hạn đã biết

- Bản phát hành chính thức hiện chỉ có cho Windows x64. Mã nguồn dùng Tauri 2 nên có thể build cho nền tảng khác, nhưng dự án chưa đóng gói và kiểm thử các bản đó.
- OCR mặc định tập trung vào tiếng Nhật và chữ Latin; tiếng Trung cần gói PP-OCRv5 Server. Các ngôn ngữ khác cần model tương thích được cài thêm.
- Hai engine miễn phí (Google Translate, MyMemory) dùng endpoint công khai, có thể bị giới hạn tần suất hoặc thay đổi từ phía nhà cung cấp. Với khối lượng lớn, nên dùng API trả phí hoặc model cục bộ.
- PSD xuất ra ghi kênh không nén để tránh phụ thuộc thuật toán PackBits, nên tệp lớn hơn PNG. Khi nhập PSD, chỉ ảnh gộp được đưa vào làm trang mới; layer rời không được nhập.
- Model ONNX chạy trên CPU vẫn dùng được nhưng chậm hơn rõ rệt so với GPU. Chất lượng LaMa phụ thuộc vùng vá; vùng quá lớn có thể bị chặn ở 3072 px mỗi cạnh hoặc khoảng 9,4 triệu pixel.

## Đóng góp

Issue và pull request đều được chào đón. Để thay đổi dễ review:

- Mô tả rõ bối cảnh, cách tái hiện lỗi và hệ điều hành trong issue.
- Giữ pull request nhỏ, tập trung vào một vấn đề; tránh trộn refactor lớn với sửa lỗi.
- Giữ giao diện và thông báo bằng tiếng Việt, dùng token màu và thang chữ hiện có trong `src/styles/index.css`.
- Không thêm dependency nặng nếu chức năng làm được bằng thư viện sẵn có.
- Chạy `npm run typecheck`, `npm run build` và self-test Rust trước khi gửi.

Các quyết định kiến trúc và lộ trình viết lại nằm trong [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); số liệu đo giới hạn request nằm trong [`docs/RATE-LIMITS.md`](docs/RATE-LIMITS.md).

## Giấy phép và ghi công

Phát hành theo giấy phép [Apache License 2.0](LICENSE).

Mavik Studio được xây dựng dựa trên kinh nghiệm và mã nguồn của các dự án tiền nhiệm:

| Dự án | Đóng góp |
| :--- | :--- |
| MavikStudio (Python/PySide6) | Pipeline dịch, nhập đa nguồn, PSD, webtoon, bộ nhận diện |
| KŌMA Studio (Tauri 2) | Kiến trúc shell, pipeline nhiều chặng, typesetter với ràng buộc khung trong |
| TD Manga Studio (DLTOOL) | Bộ công cụ chữ: font tiếng Việt, hiệu ứng SFX, AI Web Gem, cọ xoá AI |

Model được tải từ các kho Hugging Face tương ứng và giữ nguyên giấy phép gốc (LaMa — Samsung AI Center, RT-DETR — Baidu / ogkalu, Manga OCR — kha-white, PaddleOCR). Font preset thuộc Google Fonts và dùng theo giấy phép SIL Open Font License.
