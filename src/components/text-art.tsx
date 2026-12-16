import { memo, useId, useMemo, type ReactNode } from "react";
import type { FontInfo } from "@/lib/bridge";
import type { TextStyle } from "@/store/useAppStore";
import { useFontLayout } from "@/lib/use-font-layout";
import {
  curveOffset,
  curveSlope,
  fontFamilyCss,
  fontWeightCss,
  textCurve,
  textFill,
  textForLayout,
  wrapPreview,
} from "@/lib/text-format";

/**
 * Bộ vẽ chữ bằng SVG dùng chung cho canvas, panel Chữ và ô xem trước.
 *
 * Vì sao SVG thay vì HTML + background-clip:text:
 *  - Gradient 2 màu là gradient tuyến tính thật (userSpaceOnUse) phủ trọn khối
 *    chữ, không phải mỗi dòng/mỗi ký tự một mảnh gradient riêng.
 *  - Cong chữ: từng ký tự được đặt theo đường cong [trái, giữa, phải] và xoay
 *    theo tiếp tuyến — giống cách MavikStudio cũ vẽ chữ cong.
 *  - Viền vẽ bằng paint-order="stroke fill" nên luôn nằm sau lòng chữ, kể cả
 *    khi lòng chữ là gradient hay ảnh chất liệu.
 */

let measureCtx: CanvasRenderingContext2D | null = null;
function getMeasure() {
  if (measureCtx === null) measureCtx = document.createElement("canvas").getContext("2d");
  return measureCtx;
}

type CharBox = {
  ch: string;
  cx: number;
  cy: number;
  w: number;
  angle: number;
};

type Layout = {
  chars: CharBox[];
  size: number;
  family: string;
  weight: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
};

function layoutText(
  text: string,
  style: TextStyle,
  fonts: FontInfo[],
  width: number,
  height: number,
): Layout | null {
  const ctx = getMeasure();
  if (!ctx || !text || width <= 0 || height <= 0) return null;
  const size = Math.max(1, style.size);
  const family = fontFamilyCss(style.font, fonts);
  const weight = fontWeightCss(style.font);
  ctx.font = `${weight} ${size}px ${family}`;

  const pad = width * 0.08;
  const contentW = Math.max(1, width - pad * 2);
  const available = Math.max(1, width * 0.84 - (style.outline ? 2 * style.strokeWidth : 0));
  const lines = wrapPreview(textForLayout(text, style), available, (line) => ctx.measureText(line).width);
  const lineHeight = size * 1.18;
  const totalH = lines.length * lineHeight;
  const startY = (height - totalH) / 2;
  const curve = textCurve(style);
  const curved = curve.some((value) => Math.abs(value) >= 0.5);

  const chars: CharBox[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  lines.forEach((line, lineIndex) => {
    if (!line) return;
    const glyphs = Array.from(line.normalize("NFC"));
    const total = ctx.measureText(line).width;
    const alignX = style.align === "left"
      ? pad
      : style.align === "right"
        ? pad + contentW - total
        : pad + (contentW - total) / 2;
    const centerY = startY + lineHeight * (lineIndex + 0.5);

    let prefix = "";
    let prevWidth = 0;
    for (const ch of glyphs) {
      const next = prefix + ch;
      const nextWidth = ctx.measureText(next).width;
      const charW = nextWidth - prevWidth;
      const charCenter = alignX + prevWidth + charW / 2;
      prefix = next;
      prevWidth = nextWidth;

      const t = Math.max(0, Math.min(1, (charCenter - pad) / contentW));
      const offsetY = curved ? curveOffset(curve, t) * size : 0;
      const slope = curved ? (curveSlope(curve, t) * size) / contentW : 0;
      const angle = curved ? (Math.atan(slope) * 180) / Math.PI : 0;
      const cy = centerY + offsetY;
      if (!ch.trim()) continue;
      chars.push({ ch, cx: charCenter, cy, w: charW, angle });
      minX = Math.min(minX, charCenter - charW / 2);
      maxX = Math.max(maxX, charCenter + charW / 2);
      minY = Math.min(minY, cy - size * 0.62);
      maxY = Math.max(maxY, cy + size * 0.62);
    }
  });

  if (!chars.length) return null;
  return { chars, size, family, weight, minX, maxX, minY, maxY };
}

/** Vector gradient tuyến tính kiểu CSS (0° = lên, 90° = sang phải) phủ bbox chữ. */
function gradientVector(minX: number, minY: number, maxX: number, maxY: number, angleDeg: number) {
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, y] of [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY],
  ]) {
    const t = (x - cx) * dx + (y - cy) * dy;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  return { x1: cx + dx * lo, y1: cy + dy * lo, x2: cx + dx * hi, y2: cy + dy * hi };
}

