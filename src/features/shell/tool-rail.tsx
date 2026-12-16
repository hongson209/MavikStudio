import { Popover } from "radix-ui";
import {
  Brush,
  Check,
  ChevronDown,
  Circle,
  Eraser,
  ImagePlus,
  Lasso,
  MessageSquarePlus,
  MousePointer2,
  PenLine,
  Pipette,
  Sparkles,
  Stamp,
  SquareDashed,
  Trash2,
  Type,
  Wand2,
  Waves,
} from "lucide-react";
import type { ToolKey } from "@/store/useAppStore";
import { useAppStore } from "@/store/useAppStore";
import { SELECTION_MODES } from "@/data/config";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";
import type { SelectionMode } from "@/store/useAppStore";

type Tool = {
  key: ToolKey;
  label: string;
  icon: typeof Brush;
};

const GROUPS: Tool[][] = [
  [{ key: "move", label: "Di chuyển", icon: MousePointer2 }],
  [
    { key: "select", label: "Vùng chọn", icon: SquareDashed },
    { key: "wand", label: "Bút chọn chữ AI", icon: Wand2 },
  ],
  [
    { key: "brush", label: "Cọ vẽ", icon: Brush },
    { key: "clone", label: "Cọ sao chép", icon: Stamp },
    { key: "line", label: "Đường & cong", icon: PenLine },
    { key: "erase", label: "Cọ xóa LaMa", icon: Eraser },
    { key: "gradient", label: "Chuyển sắc", icon: Waves },
    { key: "eyedropper", label: "Hút màu", icon: Pipette },
  ],
  [
    { key: "text", label: "Chữ", icon: Type },
    { key: "bubble", label: "Bong bóng", icon: MessageSquarePlus },
    { key: "sfx", label: "Hiệu ứng SFX", icon: Sparkles },
    { key: "image", label: "Chèn ảnh", icon: ImagePlus },
  ],
];

const MODE_ICON: Record<SelectionMode, typeof SquareDashed> = {
  rect: SquareDashed,
  ellipse: Circle,
  polygon: Lasso,
  smart: Wand2,
};

export function ToolRail() {
  const tool = useAppStore((s) => s.tool);
  const setTool = useAppStore((s) => s.setTool);
  const selectionMode = useAppStore((s) => s.selectionMode);
  const setSelectionMode = useAppStore((s) => s.setSelectionMode);
  const openBubbleDrawer = useAppStore((s) => s.openBubbleDrawer);
  const shortcuts = useAppStore((s) => s.shortcuts);
  const canErase = useAppStore((s) => Boolean(s.selection) && !s.busyErase && !s.jobId && !s.textExchangeBusy);
  const eraseSelection = useAppStore((s) => s.eraseSelection);

  return (
    <aside className="flex w-[46px] shrink-0 flex-col items-center gap-0.5 border-r border-line-soft bg-ink-950/60 py-2">
      {GROUPS.map((group, gi) => (
        <div key={gi} className="flex flex-col items-center gap-0.5">
          {gi > 0 && <span className="my-1.5 h-px w-5 bg-line-soft" />}
          {group.map(({ key, label, icon: Icon }) => {
            const hint = shortcuts[`tool.${key}`]?.toUpperCase();
            const active = tool === key;
            const isSelect = key === "select";

            if (isSelect) {
              return (
                <Popover.Root key={key}>
                  {/* Bấm chính icon vùng chọn là mở danh sách kiểu — không còn
                      một dải lựa chọn nằm ngang trên thanh tuỳ chọn. */}
                  <Popover.Trigger asChild>
                    <button
                      onClick={() => setTool(key)}
                      aria-label={`${label} — chọn kiểu`}
                      aria-pressed={active}
                      title={`${label} (${hint}) · bấm để chọn kiểu`}
                      className={cn(
                        "relative grid size-[34px] place-items-center rounded-lg transition-colors",
                        active
                          ? "bg-accent-500 text-white"
                          : "text-txt-dim hover:bg-white/[0.07] hover:text-txt-soft",
                      )}
                    >
                      <Icon className="size-[17px]" strokeWidth={1.8} />
                      <ChevronDown
                        className="absolute right-[1px] bottom-[1px] size-[11px] rounded-sm bg-ink-900 p-[1px] text-txt-mute"
                        strokeWidth={3}
                      />
                    </button>
                  </Popover.Trigger>

                  <Popover.Portal>
                    <Popover.Content
                      side="right"
                      align="start"
                      sideOffset={8}
                      className="z-50 w-[214px] rounded-lg border border-line bg-ink-800 p-1 shadow-[0_28px_60px_-20px_rgba(0,0,0,0.95)]"
                    >
                      <p className="px-2 py-1 text-micro font-semibold uppercase tracking-[0.06em] text-txt-dim">
                        Kiểu vùng chọn
                      </p>
                      {SELECTION_MODES.map((mode) => {
                        const ModeIcon = MODE_ICON[mode.value];
                        const on = selectionMode === mode.value;
                        return (
                          <Popover.Close asChild key={mode.value}>
                            <button
                              onClick={() => setSelectionMode(mode.value)}
                              title={mode.hint}
                              className={cn(
                                "flex h-[30px] w-full items-center gap-2 rounded-md px-2 text-body transition",
                                on
                                  ? "bg-accent-500 text-white"
                                  : "text-txt-soft hover:bg-white/[0.06] hover:text-txt",
                              )}
                            >
                              <ModeIcon className="size-3.5 shrink-0" strokeWidth={1.9} />
                              <span className="flex-1 text-left">{mode.label}</span>
                              {on && <Check className="size-3 shrink-0" strokeWidth={2.5} />}
                            </button>
                          </Popover.Close>
                        );
                      })}
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              );
            }

            return (
              <Tip
                key={key}
                content={`${label} (${hint})`}
                side="right"
              >
                <button
                  onClick={() => {
                    setTool(key);
                    if (key === "bubble") openBubbleDrawer();
                  }}
                  aria-label={label}
                  aria-pressed={active}
                  className={cn(
                    "grid size-[34px] place-items-center rounded-lg transition-colors",
                    active
                      ? "bg-accent-500 text-white"
                      : "text-txt-dim hover:bg-white/[0.07] hover:text-txt-soft",
                  )}
                >
                  <Icon className="size-[17px]" strokeWidth={1.8} />
                </button>
              </Tip>
            );
          })}
        </div>
      ))}

      <div className="mt-auto flex flex-col items-center gap-1">
        <span className="my-1 h-px w-5 bg-line-soft" />
        <Tip content={`Xoá vùng chọn (${shortcuts["sel.erase"]})`} side="right">
          <button
            aria-label="Xoá vùng chọn"
            onClick={() => void eraseSelection()}
            disabled={!canErase}
            className="grid size-[34px] place-items-center rounded-lg text-txt-dim transition hover:bg-white/[0.07] hover:text-txt disabled:opacity-40"
          >
            <Trash2 className="size-[17px]" strokeWidth={1.8} />
          </button>
        </Tip>
      </div>
    </aside>
  );
}
