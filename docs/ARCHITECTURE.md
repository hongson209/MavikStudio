# Mavik Studio v2 — Kiến trúc & lộ trình viết lại

Tài liệu này chốt cách gộp ba mã nguồn cũ thành **một** ứng dụng desktop chạy trên
Tauri 2 + React + Rust, và chỉ rõ phần nào lấy từ đâu.

---

## 1. Nguyên tắc

| Nguyên tắc | Hệ quả thực tế |
| :--- | :--- |
| **Một pipeline, sáu chặng** | Detect → OCR → Translate → Segment → Clean → Render. Mọi công cụ rời đều gọi lại đúng sáu chặng này, không có đường tắt riêng. |
| **UI không giữ trạng thái nghiệp vụ** | React chỉ giữ trạng thái hiển thị (Zustand). Chương, khối chữ, lịch sử sửa nằm trong SQLite do Rust quản lý. |
| **Rust sở hữu I/O** | Đọc/ghi ảnh, SQLite, tiến trình nền, gọi HTTP tới nhà cung cấp AI. Frontend không tự mở file. |
| **Python là sidecar tuỳ chọn** | Model nặng (OCR, inpaint, detect) chạy trong tiến trình Python riêng, giao tiếp JSON qua stdin/stdout — đúng mô hình đã kiểm chứng ở KŌMA và TD. |
| **Không khoá nhà cung cấp AI** | Mọi service đi qua một interface `TranslationProvider`; BYOK, model cục bộ và API tương thích OpenAI dùng chung một đường. |

---

## 2. Kiến trúc ba lớp

```
┌──────────────────────────────────────────────────────────────┐
│  LỚP 1 — UI (React 19 + TS + Tailwind 4 + Radix)             │
│  Zustand: trạng thái hiển thị · TanStack Query: async state  │
│  Konva: canvas sửa trang · TanStack Virtual: danh sách trang │
└───────────────▲──────────────────────────┬───────────────────┘
                │ invoke()                 │ event (mavik://…)
┌───────────────┴──────────────────────────▼───────────────────┐
│  LỚP 2 — SHELL (Rust / Tauri 2, Tokio)                       │
│  SQLite · file I/O · job queue · keyring (API key) · updater  │
│  reqwest → nhà cung cấp AI · spawn sidecar Python             │
└───────────────▲──────────────────────────┬───────────────────┘
                │ JSON stdin/stdout        │ HTTP nội bộ
┌───────────────┴──────────────────────────▼───────────────────┐
│  LỚP 3 — AI ENGINE (Python sidecar, tuỳ chọn)                 │
│  detect (RT-DETR) · OCR (Manga-OCR/PP-OCR) · inpaint (LaMa)  │
│  segment (mask) · render phụ trợ                             │
└──────────────────────────────────────────────────────────────┘
```

Nếu người dùng chỉ dịch bằng API đám mây, lớp 3 không cần khởi động — app vẫn chạy.

---

## 3. Lấy gì từ đâu

### 3.1. MavikStudio (Python/PySide6) — **xương sống chức năng**

Đây là bản đang dùng, giữ nguyên hành vi nghiệp vụ, chỉ thay vỏ.

| Năng lực | Nguồn trong MavikStudio | Đích ở v2 |
| :--- | :--- | :--- |
| Nhập nhiều truyện (file, thư mục, ZIP, URL) | `app/importers/*` (`url_importer`, `zip_importer`, `reader_generator`) | `src-tauri/src/import/` + wizard ở UI |
| Pipeline hàng loạt, tự chuyển chương | `pipeline/batch_processor.py`, `parallel_chapter_runner.py` | `src-tauri/src/jobs/` (Tokio task + event) |
| Phát hiện bong bóng | `modules/detection/*` (RT-DETR v2, heuristic) | sidecar `engine/detect` |
| OCR | `modules/ocr/*` (Manga-OCR, PP-OCR, Gemini/GPT OCR) | sidecar `engine/ocr` |
| Dịch | `modules/translation/*` | Rust `providers/` + sidecar cho model cục bộ |
| Xoá chữ | `modules/inpainting/*` (LaMa, MI-GAN, AOT) | sidecar `engine/inpaint` |
| Dàn chữ | `modules/rendering/render.py`, `hyphen_textwrap.py` | port sang TS để vẽ live trên Konva + Rust render khi xuất |
| PSD nhập/xuất | `app/controllers/psd_importer.py`, `psd_exporter.py` | `src-tauri/src/psd/` |
| Retouch / clone / mask | `modules/retouch/*` | công cụ Konva trong `src/features/editor` |
| Bảng thuật ngữ, ngữ cảnh | `app/ui/story_context_dialog.py` | bảng `glossary` trong SQLite |

