# Mavik Studio v2

Bộ công cụ dịch và dàn trang truyện tranh (manga / manhwa / webtoon) chạy cục bộ.
Bản viết lại trên **Tauri 2 + React 19 + TypeScript + Rust**.

## Chạy giao diện (không cần Rust)

```bash
npm install
npm run dev          # http://localhost:5178
```

## Chạy bản desktop (cần Rust)

```bash
# cài Rust: https://rustup.rs
npm i -D @tauri-apps/cli
npx tauri dev
```

`src-tauri/` đã nối đầy đủ vào UI: SQLite cho thư viện, LaMa ONNX cho vá ảnh,
dịch theo lô, tải ảnh từ web, vẽ hình lên trang. Bản build sẵn nằm ở `dist-exe/`
(`Mavik Studio.exe` bản portable + `Mavik Studio_2.0.0_x64-setup.exe` bản cài).

Kiểm tra lõi Rust không cần mở app:

```bash
& ".\dist-exe\Mavik Studio.exe" --selftest testdata
```

Lệnh này chạy các phép kiểm tra trên trang trong `testdata/`: SQLite &
migrate, khớp tên lệnh Tauri, import thư mục, ghi/đọc khối chữ, vẽ hình + hoàn tác
từng pixel, dịch (giữ đúng số dòng), vá LaMa (kể cả "ngoài mask giữ nguyên 100%"),
chèn chữ, provider AI từ chối key rỗng, 3 phép kiểm chia lô dịch, và bốn tính năng
xuất bản / cắt–ghép trang / soát lỗi / PSD (kể cả ghi SQLite thật cho cắt–ghép),
và chữ cong + gradient tuyến tính hai màu khi kết xuất.
Chạy self-test trên bản sao thư mục ảnh và cơ sở dữ liệu thử để có thể kiểm tra các thao tác ghi ảnh.

## Bố cục

```
┌─────────────────────────────────────────────────────┐
│ TitleBar 44px                                       │
├────┬────┬───────────────────────────┬───────────────┤
│Nav │Tool│ ActionBar                 │ RightPanel    │
│Rail│Rail│ ChapterBar + Canvas       │ Dịch / Chữ /  │
│54  │46  │ StatusBar (progress)      │ AI / Model    │
└────┴────┴───────────────────────────┴───────────────┘
```

- **Nav rail** chỉ icon + tooltip, logo M cũ ở đầu — tiết kiệm ~130px so với
  sidebar chữ.
- **Tool rail** kiểu Photoshop: di chuyển, vùng chọn (4 chế độ), đũa thần AI, cọ,
  cọ xoá AI, đường/kẻ, chuyển sắc, hút màu, chữ, bong bóng, SFX, chèn ảnh.
- **Right panel** 4 tab, gập được: Dịch (tự phát hiện ngôn ngữ + bảng thuật ngữ +
  ngữ cảnh truyện), Chữ (font tiếng Việt + hiệu ứng + preset SFX), AI (OCR, dịch trang và cọ xoá LaMa), Model (gói Nhẹ–Mạnh tải theo nhu cầu).
- **Splash** nạp theo tiến trình thật (đọc thư viện, quét model), xong là tắt —
  không có bước chờ giả lập; tiến trình dịch dồn xuống status bar.

## Bốn chế độ vùng chọn

Phím `1`–`4` đổi nhanh:

| Phím | Chế độ | Cách dùng |
| :--- | :--- | :--- |
| `1` | Chữ nhật | Kéo từ góc này sang góc kia |
| `2` | Ellipse | Kéo ra hình bầu dục quanh vùng cần xoá |
| `3` | Đa giác | Bấm từng điểm nối thành đường gấp khúc, bấm lại điểm đầu để đóng và cắt |
| `4` | Bút thông minh | Bấm vào một dòng chữ — app tự dò các nét chữ quanh đó, tô đỏ rồi đưa sang LaMa |

