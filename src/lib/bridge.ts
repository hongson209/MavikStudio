import { invoke, convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export const inTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Gọi lệnh Rust; ngoài Tauri (dev trên trình duyệt) ném lỗi rõ ràng. */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!inTauri) {
    throw new Error(`Lệnh "${cmd}" chỉ chạy trong ứng dụng desktop.`);
  }
  return invoke<T>(cmd, args);
}

/** Đường dẫn ảnh trên đĩa → URL mà <img> đọc được. */
/** Mở liên kết tải model bằng trình duyệt hệ thống. */
export function openExternal(url: string): Promise<void> {
  return call<void>("plugin:opener|open_url", { url });
}

export function assetUrl(path: string): string {
  if (!path) return "";
  if (path.startsWith("data:") || path.startsWith("http") || path.startsWith("blob:")) {
    return path;
  }
  return inTauri ? convertFileSrc(path) : path;
}

/**
 * Đăng ký Tauri event và trả về hàm huỷ an toàn.
 *
 * `listen()` là async: nếu component huỷ trước khi promise resolve thì hàm huỷ
 * cũ (`stop?.()` với stop còn null) sẽ làm mất listener — mỗi lần mount lại
 * thêm một listener, callback cũ vẫn chạy. Ở đây dùng cờ `disposed` để huỷ
 * ngay khi resolve nếu đã unmount.
 */
function subscribe<T>(event: string, cb: (payload: T) => void): () => void {
  if (!inTauri) return () => {};
  let stop: (() => void) | null = null;
  let disposed = false;
  void listen<T>(event, (e) => {
    if (!disposed) cb(e.payload);
  })
    .then((un) => {
      stop = un;
      if (disposed) un?.();
    })
    .catch(() => {});
  return () => {
    disposed = true;
    stop?.();
    stop = null;
  };
}

export function onProgress(cb: (p: JobProgress) => void) {
  if (!inTauri) return Promise.resolve(() => {});
  return listen<JobProgress>("mavik://progress", (event) => cb(event.payload));
}

/** Tiến độ tải model / runtime (byte thật, không ước lượng). */
export function onDownload(cb: (p: DownloadProgress) => void) {
  return subscribe<DownloadProgress>("mavik://download", cb);
}

/** Bắn khi một model tải xong — panel cần đọc lại trạng thái. */
export function onModelsChanged(cb: (id: string) => void) {
  return subscribe<string>("mavik://models-changed", cb);
}

// ---------------------------------------------------------------------------
// Kiểu dữ liệu khớp 1-1 với struct Rust
// ---------------------------------------------------------------------------

export type ProjectRow = {
  id: string;
  name: string;
  root: string;
  cover: string | null;
  createdAt: number;
  updatedAt: number;
  chapters: number;
  pages: number;
};

export type ChapterRow = {
  id: string;
  projectId: string;
  name: string;
  pageCount: number;
  position: number;
  updatedAt: number;
};

export type PageRow = {
  id: string;
  chapterId: string;
  position: number;
  path: string;
  cleanPath?: string | null;
  width: number;
  height: number;
  ocrDone: boolean;
};

export type BlockRow = {
  id: string;
  pageId: string;
  /** Khung chữ theo pixel của ảnh gốc. */
  x: number;
  y: number;
  w: number;
  h: number;
  sourceText: string;
  targetText: string;
  font: string;
  style: string;
  angle: number;
  kind: string;
};

export type BlockInput = Omit<BlockRow, "id" | "pageId"> & { id?: string };

export type ScanResult = {
  chapters: { name: string; dir: string; count: number }[];
  images: string[];
  total: number;
};

export type ImportResult = {
  project: ProjectRow;
  chapters: ChapterRow[];
  /** Số chương thực sự được thêm lần này; 0 nghĩa là đã nhập trước đó. */
  added: number;
};

export type PackSource = "bundle" | "download" | "cloud";

export type PackStatus = {
  id: string;
  name: string;
  kind: string;
  tag: string;
  mb: number;
  source: PackSource;
  installed: boolean;
  diskMb: number;
  path: string;
  probe: string | null;
  url: string | null;
  feature: string;
};

export type ProbeResult = {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
};

export type JobProgress = {
  jobId: string;
  stage: string;
  percent: number;
  page: number;
  pageId?: string;
  cleanPath?: string;
  total: number;
  message: string;
  error?: string;
};

