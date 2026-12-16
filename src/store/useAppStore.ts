import { create } from "zustand";
import type { NavKey } from "@/data/config";
import { PROVIDER_PRESETS } from "@/data/config";
import { defaultShortcuts, loadShortcuts, saveShortcuts } from "@/data/shortcuts";
import { serializeTextStyle } from "@/lib/text-format";
import { loadPersisted, savePersisted } from "@/lib/persist";
import {
  api,
  inTauri,
  onProgress,
  type BlockRow,
  type ChapterRow,
  type DownloadProgress,
  type EraseResult,
  type FontInfo,
  type InpaintStatus,
  type ModelInfo,
  type PackStatus,
  type PageRow,
  type ProjectRow,
  type RenderResult,
  type RuntimeInfo,
  type ExportFormat,
  type ExportResult,
  type PageOpResult,
  type QcReport,
  type PsdExportResult,
  type PsdImportResult,
  type Stroke,
  type Shape,
  type DrawOp,
} from "@/lib/bridge";

type ProgressStage =
  | "idle"
  | "loading"
  | "ocr"
  | "translating"
  | "erase"
  | "render"
  | "warn"
  | "post"
  | "done"
  | "error";

export type ToolKey =
  | "move"
  | "select"
  | "wand"
  | "brush"
  | "clone"
  | "erase"
  | "gradient"
  | "eyedropper"
  | "line"
  | "text"
  | "bubble"
  | "sfx"
  | "image";

export type SelectionMode = "rect" | "ellipse" | "polygon" | "smart";

/** Vùng đang chọn trên trang. Toạ độ theo px ảnh. */
export type Selection =
  | { kind: "rect" | "ellipse"; points: [number, number][] }
  | { kind: "polygon"; points: [number, number][] }
  | { kind: "smart"; maskPath: string; bbox: [number, number, number, number]; key: number; text?: string; reading?: boolean };

export type RightTab = "dich" | "chu" | "ai" | "model";

/** Hộp thoại công cụ rời. */
export type ToolDialog = "export" | "pages" | "qc" | "psd" | "batch" | null;

/** Trạng thái chạy hàng loạt nhiều chương. */
type BatchState = {
  running: boolean;
  /** Chương trong lượt chạy này, đúng thứ tự. */
  ids: string[];
  done: string[];
  failed: string[];
  /** Chương đang dịch. */
  current: string | null;
  /** Người dùng đã bấm huỷ — dừng sau chương đang chạy. */
  cancelled: boolean;
};

type ImportSource = "files" | "folder" | "zip" | "url";

export type Settings = {
  service: string;
  model: string;
  srcLang: string;
  dstLang: string;
  style: string;
  autoDetect: boolean;
  exportFormat: string;
  /** Bảng thuật ngữ "nguồn=đích", mỗi dòng một cặp. */
  glossary: string;
  /** Bối cảnh truyện — đổi giọng dịch. */
  context: string;
  /** Giới hạn request/phút gửi lên API. 0 = mức an toàn mặc định (60). */
  rpm: number;
  /** Trang chưa có khối chữ thì tự OCR trước khi dịch (như bản cũ). */
  autoOcr: boolean;
  /** Dịch xong thì vá chữ gốc bằng LaMa rồi chèn bản dịch. */
  autoRender: boolean;
  dialogueOnly: boolean;
};

type Brush = {
  size: number;
  hardness: number;
  opacity: number;
  color: string;
};

/** Kiểu bong bóng thoại vẽ đè lên trang. */
type BubbleStyle = {
  fill: string;
  stroke: string;
  width: number;
};

/** Hai đầu màu của dải chuyển sắc. */
type GradientStyle = {
  from: string;
  to: string;
  alpha: number;
};

/** Một nhà cung cấp AI do người dùng thêm vào. */
export type Provider = {
  id: string;
  presetId: string;
  name: string;
  baseUrl: string;
  key: string;
  auth: "bearer" | "x-api-key" | "none";
  /** Model đã fetch được từ endpoint. */
  models: string[];
  model: string;
  state: "idle" | "fetching" | "ready" | "error";
  error?: string;
  latency?: number;
  createdAt: number;
};

export type TextStyle = {
  font: string;
  material: string | null;
  /** Ảnh do người dùng tải lên làm texture (data URL). */
  materialImage: string | null;
  /** Khung ảnh material: phóng, dịch, xoay. */
  materialScale: number;
  materialOffsetX: number;
  materialOffsetY: number;
  materialRotate: number;
  color: string;
  size: number;
  autoSize?: boolean;
  align: "left" | "center" | "right";
  vertical?: boolean;
  gradient360: boolean;
  gradientFrom?: string;
  gradientTo?: string;
  gradientAngle?: number;
  curve?: [number, number, number];
  clippingMask: boolean;
  outline: boolean;
  strokeWidth: number;
  strokeColor: string;
  shadow: boolean;
  glow: boolean;
  depth: number;
  preset: string | null;
};

type Toast = { id: number; kind: "info" | "ok" | "error"; text: string };