const MATERIAL_GRADIENTS: Record<string, { angle: number; stops: [number, string][] }> = {
  metal: {
    angle: 100,
    stops: [
      [0, "#9aa6b2"],
      [32, "#e8eef5"],
      [52, "#8d99a6"],
      [72, "#f2f6fa"],
      [100, "#7f8b98"],
    ],
  },
  ice: {
    angle: 135,
    stops: [
      [0, "#e0f2fe"],
      [40, "#bae6fd"],
      [60, "#7dd3fc"],
      [100, "#f0f9ff"],
    ],
  },
};

const MATERIAL_STRIPES: Record<string, { angle: number; period: number; bands: [number, number, string][] }> = {
  paper: { angle: 115, period: 4, bands: [[0, 2, "#efe7d8"], [2, 4, "#e3d8c4"]] },
  wood: {
    angle: 90,
    period: 6,
    bands: [[0, 3, "#8a5a2b"], [3, 5, "#6f4520"], [5, 6, "#a06c36"]],
  },
  fabric: { angle: 45, period: 4, bands: [[0, 2, "#3f3f46"], [2, 4, "#52525b"]] },
  stone: { angle: 0, period: 6, bands: [[0, 3, "#9ca3af"], [3, 6, "#4b5563"]] },
};

function stripePattern(
  id: string,
  angle: number,
  period: number,
  bands: [number, number, string][],
) {
  return (
    <pattern
      id={id}
      patternUnits="userSpaceOnUse"
      width={period}
      height={period}
      patternTransform={`rotate(${angle})`}
    >
      {bands.map(([from, to, color]) => (
        <rect key={`${from}-${color}`} x={0} y={from} width={period} height={Math.max(0.01, to - from)} fill={color} />
      ))}
    </pattern>
  );
}

type TextArtProps = {
  text: string;
  style: TextStyle;
  fonts: FontInfo[];
  /** Khung chữ theo đơn vị trang (px ảnh) hoặc px xem trước. */
  width: number;
  height: number;
  /** Số px CSS trên mỗi đơn vị khung — dùng để bù độ lớn drop-shadow khi zoom. */
  unit?: number;
  className?: string;
};

function sameCurve(a: TextStyle["curve"], b: TextStyle["curve"]) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** So sánh đúng các trường TextArt dùng — `style` là object mới mỗi lần cha vẽ lại. */
function sameArtProps(prev: TextArtProps, next: TextArtProps) {
  if (
    prev.text !== next.text || prev.width !== next.width || prev.height !== next.height
    || prev.unit !== next.unit || prev.className !== next.className || prev.fonts !== next.fonts
  ) return false;
  const a = prev.style;
  const b = next.style;
  if (a === b) return true;
  return a.size === b.size && a.font === b.font && a.align === b.align && a.vertical === b.vertical
    && a.outline === b.outline && a.strokeWidth === b.strokeWidth && a.strokeColor === b.strokeColor
    && a.color === b.color && a.shadow === b.shadow && a.glow === b.glow && a.depth === b.depth
    && a.gradient360 === b.gradient360 && a.clippingMask === b.clippingMask
    && a.gradientFrom === b.gradientFrom && a.gradientTo === b.gradientTo && a.gradientAngle === b.gradientAngle
    && a.preset === b.preset && a.material === b.material && a.materialImage === b.materialImage
    && a.materialScale === b.materialScale && a.materialOffsetX === b.materialOffsetX
    && a.materialOffsetY === b.materialOffsetY && a.materialRotate === b.materialRotate
    && sameCurve(a.curve, b.curve);
}