Bấm thẳng **icon vùng chọn** trên tool rail để mở popover 4 chế độ (có dấu tick
ở chế độ đang dùng). Thanh tuỳ chọn phía trên canvas không dựng lại dải lựa chọn
nữa — chỉ còn nút **Áp dụng** (xoá LaMa / chèn bản dịch / vẽ lại bong bóng) và
**Bỏ chọn**. Khi đang bấm đa giác, `Ctrl+Z` lùi **từng đỉnh một**; đóng vùng bằng
cách bấm lại đỉnh đầu, ruột được tô mờ ngay trước khi gửi cho AI.

## Vẽ hình lên trang

Bong bóng thoại, đường/kẻ (thẳng hoặc cong Catmull-Rom), khối chuyển sắc, ngôi
sao SFX và dán ảnh đều ghi thẳng vào file trang qua `page_draw` (Rust) rồi tự
đẩy vào lịch sử hoàn tác.

- Kéo ra khung là thấy **viền nét đứt xem trước**, nhả tay mới ghi — không ghi
  đè lên trang khi đang kéo.
- Bấm (không kéo) với bong bóng/SFX sẽ đặt khung mặc định ngay tại chỗ bấm.
- Bấm nút **Bong bóng** trên tool rail: ngăn mẫu trượt ra từ phải trong 240ms.
  Nửa đầu là 6 kiểu nét nhanh (kinh điển, nét mảnh, đậm, không viền, tím nhạt,
  nền tối) vẽ bằng `page_draw`. Nửa sau là **Comic atlas** — 42 bong bóng được
  tách từ `public/assets/comic-bubble-atlas.png` theo vùng alpha thật (không cắt
  lưới 7×6 nên không bị gãy nét), preview ngay trong ngăn; bấm mẫu nào là lưu
  crop PNG tạm rồi dán vào giữa trang. Esc đóng.
- Với công cụ **Di chuyển** (hoặc **Chữ**), bấm một khối chữ để hiện 8 tay cầm:
  góc/cạnh kéo thường để đổi cỡ, **Shift+Ctrl+kéo** để xoay chữ (giữ Alt để nhảy
  15°, kéo tới 90° là chữ nằm xuống). `Shift+Ctrl` được ưu tiên hơn phím tắt
  hoàn tác. Đang gõ chữ thì kéo nút mũi tên xanh ở góc trên-trái để dời luôn khối
  — không cần giữ Ctrl+Shift nhiều lần cho mỗi lần chỉnh vị trí.
- Ảnh dán giữ đúng tỉ lệ gốc, có thanh độ mờ; `Bỏ ảnh` gỡ khỏi con trỏ.
- Mọi thao tác vẽ đều hoàn tác được (`Ctrl+Z`), hoàn tác 5 bước (`Ctrl+Shift+Z`),
  trả ảnh gốc (`Ctrl+Shift+R`).

## Hoàn tác nhiều bước

Mỗi lần vá LaMa hoặc vẽ hình, ảnh sạch trước đó được đẩy vào một khe lịch sử
(PNG, tối đa vài khe trong `%APPDATA%/MavikStudio/history`). Hoàn tác là lấy lại
đúng ảnh trong khe — không tính lại LaMa, nên tức thì và giống hệt từng pixel.

## Cọ xoá AI (LaMa)

Chọn cọ xoá (`E`) rồi **tô lên vùng cần xoá như tô màu**. Nhả tay là vùng vừa tô
được đưa vào LaMa và vá lại; trong lúc chờ vẫn tô tiếp vùng khác — các nét xếp
hàng và lần lượt được vá, mỗi nét xong thì ảnh trang tự cập nhật.

Bên dưới:

- Model nạp **một lần** cho cả phiên (`inpaint_warm` gọi trước khi vẽ nét đầu).
- LaMa chỉ chạy trên **hộp bao của nét** + 96px ngữ cảnh, không chạy cả trang —
  nét nhỏ mất vài trăm ms thay vì vài giây.
- Kết quả ghi tiếp lên `_clean.png` (nối tiếp nét trước, không ghi đè mất), ảnh
  nền giữ trong RAM nên nét sau không phải giải mã lại PNG.
- `Ctrl+Z` hoàn tác nét vừa vá; nút **Trả ảnh gốc** bỏ toàn bộ kết quả vá.

## Cấu trúc

