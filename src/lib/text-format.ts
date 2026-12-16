import type { CSSProperties } from "react";
import { SFX_PRESETS } from "@/data/config";
import type { BlockRow, FontInfo } from "@/lib/bridge";
import { DEFAULT_TEXT, type TextStyle } from "@/store/useAppStore";

const materials: Record<string, [string, string]> = {
  paper: ["#efe7d8", "#e3d8c4"],
  wood: ["#8a5a2b", "#6f4520"],
  metal: ["#e8eef5", "#7f8b98"],
  stone: ["#9ca3af", "#4b5563"],
  fabric: ["#3f3f46", "#666673"],
  ice: ["#f0f9ff", "#7dd3fc"],
};

/**
 * Tên family CSS thật cho các font preset. Các family này được nạp từ Google
 * Fonts trong index.html; trước đây canvas dùng thẳng tên preset kiểu
 * "Playpen Sans Bold" nên WebView không tìm thấy và rơi về Segoe UI, trong khi
 * panel lại map sang --font-hand — hai nơi hiển thị hai font khác nhau.
 */
const PRESET_FAMILIES: Record<string, string> = {
  "Playpen Sans Bold": "Playpen Sans",
  "Shantell Sans Bouncy": "Shantell Sans",
  "Patrick Hand": "Patrick Hand",
  "Be Vietnam Pro Bold": "Be Vietnam Pro",
  Bangers: "Bangers",
  "Dela Gothic One": "Dela Gothic One",
  "Vina Sans": "Vina Sans",
  "Sigmar One": "Sigmar One",
};

const PRESET_WEIGHTS: Record<string, number> = {
  "Playpen Sans Bold": 800,
  "Shantell Sans Bouncy": 700,
  "Be Vietnam Pro Bold": 700,
};

export function formatForBlock(block: BlockRow): TextStyle {
  const { saved } = parseBlockStyle(block.style);
  const size = typeof saved.size === "number" && Number.isFinite(saved.size) && saved.size > 0
    ? saved.size
    : undefined;
  return {
    ...DEFAULT_TEXT,
    ...saved,
    size: size ?? DEFAULT_TEXT.size,
    autoSize: size === undefined,
    font: block.font || saved.font || DEFAULT_TEXT.font,
  };
}

export function findTextFont(font: string, fonts: FontInfo[]) {
  const normalize = (name: string) => name.replace(/[-_\s]+/g, " ").trim().toLowerCase();
  const name = normalize(font);
  return fonts.find((entry) => entry.path === font || normalize(entry.name) === name);
}

/** Font-family CSS thống nhất cho panel, canvas và ô sửa chữ. */
export function fontFamilyCss(font: string, fonts: FontInfo[]): string {
  // `fonts` là mảng mới mỗi lần nạp lại danh sách font → WeakMap theo mảng là đủ,
  // tránh quét cả danh sách font cho từng khối chữ mỗi lần canvas vẽ lại.
  let cache = familyCache.get(fonts);
  if (!cache) {
    cache = new Map();
    familyCache.set(fonts, cache);
  }
  const hit = cache.get(font);
  if (hit) return hit;
  const match = findTextFont(font, fonts);
  const preset = PRESET_FAMILIES[font] ?? PRESET_FAMILIES[font.trim()];
  const family = preset ?? match?.name ?? font;
  const css = `"${family}", "Be Vietnam Pro", "Segoe UI", sans-serif`;
  cache.set(font, css);
  return css;
}

const familyCache = new WeakMap<FontInfo[], Map<string, string>>();

export function fontWeightCss(font: string): number {
  return PRESET_WEIGHTS[font] ?? PRESET_WEIGHTS[font.trim()] ?? 400;
}

export const CURVE_LIMIT = 60;
const FLAT_CURVE: [number, number, number] = [0, 0, 0];

export function textCurve(style: TextStyle): [number, number, number] {
  const curve = style.curve;
  if (!Array.isArray(curve) || curve.length !== 3 || !curve.every(Number.isFinite)) return FLAT_CURVE;
  return curve.map((value) => Math.max(-CURVE_LIMIT, Math.min(CURVE_LIMIT, value))) as typeof FLAT_CURVE;
}

function isCurved(style: TextStyle) {
  return textCurve(style).some((value) => Math.abs(value) >= 0.5);
}

