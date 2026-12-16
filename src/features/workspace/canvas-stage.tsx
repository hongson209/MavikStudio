import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  FileDown,
  Hexagon,
  ImagePlus,
  Loader2,
  Move,
  Redo2,
  RotateCcw,
  ScanText,
  Sparkles,
  Type,
  Undo2,
  Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { api, assetUrl, type BlockRow } from "@/lib/bridge";
import {
  CURVE_LIMIT,
  curveOffset,
  fitPreview,
  fittedBubble,
  formatForBlock,
  serializeTextStyle,
  textCurve,
  textPreview,
} from "@/lib/text-format";
import { TextArt } from "@/components/text-art";
import { useFontLayout } from "@/lib/use-font-layout";
import { matches } from "@/data/shortcuts";
import { AppContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useAppStore, type Selection } from "@/store/useAppStore";
import { InlineBlockEditor } from "./inline-block-editor";
import { TranslatePageOverlay } from "./translate-hud";

/** Chiều cao gốc của khung trang ở zoom 100% (px). */
const BASE_H = 1000;
const PAGE_GUTTER = 36;
const ROTATION_CORNERS = [
  { key: "ne", label: "góc trên phải", x: 1, y: -1 },
  { key: "nw", label: "góc trên trái", x: -1, y: -1 },
  { key: "se", label: "góc dưới phải", x: 1, y: 1 },
  { key: "sw", label: "góc dưới trái", x: -1, y: 1 },
] as const;

const TEXT_HANDLE_CURSORS = {
  nw: "cursor-nwse-resize", n: "cursor-ns-resize", ne: "cursor-nesw-resize",
  w: "cursor-ew-resize", e: "cursor-ew-resize",
  sw: "cursor-nesw-resize", s: "cursor-ns-resize", se: "cursor-nwse-resize",
} as const;

/** Một nét cọ đã tô, giữ ở toạ độ **trang** (px ảnh) để không lệch khi zoom. */
type PaintStroke = {
  id: number;
  pageId: string;
  points: [number, number][];
  /** Bán kính theo px ảnh. */
  radius: number;
  /** "erase" = vá bằng LaMa, "brush" = tô màu trực tiếp. */
  mode: "erase" | "brush";
  color?: string;
  hardness?: number;
  opacity?: number;
  cloneOffset?: [number, number];
};

let strokeSeq = 0;

type Pt = [number, number];

/** Bản xem trước của công cụ vẽ hình (chưa ghi vào trang). */
type ShapeDrag = {
  kind: "line" | "bubble" | "sfx" | "gradient" | "image";
  a: Pt;
  b: Pt;
};

/** Bong bóng thoại mặc định đặt bằng một cú bấm. */
const BUBBLE_BOX = { w: 190, h: 96 };