```
src/                 giao diện React (Tailwind 4 + Radix + Zustand)
  features/shell/    TitleBar, NavRail, ToolRail
  features/workspace/ ActionBar, ChapterBar, PageStrip, CanvasStage, StatusBar
  features/inspector/ RightPanel + 4 panel
  features/tools/    hộp thoại Xuất bản / Trang / QC / PSD / Hàng loạt
  features/splash/   SplashScreen
src-tauri/           lõi Rust (Tauri 2, Tokio, SQLite, reqwest)
  src/inpaint.rs     LaMa: session dùng lại, vá theo hộp bao, lịch sử hoàn tác
  src/draw.rs        vẽ bong bóng / đường / chuyển sắc / SFX / dán ảnh lên trang
  src/import.rs      nhập thư mục, file, ảnh từ trang web (quét thẻ <img>)
  src/fetch.rs       tải ảnh có kiểm tra dung lượng đĩa và dọn file dở
  src/translate.rs   dịch theo lô, bảng thuật ngữ + ngữ cảnh truyện
  src/export.rs      xuất PNG / CBZ / PDF (viết tay) / CSV song ngữ
  src/pages.rs       cắt & ghép trang, dời khối chữ theo toạ độ
  src/qc.rs          soát lỗi bản dịch + tìm & thay thế hàng loạt
  src/psd.rs         xuất PSD 2 layer, nhập ảnh gộp từ PSD
  src/selftest.rs    --selftest: 22 phép kiểm tra chạy trên trang thật
  src/thumb.rs       ảnh nhỏ 200px cho dải trang + dọn cache
docs/ARCHITECTURE.md kiến trúc, đối chiếu 3 mã nguồn cũ, lộ trình
```

## Quy chuẩn giao diện

Giao diện theo hướng **sạch, phẳng, chất phần mềm doanh nghiệp** — không hào nhoáng:

- **Nền trung tính kiểu Adobe.** Thang xám gần như không có sắc độ (chỉ pha ~2–4%
  xanh), độ sáng tăng dần đơn điệu từ `ink-950` → `ink-500`. Adobe-style: nền phẳng,
  chiều sâu đến từ các lớp panel chồng lên nhau, không từ gradient trang trí.
- **Một màu nhấn duy nhất.** Xanh cobalt trầm `--color-accent-600: #2c66d6`, chỉ dùng
  cho hành động chính và trạng thái đang chọn — không tô màu nhấn cả khối.
- **Mặt phẳng.** `.card` nền đặc, viền mảnh 1px, không gradient, không đổ bóng phát sáng.
- **Nền do người dùng chọn.** Vào **Cài đặt → Nền ứng dụng**: 4 thumbnail, đổi ngay
  và lưu trong `localStorage` (`mavik.wallpaper.v1`). Mặc định là `wallpaper-dark-kawaii.png`
  (ảnh người dùng cung cấp); các lựa chọn khác: `texture-doodles-reference.png`,
  `texture-doodles-quiet.png` và nền phẳng.
  `src/lib/wallpaper.ts` gán `data-wallpaper` lên `<html>` **trước khi React render**,
  CSS chỉ việc đổi `background-image` — không đọc file lúc chạy, không nháy khung.
  Ảnh full khung dùng `cover`, ảnh doodle dùng `repeat` 640px, cùng một lớp veil mỏng.
  Bản cũ `grain-neutral.png` (nhiễu hạt) đã bị xoá. Không dùng ảnh phong cảnh hay
  gradient xanh trang trí.
- **Logo nhận diện cũ.** `public/assets/mavik-mark.png` (512px, nền trong suốt) là
  bộ M xanh dương + vệt cong từ bản PySide6, dùng cho nav rail / splash / trang chủ /
  giới thiệu, favicon và icon Tauri. Bản tối giản chỉ có chữ M được giữ ở
  `public/assets/mavik-mark.svg` và `design/logo-minimal/` nếu muốn đổi lại. Logo là
  ngoại lệ được phép có gradient — phần còn lại của giao diện vẫn phẳng và trung tính.
- **Trạng thái rỗng.** Mỗi trang tự vẽ một dòng gợi ý gọn (`text-body text-txt-mute`)
  đúng một kiểu; component `empty-state.tsx` cũ không được trang nào import đã bị xoá.