/** Độ lệch dọc tại vị trí ngang x (0..1), tính theo % cỡ chữ. */
export function curveOffset([left, middle, right]: TextStyle["curve"] & {}, x: number) {
  const t = Math.max(0, Math.min(1, x));
  return ((1 - t) * left + t * right + 4 * t * (1 - t) * (middle - (left + right) / 2)) / 100;
}

/** Đạo hàm của curveOffset theo x — dùng để xoay từng ký tự theo tiếp tuyến. */
export function curveSlope([left, middle, right]: TextStyle["curve"] & {}, x: number) {
  const t = Math.max(0, Math.min(1, x));
  return ((right - left) + 4 * (1 - 2 * t) * (middle - (left + right) / 2)) / 100;
}

/* ------------------------- đệm dữ liệu cho canvas ------------------------- */

type ParsedStyle = {
  saved: Partial<TextStyle>;
  bubbleBox?: [number, number, number, number];
  sourceBox?: [number, number, number, number];
};

const parsedStyles = new Map<string, ParsedStyle>();
const PARSED_STYLE_LIMIT = 512;

function readBounds(value: unknown): [number, number, number, number] | undefined {
  if (Array.isArray(value) && value.length === 4 && value.every(Number.isFinite)) {
    return value as [number, number, number, number];
  }
  return undefined;
}

/**
 * `JSON.parse` của `block.style` tốn kém khi canvas vẽ lại toàn bộ khối mỗi lần
 * kéo khối / gõ chữ — nhớ lại theo đúng chuỗi style (style đổi là khoá đổi).
 */
function parseBlockStyle(raw: string): ParsedStyle {
  const cached = parsedStyles.get(raw);
  if (cached) return cached;
  let parsed: ParsedStyle = { saved: {} };
  if (raw.startsWith("{")) {
    try {
      const json = JSON.parse(raw) ?? {};
      parsed = {
        saved: json,
        bubbleBox: readBounds(json.bubbleBox),
        sourceBox: readBounds(json.sourceBox),
      };
    } catch { /* Legacy styles contain plain text. */ }
  }
  if (parsedStyles.size >= PARSED_STYLE_LIMIT) parsedStyles.clear();
  parsedStyles.set(raw, parsed);
  return parsed;
}

function storedBounds(block: BlockRow, key: "bubbleBox" | "sourceBox") {
  return parseBlockStyle(block.style)[key];
}

export const fittedBubble = (block: BlockRow) => storedBounds(block, "bubbleBox");

type TextFillSpec =
  | { mode: "solid" }
  | { mode: "linear"; from: string; to: string; angle: number }
  | { mode: "stripes"; from: string; to: string }
  | { mode: "image" };

export const DEFAULT_GRADIENT_ANGLE = 90;

export function textFill(style: TextStyle): TextFillSpec {
  if (style.materialImage) return { mode: "image" };
  const material = style.material && materials[style.material];
  if (material) return { mode: "stripes", from: material[0], to: material[1] };
  if (!style.gradient360 && !style.clippingMask) return { mode: "solid" };
  const preset = SFX_PRESETS.find((item) => item.id === style.preset) ?? SFX_PRESETS[0];
  const from = style.gradientFrom ?? preset.from;
  const to = style.gradientTo ?? preset.to;
  if (style.clippingMask) return { mode: "stripes", from, to };
  return { mode: "linear", from, to, angle: style.gradientAngle ?? DEFAULT_GRADIENT_ANGLE };
}

export function serializeTextStyle(style: TextStyle, block?: BlockRow): string {
  return JSON.stringify({
    ...style,
    size: style.autoSize ? undefined : style.size,
    autoSize: undefined,
    curve: isCurved(style) ? textCurve(style) : undefined,
    fill: textFill(style),
    bubbleBox: block ? fittedBubble(block) : undefined,
    sourceBox: block ? storedBounds(block, "sourceBox") : undefined,
  });
}

