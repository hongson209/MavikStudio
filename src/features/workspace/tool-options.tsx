import { Popover } from "radix-ui";
import {
  Brush,
  Check,
  ChevronDown,
  Eraser,
  Loader2,
  Move,
  PenLine,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Type,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import type { ToolKey } from "@/store/useAppStore";
import { Range } from "@/components/ui/range";
import { textCurve } from "@/lib/text-format";

const TOOL_LABEL: Record<ToolKey, string> = {
  move: "Di chuyển",
  select: "Vùng chọn",
  wand: "Bút chọn chữ AI",
  brush: "Cọ vẽ",
  clone: "Cọ sao chép",
  erase: "Cọ xóa LaMa",
  gradient: "Chuyển sắc",
  eyedropper: "Hút màu",
  line: "Đường & cong",
  text: "Chữ",
  bubble: "Bong bóng",
  sfx: "Hiệu ứng SFX",
  image: "Chèn ảnh",
};

const TOOL_ICON: Partial<Record<ToolKey, typeof Brush>> = {
  move: Move,
  brush: Brush,
  clone: Brush,
  erase: Eraser,
  line: PenLine,
  text: Type,
  wand: Wand2,
};

function Sep() {
  return <span className="h-3.5 w-px shrink-0 bg-line" />;
}

function Label({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("shrink-0 text-caption font-medium text-txt-dim", className)}>
      {children}
    </span>
  );
}

function Slider({
  value,
  min,
  max,
  onChange,
  width = 76,
  suffix = "",
}: {
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  width?: number;
  suffix?: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <Range
        value={value}
        min={min}
        max={max}
        onChange={onChange}
        style={{ width }}
        aria-label="Điều chỉnh"
      />
      <span className="w-[30px] shrink-0 text-right text-caption tabular-nums text-txt-soft">
        {value}
        {suffix}
      </span>
    </div>
  );
}

function ColorDot({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="relative size-[18px] shrink-0 cursor-pointer rounded-md ring-1 ring-inset ring-white/25">
      <span
        className="absolute inset-0 rounded-md"
        style={{ background: value }}
      />
      <input
        type="color"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
      />
    </label>
  );
}

function MiniToggle({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 text-caption font-medium transition",
        active
          ? "bg-accent-500/16 text-accent-200 ring-1 ring-inset ring-accent-500/35"
          : "text-txt-mute ring-1 ring-inset ring-line-soft hover:bg-white/[0.05] hover:text-txt-soft",
      )}
    >
      {active && <Check className="size-2.5" strokeWidth={3} />}
      {children}
    </button>
  );
}