export const TextArt = memo(function TextArt({ text, style, fonts, width, height, unit = 1, className }: TextArtProps) {
  const fontRevision = useFontLayout();
  const rawId = useId();
  const id = useMemo(() => `ta-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawId]);
  // Bố cục ký tự chỉ phụ thuộc các trường dưới đây — đổi màu/gradient/chất liệu
  // không cần đo lại chữ bằng canvas.
  const curve = textCurve(style);
  const layoutKey = `${text}\u0000${style.font}\u0000${style.size}\u0000${style.align}\u0000${style.vertical ? 1 : 0}\u0000${style.outline ? 1 : 0}\u0000${style.strokeWidth}\u0000${curve[0]},${curve[1]},${curve[2]}\u0000${width}\u0000${height}`;
  const layout = useMemo(
    () => layoutText(text, style, fonts, width, height),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layoutKey, fonts, fontRevision],
  );

  if (!layout) return null;

  const fill = textFill(style);
  const { minX, maxX, minY, maxY } = layout;
  let fillUrl = style.color;
  let fillDef: ReactNode = null;

  if (fill.mode === "linear") {
    const v = gradientVector(minX, minY, maxX, maxY, fill.angle);
    fillUrl = `url(#${id}-grad)`;
    fillDef = (
      <linearGradient
        id={`${id}-grad`}
        gradientUnits="userSpaceOnUse"
        x1={v.x1}
        y1={v.y1}
        x2={v.x2}
        y2={v.y2}
      >
        <stop offset="0%" stopColor={fill.from} />
        <stop offset="100%" stopColor={fill.to} />
      </linearGradient>
    );
  } else if (fill.mode === "stripes") {
    fillUrl = `url(#${id}-stripe)`;
    if (style.material && MATERIAL_STRIPES[style.material]) {
      const spec = MATERIAL_STRIPES[style.material];
      fillDef = stripePattern(`${id}-stripe`, spec.angle, spec.period, spec.bands);
    } else if (style.material && MATERIAL_GRADIENTS[style.material]) {
      const spec = MATERIAL_GRADIENTS[style.material];
      const v = gradientVector(minX, minY, maxX, maxY, spec.angle);
      fillUrl = `url(#${id}-grad)`;
      fillDef = (
        <linearGradient
          id={`${id}-grad`}
          gradientUnits="userSpaceOnUse"
          x1={v.x1}
          y1={v.y1}
          x2={v.x2}
          y2={v.y2}
        >
          {spec.stops.map(([offset, color]) => (
            <stop key={offset} offset={`${offset}%`} stopColor={color} />
          ))}
        </linearGradient>
      );
    } else {
      // Clipping mask hoặc chất liệu chưa có bảng màu: sọc chéo 6px.
      fillDef = stripePattern(`${id}-stripe`, 45, 12, [
        [0, 6, fill.from],
        [6, 12, fill.to],
      ]);
    }
  } else if (fill.mode === "image" && style.materialImage) {
    const pw = Math.max(1, width * (style.materialScale / 100));
    const ph = Math.max(1, height * (style.materialScale / 100));
    fillUrl = `url(#${id}-img)`;
    fillDef = (
      <pattern
        id={`${id}-img`}
        patternUnits="userSpaceOnUse"
        x={(style.materialOffsetX / 100) * pw}
        y={(style.materialOffsetY / 100) * ph}
        width={pw}
        height={ph}
        patternTransform={`rotate(${style.materialRotate || 0})`}
      >
        <image
          href={style.materialImage}
          width={pw}
          height={ph}
          preserveAspectRatio="xMidYMid slice"
        />
      </pattern>
    );
  }

  const filters: string[] = [];
  if (style.shadow) filters.push(`drop-shadow(${2 * unit}px ${3 * unit}px ${1 * unit}px rgba(0,0,0,0.6))`);
  if (style.glow) filters.push(`drop-shadow(0 0 ${4 * unit}px #7cb6ff)`);
  if (style.depth > 0) filters.push(`drop-shadow(${style.depth * 0.7 * unit}px ${style.depth * unit}px 0 #16151e)`);

  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="100%"
      preserveAspectRatio="none"
      style={{ display: "block", overflow: "visible" }}
      aria-hidden="true"
    >
      {fillDef && <defs>{fillDef}</defs>}
      <g style={filters.length ? { filter: filters.join(" ") } : undefined}>
        {layout.chars.map((c, index) => (
          <text
            key={index}
            x={c.cx}
            y={c.cy}
            transform={c.angle ? `rotate(${c.angle.toFixed(2)} ${c.cx.toFixed(2)} ${c.cy.toFixed(2)})` : undefined}
            textAnchor="middle"
            dominantBaseline="central"
            fontFamily={layout.family}
            fontWeight={layout.weight}
            fontSize={layout.size}
            fill={fillUrl}
            stroke={style.outline ? style.strokeColor : undefined}
            strokeWidth={style.outline ? Math.max(0, style.strokeWidth) * 2 : undefined}
            strokeLinejoin="round"
            strokeLinecap="round"
            style={{ paintOrder: "stroke fill" }}
          >
            {c.ch}
          </text>
        ))}
      </g>
    </svg>
  );
}, sameArtProps);