export type AppInfo = {
  name: string;
  version: string;
  platform: string;
  dataDir: string;
  modelsDir: string;
  nvidia?: { name: string; memoryMib: number } | null;
};

// --- Tải model thật --------------------------------------------------------

export type ModelInfo = {
  id: string;
  title: string;
  purpose: string;
  sizeMb: number;
  license: string;
  source: string;
  installed: boolean;
  path: string;
  have: number;
  total: number;
  diskMb: number;
};

export type RuntimeInfo = {
  version: string;
  license: string;
  installed: boolean;
  sizeMb: number;
  path: string;
};

export type DownloadProgress = {
  id: string;
  /** "runtime" | "model" */
  kind: string;
  file: string;
  fileIndex: number;
  fileTotal: number;
  received: number;
  total: number;
  percent: number;
  message: string;
};

// --- Xoá chữ / chèn chữ ----------------------------------------------------

export type InpaintStatus = {
  ready: boolean;
  runtime: boolean;
  model: boolean;
  /** Model đã nằm trong RAM — nét cọ đầu tiên không phải chờ nạp. */
  loaded: boolean;
  message: string;
};

export type Stroke = { points: [number, number][]; radius: number };

/** Vùng chọn hình học. rect/ellipse: 2 góc đối; polygon: n đỉnh. */
export type Shape = { kind: "rect" | "ellipse" | "polygon"; points: [number, number][] };

export type EraseRequest = {
  fillWhite?: boolean;
  pageId: string;
  /** Rỗng = xoá mọi khối của trang. */
  blockIds?: string[];
  strokes?: Stroke[];
  shapes?: Shape[];
  /** Mask PNG của bút thông minh (alpha > 0 là vùng vá). */
  maskFile?: string;
  maskOrigin?: [number, number];
  useBlocks?: boolean;
  /** "auto" (mặc định) | "src" | "clean" */
  base?: "auto" | "src" | "clean";
};

export type SmartMask = {
  path: string;
  /** Vùng chữ quét được: [x, y, w, h]. */
  bbox: [number, number, number, number];
  pixels: number;
  stamp: number;
  ms: number;
};

export type OcrDetectResult = {
  count: number;
  pageId: string;
  blocks: string[];
  ms: number;
};

export type EraseResult = {
  path: string;
  width: number;
  height: number;
  erasedPx: number;
  blocks: number;
  /** Vùng thực sự đưa vào model: [x, y, w, h]. */
  region: [number, number, number, number];
  /** Mốc ghi tệp — dùng để phá cache ảnh. */
  stamp: number;
  /** Số mức hoàn tác còn lại sau bước này. */
  undo: number;
  ms: number;
};

/**
 * Một lệnh vẽ lên trang (px ảnh, không phải px màn hình).
 *
 * `ellipse`/`rect`/`gradient`/`image` dùng 2 điểm là hai góc đối; `line` dùng
 * n đỉnh nối tiếp. `gradient` dùng `width` làm **góc** (độ).
 */
export type DrawOp = {
  kind: "ellipse" | "rect" | "line" | "gradient" | "image";
  points: [number, number][];
  color?: string;
  color2?: string;
  /** Rỗng = không tô ruột. */
  fill?: string;
  /** Độ dày nét, hoặc góc chuyển sắc. */
  width?: number;
  alpha?: number;
  radius?: number;
  src?: string;
  smooth?: boolean;
};

export type CacheInfo = {
  thumbBytes: number;
  thumbFiles: number;
  dataDir: string;
};

export type RenderRequest = {
  pageId: string;
  useCleaned?: boolean;
  font?: string;
  color?: string;
  outline?: string;
  outlineWidth?: number;
  includeUntranslated?: boolean;
};

export type RenderResult = {
  path: string;
  width: number;
  height: number;
  drawn: number;
  skipped: number;
  ms: number;
};

export type FontInfo = {
  id: string;
  name: string;
  path: string;
  builtin: boolean;
};

// --- Xuất bản / cắt-ghép trang / soát lỗi / PSD -----------------------------

export type ExportFormat = "webp" | "png" | "cbz" | "pdf" | "csv";

export type ExportRequest = {
  chapterId: string;
  format: ExportFormat;
  dest: string;
  bakeText?: boolean;
  useCleaned?: boolean;
  includeUntranslated?: boolean;
  font?: string;
  color?: string;
  outline?: string;
};