export function CanvasStage() {
  useFontLayout();
  const pages = useAppStore((s) => s.pages);
  const currentPage = useAppStore((s) => s.currentPage);
  const blocks = useAppStore((s) => s.blocks);
  const blocksLoading = useAppStore((s) => s.blocksLoading);
  const zoom = useAppStore((s) => s.zoom);
  const fitZoom = useAppStore((s) => s.fitZoom);
  const setZoomFit = useAppStore((s) => s.setZoomFit);
  const openImport = useAppStore((s) => s.openImport);
  const textStyle = useAppStore((s) => s.textStyle);
  const fonts = useAppStore((s) => s.fonts);
  const translating = useAppStore((s) => !!s.jobId || s.textExchangeBusy);
  const jobId = useAppStore((s) => s.jobId);
  const jobPageId = useAppStore((s) => s.jobPageId);
  const stage = useAppStore((s) => s.stage);
  const tool = useAppStore((s) => s.tool);
  const brush = useAppStore((s) => s.brush);
  const selection = useAppStore((s) => s.selection);
  const selectionMode = useAppStore((s) => s.selectionMode);
  const lamaSize = useAppStore((s) => s.lamaSize);
  const pageStamp = useAppStore((s) => s.pageStamp);
  const lastRender = useAppStore((s) => s.lastRender);
  const [showOriginal, setShowOriginal] = useState(false);
  const [showRendered, setShowRendered] = useState(false);
  const [cloneSource, setCloneSource] = useState<Pt | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const panKey = useRef<string | null>(null);
  const pointerOnPage = useRef<{ x: number; y: number } | null>(null);
  const inpaint = useAppStore((s) => s.inpaint);
  const eraseQueue = useAppStore((s) => s.eraseQueue);
  const busyErase = useAppStore((s) => s.busyErase);
  const smartBusy = useAppStore((s) => s.smartBusy);
  const lineMode = useAppStore((s) => s.lineMode);
  const stampPath = useAppStore((s) => s.stampPath);
  const busyRender = useAppStore((s) => s.busyRender);
  const undoErase = useAppStore((s) => s.undoErase);
  const undoSteps = useAppStore((s) => s.undoSteps);
  const resetErase = useAppStore((s) => s.resetErase);
  const autoOcrAndErase = useAppStore((s) => s.autoOcrAndErase);
  const renderPage = useAppStore((s) => s.renderPage);
  const redrawBubbles = useAppStore((s) => s.redrawBubbles);
  const openToolDialog = useAppStore((s) => s.openToolDialog);
  /** Menu chuột phải của app — thay menu webview. */
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);

  const boxRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [textControlsHost, setTextControlsHost] = useState<HTMLDivElement | null>(null);
  const maskRef = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });

  /* ------------------------- zoom/pan bằng chuột ------------------------ */
  /** Ctrl + kéo (hoặc giữa chuột) để đẩy khung nhìn, không vẽ lên trang. */
  const panRef = useRef<{
    id: number;
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const [panning, setPanning] = useState(false);
  /** Đang giữ Ctrl — đổi con trỏ thành bàn tay để người dùng biết kéo được. */
  const [ctrlHeld, setCtrlHeld] = useState(false);

  /* ------------------------------ nét cọ ------------------------------- */
  const strokesRef = useRef<PaintStroke[]>([]);
  const drawingRef = useRef<PaintStroke | null>(null);
  const queueRef = useRef<PaintStroke[]>([]);
  const runningRef = useRef(false);
  const pendingClearRef = useRef<Set<number>>(new Set());
  /** bitmap px trên mỗi CSS px của khung trang (bù zoom + DPR). */
  const kRef = useRef(1);
  const rafRef = useRef(0);
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  /* ----------------------------- vùng chọn ----------------------------- */
  /** Đang kéo chữ nhật / elip. */
  const dragRef = useRef<{ a: Pt; b: Pt } | null>(null);
  /** Các đỉnh đa giác đã bấm (toạ độ trang). */
  const polyRef = useRef<Pt[]>([]);
  /** Đang kéo một khối chữ. */
  const blockDrag = useRef<{ id: string; x0: number; y0: number; bx: number; by: number; moved: boolean } | null>(
    null,
  );
  const [editing, setEditing] = useState<string | null>(null);
  const previousInspector = useRef<Pick<ReturnType<typeof useAppStore.getState>, "rightOpen" | "rightTab"> | null>(null);
  const openTextInspector = () => {
    const { rightOpen, rightTab } = useAppStore.getState();
    if (!rightOpen || rightTab !== "chu") previousInspector.current = { rightOpen, rightTab };
    useAppStore.setState({ rightTab: "chu", rightOpen: true });
  };
  const restoreInspector = useCallback(() => {
    const previous = previousInspector.current;
    previousInspector.current = null;
    const { rightOpen, rightTab } = useAppStore.getState();
    if (previous && rightTab === "chu" && rightOpen) useAppStore.setState(previous);
  }, []);
  const editPoint = useRef<{ x: number; y: number } | null>(null);
  /** Khối chữ đang chọn khi dùng công cụ Di chuyển — hiện tay cầm góc/cạnh. */
  const selectedBlock = useAppStore((s) => s.selectedTextBlock);
  const setSelectedBlock = useAppStore((s) => s.setSelectedTextBlock);
  const blockXform = useRef<{
    id: string;
    pointerId: number;
    kind: "rotate" | "resize";
    edge: string;
    cx: number;
    cy: number;
    lastAngle: number;
    rotation: number;
    angle0: number;
    x0: number;
    y0: number;
    bx: number;
    by: number;
    bw: number;
    bh: number;
    fontSize?: number;
    moved: boolean;
  } | null>(null);
  /** Kéo 3 nút uốn cong chữ (trái / giữa / phải) dưới khung chữ đang chọn. */
  const curveDrag = useRef<{
    id: string;
    index: 0 | 1 | 2;
    start: Pt;
    angle: number;
    curve0: [number, number, number];
    size: number;
  } | null>(null);
  /** Khối chữ của trang đang được pipeline xử lý — cho HUD quét vùng chữ. */
  const [jobBlocks, setJobBlocks] = useState<BlockRow[]>([]);
  const jobBlocksPageRef = useRef<string | null>(null);

  /* --------------------------- vẽ hình lên trang --------------------------- */
  const shapeRef = useRef<ShapeDrag | null>(null);
  /** Ảnh đã giải mã của lệnh dán, để xem trước ngay khi kéo. */
  const stampImgRef = useRef<HTMLImageElement | null>(null);
  const [stampReady, setStampReady] = useState(false);
  const [stampRatio, setStampRatio] = useState(1);

  /** Đang vẽ hình (kéo một đường trên trang). */
  const shaping =
    tool === "line" || tool === "bubble" || tool === "sfx" || tool === "gradient" || tool === "image";
  /** Ảnh dán đã giải mã xong — chỉ khi đó mới cho kéo đặt. */
  const stamping = tool === "image" && stampReady;

  const page = pages[currentPage - 1];
  const renderedPath = showRendered ? lastRender?.path : undefined;
  const viewing = showOriginal || Boolean(renderedPath);
  const ratio = page && page.width && page.height ? page.width / page.height : 2 / 3;

  const redraw = useCallback(() => {
    const c = maskRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const k = kRef.current;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const st = useAppStore.getState();
    const pg = st.pages[st.currentPage - 1];
    if (!pg || !pg.width || !c.width) return;
    // CSS px của khung trang → px ảnh
    const s = c.width / k / pg.width;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const previewStrokes = strokesRef.current;
    if (previewStrokes.length) {
      for (const stroke of previewStrokes) {
        const erase = stroke.mode === "erase";
        const r = Math.max(0.75, stroke.radius * s);
        ctx.strokeStyle = erase ? "rgba(236,72,153,0.53)" : "rgba(91,147,240,0.28)";
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = r * 2;
        const pts = stroke.points;
        if (pts.length === 1) {
          ctx.beginPath();
          ctx.arc(pts[0][0] * s, pts[0][1] * s, r, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
        ctx.stroke();
        // Viền ngoài cùng để nét cọ có "hình" thay vì một mảng màu đặc.
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = erase ? "rgba(190,24,93,0.9)" : "rgba(91,147,240,0.75)";
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
        ctx.stroke();
      }
    }

    // LaMa đang vá: một viền nét đứt chạy chậm đánh dấu vùng đang xử lý.
    // Không dùng shadowBlur (đắt nhất trong mọi phép vẽ canvas) và không vẽ
    // hạt lấp lánh từng điểm — trước đây chính hai thứ đó làm khung hình giật
    // trong lúc model đang ăn CPU.
    if (st.busyErase) {
      const t = performance.now() / 1000;
      // Nhấp nháy chậm, đều — đủ để biết AI đang làm nhưng không giật khung.
      const pulse = 0.56 + 0.22 * Math.sin(t * 2.2);
      ctx.strokeStyle = `rgba(141,180,245,${pulse.toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.setLineDash([4, 6]);
      ctx.lineDashOffset = -t * 6;
      if (previewStrokes.length) {
        for (const stroke of previewStrokes) {
          const pts = stroke.points;
          if (!pts.length) continue;
          ctx.beginPath();
          ctx.moveTo(pts[0][0] * s, pts[0][1] * s);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] * s, pts[i][1] * s);
          ctx.stroke();
        }
      } else {
        for (const b of st.blocks) {
          ctx.strokeRect(
            b.x * s,
            b.y * s,
            b.w * s,
            b.h * s,
          );
        }
      }
      ctx.setLineDash([]);
      ctx.lineDashOffset = 0;
      // Một chấm sáng nhỏ ở đầu nét vừa vẽ — "đang xử lý" mà không lấp lánh dày.
      ctx.fillStyle = `rgba(141,180,245,${(pulse * 0.9).toFixed(3)})`;
      for (const stroke of previewStrokes) {
        const pts = stroke.points;
        const last = pts[pts.length - 1];
        if (!last) continue;
        ctx.beginPath();
        ctx.arc(last[0] * s, last[1] * s, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Vùng chọn: nét đứt vàng + lớp phủ mờ để nhìn rõ đang khoanh chỗ nào.
    const dash = (on: boolean) => ctx.setLineDash(on ? [5, 4] : []);
    const fillSelection = () => {
      ctx.fillStyle = "rgba(91,147,240,0.10)";
      ctx.fill();
    };
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "rgba(91,147,240,0.95)";

    const drag = dragRef.current;
    if (drag) {
      const x0 = Math.min(drag.a[0], drag.b[0]) * s;
      const y0 = Math.min(drag.a[1], drag.b[1]) * s;
      const w = Math.abs(drag.b[0] - drag.a[0]) * s;
      const h = Math.abs(drag.b[1] - drag.a[1]) * s;
      ctx.beginPath();
      if (st.selectionMode === "ellipse") {
        ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(x0, y0, w, h);
      }
      fillSelection();
      dash(true);
      ctx.stroke();
      dash(false);
    }

    const sel = st.selection;
    if (sel && sel.kind !== "smart") {
      ctx.beginPath();
      if (sel.kind === "polygon") {
        const p = sel.points;
        if (p.length > 2) {
          ctx.moveTo(p[0][0] * s, p[0][1] * s);
          for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0] * s, p[i][1] * s);
          ctx.closePath();
        } else if (p.length === 2) {
          ctx.moveTo(p[0][0] * s, p[0][1] * s);
          ctx.lineTo(p[1][0] * s, p[1][1] * s);
        }
      } else {
        const a = sel.points[0];
        const b = sel.points[1];
        const x0 = Math.min(a[0], b[0]) * s;
        const y0 = Math.min(a[1], b[1]) * s;
        const w = Math.abs(b[0] - a[0]) * s;
        const h = Math.abs(b[1] - a[1]) * s;
        if (sel.kind === "ellipse") {
          ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        } else {
          ctx.rect(x0, y0, w, h);
        }
      }
      // Chỉ phủ khi đã khép kín (2 điểm thì mới là đường kẻ).
      const closed = sel.kind !== "polygon" || sel.points.length > 2;
      if (closed) fillSelection();
      dash(true);
      ctx.stroke();
      dash(false);
    }

    // Chỉ nối các cạnh đã đặt trong lúc đa giác còn mở.
    const poly = polyRef.current;
    if (poly.length) {
      dash(true);
      ctx.beginPath();
      ctx.moveTo(poly[0][0] * s, poly[0][1] * s);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0] * s, poly[i][1] * s);
      ctx.stroke();
      dash(false);
      // Chấm tròn ở đỉnh đầu — bấm lại đây để đóng vùng
      ctx.fillStyle = "rgba(91,147,240,0.95)";
      ctx.beginPath();
      ctx.arc(poly[0][0] * s, poly[0][1] * s, 4, 0, Math.PI * 2);
      ctx.fill();
      // Các đỉnh đã bấm: chấm nhỏ để thấy tiến trình tạo hình.
      ctx.fillStyle = "rgba(91,147,240,0.55)";
      for (let i = 1; i < poly.length; i++) {
        ctx.beginPath();
        ctx.arc(poly[i][0] * s, poly[i][1] * s, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Xem trước công cụ vẽ hình
    const sd = shapeRef.current;
    if (sd) {
      const st2 = useAppStore.getState();
      const x0 = Math.min(sd.a[0], sd.b[0]) * s;
      const y0 = Math.min(sd.a[1], sd.b[1]) * s;
      const w = Math.abs(sd.b[0] - sd.a[0]) * s;
      const h = Math.abs(sd.b[1] - sd.a[1]) * s;
      if (sd.kind === "line") {
        ctx.strokeStyle = st2.brush.color;
        ctx.lineWidth = Math.max(1, st2.brush.size * s);
        ctx.lineCap = "round";
        ctx.beginPath();
        if (st2.lineMode === "curve") {
          // Cùng công thức với lúc commit để preview khớp nét sẽ vẽ.
          const dx = sd.b[0] - sd.a[0];
          const dy = sd.b[1] - sd.a[1];
          const len = Math.hypot(dx, dy) || 1;
          const bow = (st2.curveStrength / 100) * len * 0.7; // quadratic control lệch gấp đôi Catmull
          const cx = ((sd.a[0] + sd.b[0]) / 2 - (dy / len) * bow) * s;
          const cy = ((sd.a[1] + sd.b[1]) / 2 + (dx / len) * bow) * s;
          ctx.moveTo(sd.a[0] * s, sd.a[1] * s);
          ctx.quadraticCurveTo(cx, cy, sd.b[0] * s, sd.b[1] * s);
        } else {
          ctx.moveTo(sd.a[0] * s, sd.a[1] * s);
          ctx.lineTo(sd.b[0] * s, sd.b[1] * s);
        }
        ctx.stroke();
      } else if (sd.kind === "image" && stampImgRef.current) {
        ctx.globalAlpha = Math.max(0.25, st2.brush.opacity / 100);
        ctx.drawImage(stampImgRef.current, x0, y0, w, h);
        ctx.globalAlpha = 1;
        dash(true);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "rgba(91,147,240,0.95)";
        ctx.strokeRect(x0, y0, w, h);
        dash(false);
      } else {
        // Bong bóng / SFX / chuyển sắc: viền đứt cho thấy vùng sắp vẽ.
        dash(true);
        ctx.lineWidth = 1.4;
        ctx.strokeStyle =
          sd.kind === "bubble"
            ? "rgba(255,255,255,0.95)"
            : sd.kind === "sfx"
              ? "rgba(141,180,245,0.95)"
              : "rgba(91,147,240,0.95)";
        ctx.beginPath();
        if (sd.kind === "bubble") {
          ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        } else {
          ctx.rect(x0, y0, w, h);
        }
        ctx.stroke();
        dash(false);
      }
    }
  }, []);

  const scheduleRedraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      redraw();
    });
  }, [redraw]);

  /** Cấp lại bitmap cho canvas theo kích thước hiển thị thật. */
  const syncCanvas = useCallback(() => {
    const el = pageRef.current;
    const c = maskRef.current;
    if (!el || !c) return;
    const w = el.clientWidth;
    const h = el.clientHeight;
    if (!w || !h) return;
    const z = useAppStore.getState().zoom / 100;
    const k = Math.min(2, Math.max(1, (window.devicePixelRatio || 1) * z));
    kRef.current = k;
    const bw = Math.round(w * k);
    const bh = Math.round(h * k);
    if (c.width !== bw || c.height !== bh) {
      c.width = bw;
      c.height = bh;
    }
    redraw();
  }, [redraw]);

  /* --------------------------- vòng vá nền ----------------------------- */
  const pump = useCallback(async (): Promise<void> => {
    if (runningRef.current) return;
    if (!queueRef.current.length) return;
    runningRef.current = true;
    try {
      while (queueRef.current.length) {
        const stroke = queueRef.current[0];
        const { pageId } = stroke;
        const mask = [{ points: stroke.points, radius: stroke.radius }];
        const res = stroke.mode === "erase"
          ? await useAppStore.getState().erasePage({ pageId, strokes: mask, useBlocks: false, silent: true })
          : await api
          .pagePaint({
            pageId,
            strokes: mask,
            color: stroke.color ?? "#ffffff",
            hardness: stroke.hardness,
            opacity: stroke.opacity,
            cloneOffset: stroke.cloneOffset,
            base: "auto",
          })
          .then((result) => {
            useAppStore.getState().applyImageEdit(pageId, result);
            return result;
          })
          .catch((error) => {
            useAppStore.getState().toast(String(error), "error");
            return null;
          });
        queueRef.current.shift();
        useAppStore.getState().setEraseQueue(queueRef.current.length);
        if (!res) {
          strokesRef.current = strokesRef.current.filter((s) => s.id !== stroke.id);
          scheduleRedraw();
          continue;
        }
        if (useAppStore.getState().activePageId === pageId) pendingClearRef.current.add(stroke.id);
      }
    } finally {
      runningRef.current = false;
      if (queueRef.current.length) void pump();
    }
  }, [scheduleRedraw]);

  /* ----------------------------- tương tác ----------------------------- */
  const painting = tool === "brush" || tool === "erase" || tool === "clone";
  const canPaint = painting && (tool !== "erase" || !!inpaint?.ready);
  const canSelect = tool === "select" || tool === "wand";

  /** Ghép lệnh vẽ từ vùng vừa kéo và ghi lên trang (một bước hoàn tác). */
  const commitShape = (sd: ShapeDrag) => {
    const st = useAppStore.getState();
    const a = sd.a;
    const b = sd.b;
    const bw = Math.abs(b[0] - a[0]);
    const bh = Math.abs(b[1] - a[1]);

    if (sd.kind === "line") {
      if (Math.hypot(bw, bh) < 2) return;
      let points: [number, number][] = [a, b];
      if (st.lineMode === "curve") {
        // Catmull cần ít nhất 3 điểm mới cong được. Chèn điểm giữa lệch vuông góc
        // theo độ cong người dùng chọn — 0% là thẳng, 100% là võng tối đa.
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy) || 1;
        const bow = (st.curveStrength / 100) * len * 0.35;
        const mid: [number, number] = [
          (a[0] + b[0]) / 2 - (dy / len) * bow,
          (a[1] + b[1]) / 2 + (dx / len) * bow,
        ];
        points = [a, mid, b];
      }
      const op = {
        kind: "line" as const,
        points,
        color: st.brush.color,
        width: st.brush.size,
        alpha: Math.max(0.05, st.brush.opacity / 100),
        smooth: st.lineMode === "curve",
      };
      void st.drawPage([op]);
      return;
    }

    // Bong bóng: một cú bấm cũng đủ (hộp cỡ chuẩn đã dựng sẵn quanh điểm bấm).
    if (bw < 4 || bh < 4) return;
    const box: [number, number][] = [
      [Math.min(a[0], b[0]), Math.min(a[1], b[1])],
      [Math.max(a[0], b[0]), Math.max(a[1], b[1])],
    ];

    if (sd.kind === "bubble") {
      void st.drawPage([
        {
          kind: "ellipse",
          points: box,
          fill: st.bubble.fill,
          color: st.bubble.stroke,
          width: st.bubble.width,
        },
      ]);
    } else if (sd.kind === "sfx") {
      // Tia nổ: 12 đỉnh xen kẽ trong/ngoài quanh tâm hộp bao.
      const cx = (box[0][0] + box[1][0]) / 2;
      const cy = (box[0][1] + box[1][1]) / 2;
      const rx = (box[1][0] - box[0][0]) / 2;
      const ry = (box[1][1] - box[0][1]) / 2;
      const pts: [number, number][] = [];
      for (let i = 0; i < 24; i++) {
        const t = (i / 24) * Math.PI * 2 - Math.PI / 2;
        const f = i % 2 === 0 ? 1 : 0.62;
        pts.push([cx + Math.cos(t) * rx * f, cy + Math.sin(t) * ry * f]);
      }
      void st.drawPage([
        {
          kind: "line",
          points: [...pts, pts[0]],
          color: st.bubble.stroke,
          width: Math.max(2, st.bubble.width * 1.6),
        },
      ]);
    } else if (sd.kind === "gradient") {
      void st.drawPage([
        {
          kind: "gradient",
          points: box,
          color: st.gradient.from,
          color2: st.gradient.to,
          // Góc = 0 nghĩa là chuyển sắc dọc.
          width: 0,
          alpha: Math.max(0.05, st.gradient.alpha / 100),
        },
      ]);
    } else if (sd.kind === "image") {
      if (!st.stampPath) {
        st.toast("Chưa chọn ảnh để chèn", "error");
        return;
      }
      void st.drawPage([
        { kind: "image", points: box, src: st.stampPath, alpha: Math.max(0.05, st.brush.opacity / 100) },
      ]);
    }
  };

  /**
   * Cache rect trong lúc kéo: getBoundingClientRect() trên từng pointermove
   * (nhân với coalesced events) bắt browser tính layout lại — chính là cơn giật
   * khi tô cọ trên ảnh lớn. Rect được lấy lúc pointerdown, huỷ lúc pointerup.
   */
  const rectRef = useRef<{ el: HTMLDivElement; rect: DOMRect } | null>(null);
  const toPage = (el: HTMLDivElement, clientX: number, clientY: number): Pt => {
    const cached = rectRef.current;
    const rect = cached && cached.el === el ? cached.rect : el.getBoundingClientRect();
    return [
      ((clientX - rect.left) / Math.max(1, rect.width)) * page.width,
      ((clientY - rect.top) / Math.max(1, rect.height)) * page.height,
    ];
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !page || translating) return;
    if (document.activeElement instanceof HTMLElement && e.currentTarget.contains(document.activeElement)) {
      if (document.activeElement.isContentEditable) document.activeElement.blur();
    }
    if (viewing) {
      setShowOriginal(false);
      setShowRendered(false);
      useAppStore.getState().toast("Đã về Sửa trang. Bấm hoặc kéo lại để áp dụng công cụ.", "info");
      return;
    }
    const el = e.currentTarget;
    rectRef.current = { el, rect: el.getBoundingClientRect() };
    // Bấm ra ngoài khối chữ là bỏ chọn — khung + tay cầm biến mất ngay, giống
    // cách MavikStudio cũ bỏ chọn khi click ra ngoài text.
    if (tool === "move" || tool === "text") setSelectedBlock(null);

    /* Hút màu: đọc đúng pixel trên trang. */
    if (tool === "eyedropper") {
      const p = toPage(el, e.clientX, e.clientY);
      const st = useAppStore.getState();
      const pageId = st.activePageId;
      if (!pageId) return;
      void api
        .pagePick(pageId, p[0], p[1])
        .then((hex) => {
          st.patchTextStyle({ color: hex });
          st.patchBrush({ color: hex });
          st.toast(`Đã lấy màu ${hex}`, "ok");
        })
        .catch((err) => st.toast(String(err), "error"));
      return;
    }

    if (tool === "text") {
      if (blocksLoading) return;
      e.preventDefault();
      const p = toPage(el, e.clientX, e.clientY);
      el.setPointerCapture(e.pointerId);
      dragRef.current = { a: p, b: p };
      scheduleRedraw();
      return;
    }

    if (canPaint) {
      const point = toPage(el, e.clientX, e.clientY);
      if (tool === "clone" && (e.altKey || !cloneSource)) {
        setCloneSource(point);
        return;
      }
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const brushMode = tool !== "erase";
      const stroke: PaintStroke = {
        id: ++strokeSeq,
        pageId: page.id,
        points: [point],
        radius: (brushMode ? brush.size : lamaSize) / 2,
        mode: brushMode ? "brush" : "erase",
        color: brush.color,
        hardness: brush.hardness,
        opacity: brush.opacity,
        cloneOffset: tool === "clone" && cloneSource
          ? [Math.round(cloneSource[0] - point[0]), Math.round(cloneSource[1] - point[1])]
          : undefined,
      };
      drawingRef.current = stroke;
      strokesRef.current = [...strokesRef.current, stroke];
      scheduleRedraw();
      return;
    }

    /* Vẽ hình: kéo một đường để xác định hộp bao (đường / bong bóng / SFX / chuyển sắc / ảnh). */
    if (shaping) {
      e.preventDefault();
      const p = toPage(el, e.clientX, e.clientY);
      if (tool === "image" && !stampPath) {
        void pickStamp();
        return;
      }
      el.setPointerCapture(e.pointerId);
      if (tool === "bubble") {
        // Bấm một phát là có bong bóng cỡ chuẩn; kéo ra để tự đặt cỡ.
        shapeRef.current = {
          kind: "bubble",
          a: [p[0] - BUBBLE_BOX.w / 2, p[1] - BUBBLE_BOX.h / 2],
          b: [p[0] + BUBBLE_BOX.w / 2, p[1] + BUBBLE_BOX.h / 2],
        };
      } else {
        shapeRef.current = { kind: tool, a: p, b: p };
      }
      scheduleRedraw();
      return;
    }

    if (!canSelect) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    const p = toPage(el, e.clientX, e.clientY);
    const st = useAppStore.getState();

    if (tool === "wand" || st.selectionMode === "smart") {
      void st.scanSmart(p[0], p[1]);
      return;
    }
    if (st.selectionMode === "polygon") {
      const poly = polyRef.current;
      if (poly.length >= 3) {
        // Bấm lại gần đỉnh đầu = đóng vùng.
        const rect = el.getBoundingClientRect();
        const tol = (14 / Math.max(1, rect.width)) * page.width;
        const dx = p[0] - poly[0][0];
        const dy = p[1] - poly[0][1];
        if (Math.hypot(dx, dy) <= tol) {
          st.setSelection({ kind: "polygon", points: [...poly] });
          polyRef.current = [];
          scheduleRedraw();
          return;
        }
      }
      if (!poly.length) st.setSelection(null);
      poly.push(p);
      scheduleRedraw();
      return;
    }

    el.setPointerCapture(e.pointerId);
    dragRef.current = { a: p, b: p };
    scheduleRedraw();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const stroke = drawingRef.current;
    if (stroke) {
      const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const events = coalesced.length ? coalesced : [e.nativeEvent];
      let last = stroke.points[stroke.points.length - 1];
      for (const ev of events) {
        const p = toPage(el, ev.clientX, ev.clientY);
        const dx = p[0] - last[0];
        const dy = p[1] - last[1];
        if (dx * dx + dy * dy < 4) continue;
        stroke.points.push(p);
        last = p;
      }
      scheduleRedraw();
      return;
    }

    const drag = dragRef.current;
    if (drag) {
      drag.b = toPage(el, e.clientX, e.clientY);
      scheduleRedraw();
      return;
    }

    const sd = shapeRef.current;
    if (sd) {
      const p = toPage(el, e.clientX, e.clientY);
      if (sd.kind === "bubble") {
        // Bong bóng kéo: giữ điểm bấm làm tâm.
        const cx = (sd.a[0] + sd.b[0]) / 2;
        const cy = (sd.a[1] + sd.b[1]) / 2;
        const w = Math.max(BUBBLE_BOX.w, Math.abs(p[0] - cx) * 2);
        const h = Math.max(BUBBLE_BOX.h, Math.abs(p[1] - cy) * 2);
        sd.a = [cx - w / 2, cy - h / 2];
        sd.b = [cx + w / 2, cy + h / 2];
      } else {
        sd.b = p;
      }
      scheduleRedraw();
    }
  };

  const endStroke = (e: React.PointerEvent<HTMLDivElement>) => {
    rectRef.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const stroke = drawingRef.current;
    if (stroke) {
      const end = toPage(e.currentTarget, e.clientX, e.clientY);
      const last = stroke.points[stroke.points.length - 1];
      if (end[0] !== last[0] || end[1] !== last[1]) stroke.points.push(end);
      drawingRef.current = null;
      queueRef.current.push(stroke);
      useAppStore.getState().setEraseQueue(queueRef.current.length);
      void pump();
      return;
    }

    const sd = shapeRef.current;
    if (sd) {
      shapeRef.current = null;
      scheduleRedraw();
      commitShape(sd);
      return;
    }

    const drag = dragRef.current;
    if (drag) {
      dragRef.current = null;
      const w = Math.abs(drag.b[0] - drag.a[0]);
      const h = Math.abs(drag.b[1] - drag.a[1]);
      const st = useAppStore.getState();
      if (tool === "text") {
        const rect = pageRef.current?.getBoundingClientRect();
        if (rect && w * rect.width / page.width >= 8 && h * rect.height / page.height >= 8) {
          st.addBlock({
            x: Math.min(drag.a[0], drag.b[0]), y: Math.min(drag.a[1], drag.b[1]), w, h,
            sourceText: "", targetText: "", font: st.textStyle.font,
            style: serializeTextStyle(st.textStyle), angle: 0, kind: "text",
          });
          const added = useAppStore.getState().blocks.at(-1);
          if (added) {
            useAppStore.setState({ selectedTextBlock: added.id });
            openTextInspector();
            editPoint.current = null;
            setEditing(added.id);
          }
        } else {
          setSelectedBlock(null);
          setEditing(null);
        }
      } else if (w > 3 && h > 3) {
        st.setSelection({
          kind: st.selectionMode === "ellipse" ? "ellipse" : "rect",
          points: [drag.a, drag.b],
        });
      }
      scheduleRedraw();
    }
  };

  /** Mở hộp chọn ảnh để dán lên trang. */
  const pickStamp = async () => {
    const st = useAppStore.getState();
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({
        multiple: false,
        filters: [{ name: "Ảnh", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
      });
      if (typeof picked === "string") st.setStampPath(picked);
    } catch (err) {
      st.toast(String(err), "error");
    }
  };

  /* Nạp ảnh dán khi đổi tệp hoặc khi chuyển sang công cụ chèn ảnh. */
  useEffect(() => {
    if (tool !== "image" || !stampPath) return;
    let alive = true;
    setStampReady(false);
    const img = new Image();
    img.onload = () => {
      if (!alive) return;
      stampImgRef.current = img;
      setStampRatio(img.naturalHeight / Math.max(1, img.naturalWidth));
      setStampReady(true);
    };
    img.onerror = () => {
      if (alive) useAppStore.getState().toast("Không đọc được ảnh để chèn", "error");
    };
    img.src = `${assetUrl(stampPath)}`;
    return () => {
      alive = false;
    };
  }, [stampPath, tool]);

  /* Chuyển sang công cụ khác: bỏ bản xem trước hình dở. */
  useEffect(() => {
    if (shaping) return;
    if (shapeRef.current) {
      shapeRef.current = null;
      scheduleRedraw();
    }
  }, [shaping, scheduleRedraw]);

  /* ------------------------------ layout ------------------------------- */
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setBox({ w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Ctrl + lăn chuột: zoom theo vị trí con trỏ (giữ đúng điểm đang nhìn). */
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return; // không chặn cuộn bình thường
      e.preventDefault();
      const st = useAppStore.getState();
      const old = st.zoom;
      // Dùng deltaMode để trackpad và chuột có cùng tốc độ.
      const delta = e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? el.clientHeight : 1);
      const next = Math.min(1600, Math.max(10, old * Math.exp(-delta / 450)));
      const z = Math.round(next);
      if (z === old) return;
      // Điểm ảnh dưới con trỏ trước zoom.
      const before = pageRef.current?.getBoundingClientRect();
      const ax = before ? (e.clientX - before.left) / before.width : 0.5;
      const ay = before ? (e.clientY - before.top) / before.height : 0.5;
      st.setZoom(z);
      // Đặt lại scroll sau khi React cập nhật kích thước khung trang.
      requestAnimationFrame(() => {
        const after = pageRef.current?.getBoundingClientRect();
        if (!after) return;
        el.scrollLeft += after.left + ax * after.width - e.clientX;
        el.scrollTop += after.top + ay * after.height - e.clientY;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /* Ctrl/Cmd + kéo hoặc giữa chuột: đẩy khung nhìn thay vì vẽ. */
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") setCtrlHeld(true);
      if (pageRef.current && !e.defaultPrevented && matches(e, useAppStore.getState().shortcuts["view.pan"]) &&
        !(e.target instanceof Element && e.target.closest("input, textarea, button, select, [contenteditable]"))) {
        e.preventDefault();
        panKey.current = e.code;
        setSpaceHeld(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Meta") setCtrlHeld(false);
      if (e.code === panKey.current) {
        panKey.current = null;
        setSpaceHeld(false);
      }
    };
    const blur = () => { panKey.current = null; setCtrlHeld(false); setSpaceHeld(false); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  /* Tự vừa khung khi fitZoom. */
  useEffect(() => {
    if (!fitZoom || !box.w || !box.h) return;
    const availH = Math.max(1, box.h - PAGE_GUTTER * 2);
    const availW = Math.max(1, box.w - PAGE_GUTTER * 2);
    const byH = (availH / BASE_H) * 100;
    const byW = (availW / ratio / BASE_H) * 100;
    setZoomFit(Math.min(byH, byW));
  }, [fitZoom, box.w, box.h, ratio, setZoomFit]);

  /* Canvas khớp kích thước hiển thị (đổi zoom / đổi khung). */
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncCanvas());
    ro.observe(el);
    syncCanvas();
    return () => ro.disconnect();
  }, [syncCanvas, page?.id]);

  useEffect(() => {
    syncCanvas();
  }, [zoom, syncCanvas]);

  useEffect(() => {
    if (tool !== "move") {
      setShowOriginal(false);
      setShowRendered(false);
    }
    polyRef.current = [];
    scheduleRedraw();
  }, [tool, selectionMode, scheduleRedraw]);

  /* Đổi trang: bỏ nét còn treo + vùng chọn của trang cũ. */
  useEffect(() => {
    setShowOriginal(false);
    setShowRendered(false);
    setCloneSource(null);
    setSelectedBlock(null);
    setEditing(null);
    restoreInspector();
    strokesRef.current = [];
    drawingRef.current = null;
    dragRef.current = null;
    polyRef.current = [];
    pendingClearRef.current.clear();
    useAppStore.getState().setSelection(null);
    redraw();
  }, [page?.id, redraw, restoreInspector, setSelectedBlock]);

  useEffect(() => () => restoreInspector(), [restoreInspector]);

  useEffect(() => {
    if (!selectedBlock) return;
    const deselect = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element) ||
          e.target.closest("[data-text-block], [data-block-handle], [data-text-inspector]")) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) {
        document.activeElement.blur();
      }
      setEditing(null);
      setSelectedBlock(null);
      restoreInspector();
    };
    document.addEventListener("pointerdown", deselect, true);
    return () => document.removeEventListener("pointerdown", deselect, true);
  }, [selectedBlock, setSelectedBlock, restoreInspector]);

  /* Pipeline dịch: lấy khối chữ thật của trang đang xử lý để HUD khoanh vùng. */
  useEffect(() => {
    if (!jobId || !jobPageId || !pages.some((item) => item.id === jobPageId)) {
      jobBlocksPageRef.current = null;
      setJobBlocks([]);
      return;
    }
    if (jobBlocksPageRef.current !== jobPageId) {
      jobBlocksPageRef.current = jobPageId;
      setJobBlocks([]);
    }
    let alive = true;
    api.listBlocks(jobPageId)
      .then((list) => {
        if (alive) setJobBlocks(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [jobId, jobPageId, stage, pages]);

  /* Bám theo trang đang được xử lý để người dùng thấy khung quét ngay trên trang. */
  useEffect(() => {
    if (!jobId || !jobPageId) return;
    const index = pages.findIndex((item) => item.id === jobPageId);
    if (index !== -1) useAppStore.getState().setPage(index + 1);
  }, [jobId, jobPageId, pages]);

  /* Esc: bỏ vùng đang chọn / huỷ đa giác dở. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const st = useAppStore.getState();
      const editable = target?.closest("input, textarea, select, button, [contenteditable]");
      if (matches(e, st.shortcuts["edit.scan"]) && !editable && pageRef.current && pointerOnPage.current && !st.jobId) {
        e.preventDefault();
        const point = pointerOnPage.current;
        const [x, y] = toPage(pageRef.current, point.x, point.y);
        st.setTool("wand");
        void st.scanSmart(x, y);
        return;
      }
      if (matches(e, st.shortcuts["sel.closePolygon"]) && polyRef.current.length >= 3 &&
          !editable) {
        e.preventDefault();
        useAppStore.getState().setSelection({ kind: "polygon", points: polyRef.current });
        polyRef.current = [];
        scheduleRedraw();
        return;
      }
      if (matches(e, st.shortcuts["edit.deleteText"]) && st.selectedTextBlock && !st.selection && !st.jobId &&
        !target?.closest("input, textarea, [contenteditable]")) {
        st.removeBlock(st.selectedTextBlock);
        st.setSelectedTextBlock(null);
        restoreInspector();
        void st.saveBlocks({ silent: true });
        e.preventDefault();
        return;
      }
      // Ctrl+Z khi đang bấm đa giác: lùi từng đỉnh, không đụng vào lịch sử ảnh.
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === "z" &&
        polyRef.current.length > 0
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        polyRef.current.pop();
        scheduleRedraw();
        return;
      }
      if (!matches(e, st.shortcuts["sel.clear"])) return;
      if (st.selectedTextBlock && !target?.closest("input, textarea, [contenteditable]")) {
        st.setSelectedTextBlock(null);
        setEditing(null);
        restoreInspector();
      }
      const had = polyRef.current.length > 0 || useAppStore.getState().selection;
      polyRef.current = [];
      dragRef.current = null;
      if (had) {
        useAppStore.getState().setSelection(null);
        scheduleRedraw();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scheduleRedraw, restoreInspector, page?.id, page?.width, page?.height]);


  /* Nhấp nháy chậm ~4.5 khung/giây: đủ mượt cho một đường viền, không tranh CPU với LaMa. */
  useEffect(() => {
    if (!busyErase) return;
    const timer = window.setInterval(scheduleRedraw, 220);
    return () => window.clearInterval(timer);
  }, [busyErase, scheduleRedraw]);

  /* Chọn cọ xoá: nạp sẵn model sau một nhịp — nạp ngay lúc bấm nút làm app khựng
     vì ONNX 197 MB chiếm CPU/dĩa đúng lúc người dùng còn đang thao tác. */
  useEffect(() => {
    if (tool !== "erase" || !inpaint?.ready || inpaint.loaded) return;
    const timer = window.setTimeout(() => {
      void useAppStore.getState().warmInpaint();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [tool, inpaint?.ready, inpaint?.loaded]);

  if (!page) {
    return (
      <div
        ref={boxRef}
        className="relative flex min-w-0 flex-1 items-center justify-center bg-ink-950"
      >

        <button
          onClick={() => openImport("files")}
          className="group relative flex flex-col items-center gap-3 rounded-xl border border-dashed border-line px-10 py-9 transition hover:border-accent-500/50 hover:bg-white/[0.02]"
        >
          <span className="grid size-12 place-items-center rounded-xl bg-ink-800 text-accent-400 ring-1 ring-inset ring-line transition group-hover:ring-accent-500/50">
            <ImagePlus className="size-5" />
          </span>
          <span className="text-lead font-medium text-txt-soft">
            Chưa có trang nào — nhập truyện để bắt đầu
          </span>
          <span className="text-body-sm text-txt-dim">PNG · JPG · WEBP · CBZ · ZIP</span>
        </button>
      </div>
    );
  }

  const isText = tool === "text" || tool === "bubble";
  const selecting = canSelect;
  const frameW = BASE_H * ratio;
  const shownW = (frameW * zoom) / 100;
  const shownH = (BASE_H * zoom) / 100;
  const smartSel: Selection | null = selecting && !viewing && selection?.kind === "smart" ? selection : null;
  const visibleBlocks = jobPageId === page.id && jobBlocks.length > 0 &&
    (stage === "render" || stage === "post") ? jobBlocks : blocks;

  const startBlockHandle = (
    e: React.PointerEvent<HTMLButtonElement>,
    b: BlockRow,
    edge: string,
    fontSize?: number,
  ) => {
    e.stopPropagation();
    const el = pageRef.current;
    if (e.button !== 0 || !el) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPage(el, e.clientX, e.clientY);
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    blockXform.current = {
      id: b.id,
      pointerId: e.pointerId,
      kind: edge === "rotate" || (e.shiftKey && (e.ctrlKey || e.metaKey)) ? "rotate" : "resize",
      edge,
      cx,
      cy,
      lastAngle: Math.atan2(p[1] - cy, p[0] - cx),
      rotation: b.angle ?? 0,
      angle0: b.angle ?? 0,
      x0: p[0],
      y0: p[1],
      bx: b.x,
      by: b.y,
      bw: b.w,
      bh: b.h,
      fontSize,
      moved: false,
    };
  };

  const moveBlockHandle = (e: React.PointerEvent<HTMLButtonElement>, b: BlockRow) => {
    const d = blockXform.current;
    if (!d || d.id !== b.id || d.pointerId !== e.pointerId || !pageRef.current) return;
    e.stopPropagation();
    const p = toPage(pageRef.current, e.clientX, e.clientY);
    const pageDx = p[0] - d.x0;
    const pageDy = p[1] - d.y0;
    if (!d.moved && Math.hypot(pageDx, pageDy) * shownH / page.height < 2) return;
    if (d.kind === "rotate") {
      if (Math.hypot(p[0] - d.cx, p[1] - d.cy) * shownH / page.height < 5) return;
      const a = Math.atan2(p[1] - d.cy, p[0] - d.cx);
      const delta = a - d.lastAngle;
      d.rotation += Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI;
      d.lastAngle = a;
      const deg = e.altKey ? Math.round(d.rotation / 15) * 15 : d.rotation;
      useAppStore.getState().patchBlock(b.id, { angle: deg });
    } else {
      const radians = d.angle0 * Math.PI / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const horizontal = d.edge.includes("e") ? 1 : d.edge.includes("w") ? -1 : 0;
      const vertical = d.edge.includes("s") ? 1 : d.edge.includes("n") ? -1 : 0;
      const dx = cos * pageDx + sin * pageDy;
      const dy = -sin * pageDx + cos * pageDy;
      const maxW = d.angle0 ? page.width : horizontal < 0 ? d.bx + d.bw : page.width - d.bx;
      const maxH = d.angle0 ? page.height : vertical < 0 ? d.by + d.bh : page.height - d.by;
      const w = horizontal ? Math.max(4, Math.min(maxW, d.bw + horizontal * dx)) : d.bw;
      const h = vertical ? Math.max(4, Math.min(maxH, d.bh + vertical * dy)) : d.bh;
      const shiftX = horizontal * (w - d.bw) / 2;
      const shiftY = vertical * (h - d.bh) / 2;
      const x = d.cx + cos * shiftX - sin * shiftY - w / 2;
      const y = d.cy + sin * shiftX + cos * shiftY - h / 2;
      useAppStore.getState().patchBlock(b.id, {
        x: Math.max(0, Math.min(page.width - w, x)),
        y: Math.max(0, Math.min(page.height - h, y)),
        w,
        h,
      });
      if (d.fontSize !== undefined && (d.edge.length === 2 || e.shiftKey)) {
        const ratio = Math.hypot(w, h) / Math.max(1, Math.hypot(d.bw, d.bh));
        const size = Math.min(320, Math.max(8, Math.round(d.fontSize * ratio)));
        const state = useAppStore.getState();
        if (state.textStyle.size !== size || state.textStyle.autoSize) state.patchTextStyle({ size, autoSize: false });
      }
    }
    d.moved = true;
  };

  const endBlockHandle = (e: React.PointerEvent<HTMLButtonElement>, b: BlockRow) => {
    const d = blockXform.current;
    if (!d || d.id !== b.id || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.type === "pointerup") moveBlockHandle(e, b);
    blockXform.current = null;
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (d.moved) void useAppStore.getState().saveBlocks({ silent: true });
  };

  const hasPage = Boolean(page);
  const menuItems: MenuItem[] = [
    {
      label: "Hoàn tác",
      hint: "Ctrl+Z",
      icon: <Undo2 className="size-3" />,
      disabled: !hasPage,
      onSelect: () => void undoErase(),
    },
    {
      label: "Hoàn tác 5 bước",
      hint: "Ctrl+Shift+Z",
      icon: <Redo2 className="size-3" />,
      disabled: !hasPage,
      onSelect: () => void undoSteps(5),
    },
    {
      label: "Trả ảnh gốc",
      icon: <RotateCcw className="size-3" />,
      disabled: !hasPage,
      onSelect: () => void resetErase(),
    },
    { kind: "sep" },
    {
      label: "Nhận diện & xoá chữ",
      icon: <ScanText className="size-3" />,
      disabled: !hasPage || busyErase,
      onSelect: () => void autoOcrAndErase(),
    },
    {
      label: "Chèn bản dịch",
      icon: <Type className="size-3" />,
      disabled: !hasPage || busyRender || blocks.length === 0,
      onSelect: async () => {
        if (await renderPage({ useCleaned: true })) {
          setShowOriginal(false);
          setShowRendered(true);
        }
      },
    },
    {
      label: "Vẽ lại bong bóng",
      icon: <Wand2 className="size-3" />,
      disabled: !hasPage || busyErase || busyRender,
      onSelect: () => void redrawBubbles(),
    },
    { kind: "sep" },
    {
      label: "Xuất PSD trang này…",
      icon: <FileDown className="size-3" />,
      disabled: !hasPage,
      onSelect: () => openToolDialog("psd"),
    },
    {
      label: "Xuất bản chương…",
      icon: <FileDown className="size-3" />,
      onSelect: () => openToolDialog("export"),
    },
  ];

  return (
    <div className="relative flex min-w-0 flex-1">
      {viewing && (
        <button type="button" className="absolute left-3 top-2 z-30 rounded border border-line bg-ink-900 px-2 py-1 text-caption text-txt-soft"
          onClick={() => { setShowOriginal(false); setShowRendered(false); }}>
          Đang xem ảnh · trở lại chỉnh sửa
        </button>
      )}
      {page && (page.cleanPath || lastRender) && (
        <div className="absolute top-2 right-3 z-20 flex gap-0.5 rounded-md border border-line bg-ink-900 p-0.5 text-caption text-txt-soft">
          <button type="button" className={cn("rounded px-2 py-1", !viewing && "bg-accent-500 text-white")}
            aria-pressed={!viewing} onClick={() => { setShowOriginal(false); setShowRendered(false); }}>
            Sửa trang
          </button>
          <button type="button" className={cn("rounded px-2 py-1", showOriginal && "bg-accent-500 text-white")}
            aria-pressed={showOriginal} onClick={() => { setShowOriginal(true); setShowRendered(false); }}>
            Ảnh gốc
          </button>
          {lastRender && (
            <button type="button" className={cn("rounded px-2 py-1", renderedPath && "bg-accent-500 text-white")}
              aria-pressed={Boolean(renderedPath)} onClick={() => { setShowOriginal(false); setShowRendered(true); }}>
              Ảnh dàn chữ
            </button>
          )}
        </div>
      )}
      <div
        ref={boxRef}
        onPointerDownCapture={(e) => {
          const target = e.target as HTMLElement;
          const insideBlock = Boolean(target.closest("[data-text-block]"));
          if (e.button === 0 && target.closest("[data-block-handle]")) return;
          const leftPan = e.button === 0 && (
            spaceHeld || ((e.ctrlKey || e.metaKey) && !e.shiftKey) ||
            (tool === "move" && !insideBlock && !target.closest("button") && Boolean(page))
          );
          if (e.button !== 1 && !leftPan) return;
          if (!insideBlock && document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) {
            document.activeElement.blur();
          }
          e.preventDefault();
          e.stopPropagation();
          const el = e.currentTarget;
          el.setPointerCapture(e.pointerId);
          panRef.current = {
            id: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            left: el.scrollLeft,
            top: el.scrollTop,
          };
          setPanning(true);
        }}
        onPointerMove={(e) => {
          const p = panRef.current;
          if (!p || p.id !== e.pointerId) return;
          e.preventDefault();
          const el = e.currentTarget;
          el.scrollLeft = p.left - (e.clientX - p.x);
          el.scrollTop = p.top - (e.clientY - p.y);
        }}
        onPointerUp={(e) => {
          if (panRef.current?.id !== e.pointerId) return;
          panRef.current = null;
          setPanning(false);
          const el = e.currentTarget;
          if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={(e) => {
          if (panRef.current?.id !== e.pointerId) return;
          panRef.current = null;
          setPanning(false);
        }}
        className={cn(
          "bg-texture relative min-w-0 flex-1 overflow-auto",
          panning && "cursor-grabbing",
          (ctrlHeld || spaceHeld || tool === "move") && !panning && "cursor-grab",
        )}
      >


        <div className="relative flex min-h-full w-max min-w-full overflow-clip" style={{ padding: PAGE_GUTTER }}>
          {/* `m-auto` thay cho justify-center: khi trang lớn hơn khung vẫn cuộn tới được mọi mép. */}
          <div className="relative m-auto shrink-0" style={{ width: shownW, height: shownH }}>
            <div ref={setTextControlsHost} className="pointer-events-none absolute inset-0 z-30" />
            <div
              ref={pageRef}
              tabIndex={-1}
              onPointerDown={onPointerDown}
              onPointerMove={(event) => {
                pointerOnPage.current = { x: event.clientX, y: event.clientY };
                onPointerMove(event);
              }}
              onPointerLeave={() => { pointerOnPage.current = null; }}
              onPointerUp={endStroke}
              onPointerCancel={() => {
                const cancelled = drawingRef.current;
                if (cancelled) strokesRef.current = strokesRef.current.filter((stroke) => stroke.id !== cancelled.id);
                drawingRef.current = null;
                dragRef.current = null;
                shapeRef.current = null;
                scheduleRedraw();
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenuAt({ x: e.clientX, y: e.clientY });
              }}
              className={cn(
                "relative touch-none overflow-hidden rounded-sm bg-white outline-none shadow-[0_30px_70px_-24px_rgba(0,0,0,0.85),0_0_0_1px_rgba(255,255,255,0.08)]",
                !viewing && (painting || shaping || (selecting && tool !== "wand" && selectionMode !== "smart")) && "cursor-crosshair",
                !viewing && (tool === "wand" || (selecting && selectionMode === "smart")) && "cursor-cell",
                !viewing && tool === "text" && "cursor-text",
              )}
              style={{
                width: frameW,
                height: BASE_H,
                transform: `scale(${zoom / 100})`,
                transformOrigin: "top left",
                contain: "layout paint",
              }}
            >
              <img
                key={page.id}
                src={`${assetUrl(showOriginal ? page.path : renderedPath ?? page.cleanPath ?? page.path)}?v=${pageStamp}-${renderedPath ? lastRender?.ms : ""}`}
                alt={`Trang ${currentPage}`}
                className="pointer-events-none size-full select-none object-contain"
                draggable={false}
                decoding="async"
                onLoad={() => {
                  if (!pendingClearRef.current.size) return;
                  const done = pendingClearRef.current;
                  pendingClearRef.current = new Set();
                  strokesRef.current = strokesRef.current.filter((s) => !done.has(s.id));
                  redraw();
                }}
              />

              {smartSel && (
                <div className="pointer-events-none absolute inset-0 z-10">
                  <img
                    alt="Nét chữ đã chọn"
                    src={`${assetUrl(smartSel.maskPath)}?v=${smartSel.key}`}
                    className="absolute"
                    style={{
                      left: `${smartSel.bbox[0] / page.width * 100}%`,
                      top: `${smartSel.bbox[1] / page.height * 100}%`,
                      width: `${smartSel.bbox[2] / page.width * 100}%`,
                      height: `${smartSel.bbox[3] / page.height * 100}%`,
                    }}
                  />
                </div>
              )}

              {/* Lớp mask của cọ xoá + vùng chọn */}
              <canvas ref={maskRef} className={cn("pointer-events-none absolute inset-0 size-full", viewing && "invisible")} />
              {tool === "clone" && cloneSource && !viewing && (
                <span aria-label="Điểm lấy mẫu" className="pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-accent-300 ring-1 ring-black"
                  style={{ left: `${cloneSource[0] / page.width * 100}%`, top: `${cloneSource[1] / page.height * 100}%` }} />
              )}

              {!viewing && visibleBlocks.map((b) => {
                const hasTarget = b.targetText.trim().length > 0;
                const isEditing = editing === b.id;
                const draft = selectedBlock === b.id ? textStyle : formatForBlock(b);
                const bubble = hasTarget ? fittedBubble(b) : undefined;
                const [left, top, width, height] = bubble ?? [b.x, b.y, b.w, b.h];
                const format = hasTarget
                  ? fitPreview(b.targetText, draft, fonts, width, height, Boolean(draft.autoSize))
                  : draft;
                const scale = BASE_H / page.height;
                const displayScale = shownH / page.height;
                const controlsBelow = top * displayScale < 36;
                const showControls = (tool === "move" || tool === "text") &&
                  selectedBlock === b.id && !translating;
                const curve = textCurve(format);
                // Đường dẫn cong + 3 nút kéo chỉ dựng cho khối đang chọn — trước
                // đây khối nào cũng dựng 25 điểm polyline mỗi lần canvas vẽ lại.
                const showCurveHandles = showControls && !isEditing;
                const padX = width * 0.08;
                const contentW = Math.max(1, width - padX * 2);
                const curveBaseY = height + 14 / displayScale;
                const curvePoints = showCurveHandles
                  ? [0, 0.5, 1].map((t, index) => ({
                      t,
                      x: padX + contentW * t,
                      y: curveBaseY + curveOffset(curve, t) * format.size,
                      value: curve[index],
                    }))
                  : [];
                const curveGuide = showCurveHandles
                  ? Array.from({ length: 25 }, (_, i) => {
                      const t = i / 24;
                      return `${(padX + contentW * t).toFixed(1)},${(curveBaseY + curveOffset(curve, t) * format.size).toFixed(1)}`;
                    }).join(" ")
                  : "";
                return (
                  <div
                    key={b.id}
                    data-text-block=""
                    onPointerDown={(e) => {
                      if (e.button !== 0 || e.altKey || isEditing || translating || (tool !== "move" && tool !== "text")) return;
                      e.stopPropagation();
                      e.preventDefault();
                      if (editing && document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable) {
                        document.activeElement.blur();
                      }
                      e.currentTarget.setPointerCapture(e.pointerId);
                      if (selectedBlock !== b.id) {
                        useAppStore.setState({ selectedTextBlock: b.id, textStyle: format });
                      }
                      const el = pageRef.current!;
                      rectRef.current = { el, rect: el.getBoundingClientRect() };
                      const p = toPage(el, e.clientX, e.clientY);
                      blockDrag.current = { id: b.id, x0: p[0], y0: p[1], bx: left, by: top, moved: false };
                    }}
                    onPointerMove={(e) => {
                      const d = blockDrag.current;
                      if (!d || d.id !== b.id || !page) return;
                      const p = toPage(pageRef.current!, e.clientX, e.clientY);
                      const nx = d.bx + (p[0] - d.x0);
                      const ny = d.by + (p[1] - d.y0);
                      if (Math.abs(p[0] - d.x0) + Math.abs(p[1] - d.y0) < 1) return;
                      d.moved = true;
                      useAppStore.getState().patchBlock(b.id, {
                        x: Math.min(Math.max(0, page.width - width), Math.max(0, nx)),
                        y: Math.min(Math.max(0, page.height - height), Math.max(0, ny)),
                        ...(bubble ? { w: width, h: height } : {}),
                      });
                    }}
                    onPointerUp={(e) => {
                      const drag = blockDrag.current;
                      if (drag?.id !== b.id) return;
                      blockDrag.current = null;
                      rectRef.current = null;
                      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                      if (drag.moved) void useAppStore.getState().saveBlocks({ silent: true });
                    }}
                    onLostPointerCapture={() => {
                      const drag = blockDrag.current;
                      if (drag?.id !== b.id) return;
                      blockDrag.current = null;
                      rectRef.current = null;
                      if (drag.moved) void useAppStore.getState().saveBlocks({ silent: true });
                    }}
                    onDoubleClick={(event) => {
                      if (isEditing || translating || (tool !== "move" && tool !== "text") || (event.target as HTMLElement).closest("button")) return;
                      editPoint.current = { x: event.clientX, y: event.clientY };
                      useAppStore.setState({
                        selectedTextBlock: b.id,
                        ...(selectedBlock === b.id ? {} : { textStyle: format }),
                      });
                      openTextInspector();
                      setEditing(b.id);
                    }}
                    className={cn(
                      "absolute select-none",
                      isText && "cursor-text",
                      tool === "move" && "cursor-move",
                      selectedBlock === b.id && "z-20",
                      (painting || shaping) && "pointer-events-none",
                    )}
                    style={{
                      left: `${left / page.width * 100}%`,
                      top: `${top / page.height * 100}%`,
                      width: `${width / page.width * 100}%`,
                      height: `${height / page.height * 100}%`,
                      transform: b.angle ? `rotate(${b.angle}deg)` : undefined,
                    }}
                  >
                    {isEditing && (
                      <button
                        type="button"
                        data-block-handle=""
                        aria-label="Kéo để dời khối đang gõ"
                        title="Kéo để dời vị trí đang gõ — không cần giữ Ctrl+Shift"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          const el = pageRef.current!;
                          rectRef.current = { el, rect: el.getBoundingClientRect() };
                          const p = toPage(el, e.clientX, e.clientY);
                          blockDrag.current = {
                            id: b.id,
                            x0: p[0],
                            y0: p[1],
                            bx: left,
                            by: top,
                            moved: false,
                          };
                        }}
                        onPointerMove={(e) => {
                          const d = blockDrag.current;
                          if (!d || d.id !== b.id) return;
                          const p = toPage(pageRef.current!, e.clientX, e.clientY);
                          if (Math.abs(p[0] - d.x0) + Math.abs(p[1] - d.y0) < 1) return;
                          d.moved = true;
                          useAppStore.getState().patchBlock(b.id, {
                            x: Math.min(
                              Math.max(0, page.width - width),
                              Math.max(0, d.bx + (p[0] - d.x0)),
                            ),
                            y: Math.min(
                              Math.max(0, page.height - height),
                              Math.max(0, d.by + (p[1] - d.y0)),
                            ),
                            ...(bubble ? { w: width, h: height } : {}),
                          });
                        }}
                        onPointerUp={(e) => {
                          const drag = blockDrag.current;
                          if (drag?.id !== b.id) return;
                          e.stopPropagation();
                          blockDrag.current = null;
                          rectRef.current = null;
                          if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                          if (drag.moved) void useAppStore.getState().saveBlocks({ silent: true });
                        }}
                        className={cn(
                          "absolute left-0 z-20 grid size-6 cursor-move touch-none place-items-center rounded-full text-accent-100 hover:bg-accent-500/30",
                          controlsBelow ? "top-full origin-top" : "bottom-full origin-bottom",
                        )}
                        style={{ scale: 100 / zoom, marginBlock: 800 / zoom }}
                      >
                        <Move className="size-3.5 rounded-full bg-ink-950/85 p-0.5 ring-1 ring-accent-300/60" />
                      </button>
                    )}

                    {isEditing ? (
                      <InlineBlockEditor
                        text={b.targetText}
                        style={textPreview(
                          { ...format, gradient360: false, clippingMask: false, material: null, materialImage: null },
                          fonts,
                          scale,
                        )}
                        point={editPoint.current}
                        onChange={(targetText) => useAppStore.getState().patchBlock(b.id, { targetText })}
                        onFinish={() => {
                          setEditing((active) => active === b.id ? null : active);
                          void useAppStore.getState().saveBlocks({ silent: true });
                        }}
                      />
                    ) : hasTarget ? (
                      <span className="pointer-events-none absolute inset-0 block overflow-hidden">
                        <TextArt
                          text={b.targetText}
                          style={format}
                          fonts={fonts}
                          width={width}
                          height={height}
                          unit={scale}
                        />
                      </span>
                    ) : (
                      <span className="absolute inset-0 grid place-items-center rounded-sm border border-dashed border-accent-500/40 bg-accent-500/[0.06]">
                        <span className="max-h-full overflow-hidden rounded bg-white/90 px-1 text-center text-caption leading-tight text-slate-800">
                          {b.sourceText || "Bấm đúp để gõ chữ"}
                        </span>
                      </span>
                    )}

                    {showControls && textControlsHost && createPortal(
                        <div
                          className="pointer-events-none absolute rounded-[2px] outline outline-accent-400/55"
                          style={{
                            left: left * displayScale,
                            top: top * displayScale,
                            width: width * displayScale,
                            height: height * displayScale,
                            transform: b.angle ? `rotate(${b.angle}deg)` : undefined,
                          }}
                        >
                        {ROTATION_CORNERS.map(({ key, label, x, y }, index) => (
                          <button
                            key={key}
                            type="button"
                            data-block-handle=""
                            aria-label={`Xoay khối chữ ở ${label}`}
                            title="Kéo để xoay · Alt để xoay theo bước 15°"
                            tabIndex={index === 0 ? 0 : -1}
                            onPointerDown={(e) => startBlockHandle(e, { ...b, x: left, y: top, w: width, h: height }, "rotate")}
                            onPointerMove={(e) => moveBlockHandle(e, b)}
                            onPointerUp={(e) => endBlockHandle(e, b)}
                            onPointerCancel={(e) => endBlockHandle(e, b)}
                            onLostPointerCapture={(e) => endBlockHandle(e, b)}
                            onKeyDown={(e) => {
                              const direction = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
                              if (!direction) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const store = useAppStore.getState();
                              store.patchBlock(b.id, { angle: (b.angle ?? 0) + direction * (e.altKey ? 15 : 1) });
                              void store.saveBlocks({ silent: true });
                            }}
                            className={cn(
                              "group pointer-events-auto absolute z-30 grid size-7 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-full text-accent-100 transition-opacity active:cursor-grabbing",
                              index !== 0 && "opacity-0 hover:opacity-100 active:opacity-100",
                            )}
                            style={{
                              left: x > 0 ? "calc(100% + 19px)" : -19,
                              top: y > 0 ? "calc(100% + 19px)" : -19,
                            }}
                          >
                            <span className="pointer-events-none grid size-5 place-items-center rounded-full border border-accent-300/60 bg-ink-950/90 shadow-sm transition-colors group-hover:bg-accent-700 group-focus-visible:bg-accent-700">
                              <RotateCcw className="size-3" />
                            </span>
                          </button>
                        ))}
                        {(Object.keys(TEXT_HANDLE_CURSORS) as (keyof typeof TEXT_HANDLE_CURSORS)[]).map(
                          (edge) => (
                            <button
                              key={edge}
                              type="button"
                              data-block-handle=""
                              aria-label={`Tay cầm ${edge}`}
                              title={edge.length === 2 ? "Kéo để đổi khung và cỡ chữ" : "Kéo để đổi khung · Giữ Shift để đổi cả cỡ chữ"}
                              onPointerDown={(e) => startBlockHandle(e, { ...b, x: left, y: top, w: width, h: height }, edge, draft.size)}
                              onPointerMove={(e) => moveBlockHandle(e, b)}
                              onPointerUp={(e) => endBlockHandle(e, b)}
                              onPointerCancel={(e) => endBlockHandle(e, b)}
                              onLostPointerCapture={(e) => endBlockHandle(e, b)}
                              className={cn(
                                "group pointer-events-auto absolute z-20 grid size-5 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center rounded-sm",
                                TEXT_HANDLE_CURSORS[edge],
                                (edge === "w" || edge === "e") && height * displayScale < 24 && "hidden",
                                (edge === "n" || edge === "s") && width * displayScale < 24 && "hidden",
                                edge.includes("n")
                                  ? "top-0"
                                  : edge.includes("s")
                                    ? "top-full"
                                    : "top-1/2",
                                edge.includes("w")
                                  ? "left-0"
                                  : edge.includes("e")
                                    ? "left-full"
                                    : "left-1/2",
                              )}
                            >
                              {edge.length === 2
                                ? <Hexagon className="pointer-events-none size-3 fill-ink-950/90 text-accent-300 transition-colors group-hover:fill-accent-500" strokeWidth={1.8} />
                                : <span className={cn(
                                    "pointer-events-none rounded-full border border-accent-300/70 bg-ink-950/90 transition-colors group-hover:bg-accent-500",
                                    edge === "n" || edge === "s" ? "h-1.5 w-2.5" : "h-2.5 w-1.5",
                                  )} />}
                            </button>
                          ),
                        )}

                        {/* Bộ uốn cong chữ: đường dẫn nét đứt + 3 nút kéo lên/xuống
                            ở mép trái, giữa, mép phải — kéo là chữ cong ngay. */}
                        {showCurveHandles && (
                          <>
                            <svg
                              className="pointer-events-none absolute inset-0 z-10 overflow-visible"
                              viewBox={`0 0 ${width} ${height}`}
                              preserveAspectRatio="none"
                              aria-hidden="true"
                            >
                              <polyline
                                points={curveGuide}
                                fill="none"
                                stroke="var(--color-accent-400)"
                                strokeWidth={1.4 / displayScale}
                                strokeDasharray={`${4 / displayScale} ${4 / displayScale}`}
                                opacity={0.45}
                              />
                            </svg>
                            {([
                              { index: 0 as const, label: "mép trái" },
                              { index: 1 as const, label: "giữa" },
                              { index: 2 as const, label: "mép phải" },
                            ]).map(({ index, label }) => {
                              const pt = curvePoints[index];
                              return (
                                <button
                                  key={index}
                                  type="button"
                                  data-block-handle=""
                                  aria-label={`Kéo uốn cong chữ ở ${label}`}
                                  title={`Kéo lên/xuống để uốn cong chữ ở ${label} (${pt.value > 0 ? "+" : ""}${Math.round(pt.value)})`}
                                  onPointerDown={(e) => {
                                    if (e.button !== 0) return;
                                    e.stopPropagation();
                                    e.preventDefault();
                                    e.currentTarget.setPointerCapture(e.pointerId);
                                    const el = pageRef.current;
                                    if (!el) return;
                                    rectRef.current = { el, rect: el.getBoundingClientRect() };
                                    const p = toPage(el, e.clientX, e.clientY);
                                    curveDrag.current = {
                                      id: b.id,
                                      index,
                                      start: p,
                                      angle: (b.angle ?? 0) * Math.PI / 180,
                                      curve0: [curve[0], curve[1], curve[2]],
                                      size: format.size,
                                    };
                                  }}
                                  onPointerMove={(e) => {
                                    const d = curveDrag.current;
                                    if (!d || d.id !== b.id || d.index !== index) return;
                                    e.stopPropagation();
                                    const p = toPage(pageRef.current!, e.clientX, e.clientY);
                                    const localY = (p[1] - d.start[1]) * Math.cos(d.angle) - (p[0] - d.start[0]) * Math.sin(d.angle);
                                    const delta = localY / Math.max(1, d.size) * 100;
                                    const next: [number, number, number] = [d.curve0[0], d.curve0[1], d.curve0[2]];
                                    next[index] = Math.max(
                                      -CURVE_LIMIT,
                                      Math.min(CURVE_LIMIT, Math.round((d.curve0[index] + delta) * 10) / 10),
                                    );
                                    useAppStore.getState().patchTextStyle({ curve: next });
                                  }}
                                  onPointerUp={(e) => {
                                    if (!curveDrag.current) return;
                                    curveDrag.current = null;
                                    rectRef.current = null;
                                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                                      e.currentTarget.releasePointerCapture(e.pointerId);
                                    }
                                    void useAppStore.getState().saveBlocks({ silent: true });
                                  }}
                                  onPointerCancel={(e) => {
                                    curveDrag.current = null;
                                    rectRef.current = null;
                                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                                      e.currentTarget.releasePointerCapture(e.pointerId);
                                    }
                                  }}
                                  className={cn(
                                    "group pointer-events-auto absolute z-30 grid size-4 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize touch-none place-items-center",
                                  )}
                                  style={{
                                    left: `${(pt.x / width) * 100}%`,
                                    top: `${(pt.y / height) * 100}%`,
                                  }}
                                >
                                  <span className={cn(
                                    "pointer-events-none size-2 rounded-full border border-accent-300/70 bg-ink-950 transition-colors group-hover:bg-accent-500",
                                    Math.abs(pt.value) >= 0.5 && "bg-accent-500",
                                  )} />
                                </button>
                              );
                            })}
                          </>
                        )}
                        </div>,
                        textControlsHost,
                    )}
                  </div>
                );
              })}

              {/* HUD quét vùng chữ khi pipeline dịch đang chạy trên trang này */}
              {jobId && jobPageId === page.id && (
                <TranslatePageOverlay
                  stage={stage}
                  blocks={jobBlocks}
                  pageWidth={page.width}
                  pageHeight={page.height}
                />
              )}

              {blocksLoading && (
                <div className="absolute inset-0 grid place-items-center bg-black/25">
                  <Loader2 className="size-6 animate-spin text-accent-400" />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Nhắc nhịp zoom/pan — nhỏ, góc trái, không che trang. */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-20 flex items-center gap-2 rounded-md border border-line/70 bg-ink-900/85 px-2 py-1 text-micro text-txt-dim backdrop-blur-sm">
        <span className="tabular-nums text-txt-soft">{zoom}%</span>
        <span className="text-txt-dim/60">·</span>
        <span>Ctrl + lăn: zoom</span>
        <span className="text-txt-dim/60">·</span>
        <span>Ctrl + kéo: dời trang</span>
        <span className="text-txt-dim/60">·</span>
        <span>Kéo ngoài góc khung: xoay chữ</span>
      </div>

      {/* Chip trạng thái — nằm ngoài vùng cuộn nên không bị zoom theo. */}
      {tool === "erase" && (busyErase || eraseQueue > 0 || !inpaint?.ready) && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-ink-900/95 px-3 py-1.5 shadow-lg">
          {!inpaint?.ready ? (
            <>
              <Sparkles className="size-3 text-txt-dim" />
              <span className="text-body-sm text-txt-soft">
                {inpaint?.message ?? "Chưa kiểm tra được model LaMa"}
              </span>
            </>
          ) : (
            <>
              <Loader2 className="size-3 animate-spin text-accent-400" />
              <span className="text-body-sm font-medium text-txt-soft">AI đang xử lý…</span>
            </>
          )}
        </div>
      )}

      {shaping && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-ink-900/95 px-3 py-1.5 shadow-lg">
          <span className="text-body-sm text-txt-soft">
            {tool === "line" && (lineMode === "curve" ? "Kéo để vẽ đường cong" : "Kéo để vẽ đường thẳng")}
            {tool === "bubble" && "Bấm để đặt bong bóng · kéo để chỉnh cỡ"}
            {tool === "sfx" && "Kéo để đặt tia nổ SFX"}
            {tool === "gradient" && "Kéo một vùng để phủ chuyển sắc"}
            {tool === "image" &&
              (stampReady
                ? "Kéo để đặt ảnh · ảnh giữ đúng tỉ lệ"
                : stampPath
                  ? "Đang nạp ảnh…"
                  : "Bấm để chọn ảnh cần chèn")}
          </span>
          {tool === "image" && stampPath && (
            <button
              onClick={() => useAppStore.getState().setStampPath(null)}
              className="pointer-events-auto rounded-md px-1.5 text-caption text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
            >
              Đổi ảnh
            </button>
          )}
          {stamping && stampRatio !== 1 && (
            <span className="rounded-full bg-accent-500/20 px-1.5 text-caption tabular-nums text-accent-200">
              {stampRatio.toFixed(2)}
            </span>
          )}
        </div>
      )}

      {selecting && (smartBusy || smartSel) && (
        <div className="absolute bottom-9 left-1/2 z-30 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-md border border-line bg-ink-900 px-2.5 py-1.5 shadow-lg">
          <ScanText className={cn("size-3.5 shrink-0 text-accent-300", (smartBusy || smartSel?.reading) && "animate-pulse")} />
          <span role="status" className="max-w-64 truncate text-body-sm font-medium text-txt-soft" title={smartSel?.text}>
            {smartBusy ? "Đang bắt nét chữ…" : smartSel?.reading ? "Đang đọc chữ…" : smartSel?.text || "Đã chọn nét chữ"}
          </span>
          {smartSel && (
            <>
              <button type="button" className="shrink-0 rounded px-2 py-0.5 text-caption text-txt hover:bg-white/10 disabled:opacity-50"
                disabled={smartSel.reading || busyErase} onClick={() => useAppStore.getState().captureSmartText()}>Tạo khối</button>
              <button type="button" className="shrink-0 rounded bg-accent-600 px-2 py-0.5 text-caption text-white hover:bg-accent-500 disabled:opacity-50"
                disabled={busyErase} onClick={() => void useAppStore.getState().eraseSelection()}>Xóa LaMa</button>
            </>
          )}
        </div>
      )}

      <AppContextMenu at={menuAt} onClose={() => setMenuAt(null)} items={menuItems} />
    </div>
  );
}