### 3.2. KŌMA Studio — **kiến trúc và quy trình**

| Lấy gì | Vì sao |
| :--- | :--- |
| Mô hình Tauri 2 + `packages/interface` (React) + `packages/mini-backend` (Python) | Đúng stack đã chốt, đã chạy production, có updater/OTA |
| Sáu chặng pipeline có thể tua lại từng chặng | Cho phép sửa tay rồi chạy tiếp, thay vì chạy lại cả trang |
| Typesetter với ràng buộc `inner_box` | Chữ không đâm thủng viền bóng — bài toán khó nhất của dàn trang |
| So sánh 5 chế độ, book-spread reader, virtual page webtoon | Tính năng người dùng cuối cần, không phải làm lại từ số 0 |
| Chuẩn export PSD + interop BallonsTranslator / comic-translate | Giữ tương thích với hệ sinh thái scanlation |
| Quy ước: `capabilities/`, `commands/`, `state.rs`, `sidecar/` | Đặt tên và phân tầng thư mục cho Rust ngay từ đầu |

### 3.3. TD Manga Studio (DLTOOL) — **bộ công cụ chữ**

> **Cảnh báo:** 68 module Python của TD đều là stub PyArmor 9.2.7, phần thân là
> ciphertext — không có source để port. Chỉ thu hồi được bản đồ module, hợp đồng
> IPC và danh sách file cấu hình (xem `_reverse/out/REVERSE_REPORT.md`).
> Vì vậy nhóm tính năng này **phải viết lại**, dùng bản đồ đó làm đặc tả.

| Năng lực cần dựng lại | Đặc tả thu được |
| :--- | :--- |
| Font catalog có kiểm tra tiếng Việt | `font_catalog.py`, `font_picker.py`, `font_styles.py`; bộ font OFL đã có sẵn trong `TD Manga Studio/fonts` |
| Font yêu thích / gần đây | `font_yeu_thich.json`, `recent_colors.json` |
| Lập kế hoạch dàn chữ | `typography_planner.py`, `typography_plan.json`, `text_layout.json` |
| Hiệu ứng chữ (viền, bóng, cong, gradient) | `hieu_ung_chu.py`, `kieu_chu.py`, `bend_text` (Rust) |
| SFX studio | `sfx_studio.rs`, `bo_thoai.py` |
| Chuẩn hoá tiếng Việt | `chinh_ta_viet.py`, `chuan_dau_cau.py`, `soat_ngon_ngu.py` |

Quy tắc bắt buộc giữ: **chỉ nhận font có đủ dấu tiếng Việt**. Kiểm tra bằng
`fontTools` khi quét thư mục, font thiếu dấu bị loại và hiện cảnh báo — đây là
bài học đắt nhất của TD.

---

## 4. Cấu trúc thư mục đích

```
Mavik/
├── src/                        # React (đã dựng trong bản này)
│   ├── components/ui/          # shadcn-style trên Radix
│   ├── features/
│   │   ├── shell/              # TitleBar, Sidebar
│   │   ├── workspace/          # CommandBar, ChapterBar, PageStrip, CanvasStage, Progress
│   │   ├── inspector/          # Cài đặt thuật toán, QuickTools, QuickAI
│   │   ├── editor/             # (phase 2) Konva canvas, block editor
│   │   └── views/              # Dự án, Thư viện, Công cụ, Cài đặt, Giới thiệu
│   ├── store/                  # Zustand
│   ├── data/                   # mock + hằng số
│   └── styles/index.css        # design token Tailwind 4
├── src-tauri/                  # Rust shell (scaffold trong bản này)
│   ├── src/lib.rs              # commands + SQLite + job queue
│   └── capabilities/
├── engine/                     # (phase 3) Python sidecar
└── docs/ARCHITECTURE.md
```