- **Tắt hiệu ứng AI.** Không glow, không neon underline, không nền lưới chấm.
- **Trạng thái trung tính.** Dùng chung `.tag`, `.dot`, `.info-box` trong `index.css`.
  Cùng một trạng thái luôn có một cách thể hiện — không có kiểu "xanh = xong, đỏ =
  lỗi, vàng = thiếu" mỗi panel tự đặt một kiểu. Chữ giữ nguyên sắc `txt-*`; chỉ
  đổi sắc nhẹ (xanh cobalt / đỏ trầm) khi thực sự cần phân biệt.
- **Thang chữ cố định.** `text-micro / caption / body-sm / body / lead / title /
  display`. Không viết `text-[10.5px]` trong TSX nữa — các cỡ lẻ cũ đã được gom
  về thang này (bo góc và line-height cũng gom về `rounded-*`, `leading-*`).

> **Lưu ý khi đổi màu:** thang `ink-*` phải giữ **đơn điệu** theo độ sáng — bản cũ có
> `ink-700` sáng hơn `ink-750`, khiến hai bề mặt cạnh nhau nhảy màu lung tung
> ("phân phân"). Mọi màu cứng phải trỏ về token trong `@theme`, không ghi hex trong TSX.

## Cảm giác desktop (không phải webview)

`src/lib/desktop.ts` cài sẵn khi khởi động, trước khi render React:

- Chuột phải **không mở menu trình duyệt** (trừ ô nhập liệu vẫn giữ Dán / Chọn
  tất cả). Trên khung hình có menu riêng của app: hoàn tác, trả ảnh gốc, nhận
  diện & xoá chữ, chèn bản dịch, vẽ lại bong bóng, xuất PSD / xuất bản.
- Chặn bôi đen và kéo ảnh ra ngoài ô nhập; chặn F5, `Ctrl+R`, `Ctrl+P`,
  `Ctrl+U`, `Ctrl+F` (find-in-page) — tránh mất trạng thái đang làm việc.
- Menu app (`components/ui/context-menu.tsx`) tự kẹp trong viewport, đóng khi
  bấm ngoài / Esc / cuộn / mất focus.
- **Bấm ra ngoài khối chữ đang chọn** (vùng trống trên trang, ngoài mọi
  `[data-text-block]`, khi đang ở công cụ Di chuyển / Chữ) là bỏ chọn ngay: khung
  chọn, tay nắm và đường cong biến mất, giống MavikStudio cũ.

## Hiệu năng

Những chỗ đã xử lý để app chạy mượt trên máy thật:

- Dải trang đọc **JPEG 200px** (`%APPDATA%/MavikStudio/thumbs`) thay vì giải mã
  cả trang PNG vài MB cho mỗi ô 54px. Ảnh nhỏ sinh ở luồng nền khi mở chương;
  dọn trong Cài đặt → Thư mục & bộ nhớ đệm.
- Kéo thanh chia panel phải chỉ đổi **biến CSS**, không render lại React theo
  từng frame; nhả tay mới ghi vào store.
- Bảng phải chọn từng trường của store (không subscribe cả store) nên nét cọ
  hay khối chữ đổi không làm cả 4 pane vẽ lại.
- Canvas cọ xoá vẽ bằng `requestAnimationFrame` + gộp mẫu bút, không setState
  cho mỗi lần rê chuột.
- Các component từng subscribe **toàn bộ store** (`useAppStore()`) đã đổi sang
  `useShallow`, nên gõ chữ hay nhích nét cọ không kéo vẽ lại cả bảng phải.
- Lúc LaMa đang vá, viền tiến trình chỉ nhích **~12 lần/giây** bằng `setInterval`
  thay vì vẽ lại 60 fps bằng `requestAnimationFrame`; bỏ `shadowBlur` và các hạt
  lấp lánh (hai thứ đắt nhất) — model đang ăn CPU thì không tranh tài với canvas.
