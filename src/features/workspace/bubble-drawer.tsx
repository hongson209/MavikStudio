import { useEffect, useState } from "react";
import { MessageSquarePlus, X } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import { cn } from "@/lib/utils";
import { api, type DrawOp } from "@/lib/bridge";

type Template = {
  id: string;
  label: string;
  fill: string;
  stroke: string;
  width: number;
  tail?: boolean;
};

/** Mẫu bong bóng chèn một cú vào giữa trang — Rust vẽ thật, không phải ảnh mẫu. */
const TEMPLATES: Template[] = [
  { id: "classic", label: "Kinh điển", fill: "#ffffff", stroke: "#101010", width: 3, tail: true },
  { id: "thin", label: "Nét mảnh", fill: "#ffffff", stroke: "#101010", width: 1.5, tail: true },
  { id: "bold", label: "Đậm", fill: "#ffffff", stroke: "#101010", width: 6, tail: true },
  { id: "plain", label: "Không viền", fill: "#ffffff", stroke: "#ffffff", width: 1 },
  { id: "soft", label: "Tím nhạt", fill: "#f4f0ff", stroke: "#5b4b8a", width: 2.5, tail: true },
  { id: "ink", label: "Nền tối", fill: "#14161a", stroke: "#e8eaee", width: 2.5, tail: true },
];

const ATLAS_URL = "/assets/comic-bubble-atlas.png";
/** Atlas có nền trong suốt sẵn; ngưỡng alpha chỉ để bỏ nhiễu biên rất mờ. */
const ALPHA_CUTOFF = 80;
const BUBBLE_AREA = 5000;
const DOT_AREA = 300;

type AtlasBubble = {
  id: string;
  label: string;
  full: string;
  thumb: string;
  width: number;
  height: number;
};

type Component = { n: number; x0: number; y0: number; x1: number; y1: number };

function distanceToBox(a: Component, b: Component) {
  const dx = Math.max(b.x0 - a.x1, a.x0 - b.x1, 0);
  const dy = Math.max(b.y0 - a.y1, a.y0 - b.y1, 0);
  return Math.hypot(dx, dy);
}

/**
 * Tách từng bong bóng theo vùng alpha thay vì cắt lưới cố định.
 * Atlas có vài bong bóng vượt ranh giới ô, nên cắt 7×6 sẽ bị gãy nét.
 */