---

## 5. Hợp đồng IPC

Frontend gọi Rust bằng `invoke`, Rust đẩy tiến độ về bằng `event`.

| Lệnh | Vào | Ra |
| :--- | :--- | :--- |
| `app_info` | — | `{ name, version, platform }` |
| `open_image_set` | `paths: string[]` | `Chapter { id, name, page_count }` |
| `list_pages` | `paths: string[]` | `Page[] { index, path, width, height }` |
| `start_translation` | `TranslateRequest` | `job_id` |
| `cancel_job` | `job_id` | `bool` |
| `export_chapter` | `{ chapterId, format, dest, bakeText… }` | `ExportResult { path, files, bytes, pages, skipped, ms }` |
| `page_split` | `{ pageId, axis, parts }` | `PageOpResult` (dời vị trí, chia khối chữ theo tâm khối) |
| `page_merge` | `{ pageIds, axis, gap }` | `PageOpResult` (dồn vị trí, dời khối chữ theo độ lệch) |
| `qc_scan` / `qc_replace` | `chapterId` / `{ chapterId, find, replace, matchCase }` | cảnh báo theo loại / số chỗ đã thay |
| `psd_export` / `psd_import` | `{ pageId, dest… }` / `{ path, chapterId }` | tệp PSD 2 layer / trang mới |

| Event | Payload |
| :--- | :--- |
| `mavik://progress` | `{ job_id, stage, percent, page, total, message }` |
| `mavik://done` | như trên, `stage = "done"` |
| `mavik://error` | `{ job_id, code, message }` |

Bảng SQLite tối thiểu: `projects`, `chapters`, `text_blocks`, `glossary`,
`edit_history`, `jobs`. Mọi thay đổi khối chữ ghi thành một dòng `edit_history`
để có undo/redo xuyên phiên.

---

## 6. Vỏ ứng dụng v2 — quyết định thiết kế

Thanh điều hướng dọc kiểu Photoshop, không dùng sidebar chữ: mỗi pixel bề ngang
đều nhường cho canvas.

```
┌──────────────────────────────────────────────────────────────┐
│ TitleBar 44px — tên app · tagline · tìm kiếm · điều khiển cửa sổ │
├────┬────┬────────────────────────────────────┬──────────────┤
│Nav │Tool│ ActionBar 40px                     │ RightPanel   │
│Rail│Rail│ ┌────────────────────────────────┐ │ 308px        │
│54px│46px│ │ ChapterBar 34px                │ │ ┌──────────┐ │
│    │    │ │ PageStrip │ CanvasStage        │ │ │Dịch/Chữ/ │ │
│    │    │ └────────────────────────────────┘ │ │AI/Model  │ │
│    │    │ StatusBar 30px (progress)          │ └──────────┘ │
└────┴────┴────────────────────────────────────┴──────────────┘
```

| Quyết định | Lý do |
| :--- | :--- |
| Nav rail 54px chỉ có icon + tooltip | Thay sidebar 188px cũ, lấy lại ~130px bề ngang |
| Tool rail 46px riêng biệt | Công cụ là icon như Photoshop; chọn kiểu vùng chọn (chữ nhật / đa giác / đũa thần AI / cọ quét / lasso) bằng popover ngay trên nút |
| Tiến trình dồn xuống status bar 30px | Bỏ thẻ tiến trình 150px, canvas cao thêm ~120px |
| Right panel gập được (308px ⇄ 30px) | Khi soát lỗi toàn trang, gập panel để canvas rộng tối đa |
| Splash 1,5s có tiến trình nạp | Che khoảng trắng khi Rust khởi tạo SQLite và nạp model |
| `installDesktopBehaviour()` + menu canvas riêng | Chặn menu chuột phải/phím tải lại của webview; trên trang hiện menu thao tác của app thay vì menu "Lưu ảnh thành… / Kiểm tra phần tử" |
| Màu trạng thái gom về `.tag` / `.dot` / `.info-box` | Mỗi panel không tự dựng một bộ chip xanh/đỏ/vàng — cùng một trạng thái, một cách thể hiện |

