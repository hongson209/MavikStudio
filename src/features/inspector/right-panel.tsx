import {
  Cpu,
  Gem,
  PanelRightOpen,
  RotateCcw,
  ScanText,
  Sparkles,
  Type,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { RightTab } from "@/store/useAppStore";
import { useAppStore } from "@/store/useAppStore";
import { Button } from "@/components/ui/button";
import { TranslatePanel } from "./panels/translate-panel";
import { TextStylePanel } from "./panels/text-style-panel";
import { AiToolsPanel } from "./panels/ai-tools-panel";
import { ModelPanel } from "./panels/model-panel";

const TABS: { key: RightTab; label: string; icon: typeof Sparkles }[] = [
  { key: "dich", label: "Dịch", icon: Sparkles },
  { key: "chu", label: "Chữ", icon: Type },
  { key: "ai", label: "AI", icon: Gem },
  { key: "model", label: "Model", icon: Cpu },
];

const PANES: Record<RightTab, React.ReactNode> = {
  dich: <TranslatePanel />,
  chu: <TextStylePanel />,
  ai: <AiToolsPanel />,
  model: <ModelPanel />,
};

export function RightPanel() {
  // Chọn từng trường: bảng này có 4 pane luôn mounted, subscribe cả store thì
  // mỗi nét cọ / mỗi khối chữ đổi là cả 4 pane vẽ lại.
  const rightTab = useAppStore((s) => s.rightTab);
  const setRightTab = useAppStore((s) => s.setRightTab);
  const rightOpen = useAppStore((s) => s.rightOpen);
  const toggleRight = useAppStore((s) => s.toggleRight);
  const startTranslation = useAppStore((s) => s.startTranslation);
  const autoOcrAndErase = useAppStore((s) => s.autoOcrAndErase);
  const busyErase = useAppStore((s) => s.busyErase);
  const hasPage = useAppStore((s) => Boolean(s.activePageId));
  const resetSettings = useAppStore((s) => s.resetSettings);

  if (!rightOpen) {
    return (
      <div data-text-inspector="" className="flex w-[30px] shrink-0 flex-col items-center border-l border-line-soft bg-ink-950/60 py-2">
        <button
          onClick={toggleRight}
          aria-label="Mở bảng cài đặt"
          className="grid size-[24px] place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
        >
          <PanelRightOpen className="size-4" />
        </button>
        <div className="mt-3 flex flex-col gap-2">
          {TABS.map(({ key, icon: Icon }) => (
            <button
              key={key}
              onClick={() => {
                setRightTab(key);
                toggleRight();
              }}
              aria-label={key}
              className="grid size-[26px] place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-accent-300"
            >
              <Icon className="size-[15px]" />
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <aside
      data-text-inspector=""
      className="flex shrink-0 flex-col border-l border-line-soft bg-ink-950/60"
      style={{ width: "var(--right-w, 308px)" }}
    >
      <div className="flex h-[38px] shrink-0 items-center border-b border-line-soft pr-1">
        <div className="flex flex-1 items-stretch self-stretch">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              onClick={() => setRightTab(key)}
              aria-pressed={rightTab === key}
              className={cn(
                "relative flex flex-1 flex-col items-center justify-center gap-0.5 text-micro font-medium transition-colors duration-150",
                rightTab === key ? "text-accent-300" : "text-txt-dim hover:text-txt-soft",
              )}
            >
              <Icon className="size-[14px]" strokeWidth={1.9} />
              {label}
              {rightTab === key && (
                <span className="absolute inset-x-2 bottom-0 h-[1.5px] rounded-t-full bg-accent-400" />
              )}
            </button>
          ))}
        </div>
        <button
          onClick={resetSettings}
          aria-label="Đặt lại cài đặt"
          title="Đặt lại"
          className="grid size-[22px] shrink-0 place-items-center rounded-md text-txt-dim transition hover:bg-white/[0.06] hover:text-txt"
        >
          <RotateCcw className="size-3" />
        </button>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
        <div key={rightTab}>{PANES[rightTab]}</div>
        {rightTab === "dich" && <div className="mt-4 border-t border-line-soft pt-3">
        <button
          onClick={() => void autoOcrAndErase()}
          disabled={busyErase || !hasPage}
          title="Nhận diện chữ theo ngôn ngữ đã chọn, rồi vá nền bằng LaMa"
          className="mb-1.5 flex h-[29px] w-full items-center justify-center gap-1.5 rounded-md bg-white/[0.05] text-body-sm font-medium text-txt-soft ring-1 ring-inset ring-line transition hover:bg-white/[0.09] hover:text-txt disabled:cursor-not-allowed disabled:opacity-45"
        >
          <ScanText className="size-3.5" />
          {busyErase ? "Đang nhận diện & xoá…" : "Nhận diện & xoá chữ (trang này)"}
        </button>
        <Button
          variant="primary"
          className="h-8 w-full justify-center text-body font-medium"
          onClick={() => void startTranslation()}
        >
          <Sparkles className="size-3.5" />
          Bắt đầu dịch
          <svg viewBox="0 0 16 16" className="ml-auto size-4" fill="none">
            <path
              d="M2.5 8h11M9.5 4l4 4-4 4"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Button>
        </div>}
      </div>
    </aside>
  );
}