- Bỏ dependency và mã chết: `@tanstack/react-query`, `@tauri-apps/plugin-fs`
  (cả plugin Rust + capability), `BrandMark`, `tabs.tsx`, `EXPORT_FORMATS`,
  `OCR_ENGINES`, hàm giữ import trong `render.rs`, `history_depth` trong
  `inpaint.rs`, CSS/keyframe không ai dùng.
- **Vẽ lại canvas khi kéo khối / gõ chữ** (lượt tối ưu sau):
  - `formatForBlock` / `fittedBubble` đệm kết quả `JSON.parse(block.style)` theo
    chuỗi style (trước đây parse lại cho từng khối mỗi lần vẽ).
  - `fitPreview` đệm cỡ chữ đã đo theo khoá thuần văn bản + font + khung; đệm tự
    xoá khi font web nạp xong (`document.fonts` `loadingdone`). `fontFamilyCss`
    đệm theo mảng `fonts`.
  - `TextArt` bọc `memo` so sánh đúng các trường nó dùng, và bố cục ký tự chỉ
    tính lại khi text / font / cỡ / căn / viền / độ cong / khung đổi — đổi màu
    hay gradient không đo lại chữ. Kéo một khối không còn vẽ lại SVG của khối khác.
  - Canvas chỉ dựng `textPreview` cho khối đang gõ và đường cong + 3 nút kéo cho
    khối đang chọn (trước đây khối nào cũng dựng 25 điểm polyline).
  - Bảng HUD dịch tách thành `TranslateHudHost` tự đọc phần trăm / ETA / thông
    điệp từ store — mỗi tick tiến trình (~12 lần/giây) không còn kéo cả cây khối
    chữ vẽ lại.
- **Kết xuất chữ cong trong Rust**: mỗi lớp (sáng / nổi khối / bóng / viền /
  lòng chữ) chỉ dựng và xoay ảnh ký tự **một lần** rồi dán nhiều lần cho các
  bước đùn (trước đây lớp nổi khối dựng + xoay lại từng bước, tới 14 lần/ký tự);
  `draw_blocks` không còn clone cả `BlockRow` (style có thể chứa ảnh chất liệu
  base64).
- Vite tách chunk `react` / `ui` / `tauri` / `vendor`; Cargo release bật
  `lto = "thin"`, `codegen-units = 1`, `strip = true`.

## Chống treo & chống mất dữ liệu

Các tình huống hay gặp trên máy thật và cách xử lý:

| Tình huống | Xử lý |
| :--- | :--- |
| Một panel lỗi render → cả app trắng xoá | `ErrorBoundary` bọc riêng Khung vẽ / Bảng phải / Trang này; panel lỗi hiện thông báo + nút thử lại, phần còn lại vẫn dùng được |
| Vùng vá quá lớn làm LaMa ăn hết RAM | Chặn ở 3072px mỗi cạnh và ~9,4 triệu pixel, báo "hãy chia thành vài nét nhỏ hơn" thay vì bị OS kill |
| Ổ đĩa đầy giữa lúc tải truyện | Kiểm tra dung lượng trước mỗi file (cần thêm 64 MB dư), báo số GB còn lại; file `.part` dở được xoá |
| Tác vụ nặng chặn UI | Mọi lệnh Rust nặng chạy trong `spawn_blocking`, UI không đóng băng |
| Gõ chữ liên tục trong khi autosave chạy | `saveBlocks` gộp lần lưu (coalescing) — không ghi đè state cũ, không mất nét vừa sửa |
| Tải thư mục/ảnh web có logo, watermark, trang trắng | Bộ lọc rác theo tên file, báo lại "Đã bỏ N ảnh rác" |
| Trang web chứa nhiều ảnh | `import_url` nhận ra HTML, quét thẻ `<img>` (`data-original` → `data-src` → `src`), tải từng ảnh và bỏ qua ảnh lỗi thay vì hỏng cả chương |

## Dịch bằng API — tối ưu request

- **Gom dòng:** một trang 40 dòng thoại đi trong **1 request**, không phải 40
  (đo thực tế 0,23 s so với ~8,6 s — nhanh ~38×). Giới hạn 12 KB / 150 dòng
  một lô: endpoint miễn phí trả sai im lặng từ ~30 KB.