/** Style CSS cho ô sửa chữ nội tuyến (contentEditable không vẽ được SVG). */
export function textPreview(style: TextStyle, fonts: FontInfo[], scale: number): CSSProperties {
  const family = fontFamilyCss(style.font, fonts);
  const fill = textFill(style);
  const shadow = [
    style.shadow ? "drop-shadow(2px 3px 1px #0009)" : "",
    style.glow ? "drop-shadow(0 0 4px #7cb6ff)" : "",
    style.depth > 0 ? `drop-shadow(${style.depth * scale * 0.7}px ${style.depth * scale}px 0 #16151e)` : "",
  ].filter(Boolean).join(" ");
  const preview: CSSProperties = {
    fontFamily: family,
    fontWeight: fontWeightCss(style.font),
    fontSize: Math.max(1, style.size * scale),
    textAlign: style.align,
    color: style.color,
    WebkitTextStroke: style.outline ? `${style.strokeWidth * scale * 2}px ${style.strokeColor}` : undefined,
    paintOrder: "stroke fill",
    filter: shadow || undefined,
  };
  if (fill.mode !== "solid") {
    preview.backgroundClip = "text";
    preview.WebkitBackgroundClip = "text";
    preview.WebkitTextFillColor = "transparent";
    preview.WebkitTextStroke = undefined;
    preview.paintOrder = undefined;
    preview.filter = undefined;
    preview.color = "transparent";
    preview.backgroundImage = fill.mode === "image"
      ? `url("${style.materialImage}")`
      : fill.mode === "linear"
        ? `linear-gradient(${fill.angle}deg, ${fill.from}, ${fill.to})`
        : `repeating-linear-gradient(135deg, ${fill.from} 0 6px, ${fill.to} 6px 12px)`;
    if (fill.mode === "image") {
      preview.backgroundSize = `${style.materialScale}% auto`;
      preview.backgroundPosition = `${50 + style.materialOffsetX}% ${50 + style.materialOffsetY}%`;
    }
  }
  return preview;
}

let textMeasure: CanvasRenderingContext2D | null;

export function textForLayout(text: string, style: TextStyle) {
  return style.vertical ? Array.from(text.normalize("NFC")).filter((char) => !/\s/u.test(char)).join("\n") : text;
}

/** Kết quả `fitPreview` theo khoá thuần văn bản — đo lại chữ bằng canvas mỗi lần vẽ là quá đắt. */
const fitCache = new Map<string, number>();
const FIT_CACHE_LIMIT = 800;
let fitCacheBound = false;

function clearFitCache() {
  fitCache.clear();
}

export function wrapPreview(text: string, available: number, measure: (text: string) => number) {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= available) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of word.normalize("NFC")) {
        if (line && measure(line + char) > available) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

export function fitPreview(
  text: string, style: TextStyle, fonts: FontInfo[], width: number, height: number, automatic: boolean,
): TextStyle {
  textMeasure ??= document.createElement("canvas").getContext("2d");
  if (!textMeasure) return style;
  const family = fontFamilyCss(style.font, fonts);
  const weight = fontWeightCss(style.font);
  const layoutText = textForLayout(text, style);
  const available = Math.max(1, width * 0.84 - (style.outline ? 2 * style.strokeWidth : 0));
  const bend = Math.max(...textCurve(style).map(Math.abs)) / 100;
  const availableHeight = height * 0.84 - (style.outline ? 2 * style.strokeWidth : 0);
  // Trần 72px cũ khiến kéo giãn khối chữ to (SFX/tiêu đề) không bao giờ phóng
  // to được chữ — nới trần theo đúng chiều cao khung.
  const start = automatic ? Math.min(320, height * 0.57) : style.size;
  const key = `${layoutText}\u0000${family}\u0000${weight}\u0000${available}\u0000${availableHeight}\u0000${start}\u0000${bend}`;
  const cached = fitCache.get(key);
  if (cached !== undefined) return cached === style.size ? style : { ...style, size: cached };
  const measure = textMeasure;
  let result = 8;
  for (let size = Math.max(8, Math.floor(start)); size >= 8; size--) {
    measure.font = `${weight} ${size}px ${family}`;
    const lines = wrapPreview(layoutText, available, (line) => measure.measureText(line).width);
    if (size * (lines.length * 1.18 + bend * 2) <= availableHeight) {
      result = size;
      break;
    }
  }
  // Font web nạp xong thì số đo canvas đổi — xoá đệm để lần sau đo lại đúng.
  if (!fitCacheBound && typeof document !== "undefined" && document.fonts) {
    fitCacheBound = true;
    document.fonts.addEventListener?.("loadingdone", clearFitCache);
  }
  if (fitCache.size >= FIT_CACHE_LIMIT) fitCache.clear();
  fitCache.set(key, result);
  return result === style.size ? style : { ...style, size: result };
}