type AppState = {
  nav: NavKey;
  setNav: (nav: NavKey) => void;

  splashDone: boolean;
  finishSplash: () => void;

  importSource: ImportSource;
  openImport: (source?: ImportSource) => void;

  /* ------------------------------ thư viện ------------------------------ */
  projects: ProjectRow[];
  projectsLoading: boolean;
  projectsLoadedAt: number;
  loadProjects: (force?: boolean) => Promise<void>;

  activeProjectId: string | null;
  chapters: ChapterRow[];
  activeChapterId: string | null;
  pages: PageRow[];

  openProject: (id: string) => Promise<void>;
  openChapter: (id: string) => Promise<void>;
  /** Nạp lại dải trang sau khi cắt/ghép/nhập trang (giữ trang đang xem nếu còn). */
  reloadPages: (chapterId?: string) => Promise<void>;
  openChapterFromUi: (id: string) => Promise<void>;
  removeProject: (id: string) => Promise<void>;
  applyImport: (project: ProjectRow, chapters: ChapterRow[]) => Promise<void>;

  /* ------------------------------ khối chữ ------------------------------ */
  blocks: BlockRow[];
  blocksLoading: boolean;
  loadBlocks: (pageId: string) => Promise<void>;
  saveBlocks: (opts?: { silent?: boolean }) => Promise<void>;
  /** Sửa tại chỗ một khối (kéo thả, gõ chữ…) — không ghi đĩa cho tới khi lưu. */
  patchBlock: (id: string, patch: Partial<BlockRow>) => void;
  addBlock: (block: Omit<BlockRow, "id" | "pageId">) => void;
  removeBlock: (id: string) => void;

  /** Ảnh nhỏ của dải trang (pageId → đường dẫn JPEG 200px). */
  thumbs: Record<string, string>;
  loadThumb: (pageId: string) => Promise<void>;

  /** Tăng sau mỗi lần ghi ảnh trang để <img> tải lại (phá cache). */
  pageStamp: number;
  applyImageEdit: (pageId: string, result: EraseResult) => void;
  refreshPageImages: (chapterId: string) => Promise<void>;
  /** Nét cọ đang chờ vá (dùng cho chip "AI đang xử lý"). */
  eraseQueue: number;
  setEraseQueue: (n: number) => void;
  /** Tăng mỗi lần mở dự án/chương để bỏ kết quả cũ trả về sau. */
  navSeq: number;
  /* ------------------------------ giao diện ----------------------------- */
  tabOpen: boolean;
  closeTab: () => void;
  reopenTab: () => void;

  tool: ToolKey;
  setTool: (tool: ToolKey) => void;
  selectionMode: SelectionMode;
  setSelectionMode: (mode: SelectionMode) => void;

  /** Vùng đang chọn (khoanh chữ nhật / elip / đa giác / bút thông minh). */
  selection: Selection | null;
  setSelection: (s: Selection | null) => void;
  /** Vá đúng vùng đang chọn bằng LaMa. */
  eraseSelection: (placeText?: boolean, fillWhite?: boolean) => Promise<void>;
  /** Bút thông minh: quét cụm chữ quanh điểm bấm. */
  scanSmart: (x: number, y: number) => Promise<void>;
  captureSmartText: () => void;
  smartBusy: boolean;

  rightTab: RightTab;
  setRightTab: (tab: RightTab) => void;
  /** Ngăn mẫu bong bóng trượt ra từ phải khi bấm nút Bong bóng. */
  bubbleDrawerOpen: boolean;
  openBubbleDrawer: () => void;
  closeBubbleDrawer: () => void;
  rightOpen: boolean;
  toggleRight: () => void;
  rightWidth: number;
  setRightWidth: (w: number) => void;

  toolRailOpen: boolean;
  toggleToolRail: () => void;
  pageStripOpen: boolean;
  togglePageStrip: () => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  toggleAllPanels: () => void;

  currentPage: number;
  totalPages: number;
  /** Trang đang mở (dẫn xuất từ `pages` + `currentPage`). */
  activePageId: string | null;
  setPage: (page: number) => void;
  nextPage: () => void;
  prevPage: () => void;

  zoom: number;
  setZoom: (zoom: number) => void;
  /** Đặt zoom do chế độ "vừa khung" tính ra — không tắt cờ fitZoom. */
  setZoomFit: (zoom: number) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  fitZoom: boolean;
  setFitZoom: (fit: boolean) => void;

  settings: Settings;
  patchSettings: (patch: Partial<Settings>) => void;
  swapLangs: () => void;
  resetSettings: () => void;

  textStyle: TextStyle;
  patchTextStyle: (patch: Partial<TextStyle>) => void;
  selectedTextBlock: string | null;
  setSelectedTextBlock: (id: string | null) => void;

  lineMode: "straight" | "curve";
  setLineMode: (mode: "straight" | "curve") => void;
  /** Độ cong khi vẽ đường: 0 = thẳng, 100 = cong tối đa. Frontend sinh điểm điều khiển. */
  curveStrength: number;
  setCurveStrength: (v: number) => void;

  brush: Brush;
  patchBrush: (patch: Partial<Brush>) => void;

  bubble: BubbleStyle;
  patchBubble: (patch: Partial<BubbleStyle>) => void;
  gradient: GradientStyle;
  patchGradient: (patch: Partial<GradientStyle>) => void;
  /** Ảnh đang chờ dán lên trang (đường dẫn tuyệt đối). */
  stampPath: string | null;
  setStampPath: (path: string | null) => void;
  /** Số mức hoàn tác còn lại của trang đang mở. */
  undoDepth: number;
  setUndoDepth: (n: number) => void;
  /** Lùi nhiều bước liền (Ctrl+Shift+Z). */
  undoSteps: (n: number) => Promise<void>;
  /** Vẽ hình lên trang (bong bóng / đường / chuyển sắc / dán ảnh). */
  drawPage: (ops: DrawOp[], silent?: boolean, pageId?: string) => Promise<EraseResult | null>;

  /* ---------------------------- nhà cung cấp ---------------------------- */
  providers: Provider[];
  activeProviderId: string | null;
  providerDialogOpen: boolean;
  providerDraft: Provider | null;
  openProviderDialog: (presetId?: string, existing?: Provider) => void;
  closeProviderDialog: () => void;
  patchDraft: (patch: Partial<Provider>) => void;
  saveProvider: () => void;
  removeProvider: (id: string) => void;
  setActiveProvider: (id: string) => void;
  setProviderModel: (id: string, model: string) => void;
  fetchProviderModels: (id: string) => Promise<void>;

  freeEngine: string | null;
  setFreeEngine: (id: string | null) => void;

  lamaSize: number;
  setLamaSize: (size: number) => void;

  /* ------------------------------- model ------------------------------- */
  models: PackStatus[];
  modelsLoading: boolean;
  loadModels: () => Promise<void>;
  removeModel: (id: string) => Promise<void>;
  openModelFolder: (id: string) => Promise<void>;

  /** Model tải thật (LaMa / detector / OCR) + runtime ONNX. */
  realModels: ModelInfo[];
  runtime: RuntimeInfo | null;
  downloading: Record<string, DownloadProgress>;
  loadRealModels: () => Promise<void>;
  downloadModel: (id: string) => Promise<void>;
  downloadRuntime: () => Promise<void>;

  /** Xoá chữ / chèn chữ. */
  inpaint: InpaintStatus | null;
  fonts: FontInfo[];
  lastErase: EraseResult | null;
  lastRender: RenderResult | null;
  busyErase: boolean;
  /** Số lượt vá đang chạy — tránh lượt trước kết thúc bật nhầm nút khi lượt sau còn chạy. */
  eraseInFlight: number;
  busyRender: boolean;
  renderInFlight: number;
  refreshInpaint: () => Promise<void>;
  warmInpaint: () => Promise<void>;
  loadFonts: () => Promise<void>;
  /** Nhận diện chữ bằng engine cũ rồi vá bằng LaMa — nút "OCR & xoá chữ". */
  autoOcrAndErase: () => Promise<{ blocks: number; erasedPx: number } | null>;
  erasePage: (opts?: {
    fillWhite?: boolean;
    pageId?: string;
    blockIds?: string[];
    strokes?: Stroke[];
    shapes?: Shape[];
    maskFile?: string;
    maskOrigin?: [number, number];
    useBlocks?: boolean;
    base?: "auto" | "src" | "clean";
    silent?: boolean;
  }) => Promise<EraseResult | null>;
  undoErase: () => Promise<void>;
  resetErase: () => Promise<void>;
  renderPage: (opts?: {
    useCleaned?: boolean;
    font?: string;
    color?: string;
    outline?: string;
    outlineWidth?: number;
    includeUntranslated?: boolean;
  }) => Promise<RenderResult | null>;

  /* -------------------------------- dịch -------------------------------- */
  stage: ProgressStage;
  percent: number;
  etaSeconds: number;
  lastMessage: string;
  lastError: string | null;
  jobId: string | null;
  /** Trang đang được pipeline xử lý (1-based) — HUD trên canvas bám theo số này. */
  jobPage: number;
  jobPageId: string | null;
  jobTotal: number;
  startTranslation: (pageId?: string) => Promise<boolean>;
  cancelTranslation: () => Promise<void>;
  textExchangeBusy: boolean;
  exchangeTranscript: (mode: "export" | "import") => Promise<void>;

  /* --------------------- công cụ rời: xuất / trang / QC ------------------- */
  /** Hộp thoại công cụ đang mở (một lúc chỉ một). */
  toolDialog: ToolDialog;
  openToolDialog: (d: ToolDialog) => void;
  closeToolDialog: () => void;

  /** Xuất chương ra PNG/CBZ/PDF/CSV. Trả về kết quả để hộp thoại hiện số liệu. */
  exportChapter: (opts: {
    format: ExportFormat;
    dest: string;
    bakeText: boolean;
    useCleaned: boolean;
    includeUntranslated: boolean;
  }) => Promise<ExportResult | null>;
  /** Cắt trang đang mở (hoặc trang chỉ định) rồi nạp lại dải trang. */
  splitPage: (opts: { axis: "v" | "h"; parts: number; pageId?: string }) => Promise<PageOpResult | null>;
  /** Ghép trang đang mở với N trang sau (hoặc danh sách chỉ định). */
  mergePages: (opts: {
    axis: "v" | "h";
    count?: number;
    gap?: number;
    pageIds?: string[];
  }) => Promise<PageOpResult | null>;
  /** Xoá một trang (trang logo rác khi nhập URL…) và dồn các trang còn lại. */
  deletePage: (pageId?: string) => Promise<PageOpResult | null>;
  /** Vá nền rồi vẽ lại bong bóng sạch cho các khối thoại của trang. */
  redrawBubbles: () => Promise<number>;

  /* --------------------------------- QC --------------------------------- */
  qc: QcReport | null;
  qcBusy: boolean;
  scanQc: () => Promise<QcReport | null>;
  replaceInChapter: (opts: {
    find: string;
    replace: string;
    matchCase: boolean;
    pageOnly?: boolean;
  }) => Promise<number>;

  /* --------------------------------- PSD -------------------------------- */
  psdExportPage: (opts: { dest?: string; bakeText?: boolean }) => Promise<PsdExportResult | null>;
  psdImportFile: (path: string) => Promise<PsdImportResult | null>;

  /* ------------------------------- batch -------------------------------- */
  batch: BatchState;
  startBatch: (chapterIds: string[]) => Promise<void>;
  cancelBatch: () => void;

  /* -------------------------------- toast ------------------------------- */
  toasts: Toast[];
  toast: (text: string, kind?: Toast["kind"]) => void;
  dismissToast: (id: number) => void;

  /* ----------------------------- phím tắt ----------------------------- */
  shortcuts: Record<string, string>;
  setShortcut: (id: string, binding: string) => void;
  resetShortcuts: () => void;
};

const blockWrites = new Map<string, Promise<void>>();
let textStyleSaveTimer: number | undefined;