**Bốn tab của RightPanel:**

1. **Dịch** — service/model, ngôn ngữ nguồn "Tự phát hiện" + chip "Đã nhận diện
   Tiếng Nhật 98%", phong cách, tuỳ chọn nâng cao.
2. **Chữ** — font (có nhãn VI), cỡ, căn lề, hiệu ứng (Gradient 360, clipping
   mask, viền, bóng, phát sáng) và 6 preset chuyển sắc. Preview cập nhật trực
   tiếp; viền vẽ bằng lớp chữ phía sau để không phủ kín lòng chữ gradient.
3. **AI** — AI Web Gem (Gemini), cọ xoá AI (LaMa) kèm cỡ cọ, tách chữ AI, và câu
   lệnh gửi Gemini sao chép được.
4. **Model** — gói Nhẹ/Mạnh/Đám mây, tải theo nhu cầu, có thanh tiến độ.

---

## 7. Lộ trình

| Phase | Nội dung | Điều kiện xong |
| :--- | :--- | :--- |
| **1. Vỏ ứng dụng** *(bản này)* | Icon rail, tool rail, canvas rộng, 4 tab panel, splash, status bar, store | Bấm được mọi nút, đổi tab/trang/ngôn ngữ/công cụ, giao diện khớp thiết kế |
| **2. Nhập & xem** | `open_image_set`, `list_pages`, PageStrip ảo hoá thật, Konva canvas, kéo thả | Mở 28 trang thật từ đĩa, zoom/pan mượt |
| **3. Dịch** | `TranslationProvider`, job queue, event tiến độ, OCR/translate qua API | Dịch xong một chương, khối chữ lưu vào SQLite |
| **4. Dàn trang & xuất** *(đã xong)* | Typesetter `inner_box`, font catalog tiếng Việt, export PNG/CBZ/PDF/CSV, PSD 2 layer | Xuất chương hoàn chỉnh, mở PSD lại thấy layer `Nen` + `Chu` |
| **5. AI nâng cao** | Web Gem (Gemini) + cọ xoá LaMa + tách chữ AI | Xoá được SFX 3D trên manhwa màu, ghép khớp viền |

---

## 8. Ghi chú kỹ thuật

- **Font:** chỉ dùng bộ OFL trong `TD Manga Studio/fonts` (Playpen Sans, Shantell
  Sans, Be Vietnam Pro, Bangers…). Font thương mại như Wild Words **không** được
  nhúng vào bản phát hành.
- **Đóng gói:** `decorations: false` trong `tauri.conf.json` — thanh tiêu đề do
  React vẽ, nên phần `-webkit-app-region: drag` ở `TitleBar` là bắt buộc.
- **Cửa sổ tối thiểu:** 1080×700. Nút "Bắt đầu dịch" ghim ở đáy panel nên không
  bao giờ bị đẩy khỏi khung; phần nội dung phía trên tự cuộn.
- **Hiệu năng danh sách trang:** dùng `@tanstack/react-virtual` với chiều cao cố
  định 104px/trang; chương 300 trang vẫn chỉ render ~10 node.
- **Chữ gradient:** không dùng `text-shadow` cho viền (sẽ phủ kín lòng chữ trong
  suốt) — vẽ một lớp chữ trùng khít phía sau bằng `-webkit-text-stroke`.
- **Bong bóng trên canvas:** ảnh trang đã được "whiten" vùng bong bóng gốc, chữ
  được dàn lại trong một ellipse do CSS vẽ — đúng luồng clean → typeset, không
  phải chồng chữ lên bong bóng gốc.
- **Dọn mã sau khi viết tay AI:** export không ai import, hook/component chết,
  dependency chỉ còn nằm trong `package.json`, CSS class/keyframe không có nơi
  dùng, `allow(dead_code)` giữ hàm giả chỉ để "không bị cảnh báo" — tất cả bị xoá.
  Nguyên tắc: nếu một symbol chỉ tự nhắc đến chính nó thì nó là rác, không phải
  "để dành sau này".