function scanAtlas(img: HTMLImageElement): AtlasBubble[] {
  const cv = document.createElement("canvas");
  cv.width = img.naturalWidth;
  cv.height = img.naturalHeight;
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0);
  const src = ctx.getImageData(0, 0, cv.width, cv.height);
  const w = src.width;
  const h = src.height;
  const px = src.data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] > ALPHA_CUTOFF ? 1 : 0;

  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const dx = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy = [-1, -1, -1, 0, 0, 1, 1, 1];
  const comps: Component[] = [];

  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0;
    let n = 0;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    stack[sp++] = start;
    seen[start] = 1;
    while (sp > 0) {
      const idx = stack[--sp];
      n++;
      const x = idx % w;
      const y = (idx / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let k = 0; k < 8; k++) {
        const nx = x + dx[k];
        const ny = y + dy[k];
        if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
        const ni = ny * w + nx;
        if (mask[ni] && !seen[ni]) {
          seen[ni] = 1;
          stack[sp++] = ni;
        }
      }
    }
    if (n >= DOT_AREA) comps.push({ n, x0, y0, x1, y1 });
  }

  const bubbles = comps.filter((c) => c.n >= BUBBLE_AREA);
  const dots = comps.filter((c) => c.n < BUBBLE_AREA);

  // Các chấm của bong bóng nghĩ tách thành vùng riêng — gộp vào bong bóng gần nhất.
  for (const dot of dots) {
    let best: Component | null = null;
    let bestD = Infinity;
    for (const b of bubbles) {
      const d = distanceToBox(dot, b);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (best && bestD < 100) {
      best.x0 = Math.min(best.x0, dot.x0);
      best.y0 = Math.min(best.y0, dot.y0);
      best.x1 = Math.max(best.x1, dot.x1);
      best.y1 = Math.max(best.y1, dot.y1);
    }
  }

  bubbles.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  return bubbles.map((b, i) => {
    const pad = 4;
    const sx = Math.max(0, b.x0 - pad);
    const sy = Math.max(0, b.y0 - pad);
    const ex = Math.min(w, b.x1 + pad + 1);
    const ey = Math.min(h, b.y1 + pad + 1);
    const cw = ex - sx;
    const ch = ey - sy;

    const crop = document.createElement("canvas");
    crop.width = cw;
    crop.height = ch;
    const cropCtx = crop.getContext("2d", { willReadFrequently: true })!;
    cropCtx.drawImage(img, sx, sy, cw, ch, 0, 0, cw, ch);
    const clean = cropCtx.getImageData(0, 0, cw, ch);
    for (let j = 3; j < clean.data.length; j += 4) {
      if (clean.data[j] < ALPHA_CUTOFF) clean.data[j] = 0;
    }
    cropCtx.putImageData(clean, 0, 0);

    const scale = Math.min(88 / cw, 60 / ch);
    const thumb = document.createElement("canvas");
    thumb.width = Math.max(1, Math.round(cw * scale));
    thumb.height = Math.max(1, Math.round(ch * scale));
    const thumbCtx = thumb.getContext("2d")!;
    thumbCtx.imageSmoothingQuality = "high";
    thumbCtx.drawImage(crop, 0, 0, thumb.width, thumb.height);

    return {
      id: `${b.x0}-${b.y0}`,
      label: `Bong bóng ${i + 1}`,
      full: crop.toDataURL("image/png"),
      thumb: thumb.toDataURL("image/png"),
      width: cw,
      height: ch,
    };
  });
}

function Preview({ t }: { t: Template }) {
  return (
    <svg viewBox="0 0 84 52" className="size-full" aria-hidden>
      {t.tail && (
        <path
          d="M24 37 L15 49 L38 40"
          fill="none"
          stroke={t.stroke}
          strokeWidth={t.width * 0.9}
          strokeLinejoin="round"
        />
      )}
      <ellipse
        cx="44"
        cy="25"
        rx="30"
        ry="18"
        fill={t.fill}
        stroke={t.stroke}
        strokeWidth={t.width}
      />
    </svg>
  );
}

