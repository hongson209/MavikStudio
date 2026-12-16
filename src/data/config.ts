export type NavKey =
  | "home"
  | "projects"
  | "library"
  | "tools"
  | "settings"
  | "about"
  | "import";

/** Mẫu nhà cung cấp: chọn là tự điền endpoint + danh sách model gợi ý. */
type ProviderPreset = {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
  keyHint: string;
  docs?: string;
  /** Kiểu auth: Bearer chuẩn OpenAI, hay header riêng của Anthropic. */
  auth: "bearer" | "x-api-key" | "none";
  note?: string;
};

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4.1-mini", "gpt-4.1", "gpt-5-mini", "gpt-5", "o4-mini"],
    keyHint: "sk-…",
    docs: "platform.openai.com/api-keys",
    auth: "bearer",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    models: ["gemini-3-flash", "gemini-3-pro", "gemini-2.5-flash", "gemini-2.5-pro"],
    keyHint: "AIza…",
    docs: "aistudio.google.com/apikey",
    auth: "bearer",
    note: "Dùng endpoint tương thích OpenAI của Google.",
  },
  {
    id: "anthropic",
    name: "Anthropic Claude",
    baseUrl: "https://api.anthropic.com/v1",
    models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
    keyHint: "sk-ant-…",
    docs: "console.anthropic.com",
    auth: "x-api-key",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    keyHint: "sk-…",
    docs: "platform.deepseek.com",
    auth: "bearer",
    note: "Rẻ, tiếng Việt ổn — hợp dịch số lượng lớn.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    models: ["google/gemini-3-flash", "anthropic/claude-sonnet-4.5", "openai/gpt-5-mini"],
    keyHint: "sk-or-…",
    docs: "openrouter.ai/keys",
    auth: "bearer",
    note: "Một key dùng được hàng trăm model.",
  },
  {
    id: "ollama",
    name: "Ollama (cục bộ)",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: ["qwen3:8b", "gemma3:12b", "llama3.3:8b"],
    keyHint: "không cần",
    auth: "none",
    note: "Chạy máy nhà, miễn phí, không gửi ảnh ra ngoài.",
  },
  {
    id: "lmstudio",
    name: "LM Studio (cục bộ)",
    baseUrl: "http://127.0.0.1:1234/v1",
    models: ["local-model"],
    keyHint: "không cần",
    auth: "none",
  },
  {
    id: "custom",
    name: "Tùy chỉnh",
    baseUrl: "",
    models: [],
    keyHint: "API key",
    auth: "bearer",
    note: "Bất kỳ endpoint nào tương thích chuẩn OpenAI.",
  },
];

/** Bộ máy miễn phí — không cần key, dùng cho OCR và dịch nháp. */
export const FREE_ENGINES = [
  {
    id: "google",
    name: "Google Translate",
    kind: "translate" as const,
    note: "Miễn phí, không cần key. Nhanh, hợp bản nháp và truyện ngắn.",
    quality: "Khá",
    langs: "100+",
  },
  {
    id: "bing",
    name: "Bing Translator",
    kind: "translate" as const,
    note: "Miễn phí qua endpoint công khai. Giọng văn tự nhiên hơn Google ở JP→VI.",
    quality: "Khá",
    langs: "80+",
  },
  {
    id: "mymemory",
    name: "MyMemory",
    kind: "translate" as const,
    note: "Miễn phí có hạn mức theo ngày. Có bộ nhớ dịch của người dùng.",
    quality: "Trung bình",
    langs: "80+",
  },
  {
    id: "tesseract",
    name: "Tesseract",
    kind: "ocr" as const,
    note: "OCR offline, đóng gói sẵn trong app. Không cần mạng, không cần key.",
    quality: "Trung bình",
    langs: "100+",
  },
  {
    id: "manga-ocr",
    name: "Manga OCR",
    kind: "ocr" as const,
    note: "Chuyên bong bóng truyện Nhật. Chạy cục bộ, miễn phí (180 MB).",
    quality: "Tốt",
    langs: "Nhật",
  },
  {
    id: "rapidocr",
    name: "RapidOCR",
    kind: "ocr" as const,
    note: "ONNX nhẹ, chạy CPU yếu vẫn ổn. Miễn phí, offline.",
    quality: "Khá",
    langs: "Trung / Anh / Nhật / Hàn",
  },
];