export function ToolOptions() {
  const tool = useAppStore((s) => s.tool);
  const setTool = useAppStore((s) => s.setTool);
  const mode = useAppStore((s) => s.selectionMode);
  const setMode = useAppStore((s) => s.setSelectionMode);
  const brush = useAppStore((s) => s.brush);
  const patchBrush = useAppStore((s) => s.patchBrush);
  const lineMode = useAppStore((s) => s.lineMode);
  const setLineMode = useAppStore((s) => s.setLineMode);
  const curveStrength = useAppStore((s) => s.curveStrength);
  const setCurveStrength = useAppStore((s) => s.setCurveStrength);
  const lamaSize = useAppStore((s) => s.lamaSize);
  const setLamaSize = useAppStore((s) => s.setLamaSize);
  const activePageId = useAppStore((s) => s.activePageId);
  const undoErase = useAppStore((s) => s.undoErase);
  const resetErase = useAppStore((s) => s.resetErase);
  const selection = useAppStore((s) => s.selection);
  const setSelection = useAppStore((s) => s.setSelection);
  const eraseSelection = useAppStore((s) => s.eraseSelection);
  const renderPage = useAppStore((s) => s.renderPage);
  const redrawBubbles = useAppStore((s) => s.redrawBubbles);
  const busyErase = useAppStore((s) => s.busyErase);
  const eraseQueue = useAppStore((s) => s.eraseQueue);
  const lamaReady = useAppStore((s) => !!s.inpaint?.ready);
  const jobId = useAppStore((s) => s.jobId);
  const bubble = useAppStore((s) => s.bubble);
  const patchBubble = useAppStore((s) => s.patchBubble);
  const gradient = useAppStore((s) => s.gradient);
  const patchGradient = useAppStore((s) => s.patchGradient);
  const stampPath = useAppStore((s) => s.stampPath);
  const setStampPath = useAppStore((s) => s.setStampPath);
  const undoDepth = useAppStore((s) => s.undoDepth);
  const textStyle = useAppStore((s) => s.textStyle);
  const patchTextStyle = useAppStore((s) => s.patchTextStyle);
  const Icon = TOOL_ICON[tool] ?? SlidersHorizontal;

  return (
    <div className="flex h-[34px] shrink-0 items-center gap-2.5 overflow-hidden border-b border-line-soft bg-ink-900/80 px-2.5">
      <div className="flex shrink-0 items-center gap-1.5">
        <Icon className="size-3.5 text-accent-400" strokeWidth={1.9} />
        <span className="text-body-sm font-semibold text-txt">{TOOL_LABEL[tool]}</span>
      </div>
      <Sep />

      {(tool === "select" || tool === "wand") && (
        <>
          <div className="flex shrink-0 gap-1">
            <MiniToggle active={tool === "select" && mode === "rect"} onClick={() => setMode("rect")}>Chữ nhật</MiniToggle>
            <MiniToggle active={tool === "select" && mode === "ellipse"} onClick={() => setMode("ellipse")}>Elip</MiniToggle>
            <MiniToggle active={tool === "select" && mode === "polygon"} onClick={() => setMode("polygon")}>Đa giác</MiniToggle>
            <MiniToggle active={tool === "wand" || mode === "smart"} onClick={() => { setSelection(null); setTool("wand"); }}>
              <Wand2 className="size-3" /> Bút AI
            </MiniToggle>
          </div>
          <span className="hidden min-w-0 truncate text-caption text-txt-dim xl:block">
            {tool === "wand" || mode === "smart"
              ? "Bấm vào nét chữ, rồi chọn Áp dụng"
              : mode === "polygon" ? "Bấm từng đỉnh, bấm lại điểm đầu hoặc Enter để khép" : "Kéo trên ảnh để khoanh vùng"}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={!selection || !lamaReady || busyErase || !!jobId}
              onClick={() => void eraseSelection()}
              className="flex h-[22px] items-center gap-1 rounded-md bg-accent-600 px-2 text-caption font-semibold text-white hover:bg-accent-500 disabled:opacity-40"
            >
              <Eraser className="size-3" /> Xóa bằng LaMa
            </button>
            <Popover.Root>
              <Popover.Trigger asChild>
                <button
                  disabled={!selection || busyErase}
                  title="Chọn tác dụng cho vùng đã khoanh"
                  className={cn(
                    "flex h-[22px] items-center gap-1 rounded-md px-2 text-caption font-semibold transition",
                    selection && !busyErase
                      ? "bg-white/[0.08] text-txt ring-1 ring-inset ring-line hover:bg-white/[0.13]"
                      : "text-txt-dim ring-1 ring-inset ring-line-soft",
                  )}
                >
                  {busyErase ? (
                    <Loader2 className="size-2.5 animate-spin" />
                  ) : (
                    <Sparkles className="size-2.5" />
                  )}
                  Áp dụng
                  <ChevronDown className="size-2.5 text-txt-dim" />
                </button>
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content
                  side="bottom"
                  align="end"
                  sideOffset={5}
                  className="z-50 w-[196px] rounded-lg border border-line bg-ink-800 p-1 shadow-[0_24px_56px_-20px_rgba(0,0,0,0.95)]"
                >
                  <p className="px-2 py-1 text-micro font-semibold uppercase tracking-[0.06em] text-txt-dim">
                    Áp dụng cho vùng chọn
                  </p>
                  {[
                    {
                      label: "Xoá rồi dàn chữ",
                      hint: "Vá đúng vùng khoanh và mở bảng Chữ để nhập, căn và kéo khối",
                      icon: Type,
                      run: () => void eraseSelection(true),
                    },
                    {
                      label: "Tô trắng rồi dàn chữ",
                      hint: "Dùng cho phần chữ sót trong bong bóng trắng",
                      icon: Type,
                      run: () => void eraseSelection(true, true),
                    },
                    {
                      label: "Chèn bản dịch",
                      hint: "Dàn chữ lên trang sạch",
                      icon: Type,
                      run: () => void renderPage(),
                    },
                    {
                      label: "Vẽ lại bong bóng",
                      hint: "LaMa + ellipse trắng",
                      icon: RotateCcw,
                      run: () => void redrawBubbles(),
                    },
                  ].map((item) => {
                    const I = item.icon;
                    return (
                      <Popover.Close asChild key={item.label}>
                        <button
                          onClick={item.run}
                          title={item.hint}
                          className="flex h-[32px] w-full items-center gap-2 rounded-md px-2 text-body text-txt-soft transition hover:bg-white/[0.06] hover:text-txt"
                        >
                          <I className="size-3.5 shrink-0" />
                          <span className="flex-1 text-left">{item.label}</span>
                        </button>
                      </Popover.Close>
                    );
                  })}
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
            <button
              onClick={() => setSelection(null)}
              disabled={!selection}
              className="flex h-[22px] items-center gap-1 rounded-md px-1.5 text-caption font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.05] hover:text-txt-soft disabled:opacity-40"
            >
              <X className="size-2.5" />
              Bỏ chọn
            </button>
          </div>
        </>
      )}

      {(tool === "brush" || tool === "clone") && (
        <>
          {tool === "brush" ? <ColorDot value={brush.color} onChange={(c) => patchBrush({ color: c })} /> : <Label>Alt + bấm để lấy mẫu</Label>}
          <Sep />
          <Label>Cỡ</Label>
          <Slider value={brush.size} min={1} max={120} onChange={(v) => patchBrush({ size: v })} suffix="px" />
          <Sep />
          <Label>Độ cứng</Label>
          <Slider value={brush.hardness} min={0} max={100} onChange={(v) => patchBrush({ hardness: v })} suffix="%" />
          <Sep />
          <Label>Độ đục</Label>
          <Slider value={brush.opacity} min={1} max={100} onChange={(v) => patchBrush({ opacity: v })} suffix="%" />
        </>
      )}

      {tool === "erase" && (
        <>
          <Label>Cỡ cọ</Label>
          <Slider
            value={lamaSize}
            min={4}
            max={160}
            onChange={setLamaSize}
            suffix="px"
          />
          <Sep />
          <Sep />
          <button
            onClick={() => void undoErase()}
            disabled={!activePageId || busyErase || eraseQueue > 0}
            className="flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 text-caption font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.05] hover:text-txt-soft disabled:opacity-40"
          >
            <Undo2 className="size-2.5" />
            Hoàn tác{undoDepth > 0 ? ` · ${undoDepth}` : ""}
          </button>
          <button
            onClick={() => void resetErase()}
            disabled={!activePageId || busyErase || eraseQueue > 0}
            className="flex h-[22px] shrink-0 items-center gap-1 rounded-md px-1.5 text-caption font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.05] hover:text-txt-soft disabled:opacity-40"
          >
            <RotateCcw className="size-2.5" />
            Trả ảnh gốc
          </button>
          <span className="min-w-0 truncate text-caption text-txt-dim">Tô vùng cần xóa, nhả chuột để LaMa vá ngay</span>
        </>
      )}

      {tool === "line" && (
        <>
          <ColorDot value={brush.color} onChange={(c) => patchBrush({ color: c })} />
          <Sep />
          <Label>Kiểu</Label>
          <div className="flex shrink-0 items-center gap-0.5">
            <MiniToggle active={lineMode === "straight"} onClick={() => setLineMode("straight")}>
              Thẳng
            </MiniToggle>
            <MiniToggle active={lineMode === "curve"} onClick={() => setLineMode("curve")}>
              Cong
            </MiniToggle>
          </div>
          {lineMode === "curve" && (
            <>
              <Sep />
              <Label>Độ cong</Label>
              <Slider
                value={curveStrength}
                min={0}
                max={100}
                onChange={setCurveStrength}
                suffix="%"
              />
            </>
          )}
          <Sep />
          <Label>Độ dày</Label>
          <Slider value={brush.size} min={1} max={40} onChange={(v) => patchBrush({ size: v })} suffix="px" />
          <Sep />
          <span className="hidden shrink-0 text-caption text-txt-dim lg:inline">
            Kéo để vẽ · giữ Alt để bẻ cong
          </span>
        </>
      )}

      {tool === "move" && (
        <span className="truncate text-caption text-txt-dim">
          Kéo khối chữ để dời · bấm đúp để sửa chữ · nhả tay là tự lưu
        </span>
      )}

      {tool === "text" && (
        <>
          <span className="shrink-0 text-caption text-txt-dim">Kéo khung để tạo chữ</span>
          <Sep />
          <Label>Cỡ</Label>
          <Slider
            value={textStyle.size}
            min={10}
            max={90}
            onChange={(v) => patchTextStyle({ size: v })}
            suffix="px"
          />
          <Sep />
          <Label>Màu</Label>
          <ColorDot value={textStyle.color} onChange={(c) => patchTextStyle({ color: c })} />
          <Sep />
          <Label>Canh</Label>
          <div className="flex shrink-0 items-center gap-0.5">
            <MiniToggle active={textStyle.align === "left"} onClick={() => patchTextStyle({ align: "left" })}>
              Trái
            </MiniToggle>
            <MiniToggle
              active={textStyle.align === "center"}
              onClick={() => patchTextStyle({ align: "center" })}
            >
              Giữa
            </MiniToggle>
            <MiniToggle
              active={textStyle.align === "right"}
              onClick={() => patchTextStyle({ align: "right" })}
            >
              Phải
            </MiniToggle>
          </div>
          <Sep />
          <Label>Cong</Label>
          <div className="flex shrink-0 items-center gap-0.5">
            {(() => {
              const curve = textCurve(textStyle);
              const flat = curve.every((v) => Math.abs(v) < 0.5);
              const arcUp = Math.abs(curve[0]) < 0.5 && Math.abs(curve[2]) < 0.5 && curve[1] <= -8;
              const arcDown = Math.abs(curve[0]) < 0.5 && Math.abs(curve[2]) < 0.5 && curve[1] >= 8;
              return (
                <>
                  <MiniToggle active={flat} onClick={() => patchTextStyle({ curve: [0, 0, 0] })}>
                    Thẳng
                  </MiniToggle>
                  <MiniToggle active={arcUp} onClick={() => patchTextStyle({ curve: [0, -34, 0] })}>
                    Lên
                  </MiniToggle>
                  <MiniToggle active={arcDown} onClick={() => patchTextStyle({ curve: [0, 34, 0] })}>
                    Xuống
                  </MiniToggle>
                </>
              );
            })()}
          </div>
          <Sep />
          <span className="truncate text-caption text-txt-dim">
            Kéo nút dưới khung chữ để uốn cong · bấm lên trang để đặt khối mới
          </span>
        </>
      )}

      {tool === "bubble" && (
        <>
          <Label>Ruột</Label>
          <ColorDot value={bubble.fill} onChange={(c) => patchBubble({ fill: c })} />
          <Sep />
          <Label>Viền</Label>
          <ColorDot value={bubble.stroke} onChange={(c) => patchBubble({ stroke: c })} />
          <Sep />
          <Label>Dày</Label>
          <Slider value={bubble.width} min={1} max={12} onChange={(v) => patchBubble({ width: v })} suffix="px" />
          <Sep />
          <span className="truncate text-caption text-txt-dim">
            Bấm để đặt bong bóng · kéo để tự đặt cỡ
          </span>
        </>
      )}

      {tool === "sfx" && (
        <>
          <Label>Màu</Label>
          <ColorDot value={bubble.stroke} onChange={(c) => patchBubble({ stroke: c })} />
          <Sep />
          <Label>Nét</Label>
          <Slider value={bubble.width} min={1} max={12} onChange={(v) => patchBubble({ width: v })} suffix="px" />
          <Sep />
          <span className="truncate text-caption text-txt-dim">Kéo để đặt tia nổ quanh chỗ cần nhấn</span>
        </>
      )}

      {tool === "gradient" && (
        <>
          <Label>Từ</Label>
          <ColorDot value={gradient.from} onChange={(c) => patchGradient({ from: c })} />
          <Sep />
          <Label>Đến</Label>
          <ColorDot value={gradient.to} onChange={(c) => patchGradient({ to: c })} />
          <Sep />
          <Label>Độ đục</Label>
          <Slider value={gradient.alpha} min={1} max={100} onChange={(v) => patchGradient({ alpha: v })} suffix="%" />
          <Sep />
          <span className="truncate text-caption text-txt-dim">Kéo một vùng để phủ chuyển sắc</span>
        </>
      )}

      {tool === "image" && (
        <>
          <span className="max-w-[240px] truncate text-caption text-txt-dim">
            {stampPath ? stampPath.split(/[\\/]/).pop() : "Chưa chọn ảnh"}
          </span>
          <Sep />
          <Label>Độ đục</Label>
          <Slider value={brush.opacity} min={1} max={100} onChange={(v) => patchBrush({ opacity: v })} suffix="%" />
          <Sep />
          <button
            onClick={() => setStampPath(null)}
            className="h-[22px] shrink-0 rounded-md px-1.5 text-caption font-medium text-txt-mute ring-1 ring-inset ring-line-soft transition hover:bg-white/[0.05] hover:text-txt-soft"
          >
            Bỏ ảnh
          </button>
          <span className="truncate text-caption text-txt-dim">Bấm lên trang để chọn ảnh · kéo để đặt</span>
        </>
      )}

      {tool === "eyedropper" && (
        <span className="truncate text-caption text-txt-dim">
          Bấm lên trang để lấy màu — màu áp vào cọ và chữ
        </span>
      )}
    </div>
  );
}