export function BubbleDrawer() {
  const open = useAppStore((s) => s.bubbleDrawerOpen);
  const close = useAppStore((s) => s.closeBubbleDrawer);
  const [atlasBubbles, setAtlasBubbles] = useState<AtlasBubble[]>([]);

  /* Đọc atlas một lần và tách từng bong bóng theo alpha thật của ảnh. */
  useEffect(() => {
    const img = new Image();
    img.onload = () => setAtlasBubbles(scanAtlas(img));
    img.src = ATLAS_URL;
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const insertAtlas = (bubble: AtlasBubble) => {
    void (async () => {
      const st = useAppStore.getState();
      const page = st.pages.find((p) => p.id === st.activePageId);
      if (!page) {
        st.toast("Chưa mở trang nào — hãy nhập truyện trước.", "error");
        return;
      }
      try {
        const path = await api.saveTempImage(bubble.full);
        const bw = Math.min(page.width * 0.34, 360);
        const bh = (bw * bubble.height) / bubble.width;
        const cx = page.width / 2;
        const cy = page.height / 2;
        const ops: DrawOp[] = [
          {
            kind: "image",
            points: [
              [cx - bw / 2, cy - bh / 2],
              [cx + bw / 2, cy + bh / 2],
            ],
            src: path,
            alpha: 1,
          },
        ];
        await st.drawPage(ops);
        st.setTool("bubble");
        st.closeBubbleDrawer();
        st.toast(`Đã chèn ${bubble.label.toLowerCase()}`, "ok");
      } catch (e) {
        st.toast(`Không chèn được bong bóng: ${String(e)}`, "error");
      }
    })();
  };

  const insert = (t: Template) => {
    void (async () => {
      const st = useAppStore.getState();
      const page = st.pages.find((p) => p.id === st.activePageId);
      if (!page) {
        st.toast("Chưa mở trang nào — hãy nhập truyện trước.", "error");
        return;
      }
      st.patchBubble({ fill: t.fill, stroke: t.stroke, width: t.width });
      const w = Math.min(page.width * 0.36, 340);
      const h = Math.min(page.height * 0.22, 190);
      const cx = page.width / 2;
      const cy = page.height / 2;
      const ops: DrawOp[] = [
        {
          kind: "ellipse",
          points: [
            [cx - w / 2, cy - h / 2],
            [cx + w / 2, cy + h / 2],
          ] as [number, number][],
          fill: t.fill,
          color: t.stroke,
          width: t.width,
        },
      ];
      if (t.tail) {
        ops.push({
          kind: "line",
          points: [
            [cx - w * 0.26, cy + h * 0.34],
            [cx - w * 0.42, cy + h * 0.62],
          ],
          color: t.stroke,
          width: t.width,
        });
      }
      await st.drawPage(ops);
      st.setTool("bubble");
      st.closeBubbleDrawer();
      st.toast(`Đã chèn bong bóng "${t.label}"`, "ok");
    })();
  };

  return (
    <>
      <div
        onClick={close}
        aria-hidden
        className={cn(
          "absolute inset-0 z-30 bg-black/25 transition-opacity duration-200",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-label="Mẫu bong bóng"
        aria-hidden={!open}
        className={cn(
          "absolute right-0 top-11 bottom-0 z-40 flex w-[320px] flex-col border-l border-line bg-ink-900/98 shadow-[-24px_0_60px_-32px_rgba(0,0,0,0.9)]",
          "transition-transform duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line-soft px-3">
          <MessageSquarePlus className="size-4 text-accent-300" />
          <div className="min-w-0 flex-1">
            <h2 className="text-body-sm font-semibold text-txt">Mẫu bong bóng</h2>
            <p className="text-micro text-txt-dim">Bấm để chèn vào giữa trang</p>
          </div>
          <button
            onClick={close}
            aria-label="Đóng mẫu bong bóng"
            className="grid size-6 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
          >
            <X className="size-3.5" />
          </button>
        </header>

        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto p-3">
          <section>
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-caption font-semibold uppercase tracking-wide text-txt-soft">
                Bong bóng cơ bản
              </h3>
              <span className="text-micro text-txt-dim">Rust vẽ trực tiếp</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {TEMPLATES.map((t) => (
                <button
                  key={t.id}
                  onClick={() => insert(t)}
                  disabled={!open}
                  className="rounded-lg bg-ink-850 p-2 text-left ring-1 ring-inset ring-line-soft transition hover:bg-ink-800 hover:ring-accent-500/40"
                >
                  <span className="block h-[54px] w-full rounded-md bg-ink-950/70 p-1.5 ring-1 ring-inset ring-line-soft">
                    <Preview t={t} />
                  </span>
                  <span className="mt-1.5 block truncate text-caption text-txt-soft">{t.label}</span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="text-body-sm font-semibold text-txt">Comic atlas</h3>
              <span className="text-micro text-txt-dim">
                {atlasBubbles.length} mẫu · bấm để chèn
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {atlasBubbles.map((b) => (
                <button
                  key={b.id}
                  onClick={() => insertAtlas(b)}
                  disabled={!open}
                  title={b.label}
                  className="grid aspect-[4/3] place-items-center rounded-md bg-ink-950/70 p-1 ring-1 ring-inset ring-line-soft transition hover:ring-accent-500/50"
                >
                  <img
                    src={b.thumb}
                    alt={b.label}
                    draggable={false}
                    className="max-h-full max-w-full object-contain"
                  />
                </button>
              ))}
            </div>
          </section>
        </div>

        <footer className="border-t border-line-soft px-3 py-2 text-micro leading-snug text-txt-dim">
          Muốn tự vẽ: bấm và kéo trên trang với công cụ Bong bóng.
        </footer>
      </aside>
    </>
  );
}