export type ExportResult = {
  path: string;
  files: number;
  bytes: number;
  pages: number;
  skipped: string[];
  ms: number;
};

export type PageOpResult = {
  chapterId: string;
  pageCount: number;
  created: string[];
  blocks: number;
  message: string;
  ms: number;
};

export type QcIssue = {
  pageId: string;
  pagePosition: number;
  pagePath: string;
  blockId: string;
  /** empty | same | long | short | no-blocks | no-source */
  kind: string;
  detail: string;
  sourceText: string;
  targetText: string;
};

export type QcReport = {
  issues: QcIssue[];
  pages: number;
  blocks: number;
  translated: number;
  emptyPages: number;
  ms: number;
};

export type QcReplaceResult = { replaced: number; pages: number; ms: number };

export type PsdExportResult = {
  path: string;
  width: number;
  height: number;
  layers: number;
  bytes: number;
  ms: number;
};

export type PsdImportResult = {
  pageId: string;
  path: string;
  width: number;
  height: number;
  ms: number;
};

// ---------------------------------------------------------------------------
// API bọc sẵn
// ---------------------------------------------------------------------------

export const api = {
  info: () => call<AppInfo>("app_info"),
  openDataDir: () => call<string>("open_data_dir"),
  /** Data URL PNG → tệp thật trong thư mục dữ liệu (để page_draw dán ảnh). */
  saveTempImage: (dataUrl: string) =>
    call<string>("save_temp_image", { dataUrl }),

  scanFolder: (dir: string, recursive = true) =>
    call<ScanResult>("scan_folder", { dir, recursive }),
  scanPaths: (paths: string[]) => call<string[]>("scan_paths", { paths }),
  importFolder: (dir: string, name: string | null, recursive = true) =>
    call<ImportResult>("import_folder", { dir, name, recursive }),
  importImages: (paths: string[], projectName: string | null, projectId: string | null) =>
    call<ImportResult>("import_images", { paths, projectName, projectId }),
  importArchive: (path: string, name: string | null) =>
    call<ImportResult>("import_archive", { path, name }),
  importUrl: (url: string, name: string | null) =>
    call<ImportResult>("import_url", { url, name }),

  listProjects: () => call<ProjectRow[]>("list_projects"),
  deleteProject: (id: string) => call<void>("delete_project", { id }),
  listChapters: (projectId: string) => call<ChapterRow[]>("list_chapters", { projectId }),
  listPages: (chapterId: string) => call<PageRow[]>("list_pages", { chapterId }),
  deleteChapter: (id: string) => call<void>("delete_chapter", { id }),

  listBlocks: (pageId: string) => call<BlockRow[]>("list_blocks", { pageId }),
  saveBlocks: (pageId: string, blocks: BlockInput[]) =>
    call<BlockRow[]>("save_blocks", { pageId, blocks }),

  packs: () => call<PackStatus[]>("model_packs"),
  removePack: (id: string) => call<PackStatus[]>("model_remove", { id }),
  openPackFolder: (id: string) => call<string>("model_open_folder", { id }),

  // Model thật (tải qua mạng, có license)
  modelList: () => call<ModelInfo[]>("model_list"),
  modelInfo: (id: string) => call<ModelInfo>("model_info", { id }),
  modelDownload: (id: string) => call<ModelInfo>("model_download", { id }),
  runtimeStatus: () => call<RuntimeInfo>("runtime_status"),
  runtimeDownload: () => call<RuntimeInfo>("runtime_download"),

  // Xoá chữ + chèn chữ
  inpaintStatus: () => call<InpaintStatus>("inpaint_status"),
  inpaintWarm: () => call<boolean>("inpaint_warm"),
  ocrDetectPage: (pageId: string, language = "auto", dialogueOnly = false) =>
    call<OcrDetectResult>("ocr_detect_page", { pageId, language, dialogueOnly }),
  pageErase: (req: EraseRequest) => call<EraseResult>("page_erase", { req }),
  pageReset: (pageId: string) => call<boolean>("page_reset", { pageId }),
  pageUndo: (pageId: string) => call<number>("page_undo", { pageId }),
  pageDraw: (req: {
    pageId: string;
    ops: DrawOp[];
    base?: "auto" | "src" | "clean";
  }) => call<EraseResult>("page_draw", { req }),
  smartMask: (pageId: string, x: number, y: number, reach: number) =>
    call<SmartMask>("smart_mask", { pageId, x, y, reach }),
  smartRead: (pageId: string, stamp: number, language: string) =>
    call<string>("smart_read", { pageId, stamp, language }),
  pagePick: (pageId: string, x: number, y: number) =>
    call<string>("page_pick", { pageId, x, y }),
  pagePaint: (req: {
    pageId: string;
    strokes: Stroke[];
    color: string;
    hardness?: number;
    opacity?: number;
    cloneOffset?: [number, number];
    base?: "auto" | "src" | "clean";
  }) => call<EraseResult>("page_paint", { req }),
  pageRender: (req: RenderRequest) => call<RenderResult>("page_render", { req }),
  fontList: () => call<FontInfo[]>("font_list"),
  fontUpload: (path: string) => call<FontInfo[]>("font_upload", { path }),

  // Ảnh nhỏ + cache
  pageThumb: (pageId: string) => call<string>("page_thumb", { pageId }),
  cacheInfo: () => call<CacheInfo>("cache_info"),
  cacheClear: () => call<CacheInfo>("cache_clear"),

  probe: (p: { baseUrl: string; key: string; auth: string; presetId: string }) =>
    call<ProbeResult>("provider_probe", { p }),
  chat: (p: {
    baseUrl: string;
    key: string;
    auth: string;
    model: string;
    system: string;
    user: string;
    temperature?: number;
  }) => call<string>("chat_completion", { p }),
  translateFree: (text: string, from: string, to: string, engine: string) =>
    call<{ text: string; engine: string; detected: string | null }>("translate_free", {
      text,
      from,
      to,
      engine,
    }),

  translateChapter: (cfg: {
    chapterId: string;
    sourceLang: string;
    targetLang: string;
    style: string;
    mode: "ai" | "free";
    baseUrl?: string;
    key?: string;
    auth?: string;
    model?: string;
    freeEngine?: string;
    glossary?: string;
    context?: string;
    /** Giới hạn request/phút gửi lên API. 0 = mặc định an toàn (60). */
    rpm?: number;
    /** Trang chưa có khối chữ thì tự OCR trước khi dịch. */
    autoOcr?: boolean;
    /** Dịch xong thì vá chữ gốc bằng LaMa rồi chèn bản dịch. */
    autoRender?: boolean;
    dialogueOnly?: boolean;
    font?: string;
    textFormat?: string;
    color?: string;
    outline?: string;
  }, jobId: string, pageId?: string) => call<JobProgress>("translate_chapter", { cfg, jobId, pageId: pageId ?? null }),
  cancelTranslation: () => call<void>("cancel_translation"),
  exportTranscript: (args: {
    chapterId: string; dest: string; sourceLang: string; targetLang: string; dialogueOnly: boolean;
  }) => call<{ blocks: number; pages: number; warnings: string[] }>("export_transcript", args),
  importTranscript: (chapterId: string, path: string, font: string, cleanDialogue: boolean) =>
    call<{ blocks: number; pages: number; warnings: string[] }>("import_transcript", { chapterId, path, font, cleanDialogue }),

  // Xuất bản / cắt-ghép trang / soát lỗi / PSD
  exportChapter: (req: ExportRequest) => call<ExportResult>("export_chapter", { req }),
  pageSplit: (req: { pageId: string; axis: "v" | "h"; parts: number }) =>
    call<PageOpResult>("page_split", { req }),
  pageMerge: (req: { pageIds: string[]; axis: "v" | "h"; gap: number }) =>
    call<PageOpResult>("page_merge", { req }),
  pageDelete: (req: { pageId: string }) => call<PageOpResult>("page_delete", { req }),
  qcScan: (chapterId: string) => call<QcReport>("qc_scan", { chapterId }),
  qcReplace: (req: {
    chapterId: string;
    find: string;
    replace: string;
    matchCase: boolean;
    pageId?: string;
  }) => call<QcReplaceResult>("qc_replace", { req }),
  psdExport: (req: {
    pageId: string;
    dest?: string;
    useCleaned?: boolean;
    bakeText?: boolean;
    font?: string;
    color?: string;
    outline?: string;
  }) => call<PsdExportResult>("psd_export", { req }),
  psdImport: (req: { path: string; chapterId: string; afterPageId?: string }) =>
    call<PsdImportResult>("psd_import", { req }),
};