- **Tự kiểm số dòng:** máy chủ trả thiếu thì tách đôi lô gửi lại, không ghi
  bản dịch sai vào truyện.
- **Giãn nhịp** theo `request/phút` đặt trong panel Dịch (mặc định 60).
- **Thử lại có đầu có cuối:** 429/5xx đọc `Retry-After` chờ đúng, không có thì
  lùi 1→2→4→8 s. Được báo "còn ít request" thì giãn sớm. Sai key (401/403/422)
  báo lỗi ngay, không gửi lại vô ích.
- Dòng trạng thái báo `N request cho M dòng (tiết kiệm K)` để thấy rõ hiệu quả.

Số liệu đo và bảng giới hạn: [`docs/RATE-LIMITS.md`](docs/RATE-LIMITS.md).

## Dịch và sửa trang truyện

1. Trong tab **Model**, cài ONNX Runtime, RT-DETR, Manga OCR Mobile và LaMa Manga. Mavik cũng nhận các model OCR tương thích có sẵn trong bộ nhớ đệm ComicTranslate trên Windows.
2. Mở thư mục hoặc ảnh truyện và chọn **Dịch cả chương**. Trong tab **AI** có nút **Nhận diện** và **Dịch trang này** để xử lý riêng một trang. Dịch miễn phí mặc định dùng Google qua mạng. Có thể chọn nhà cung cấp khác trong phần cài đặt.
3. Chọn một khối trên canvas, mở tab **Chữ** và sửa văn bản gốc, bản dịch, font hoặc chất liệu. Bấm **Lưu định dạng khối chữ** để giữ kiểu khi mở lại, dàn chữ và xuất bản. Công cụ Chữ (T) tạo khối mới.
4. Dùng cọ LaMa (E), cọ vẽ (B) hoặc cọ sao chép (K) để sửa nền. Với cọ sao chép, Alt + bấm để lấy mẫu rồi tô vào vùng đích. Canvas cho phép chuyển giữa ảnh gốc, ảnh đang sửa và bản dàn chữ đã kết xuất.

OCR tự động dùng Manga OCR cho tiếng Nhật và PP-OCR Latin cho tiếng Anh cùng các ngôn ngữ dùng chữ Latin. Bạn có thể chọn ngôn ngữ nguồn trong tab Dịch và sửa chữ nhận diện ở tab Chữ. Lần chạy lại điền các khối chưa có bản dịch để giữ các chỉnh sửa tay. Muốn dịch lại một khối, xoá bản dịch hiện tại của khối đó trước khi chạy.

## Font chữ

App đọc font từ `%APPDATA%\MavikStudio\fonts` lúc chạy — **không cần build lại**
khi thêm font: cứ bỏ file `.ttf`/`.otf` vào đó rồi mở lại ứng dụng. Trang
**Thư viện → Font chữ** liệt kê cả font Windows có sẵn lẫn font đã cài thêm,
có ô tìm kiếm và nút **Thêm font** (hộp thoại hệ thống). Combo **Font chữ** trong
panel Dàn chữ dùng chung danh sách này.

> Font upload phải được truyền cho Rust bằng **đường dẫn tuyệt đối**, không phải
> tên — `load_font()` trong `render.rs` nối `.ttf` khi nhận tên, nên file `.otf`
> sẽ lỗi nếu dùng tên.
>
> Tên preset trong bảng chữ ("Playpen Sans Bold", "Shantell Sans Bouncy",
> "Be Vietnam Pro Bold"…) được ánh xạ sang họ Google Fonts thật ở cả hai phía:
> `fontFamilyCss`/`fontWeightCss` trong `src/lib/text-format.ts` cho canvas và
> bảng alias trong `load_font()` của `render.rs` khi kết xuất. Khối OCR / dịch
> chưa có style riêng sẽ dùng luôn bảng chữ đang chọn ở panel, nên chữ vừa chèn
> có font ngay mà không phải bấm vào khối một lần.

## Uốn cong chữ và gradient 2 màu