export const LANGUAGES = [
  { value: "auto", label: "Tự phát hiện", badge: "AUTO" },
  { value: "ja", label: "Tiếng Nhật", badge: "JP" },
  { value: "ko", label: "Tiếng Hàn", badge: "KR" },
  { value: "zh", label: "Tiếng Trung", badge: "CN" },
  { value: "en", label: "Tiếng Anh", badge: "EN" },
  { value: "vi", label: "Tiếng Việt", badge: "VN" },
];

export const FONTS = [
  { name: "Playpen Sans Bold", role: "Lời thoại", vi: true },
  { name: "Shantell Sans Bouncy", role: "Lời thoại", vi: true },
  { name: "Patrick Hand", role: "Lời thoại", vi: true },
  { name: "Be Vietnam Pro Bold", role: "Mặc định", vi: true },
  { name: "Bangers", role: "Tiếng động", vi: true },
  { name: "Dela Gothic One", role: "Tiêu đề", vi: true },
  { name: "Vina Sans", role: "Tiêu đề", vi: true },
  { name: "Sigmar One", role: "Tiếng động", vi: true },
];

export const MATERIALS = [
  { id: "paper", name: "Giấy", css: "repeating-linear-gradient(115deg,#efe7d8 0 2px,#e3d8c4 2px 4px)" },
  { id: "wood", name: "Gỗ", css: "repeating-linear-gradient(90deg,#8a5a2b 0 3px,#6f4520 3px 5px,#a06c36 5px 6px)" },
  { id: "metal", name: "Kim loại", css: "linear-gradient(100deg,#9aa6b2 0%,#e8eef5 32%,#8d99a6 52%,#f2f6fa 72%,#7f8b98 100%)" },
  { id: "stone", name: "Đá", css: "radial-gradient(circle at 30% 30%,#9ca3af 0 2px,#6b7280 2px 4px), radial-gradient(circle at 70% 65%,#7b8494 0 2px,#4b5563 2px 4px)" },
  { id: "fabric", name: "Vải", css: "repeating-linear-gradient(45deg,#3f3f46 0 2px,#52525b 2px 4px), repeating-linear-gradient(-45deg,rgba(255,255,255,.08) 0 2px,transparent 2px 4px)" },
  { id: "ice", name: "Băng", css: "linear-gradient(135deg,#e0f2fe 0%,#bae6fd 40%,#7dd3fc 60%,#f0f9ff 100%)" },
];

export const TEXT_EFFECT_CATEGORIES = [
  { id: "all", label: "Tất cả" },
  { id: "impact", label: "Mạnh" },
  { id: "soft", label: "Mềm" },
  { id: "brush", label: "Cọ" },
  { id: "comic", label: "Comic" },
  { id: "smear", label: "Nhoè" },
];

export const SFX_PRESETS = [
  { id: "neon", name: "Neon", from: "#38bdf8", to: "#a855f7" },
  { id: "chrome", name: "Chrome", from: "#e2e8f0", to: "#64748b" },
  { id: "fire", name: "Lửa", from: "#fbbf24", to: "#dc2626" },
  { id: "ice", name: "Băng", from: "#e0f2fe", to: "#0ea5e9" },
  { id: "blood", name: "Máu", from: "#f87171", to: "#7f1d1d" },
  { id: "gold", name: "Vàng kim", from: "#fde68a", to: "#b45309" },
];

export const SELECTION_MODES = [
  { value: "rect", label: "Chữ nhật", hint: "Kéo để khoanh vùng chữ nhật" },
  { value: "ellipse", label: "Tròn", hint: "Kéo để khoanh vòng tròn / elip" },
  { value: "polygon", label: "Đa giác", hint: "Bấm từng đỉnh, bấm lại điểm đầu để đóng" },
  { value: "smart", label: "Bút thông minh", hint: "Bấm vào chữ — tự quét cả cụm chữ" },
] as const;


export const TRANSLATION_STYLES = [
  { value: "literary", label: "Văn học (Tự nhiên, mượt mà)" },
  { value: "literal", label: "Sát nghĩa (Bám bản gốc)" },
  { value: "casual", label: "Đời thường (Khẩu ngữ)" },
  { value: "formal", label: "Trang trọng (Cổ trang)" },
  { value: "humor", label: "Hài hước (Meme Việt)" },
];