const DEFAULT_SETTINGS: Settings = {
  service: "free",
  model: "",
  srcLang: "auto",
  dstLang: "vi",
  style: "literary",
  autoDetect: true,
  exportFormat: "png",
  glossary: "",
  context: "auto",
  rpm: 60,
  autoOcr: true,
  autoRender: true,
  dialogueOnly: true,
};

export const DEFAULT_TEXT: TextStyle = {
  font: "MTO Astro City",
  material: null,
  materialImage: null,
  materialScale: 100,
  materialOffsetX: 0,
  materialOffsetY: 0,
  materialRotate: 0,
  color: "#000000",
  size: 28,
  align: "center",
  gradient360: false,
  clippingMask: false,
  outline: true,
  strokeWidth: 2,
  strokeColor: "#ffffff",
  shadow: false,
  glow: false,
  depth: 0,
  preset: null,
};

/** Đoán ngôn ngữ từ chuỗi (tên tệp, text) — dùng gợi ý ngôn ngữ gốc. */

let toastSeq = 1;
const persisted = loadPersisted(DEFAULT_SETTINGS, DEFAULT_TEXT);

export const useAppStore = create<AppState>((set, get) => ({
  nav: "home",
  setNav: (nav) => set({ nav }),

  splashDone: false,
  finishSplash: () => set({ splashDone: true }),

  importSource: "files",
  openImport: (source = "files") => set({ importSource: source, nav: "import" }),

  /* ------------------------------ thư viện ------------------------------ */
  projects: [],
  projectsLoading: false,
  /** Lần cuối đọc danh sách dự án — đổi trang không cần đọc lại SQLite. */
  projectsLoadedAt: 0,
  loadProjects: async (force = false) => {
    if (!inTauri) {
      set({ projects: [], projectsLoading: false });
      return;
    }
    // Tránh gọi IPC mỗi lần mount lại trang: dùng cache 1.5s cho lần đổi trang nhanh.
    const now = Date.now();
    if (!force && now - get().projectsLoadedAt < 1500) return;
    set({ projectsLoading: true });
    try {
      const projects = await api.listProjects();
      set({ projects, projectsLoading: false, projectsLoadedAt: Date.now() });
    } catch (e) {
      set({ projectsLoading: false });
      get().toast(String(e), "error");
    }
  },

  activeProjectId: null,
  chapters: [],
  activeChapterId: null,
  pages: [],

  /** Tăng mỗi lần mở dự án/chương: bỏ kết quả của lần mở cũ trả về sau. */
  navSeq: 0,

  openProject: async (id) => {
    const seq = get().navSeq + 1;
    set({ navSeq: seq });
    try {
      const chapters = await api.listChapters(id);
      if (get().navSeq !== seq) return;
      set({ activeProjectId: id, chapters, tabOpen: chapters.length > 0 });
      if (chapters.length) await get().openChapter(chapters[0].id);
      else
        set({
          activeChapterId: null,
          activePageId: null,
          pages: [],
          blocks: [],
          currentPage: 1,
          totalPages: 0,
        });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  /** Mở chương từ UI (dropdown): huỷ các lần mở trước còn đang chạy. */
  openChapterFromUi: async (id) => {
    set((s) => ({ navSeq: s.navSeq + 1 }));
    await get().openChapter(id);
  },

  openChapter: async (id) => {
    // Chương có thể được mở trực tiếp (bump seq) hoặc từ openProject (đã bump).
    const seq = get().navSeq;
    void get().saveBlocks({ silent: true });
    try {
      const pages = await api.listPages(id);
      if (get().navSeq !== seq) return;
      set({
        activeChapterId: id,
        pages,
        currentPage: 1,
        totalPages: pages.length,
        activePageId: pages[0]?.id ?? null,
        tabOpen: true,
        // Giữ nguyên zoom/fitZoom của người dùng khi chuyển tab chương —
        // trước đây ép fitZoom:true khiến mức zoom bị nhảy về vừa khung.
        blocks: [],
        selection: null,
        selectedTextBlock: null,
        lastErase: null,
        lastRender: null,
      });
      if (pages.length) await get().loadBlocks(pages[0].id);
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  reloadPages: async (chapterId) => {
    const s = get();
    const id = chapterId ?? s.activeChapterId;
    if (!id) return;
    try {
      const pages = await api.listPages(id);
      const keepId = s.activePageId;
      const idx = pages.findIndex((p) => p.id === keepId);
      const currentPage = idx >= 0 ? idx + 1 : Math.min(s.currentPage, Math.max(1, pages.length));
      const active = pages[currentPage - 1]?.id ?? null;
      set({
        pages,
        totalPages: pages.length,
        currentPage: pages.length ? currentPage : 1,
        activePageId: active,
        thumbs: {},
      });
      if (active) await get().loadBlocks(active);
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  removeProject: async (id) => {
    try {
      await api.deleteProject(id);
      set((state) => ({
        projects: state.projects.filter((p) => p.id !== id),
        ...(state.activeProjectId === id
          ? { activeProjectId: null, activeChapterId: null, activePageId: null,
              chapters: [], pages: [], blocks: [], thumbs: {}, currentPage: 1, totalPages: 0,
              navSeq: state.navSeq + 1, tabOpen: false, selection: null, selectedTextBlock: null,
              lastErase: null, lastRender: null, undoDepth: 0 }
          : {}),
      }));
      get().toast("Đã xoá dự án khỏi thư viện", "ok");
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  applyImport: async (project, chapters) => {
    set({ projects: [project, ...get().projects.filter((p) => p.id !== project.id)] });
    set({ activeProjectId: project.id, chapters, tabOpen: true });
    if (chapters.length) await get().openChapter(chapters[0].id);
  },

  /* ------------------------------ khối chữ ------------------------------ */
  blocks: [],
  blocksLoading: false,

  thumbs: {},
  loadThumb: async (pageId) => {
    if (!inTauri || !pageId || get().thumbs[pageId]) return;
    try {
      const path = await api.pageThumb(pageId);
      if (path) set((s) => ({ thumbs: { ...s.thumbs, [pageId]: path } }));
    } catch {
      /* ảnh nhỏ là phụ — lỗi thì dải trang vẫn dùng ảnh gốc */
    }
  },

  pageStamp: 0,
  applyImageEdit: (pageId, result) => set((s) => ({
    pages: s.pages.map((page) => page.id === pageId ? { ...page, cleanPath: result.path } : page),
    thumbs: { ...s.thumbs, [pageId]: "" },
    pageStamp: s.pageStamp + 1,
    ...(s.activePageId === pageId ? {
      lastErase: result,
      lastRender: null,
      undoDepth: result.undo,
    } : {}),
  })),
  refreshPageImages: async (chapterId) => {
    const pages = await api.listPages(chapterId);
    set((s) => s.activeChapterId === chapterId
      ? { pages, pageStamp: s.pageStamp + 1, thumbs: {} }
      : s);
  },

  eraseQueue: 0,
  setEraseQueue: (eraseQueue) => set({ eraseQueue }),

  loadBlocks: async (pageId) => {
    if (!inTauri) {
      set({ blocks: [], blocksLoading: false });
      return;
    }
    set({ blocksLoading: true });
    try {
      await blockWrites.get(pageId)?.catch(() => {});
      const blocks = await api.listBlocks(pageId);
      // Bỏ kết quả cũ nếu người dùng đã chuyển trang trong lúc chờ.
      if (get().activePageId !== pageId) return;
      set({ blocks, blocksLoading: false });
    } catch (e) {
      if (get().activePageId !== pageId) return;
      set({ blocksLoading: false, blocks: [] });
      get().toast(String(e), "error");
    }
  },
  saveBlocks: async (opts) => {
    if (textStyleSaveTimer) {
      window.clearTimeout(textStyleSaveTimer);
      textStyleSaveTimer = undefined;
    }
    const { pages, currentPage } = get();
    const page = pages[currentPage - 1];
    if (!page || get().blocksLoading || get().jobId || get().textExchangeBusy) return;
    const pageId = page.id;
    const blocks = get().blocks.filter((block) => block.pageId === pageId);
    const previous = blockWrites.get(pageId);
    const write = (previous?.catch(() => {}) ?? Promise.resolve())
      .then(async () => { await api.saveBlocks(pageId, blocks); });
    blockWrites.set(pageId, write);
    try {
      await write;
      if (!opts?.silent) get().toast("Đã lưu khối chữ", "ok");
    } catch (e) {
      get().toast(String(e), "error");
    } finally {
      if (blockWrites.get(pageId) === write) blockWrites.delete(pageId);
    }
  },

  patchBlock: (id, patch) =>
    set((s) => ({
      blocks: s.blocks.map((b) => {
        if (b.id !== id) return b;
        const edited = { ...b, ...patch };
        if ((patch.x !== undefined || patch.y !== undefined || patch.w !== undefined || patch.h !== undefined)
          && edited.style.includes('"bubbleBox"')) {
          try {
            const { bubbleBox: _bubbleBox, ...style } = JSON.parse(edited.style);
            edited.style = JSON.stringify(style);
          } catch { /* Older styles have no fitted bubble bounds. */ }
        }
        return edited;
      }),
    })),
  addBlock: (block) =>
    set((s) => {
      const pageId = get().activePageId ?? "";
      return {
        blocks: [...s.blocks, { ...block, id: crypto.randomUUID(), pageId }],
      };
    }),
  removeBlock: (id) =>
    set((s) => ({ blocks: s.blocks.filter((b) => b.id !== id) })),

  /* ------------------------------ giao diện ----------------------------- */
  tabOpen: false,
  closeTab: () => {
    void get().saveBlocks({ silent: true });
    set({ tabOpen: false, selectedTextBlock: null });
  },
  reopenTab: () => set({ tabOpen: true }),

  tool: "select",
  setTool: (tool) => set({ tool }),
  selectionMode: "rect",
  setSelectionMode: (selectionMode) =>
    set({ selectionMode, tool: "select", selection: null }),

  selection: null,
  setSelection: (selection) => set({ selection }),
  smartBusy: false,
  scanSmart: async (x, y) => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId || s.smartBusy) return;
    if (!inTauri) {
      s.toast("Bút thông minh chỉ chạy trong ứng dụng desktop.", "error");
      return;
    }
    set({ smartBusy: true, selection: null });
    try {
      const page = s.pages.find((item) => item.id === pageId);
      const reach = Math.min(170, Math.max(60, (page?.width ?? 720) * 0.11));
      const res = await api.smartMask(pageId, x, y, reach);
      if (get().activePageId !== pageId ||
          !(get().tool === "wand" || (get().tool === "select" && get().selectionMode === "smart"))) {
        set({ smartBusy: false });
        return;
      }
      set({
        smartBusy: false,
        selection: {
          kind: "smart",
          maskPath: res.path,
          bbox: res.bbox,
          key: res.stamp,
          reading: true,
        },
      });
      const language = s.settings.autoDetect ? "auto" : s.settings.srcLang;
      let text = "";
      try { text = (await api.smartRead(pageId, res.stamp, language)).trim(); } catch { /* vùng vẫn có thể sửa tay */ }
      set((state) => {
        const current = state.selection;
        return state.activePageId === pageId && current?.kind === "smart" &&
          current.key === res.stamp && current.maskPath === res.path
          ? { selection: { ...current, reading: false, text } }
          : state;
      });
    } catch (e) {
      set({ smartBusy: false });
      get().toast(String(e), "error");
    }
  },
  captureSmartText: () => {
    const state = get();
    const selected = state.selection;
    if (!state.activePageId || selected?.kind !== "smart" || selected.reading || state.jobId || state.textExchangeBusy) return;
    const [x, y, w, h] = selected.bbox;
    const existing = state.blocks.find((block) => {
      const overlapW = Math.max(0, Math.min(x + w, block.x + block.w) - Math.max(x, block.x));
      const overlapH = Math.max(0, Math.min(y + h, block.y + block.h) - Math.max(y, block.y));
      return overlapW * overlapH >= Math.max(1, w * h * 0.6);
    });
    if (!existing) {
      state.addBlock({
        x, y, w, h, sourceText: selected.text ?? "", targetText: "", font: state.textStyle.font,
        style: serializeTextStyle(state.textStyle), angle: 0, kind: "text",
      });
    } else if (selected.text && !existing.sourceText.trim()) {
      state.patchBlock(existing.id, { sourceText: selected.text });
    }
    set({ selection: null, selectedTextBlock: existing?.id ?? get().blocks.at(-1)?.id ?? null,
      tool: "text", rightTab: "chu", rightOpen: true });
    void state.saveBlocks({ silent: true });
  },
  eraseSelection: async (placeText = false, fillWhite = false) => {
    const s = get();
    const sel = s.selection;
    if (!sel || !s.activePageId || s.jobId || s.busyErase) {
      s.toast("Chưa khoanh vùng nào.", "error");
      return;
    }
    const res =
      sel.kind === "smart"
        ? await s.erasePage({ maskFile: sel.maskPath, maskOrigin: [sel.bbox[0], sel.bbox[1]], useBlocks: false, base: "auto", fillWhite })
        : await s.erasePage({
            shapes: [{ kind: sel.kind, points: sel.points }],
            useBlocks: false,
            base: "auto",
            fillWhite,
          });
    if (!res || get().activePageId !== s.activePageId) return;
    set({ selection: null });
    if (!placeText) return;
    const bounds = sel.kind === "smart" ? sel.bbox : (() => {
      const xs = sel.points.map(([x]) => x);
      const ys = sel.points.map(([, y]) => y);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
    })();
    const [x, y, w, h] = bounds;
    const existing = get().blocks.find((b) => {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      return cx >= x && cx <= x + w && cy >= y && cy <= y + h;
    });
    let id = existing?.id;
    if (!id) {
      get().addBlock({ x, y, w, h, sourceText: sel.kind === "smart" ? sel.text ?? "" : "", targetText: "", font: s.textStyle.font, style: serializeTextStyle(s.textStyle), angle: 0, kind: "text" });
      id = get().blocks.at(-1)?.id;
    }
    set({ selectedTextBlock: id ?? null, tool: "text", rightTab: "chu", rightOpen: true });
    await get().saveBlocks({ silent: true });
  },

  rightTab: "dich",
  setRightTab: (rightTab) => set({ rightTab }),
  bubbleDrawerOpen: false,
  openBubbleDrawer: () => set({ bubbleDrawerOpen: true }),
  closeBubbleDrawer: () => set({ bubbleDrawerOpen: false }),
  rightOpen: true,
  toggleRight: () => set((s) => ({ rightOpen: !s.rightOpen })),
  rightWidth: 308,
  setRightWidth: (w) => set({ rightWidth: Math.min(460, Math.max(268, Math.round(w))) }),

  toolRailOpen: true,
  toggleToolRail: () => set((s) => ({ toolRailOpen: !s.toolRailOpen })),
  pageStripOpen: true,
  togglePageStrip: () => set((s) => ({ pageStripOpen: !s.pageStripOpen })),
  focusMode: false,
  toggleFocusMode: () =>
    set((s) => {
      const next = !s.focusMode;
      return { focusMode: next, toolRailOpen: !next, rightOpen: !next, pageStripOpen: !next };
    }),
  toggleAllPanels: () =>
    set((s) => {
      const anyOpen = s.toolRailOpen || s.rightOpen || s.pageStripOpen;
      return { toolRailOpen: !anyOpen, rightOpen: !anyOpen, pageStripOpen: !anyOpen };
    }),

  currentPage: 1,
  totalPages: 0,
  // Zustand không có state dẫn xuất sẵn: giữ `activePageId` đồng bộ ở mọi chỗ
  // đổi trang. Dùng chung một hàm để không lệch giữa openChapter / setPage.
  activePageId: null,
  setPage: (page) => {
    const { totalPages, pages, currentPage } = get();
    if (!totalPages) return;
    const next = Math.min(Math.max(1, page), totalPages);
    if (next === currentPage) return;
    void get().saveBlocks({ silent: true });
    const target = pages[next - 1];
    if (target) {
      set({
        currentPage: next,
        activePageId: target.id,
        blocks: [],
        selection: null,
        selectedTextBlock: null,
        lastErase: null,
        lastRender: null,
        undoDepth: 0,
      });
      void get().loadBlocks(target.id);
    }
  },
  nextPage: () => get().setPage(get().currentPage + 1),
  prevPage: () => get().setPage(get().currentPage - 1),

  zoom: 100,
  setZoom: (zoom) => set({ zoom: Math.min(1600, Math.max(10, Math.round(zoom))), fitZoom: false }),
  setZoomFit: (zoom) => set({ zoom: Math.min(200, Math.max(1, Math.floor(zoom))) }),
  zoomIn: () => get().setZoom(get().zoom + 10),
  zoomOut: () => get().setZoom(get().zoom - 10),
  fitZoom: true,
  setFitZoom: (fitZoom) => set({ fitZoom }),

  settings: persisted.settings,
  patchSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
  swapLangs: () =>
    set((s) => ({
      settings: {
        ...s.settings,
        srcLang: s.settings.dstLang,
        dstLang: s.settings.srcLang,
        autoDetect: false,
      },
    })),
  resetSettings: () => set({ settings: DEFAULT_SETTINGS }),

  textStyle: persisted.textStyle,
  /**
   * Đổi kiểu chữ ở panel: nếu đang chọn một khối thì ghi luôn kiểu vào khối
   * đó (và tự lưu sau 350ms) — trước đây phải bấm "Lưu định dạng khối chữ",
   * nên khi chèn bản dịch/ xuất ảnh, khối vẫn mang kiểu cũ (hoặc rỗng).
   */
  patchTextStyle: (patch) => {
    set((s) => {
      const textStyle = { ...s.textStyle, ...patch };
      const id = s.selectedTextBlock;
      if (!id) return { textStyle };
      const blocks = s.blocks.map((b) => (
        b.id === id
          ? { ...b, font: textStyle.font, style: serializeTextStyle(textStyle, b) }
          : b
      ));
      return { textStyle, blocks };
    });
    const { selectedTextBlock, activePageId } = get();
    if (selectedTextBlock && activePageId) {
      if (textStyleSaveTimer) window.clearTimeout(textStyleSaveTimer);
      textStyleSaveTimer = window.setTimeout(() => {
        textStyleSaveTimer = undefined;
        const st = get();
        if (st.activePageId === activePageId) void st.saveBlocks({ silent: true });
      }, 350);
    }
  },
  selectedTextBlock: null,
  setSelectedTextBlock: (selectedTextBlock) => set({ selectedTextBlock }),

  lineMode: "straight",
  setLineMode: (lineMode) => set({ lineMode, tool: "line" }),
  curveStrength: 45,
  setCurveStrength: (curveStrength) => set({ curveStrength }),

  brush: { size: 14, hardness: 72, opacity: 100, color: "#ffffff" },
  patchBrush: (patch) => set((s) => ({ brush: { ...s.brush, ...patch } })),

  bubble: { fill: "#ffffff", stroke: "#101010", width: 3 },
  patchBubble: (patch) => set((s) => ({ bubble: { ...s.bubble, ...patch } })),
  gradient: { from: "#ffffff", to: "#000000", alpha: 100 },
  patchGradient: (patch) => set((s) => ({ gradient: { ...s.gradient, ...patch } })),
  stampPath: null,
  setStampPath: (stampPath) => set({ stampPath }),
  undoDepth: 0,
  setUndoDepth: (undoDepth) => set({ undoDepth }),
  drawPage: async (ops, silent, targetPageId) => {
    const s = get();
    const pageId = targetPageId ?? s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    try {
      const res = await api.pageDraw({ pageId, ops, base: "auto" });
      get().applyImageEdit(pageId, res);
      if (!silent) s.toast("Đã vẽ xong", "ok");
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  /* ---------------------------- nhà cung cấp ---------------------------- */
  providers: persisted.providers,
  activeProviderId: persisted.activeProviderId,
  providerDialogOpen: false,
  providerDraft: null,

  openProviderDialog: (presetId = "openai", existing) => {
    if (existing) {
      set({ providerDialogOpen: true, providerDraft: { ...existing } });
      return;
    }
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0];
    set({
      providerDialogOpen: true,
      providerDraft: {
        id: `p-${Date.now().toString(36)}`,
        presetId: preset.id,
        name: preset.name,
        baseUrl: preset.baseUrl,
        key: "",
        auth: preset.auth,
        models: [...preset.models],
        model: preset.models[0] ?? "",
        state: "idle",
        createdAt: Date.now(),
      },
    });
  },
  closeProviderDialog: () => set({ providerDialogOpen: false, providerDraft: null }),
  patchDraft: (patch) =>
    set((s) => (s.providerDraft ? { providerDraft: { ...s.providerDraft, ...patch } } : {})),

  saveProvider: () => {
    const draft = get().providerDraft;
    if (!draft || !draft.name.trim() || !draft.baseUrl.trim()) return;
    const exists = get().providers.some((p) => p.id === draft.id);
    set((s) => ({
      providers: exists
        ? s.providers.map((p) => (p.id === draft.id ? draft : p))
        : [...s.providers, draft],
      activeProviderId: draft.id,
      providerDialogOpen: false,
      providerDraft: null,
      settings: {
        ...s.settings,
        service: "ai",
        model: draft.model || s.settings.model,
      },
    }));
    get().toast(`Đã thêm ${draft.name}`, "ok");
  },
  removeProvider: (id) =>
    set((s) => {
      const providers = s.providers.filter((p) => p.id !== id);
      return {
        providers,
        activeProviderId:
          s.activeProviderId === id ? (providers[0]?.id ?? null) : s.activeProviderId,
        ...(providers.length === 0 && { settings: { ...s.settings, service: "free" } }),
      };
    }),
  setActiveProvider: (id) =>
    set((s) => {
      const p = s.providers.find((x) => x.id === id);
      return {
        activeProviderId: id,
        settings: p ? { ...s.settings, model: p.model, service: "ai" } : s.settings,
      };
    }),
  setProviderModel: (id, model) =>
    set((s) => ({
      providers: s.providers.map((p) => (p.id === id ? { ...p, model } : p)),
      settings: s.activeProviderId === id ? { ...s.settings, model } : s.settings,
    })),

  fetchProviderModels: async (id) => {
    const draft = get().providerDraft;
    const target = draft?.id === id ? draft : get().providers.find((p) => p.id === id);
    if (!target) return;
    set((s) => ({
      providers: s.providers.map((p) => (p.id === id ? { ...p, state: "fetching", error: undefined } : p)),
      providerDraft: s.providerDraft?.id === id ? { ...s.providerDraft, state: "fetching", error: undefined } : s.providerDraft,
    }));
    try {
      const res = await api.probe({
        baseUrl: target.baseUrl,
        key: target.key,
        auth: target.auth,
        presetId: target.presetId,
      });
      const models = res.models.length ? res.models : target.models;
      const applyUpdate = (p: Provider): Provider => ({
        ...p,
        state: res.ok && models.length ? "ready" : res.ok ? "idle" : "error",
        models,
        model: p.model || models[0] || "",
        latency: res.latencyMs,
        error: res.ok ? undefined : res.message,
      });
      set((s) => ({
        providers: s.providers.map((p) => (p.id === id ? applyUpdate(p) : p)),
        providerDraft: s.providerDraft?.id === id ? applyUpdate(s.providerDraft) : s.providerDraft,
      }));
      get().toast(res.message, res.ok ? "ok" : "error");
    } catch (e) {
      const msg = String(e);
      set((s) => ({
        providers: s.providers.map((p) => (p.id === id ? { ...p, state: "error", error: msg } : p)),
        providerDraft: s.providerDraft?.id === id ? { ...s.providerDraft, state: "error", error: msg } : s.providerDraft,
      }));
      get().toast(msg, "error");
    }
  },

  freeEngine: persisted.freeEngine,
  setFreeEngine: (freeEngine) => set((s) => ({ freeEngine, settings: { ...s.settings, service: "free" } })),

  lamaSize: 42,
  setLamaSize: (lamaSize) => set({ lamaSize }),

  /* ------------------------------- model ------------------------------- */
  models: [],
  modelsLoading: false,
  loadModels: async () => {
    if (!inTauri) {
      set({ models: [], modelsLoading: false });
      return;
    }
    set({ modelsLoading: true });
    try {
      const models = await api.packs();
      set({ models, modelsLoading: false });
    } catch (e) {
      set({ modelsLoading: false });
      get().toast(String(e), "error");
    }
  },
  removeModel: async (id) => {
    try {
      const models = await api.removePack(id);
      set({ models });
      await get().loadRealModels();
      void get().refreshInpaint();
      get().toast("Đã xoá gói, giải phóng dung lượng", "ok");
    } catch (e) {
      get().toast(String(e), "error");
    }
  },
  openModelFolder: async (id) => {
    try {
      await api.openPackFolder(id);
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  /* --------------------- model tải thật + inpaint ---------------------- */
  realModels: [],
  runtime: null,
  downloading: {},
  loadRealModels: async () => {
    if (!inTauri) {
      set({ realModels: [], runtime: null });
      return;
    }
    try {
      const [realModels, runtime] = await Promise.all([api.modelList(), api.runtimeStatus()]);
      set({ realModels, runtime });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },
  downloadModel: async (id) => {
    if (!inTauri) return;
    try {
      const info = await api.modelDownload(id);
      set((s) => ({
        realModels: s.realModels.map((m) => (m.id === id ? info : m)),
        downloading: Object.fromEntries(
          Object.entries(s.downloading).filter(([k]) => k !== id),
        ),
      }));
      get().toast(`${info.title} đã sẵn sàng (${info.diskMb} MB)`, "ok");
      void get().refreshInpaint();
    } catch (e) {
      set((s) => ({
        downloading: Object.fromEntries(
          Object.entries(s.downloading).filter(([k]) => k !== id),
        ),
      }));
      get().toast(String(e), "error");
    }
  },
  downloadRuntime: async () => {
    if (!inTauri) return;
    try {
      const rt = await api.runtimeDownload();
      set((s) => ({
        runtime: rt,
        downloading: Object.fromEntries(
          Object.entries(s.downloading).filter(([k]) => k !== "runtime"),
        ),
      }));
      get().toast(`ONNX Runtime ${rt.version} đã cài`, "ok");
      void get().refreshInpaint();
    } catch (e) {
      set((s) => ({
        downloading: Object.fromEntries(
          Object.entries(s.downloading).filter(([k]) => k !== "runtime"),
        ),
      }));
      get().toast(String(e), "error");
    }
  },

  inpaint: null,
  fonts: [],
  lastErase: null,
  lastRender: null,
  busyErase: false,
  eraseInFlight: 0,
  busyRender: false,
  renderInFlight: 0,
  refreshInpaint: async () => {
    if (!inTauri) {
      set({ inpaint: null, fonts: [] });
      return;
    }
    try {
      const [inpaint, fonts] = await Promise.all([api.inpaintStatus(), api.fontList()]);
      set({ inpaint, fonts });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },
  loadFonts: async () => {
    if (!inTauri) return;
    try {
      set({ fonts: await api.fontList() });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },
  /** Nạp sẵn model LaMa vào RAM (nét cọ đầu tiên không phải chờ 197 MB). */
  warmInpaint: async () => {
    if (!inTauri) return;
    try {
      await api.inpaintWarm();
      const inpaint = await api.inpaintStatus();
      set({ inpaint });
    } catch {
      /* để lần refresh sau xử lý */
    }
  },
  autoOcrAndErase: async () => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào — hãy nhập truyện trước.", "error");
      return null;
    }
    set((st) => ({ busyErase: true, eraseInFlight: st.eraseInFlight + 1 }));
    try {
      s.toast("Đang nhận diện chữ trên trang này…", "info");
      const ocr = await api.ocrDetectPage(pageId, s.settings.autoDetect ? "auto" : s.settings.srcLang, s.settings.dialogueOnly);
      if (!ocr.count) {
        s.toast(s.settings.dialogueOnly
          ? "Không thấy chữ trong bóng thoại rõ ràng. Dùng vùng chọn để xử lý chữ trên tranh."
          : "Không tìm thấy vùng chữ nào để xoá.", "info");
        return null;
      }
      await get().loadBlocks(pageId);
      const res = await get().erasePage({
        pageId,
        blockIds: ocr.blocks,
        useBlocks: true,
        silent: true,
      });
      if (!res) return null;
      s.toast(
        `Đã nhận diện ${ocr.count} vùng chữ và vá nền trong ${(res.ms / 1000).toFixed(1)}s.`,
        "ok",
      );
      return { blocks: ocr.count, erasedPx: res.erasedPx };
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    } finally {
      set((st) => {
        const left = Math.max(0, st.eraseInFlight - 1);
        return { busyErase: left > 0, eraseInFlight: left };
      });
    }
  },
  erasePage: async (opts) => {
    const s = get();
    const pageId = opts?.pageId ?? s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    if (!opts?.fillWhite && s.inpaint && !s.inpaint.ready) {
      s.toast(s.inpaint.message, "error");
      return null;
    }
    set((st) => ({ busyErase: true, eraseInFlight: st.eraseInFlight + 1 }));
    try {
      const res = await api.pageErase({
        pageId,
        blockIds: opts?.blockIds ?? [],
        strokes: opts?.strokes ?? [],
        shapes: opts?.shapes ?? [],
        maskFile: opts?.maskFile,
        maskOrigin: opts?.maskOrigin,
        fillWhite: opts?.fillWhite,
        useBlocks: opts?.useBlocks ?? true,
        base: opts?.base ?? "auto",
      });
      get().applyImageEdit(pageId, res);
      set((st) => {
        const left = Math.max(0, st.eraseInFlight - 1);
        return {
          busyErase: left > 0,
          eraseInFlight: left,
        };
      });
      if (!opts?.silent) {
        s.toast(
          `Đã vá ${res.region[2]}×${res.region[3]} px (${(res.ms / 1000).toFixed(1)}s)`,
          "ok",
        );
      }
      return res;
    } catch (e) {
      set((st) => {
        const left = Math.max(0, st.eraseInFlight - 1);
        return { busyErase: left > 0, eraseInFlight: left };
      });
      s.toast(String(e), "error");
      return null;
    }
  },
  undoErase: async () => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) return;
    try {
      const left = await api.pageUndo(pageId);
      if (left < 0) {
        s.toast("Không còn gì để hoàn tác", "info");
        return;
      }
      if (s.activeChapterId) await get().refreshPageImages(s.activeChapterId);
      if (get().activePageId === pageId) set({ lastErase: null, lastRender: null, undoDepth: left });
      s.toast(`Đã hoàn tác · còn ${left} bước`, "ok");
    } catch (e) {
      s.toast(String(e), "error");
    }
  },
  undoSteps: async (n) => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) return;
    let left = s.undoDepth;
    let done = 0;
    try {
      for (let i = 0; i < n; i++) {
        const r = await api.pageUndo(pageId);
        if (r < 0) break;
        done += 1;
        left = r;
        if (r === 0) break;
      }
      if (!done) {
        s.toast("Không còn gì để hoàn tác", "info");
        return;
      }
      if (s.activeChapterId) await get().refreshPageImages(s.activeChapterId);
      if (get().activePageId === pageId) set({ lastErase: null, lastRender: null, undoDepth: left });
      s.toast(`Đã hoàn tác ${done} bước · còn ${left}`, "ok");
    } catch (e) {
      s.toast(String(e), "error");
    }
  },
  resetErase: async () => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) return;
    try {
      const ok = await api.pageReset(pageId);
      if (s.activeChapterId) await get().refreshPageImages(s.activeChapterId);
      if (get().activePageId === pageId) set({ lastErase: null, lastRender: null, undoDepth: 0 });
      s.toast(ok ? "Đã trả trang về ảnh gốc" : "Trang chưa được vá lần nào", "info");
    } catch (e) {
      s.toast(String(e), "error");
    }
  },
  renderPage: async (opts) => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    set((st) => ({ busyRender: true, renderInFlight: st.renderInFlight + 1 }));
    try {
      await get().saveBlocks({ silent: true });
      const res = await api.pageRender({
        pageId,
        useCleaned: opts?.useCleaned ?? true,
        // Khối chưa có font/style riêng (do OCR/dịch tạo) dùng luôn kiểu đang
        // chọn ở panel — chèn bản dịch là ra đúng font ngay.
        font: opts?.font ?? s.textStyle.font,
        color: opts?.color ?? s.textStyle.color,
        outline: opts?.outline ?? s.textStyle.strokeColor,
        outlineWidth: opts?.outlineWidth ?? (s.textStyle.outline ? s.textStyle.strokeWidth : 0),
        includeUntranslated: opts?.includeUntranslated ?? false,
      });
      set((st) => {
        const left = Math.max(0, st.renderInFlight - 1);
        return {
          lastRender: st.activePageId === pageId ? res : st.lastRender,
          pageStamp: st.pageStamp + 1,
          busyRender: left > 0,
          renderInFlight: left,
        };
      });
      s.toast(
        `Đã chèn ${res.drawn} khối chữ${
          res.skipped ? `, bỏ qua ${res.skipped}` : ""
        } trong ${(res.ms / 1000).toFixed(1)}s`,
        "ok",
      );
      return res;
    } catch (e) {
      set((st) => {
        const left = Math.max(0, st.renderInFlight - 1);
        return { busyRender: left > 0, renderInFlight: left };
      });
      s.toast(String(e), "error");
      return null;
    }
  },

  /* -------------------------------- dịch -------------------------------- */
  stage: "idle",
  percent: 0,
  etaSeconds: 0,
  lastMessage: "",
  lastError: null,
  jobId: null,
  jobPage: 0,
  jobPageId: null,
  jobTotal: 0,
  textExchangeBusy: false,

  exchangeTranscript: async (mode) => {
    const state = get();
    const chapterId = state.activeChapterId;
    if (!chapterId || state.jobId || state.textExchangeBusy) return;
    try {
      const { open, save } = await import("@tauri-apps/plugin-dialog");
      const filters = [{ name: "Lời thoại Mavik (TXT)", extensions: ["txt"] }];
      const path = mode === "export"
        ? await save({ defaultPath: `loi-thoai-${state.settings.dstLang}.txt`, filters })
        : await open({ multiple: false, filters });
      if (typeof path !== "string" || get().activeChapterId !== chapterId || get().jobId || get().textExchangeBusy) return;
      const pendingSave = get().saveBlocks({ silent: true });
      set({ textExchangeBusy: true });
      try {
        await pendingSave;
        const result = mode === "export" ? await api.exportTranscript({
          chapterId, dest: path,
          sourceLang: state.settings.autoDetect ? "auto" : state.settings.srcLang,
          targetLang: state.settings.dstLang,
          dialogueOnly: state.settings.dialogueOnly,
        }) : await api.importTranscript(chapterId, path, state.textStyle.font, state.settings.autoRender);
        if (mode === "import" && state.settings.autoRender) await get().refreshPageImages(chapterId);
        const pageId = get().activePageId;
        if (get().activeChapterId === chapterId && pageId) await get().loadBlocks(pageId);
        state.toast(mode === "export" ? `Đã lưu TXT · ${result.blocks} khối chữ`
          : `Đã nhập ${result.blocks} khối bản dịch vào ${result.pages} trang`, "ok");
        if (result.warnings.length) {
          state.toast(`Chưa vá được nền ở ${result.warnings.length} trang. ${result.warnings[0]}`, "error");
        }
      } finally {
        set({ textExchangeBusy: false });
      }
    } catch (error) {
      state.toast(String(error), "error");
    }
  },

  startTranslation: async (pageId) => {
    const s = get();
    if (s.jobId || s.textExchangeBusy) {
      s.toast("Bản dịch đang chạy rồi.", "info");
      return false;
    }
    const chapterId = s.activeChapterId;
    if (!chapterId) {
      s.toast("Chưa mở chương nào — hãy nhập truyện trước.", "error");
      return false;
    }
    const provider = s.settings.service === "ai" ? s.providers.find((p) => p.id === s.activeProviderId) : undefined;
    if (s.settings.service === "ai" && !provider) {
      s.toast("Chưa chọn nhà cung cấp AI — hãy thêm hoặc chọn ở mục Dịch.", "error");
      return false;
    }
    if (provider && !provider.key && provider.auth !== "none") {
      s.toast("Nhà cung cấp chưa có API key.", "error");
      return false;
    }

    const pendingSave = get().saveBlocks({ silent: true });
    const jobId = crypto.randomUUID();
    set({
      jobId, jobPage: 0, jobPageId: pageId ?? null, jobTotal: pageId ? 1 : s.pages.length,
      stage: "loading", percent: 0, lastError: null, lastMessage: "Đang chuẩn bị…",
    });
    let off: (() => void) | undefined;
    try {
      await pendingSave;
      off = await onProgress((p) => {
        if (p.jobId !== jobId) return;
        const stage = p.stage === "translate" ? "translating" :
          p.stage === "ocr" || p.stage === "erase" || p.stage === "render" ||
          p.stage === "post" || p.stage === "warn" ? p.stage : get().stage;
        const detail = p.error ? `${p.message}. ${p.error}` : p.message;
        set((state) => ({
          stage,
          jobPage: p.page,
          jobPageId: p.pageId ?? null,
          jobTotal: p.total,
          ...(p.cleanPath && state.activeChapterId === chapterId ? {
            pages: state.pages.map((item) => item.id === p.pageId ? { ...item, cleanPath: p.cleanPath } : item),
            pageStamp: state.pageStamp + 1,
          } : {}),
          percent: p.percent,
          lastMessage: detail,
          lastError: p.error ?? state.lastError,
          etaSeconds: Math.max(0, Math.round(((100 - p.percent) / 100) * p.total * 2.5)),
        }));
        if (p.error) s.toast(detail, "error");
      });

      const result = await api.translateChapter({
        chapterId,
        sourceLang: s.settings.autoDetect ? "auto" : s.settings.srcLang,
        targetLang: s.settings.dstLang,
        style: s.settings.style,
        mode: provider ? "ai" : "free",
        baseUrl: provider?.baseUrl,
        key: provider?.key,
        auth: provider?.auth,
        model: provider?.model || s.settings.model,
        freeEngine: s.freeEngine ?? "google",
        glossary: s.settings.glossary,
        context: s.settings.context,
        rpm: s.settings.rpm,
        autoOcr: s.settings.autoOcr ?? true,
        autoRender: s.settings.autoRender ?? true,
        dialogueOnly: s.settings.dialogueOnly,
        font: s.textStyle.font,
        textFormat: serializeTextStyle(s.textStyle),
        color: s.textStyle.color,
        outline: s.textStyle.strokeColor,
      }, jobId, pageId);
      const error = result.stage === "error";
      set({
        stage: result.stage === "cancelled" ? "idle" : error ? "error" : "done",
        percent: result.percent,
        lastMessage: result.message,
        lastError: error ? `${result.message}${get().lastError ? ` · ${get().lastError}` : ""}` : null,
        etaSeconds: 0,
      });
      await get().refreshPageImages(chapterId);
      const state = get();
      if (state.activeChapterId === chapterId && state.activePageId) {
        await state.loadBlocks(state.activePageId);
      }
      void get().loadProjects(true);
      return result.stage === "done";
    } catch (e) {
      set({ stage: "error", lastError: String(e), lastMessage: String(e), etaSeconds: 0 });
      s.toast(String(e), "error");
      return false;
    } finally {
      off?.();
      set({ jobId: null, jobPage: 0, jobPageId: null, jobTotal: 0 });
    }
  },

  cancelTranslation: async () => {
    if (!get().jobId) return;
    try {
      await api.cancelTranslation();
      if (get().jobId) set({ lastMessage: "Đang dừng xử lý…" });
    } catch (e) {
      get().toast(String(e), "error");
    }
  },

  /* --------------------- công cụ rời: xuất / trang / QC ------------------- */
  toolDialog: null,
  openToolDialog: (toolDialog) => set({ toolDialog }),
  closeToolDialog: () => set({ toolDialog: null }),

  exportChapter: async (opts) => {
    const s = get();
    const chapterId = s.activeChapterId;
    if (!chapterId) {
      s.toast("Chưa mở chương nào — hãy nhập truyện trước.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Xuất bản chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    try {
      const res = await api.exportChapter({
        chapterId,
        format: opts.format,
        dest: opts.dest,
        bakeText: opts.bakeText,
        useCleaned: opts.useCleaned,
        includeUntranslated: opts.includeUntranslated,
        font: s.textStyle.font,
        color: s.textStyle.color,
        outline: s.textStyle.strokeColor,
      });
      s.toast(
        `Đã xuất ${res.files} tệp · ${res.pages} trang · ${(res.bytes / 1048576).toFixed(1)} MB`,
        "ok",
      );
      if (res.skipped.length) {
        s.toast(`Bỏ qua ${res.skipped.length} trang: ${res.skipped[0]}`, "error");
      }
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  splitPage: async (opts) => {
    const s = get();
    const pageId = opts.pageId ?? s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Cắt trang chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    try {
      const res = await api.pageSplit({ pageId, axis: opts.axis, parts: opts.parts });
      s.toast(res.message, "ok");
      await get().reloadPages(res.chapterId);
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  mergePages: async (opts) => {
    const s = get();
    const ids =
      opts.pageIds ??
      (() => {
        const start = s.currentPage - 1;
        const count = Math.max(2, opts.count ?? 2);
        return s.pages.slice(start, start + count).map((p) => p.id);
      })();
    if (ids.length < 2) {
      s.toast("Cần ít nhất 2 trang liền nhau để ghép.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Ghép trang chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    try {
      const res = await api.pageMerge({ pageIds: ids, axis: opts.axis, gap: opts.gap ?? 0 });
      s.toast(res.message, "ok");
      await get().reloadPages(res.chapterId);
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  deletePage: async (pageId) => {
    const s = get();
    const id = pageId ?? s.activePageId;
    if (!id) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Xoá trang chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    const index = s.pages.findIndex((p) => p.id === id);
    try {
      const res = await api.pageDelete({ pageId: id });
      s.toast(res.message, "ok");
      await get().reloadPages(res.chapterId);
      // Vừa xoá trang đang mở: nhảy sang trang lân cận cùng vị trí.
      if (id === s.activePageId && index >= 0 && !get().pages.some((p) => p.id === id)) {
        const next = get().pages[Math.min(index, get().pages.length - 1)];
        if (next) get().setPage(Math.min(index + 1, get().pages.length));
      }
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  redrawBubbles: async () => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return 0;
    }
    const bubbles = s.blocks.filter((b) => b.kind === "bubble" && b.w > 8 && b.h > 8);
    if (!bubbles.length) {
      s.toast("Trang này không có khối bong bóng nào để vẽ lại.", "info");
      return 0;
    }
    // 1. Vá nền vùng bong bóng (LaMa) — bỏ chữ cũ + nét cũ lộn xộn.
    const erased = await s.erasePage({
      pageId,
      useBlocks: true,
      blockIds: bubbles.map((b) => b.id),
      silent: true,
    });
    if (!erased) return 0;
    // 2. Vẽ bong bóng trắng sạch đúng khung khối chữ, chữ sẽ nằm trong đó.
    const ops = bubbles.map((b) => ({
      kind: "ellipse" as const,
      points: [
        [b.x, b.y],
        [b.x + b.w, b.y + b.h],
      ] as [number, number][],
      color: "#12141a",
      fill: "#ffffff",
      width: 3,
      alpha: 1,
    }));
    const drawn = await get().drawPage(ops, true, pageId);
    if (!drawn) return 0;
    s.toast(`Đã vá nền và vẽ lại ${bubbles.length} bong bóng`, "ok");
    return bubbles.length;
  },

  /* --------------------------------- QC --------------------------------- */
  qc: null,
  qcBusy: false,
  scanQc: async () => {
    const s = get();
    const chapterId = s.activeChapterId;
    if (!chapterId) {
      s.toast("Chưa mở chương nào.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Soát lỗi chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    set({ qcBusy: true });
    try {
      const report = await api.qcScan(chapterId);
      set({ qc: report, qcBusy: false });
      return report;
    } catch (e) {
      set({ qcBusy: false });
      s.toast(String(e), "error");
      return null;
    }
  },
  replaceInChapter: async (opts) => {
    const s = get();
    const chapterId = s.activeChapterId;
    if (!chapterId) {
      s.toast("Chưa mở chương nào.", "error");
      return 0;
    }
    if (!opts.find.trim()) {
      s.toast("Nhập chuỗi cần tìm trước.", "error");
      return 0;
    }
    if (!inTauri) {
      s.toast("Thay thế chỉ chạy trong ứng dụng desktop.", "error");
      return 0;
    }
    try {
      const res = await api.qcReplace({
        chapterId,
        find: opts.find,
        replace: opts.replace,
        matchCase: opts.matchCase,
        pageId: opts.pageOnly ? (s.activePageId ?? "") : "",
      });
      s.toast(
        res.replaced
          ? `Đã thay ${res.replaced} chỗ trong ${res.pages} trang`
          : "Không tìm thấy chỗ nào khớp",
        res.replaced ? "ok" : "info",
      );
      if (res.replaced) {
        if (s.activePageId) await get().loadBlocks(s.activePageId);
        void get().scanQc();
      }
      return res.replaced;
    } catch (e) {
      s.toast(String(e), "error");
      return 0;
    }
  },

  /* --------------------------------- PSD -------------------------------- */
  psdExportPage: async (opts) => {
    const s = get();
    const pageId = s.activePageId;
    if (!pageId) {
      s.toast("Chưa mở trang nào.", "error");
      return null;
    }
    if (!inTauri) {
      s.toast("Xuất PSD chỉ chạy trong ứng dụng desktop.", "error");
      return null;
    }
    try {
      const res = await api.psdExport({
        pageId,
        dest: opts.dest ?? "",
        useCleaned: true,
        bakeText: opts.bakeText ?? true,
        font: s.textStyle.font,
        color: s.textStyle.color,
        outline: s.textStyle.strokeColor,
      });
      s.toast(
        `Đã xuất PSD ${res.width}×${res.height} · ${res.layers} layer · ${(res.bytes / 1048576).toFixed(1)} MB`,
        "ok",
      );
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },
  psdImportFile: async (path) => {
    const s = get();
    const chapterId = s.activeChapterId;
    if (!chapterId) {
      s.toast("Chưa mở chương nào — hãy nhập truyện trước.", "error");
      return null;
    }
    try {
      const res = await api.psdImport({
        path,
        chapterId,
        afterPageId: s.activePageId ?? "",
      });
      s.toast(`Đã nhập PSD thành trang ${res.width}×${res.height}`, "ok");
      await get().reloadPages(chapterId);
      return res;
    } catch (e) {
      s.toast(String(e), "error");
      return null;
    }
  },

  /* ------------------------------- batch -------------------------------- */
  batch: { running: false, ids: [], done: [], failed: [], current: null, cancelled: false },
  startBatch: async (chapterIds) => {
    const s = get();
    if (s.batch.running) {
      s.toast("Lượt chạy hàng loạt đang chạy rồi.", "info");
      return;
    }
    if (!chapterIds.length) {
      s.toast("Chọn ít nhất một chương.", "error");
      return;
    }
    set({
      batch: { running: true, ids: chapterIds, done: [], failed: [], current: null, cancelled: false },
    });
    for (const id of chapterIds) {
      if (get().batch.cancelled) break;
      set((st) => ({ batch: { ...st.batch, current: id } }));
      try {
        await get().openChapterFromUi(id);
        if (get().activeChapterId !== id) throw new Error("Không mở được chương.");
        const done = await get().startTranslation();
        if (!get().batch.cancelled) {
          set((st) => ({
            batch: done
              ? { ...st.batch, done: [...st.batch.done, id] }
              : { ...st.batch, failed: [...st.batch.failed, id] },
          }));
        }
      } catch (e) {
        set((st) => ({ batch: { ...st.batch, failed: [...st.batch.failed, id] } }));
        get().toast(String(e), "error");
      }
    }
    const b = get().batch;
    set({ batch: { ...b, running: false, current: null } });
    get().toast(
      `Hàng loạt xong · ${b.done.length} chương đạt${b.failed.length ? ` · ${b.failed.length} lỗi` : ""}`,
      b.failed.length ? "error" : "ok",
    );
    void get().loadProjects(true);
  },
  cancelBatch: () => {
    set((st) => ({ batch: { ...st.batch, cancelled: true } }));
    void get().cancelTranslation();
  },

  /* -------------------------------- toast ------------------------------- */
  toasts: [],
  toast: (text, kind = "info") => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }));
    window.setTimeout(
      () => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
      kind === "error" ? 7000 : 3200,
    );
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  /* ----------------------------- phím tắt ----------------------------- */
  shortcuts: loadShortcuts(),
  setShortcut: (id, binding) =>
    set((s) => {
      const next = { ...s.shortcuts, [id]: binding };
      saveShortcuts(next);
      return { shortcuts: next };
    }),
  resetShortcuts: () => {
    const next = defaultShortcuts();
    saveShortcuts(next);
    set({ shortcuts: next });
  },
}));

let persistTimer: number | undefined;
let lastPersistedSnapshot = {
  providers: persisted.providers,
  activeProviderId: persisted.activeProviderId,
  freeEngine: persisted.freeEngine,
  settings: persisted.settings,
  textStyle: persisted.textStyle,
};
useAppStore.subscribe((state) => {
  if (
    state.providers === lastPersistedSnapshot.providers &&
    state.activeProviderId === lastPersistedSnapshot.activeProviderId &&
    state.freeEngine === lastPersistedSnapshot.freeEngine &&
    state.settings === lastPersistedSnapshot.settings &&
    state.textStyle === lastPersistedSnapshot.textStyle
  ) {
    return;
  }
  lastPersistedSnapshot = {
    providers: state.providers,
    activeProviderId: state.activeProviderId,
    freeEngine: state.freeEngine,
    settings: state.settings,
    textStyle: state.textStyle,
  };
  if (typeof window === "undefined") return;
  if (persistTimer) window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(() => {
    persistTimer = undefined;
    savePersisted(lastPersistedSnapshot);
  }, 300);
});