- **Bộ công cụ "Độ cong chữ"** trong tab Chữ: 4 preset (Thẳng / Lên / Xuống /
  Lượn) và 3 thanh trượt Mép trái – Giữa – Mép phải (−60…+60, âm cong lên, dương
  cong xuống). Khi một khối đang được chọn, trên canvas hiện đường dẫn cong và 3
  nút tròn kéo trực tiếp bên dưới khung chữ.
- Công thức chung ở cả hai phía: đường cong bậc hai qua 3 giá trị
  `[trái, giữa, phải]` tính theo % cỡ chữ (`curveOffset` / `curveSlope` trong
  `text-format.ts`, `draw_curved_text` trong `render.rs`); từng ký tự được xoay
  theo tiếp tuyến nên chữ cong đều như vẽ tay.
- **Canvas** vẽ chữ bằng SVG (`src/components/text-art.tsx`): `linearGradient`
  thật với `gradientUnits="userSpaceOnUse"`, viền `paint-order: stroke fill`,
  bóng/sáng/nổi khối bằng filter. **Rust** dựng lại đúng các lớp đó khi dàn chữ
  và xuất ảnh (`char_image` + xoay từng ký tự, gradient tuyến tính cùng công thức
  CSS 0° = lên, 90° = sang phải).
- **Gradient 2 màu** giờ là gradient tuyến tính thật (không còn conic): thanh mẫu
  hai đầu, nút **Đảo** hai màu, hai ô màu và thanh góc 0–360°. Đổi màu/ góc/ độ
  cong ở panel được ghi thẳng vào khối đang chọn và tự lưu sau 350 ms.

## HUD "Dịch cả chương"

Khi chạy dịch cả chương, canvas phủ một lớp HUD công nghệ cao
(`src/features/workspace/translate-hud.tsx`) và bám theo trang đang xử lý:

- Bảng nổi phía trên: nhãn **MAVIK · TRANSLATE ENGINE**, số trang `03 / 12`,
  phần trăm lớn, 4 chặng **OCR → DỊCH → XOÁ CHỮ → DÀN CHỮ** (dấu ✓ khi xong,
  spinner khi đang chạy), thanh tiến trình có vạch chia, thời gian còn lại và nút
  **Huỷ**.
- Trên trang: lưới mờ, vệt quét ngang, khung góc kỹ thuật; mỗi vùng chữ có khung
  riêng kèm nhãn `01 · XOÁ CHỮ`… Vùng đang xoá chữ có nền gạch chéo; tới chặng
  dàn chữ thì chữ bản dịch hiện ngay trong khung. Màu HUD đổi theo chặng (tím
  OCR, xanh dương dịch, hồng xoá chữ, xanh ngọc dàn chữ).

## Độ cong nét vẽ

Công cụ **Đường & cong** có chế độ Thẳng / Cong và thanh **Độ cong 0–100 %**.
Khi chọn Cong, frontend chèn một điểm điều khiển lệch vuông góc theo độ cong rồi
đưa 3 điểm cho bộ nội suy Catmull trong `draw.rs` — chỉnh được mà không cần đổi Rust.

## Xuất bản

Nút **Xuất bản** trên thanh công cụ (và thẻ trong trang **Công cụ**) mở hộp thoại
chọn định dạng, thư mục đích và ba tuỳ chọn nền/chữ:

| Định dạng | Nội dung |
| :--- | :--- |
| **WebP** | Mặc định, mỗi trang một ảnh WebP lossless |
| **PNG** | Thư mục ảnh `001.png`, `002.png`… đúng thứ tự trang |
| **CBZ** | Gói ZIP (JPEG chất lượng 92) + `ComicInfo.xml` cho trình đọc truyện |
| **PDF** | Một tệp PDF 1.4, mỗi trang một XObject ảnh (DCTDecode) — không cần crate PDF |
| **CSV** | Bảng song ngữ: trang, toạ độ khối, chữ gốc, bản dịch (UTF-8 BOM cho Excel) |

- Chữ bản dịch được **vẽ ngay lúc xuất** (`draw_blocks`), không phụ thuộc việc
  người dùng đã bấm "Chèn bản dịch" cho từng trang hay chưa.
- Trang thiếu tệp hoặc ảnh hỏng bị bỏ qua kèm lý do, không làm hỏng cả chương.

## Cắt / ghép trang

Hộp thoại **Trang** (hoặc thẻ *Cắt / ghép trang*):

- **Cắt** một trang thành 2–8 phần theo chiều dọc (trang đôi scan) hoặc chiều
  ngang (webtoon dài). Khối chữ được chia **theo tâm khối** và dời toạ độ về
  phần chứa nó — bản dịch đã làm không mất.
- **Ghép** trang đang xem với N trang liền sau (cạnh nhau hoặc chồng dọc, có khe).
  Khối chữ dời theo đúng độ lệch của trang gốc.
- Ảnh gốc **không bị xoá**: tệp mới ghi thêm cạnh ảnh cũ (`_cat1`, `_ghep`),
  dòng DB đổi sang tệp mới. Vị trí các trang phía sau được dồn đúng chỗ.

## Soát lỗi (QC)

Quét toàn chương và chỉ báo những gì **kiểm được bằng dữ liệu**: thiếu bản dịch,
bản dịch trùng chữ gốc, dài gấp > 2,4× + 10 ký tự, ngắn còn dưới một nửa, trang
không có khối chữ, khối có bản dịch mà thiếu chữ gốc. Bấm một dòng để nhảy tới
trang đó. Ô tìm/thay thay được trong cả chương hoặc riêng trang đang mở, có tuỳ
chọn phân biệt hoa/thường.

## PSD

- **Xuất**: PSD 1.0 thật, 8-bit RGB, hai layer `Nen` (ảnh đã vá chữ) và `Chu`
  (bản dịch trên canvas trong suốt) + ảnh gộp ở phần image data. Kênh ghi không
  nén nên tệp lớn hơn PNG nhưng không phụ thuộc thuật toán PackBits khi ghi.
- **Nhập**: đọc ảnh gộp (raw hoặc RLE) và chèn thành trang mới ngay sau trang
  đang xem. Layer rời không nhập — mỗi layer PSD chỉ là một phần của trang.

## Chạy hàng loạt

Chọn nhiều chương rồi bấm **Bắt đầu**: mỗi chương chạy đúng pipeline đang bật
(OCR nếu trang chưa có khối → dịch → vá chữ gốc → chèn bản dịch), tự chuyển
chương, lỗi một chương không dừng các chương sau. Nút **Dừng** kết thúc sau
chương đang chạy. Tiến độ từng chương hiện ngay trong danh sách.

## Vẽ lại bong bóng

Nút trong panel **AI** (và thẻ *Vẽ lại bong bóng*): vá nền vùng từng khối thoại
bằng LaMa rồi vẽ bong bóng trắng sạch đúng khung khối — dùng khi bản gốc có bong
bóng méo, chữ đè nét, hoặc SFX chồng lên thoại. Chạy cục bộ, không cần API ngoài.

## Phím tắt

Xem và sửa trong **Cài đặt → Phím tắt**; lưu ở `localStorage` (`mavik.shortcuts.v1`)
nên giữ nguyên giữa các lần mở. Mặc định: `V` di chuyển, `M` vùng chọn, `E` cọ
xoá AI, `B` cọ, `T` chữ, `1`–`4` chế độ vùng chọn, `Ctrl+Z` hoàn tác,
`Ctrl+Shift+Z` hoàn tác 5 bước, `Ctrl+Shift+R` trả ảnh gốc, `Ctrl+Shift+S` quét
lại thư viện. Khi đang tạo đa giác, `Ctrl+Z` lùi từng đỉnh; trên khối chữ đang
chọn, `Shift+Ctrl+kéo` tay cầm góc/cạnh để xoay, kéo thường để đổi cỡ.

## Nguồn kế thừa

| Dự án | Vai trò |
| :--- | :--- |
| MavikStudio (Python/PySide6) | Pipeline dịch, import đa nguồn, PSD, webtoon, logo |
| KŌMA Studio (Tauri 2) | Kiến trúc shell + 6 chặng pipeline + typesetter |
| TD Manga Studio (DLTOOL) | Bộ công cụ chữ: font tiếng Việt, hiệu ứng SFX, AI Web Gem, cọ xoá AI |
