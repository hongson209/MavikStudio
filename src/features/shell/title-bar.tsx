import { useEffect, useState } from "react";
import {
  Columns2,
  Copy,
  Expand,
  Maximize2,
  Minimize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Shrink,
  Settings,
  Square,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";
import { appWindow } from "@/lib/window";
import { matches } from "@/data/shortcuts";
import { useAppStore } from "@/store/useAppStore";

export function TitleBar() {
  const setNav = useAppStore((s) => s.setNav);
  const nav = useAppStore((s) => s.nav);
  const tabOpen = useAppStore((s) => s.tabOpen);
  const toolRailOpen = useAppStore((s) => s.toolRailOpen);
  const toggleToolRail = useAppStore((s) => s.toggleToolRail);
  const rightOpen = useAppStore((s) => s.rightOpen);
  const toggleRight = useAppStore((s) => s.toggleRight);
  const pageStripOpen = useAppStore((s) => s.pageStripOpen);
  const togglePageStrip = useAppStore((s) => s.togglePageStrip);
  const focusMode = useAppStore((s) => s.focusMode);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const [maximized, setMaximized] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const fullscreenShortcut = useAppStore((s) => s.shortcuts["view.fullscreen"]);
  const isEditor = nav === "home" && tabOpen;

  useEffect(() => {
    const sync = () => { void appWindow.isFullscreen().then(setFullscreen).catch(() => {}); };
    let toggling = false;
    const onKey = (event: KeyboardEvent) => {
      const binding = useAppStore.getState().shortcuts["view.fullscreen"];
      if (event.defaultPrevented || (!matches(event, binding) &&
        !(binding === "F11" && matches(event, "F12")))) return;
      event.preventDefault();
      // toggleFullscreen có thể bị race khi bấm nhanh — dùng isFullscreen +
      // setFullscreen để trạng thái luôn đi đúng một hướng.
      if (event.repeat || toggling) return;
      toggling = true;
      void (async () => {
        try {
          const next = !(await appWindow.isFullscreen());
          await appWindow.setFullscreen(next);
          setFullscreen(next);
        } catch { /* bỏ qua */ } finally { toggling = false; }
      })();
    };
    sync();
    document.addEventListener("fullscreenchange", sync);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", sync);
    };
  }, []);

  useEffect(() => {
    void appWindow.isMaximized().then(setMaximized).catch(() => setMaximized(false));
    let disposed = false;
    let unsubscribe: (() => void) | null = null;
    void appWindow
      .onResized(() => {
        if (disposed) return;
        void appWindow.isMaximized().then(setMaximized).catch(() => {});
      })
      .then((un) => {
        if (disposed) un?.();
        else unsubscribe = un ?? null;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  return (
    <header className="drag relative z-30 flex h-[42px] shrink-0 items-center gap-3 border-b border-line-soft bg-ink-950/70 px-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="text-lead font-semibold tracking-[-0.01em] text-white">
          Mavik Studio
        </span>
      </div>

      {isEditor && (
        <div className="no-drag ml-3 flex items-center gap-0.5">
          <Tip content="Ẩn/hiện thanh công cụ trái  (Tab)">
            <button
              onClick={toggleToolRail}
              aria-pressed={toolRailOpen}
              aria-label="Thanh công cụ trái"
              className={cn(
                "grid size-[24px] place-items-center rounded-md transition-colors",
                toolRailOpen
                  ? "bg-white/[0.07] text-accent-300"
                  : "text-txt-dim hover:bg-white/[0.05] hover:text-txt-soft",
              )}
            >
              {toolRailOpen ? (
                <PanelLeftClose className="size-[13px]" />
              ) : (
                <PanelLeftOpen className="size-[13px]" />
              )}
            </button>
          </Tip>
          <Tip content="Ẩn/hiện dải trang">
            <button
              onClick={togglePageStrip}
              aria-pressed={pageStripOpen}
              aria-label="Dải trang"
              className={cn(
                "grid size-[24px] place-items-center rounded-md transition-colors",
                pageStripOpen
                  ? "bg-white/[0.07] text-accent-300"
                  : "text-txt-dim hover:bg-white/[0.05] hover:text-txt-soft",
              )}
            >
              <Columns2 className="size-[13px]" />
            </button>
          </Tip>
          <Tip content="Ẩn/hiện bảng cấp phải">
            <button
              onClick={toggleRight}
              aria-pressed={rightOpen}
              aria-label="Bảng cấp phải"
              className={cn(
                "grid size-[24px] place-items-center rounded-md transition-colors",
                rightOpen
                  ? "bg-white/[0.07] text-accent-300"
                  : "text-txt-dim hover:bg-white/[0.05] hover:text-txt-soft",
              )}
            >
              {rightOpen ? (
                <PanelRightClose className="size-[13px]" />
              ) : (
                <PanelRightOpen className="size-[13px]" />
              )}
            </button>
          </Tip>
          <span className="mx-1 h-3.5 w-px bg-line-soft" />
          <Tip content="Chế độ tập trung  (Ctrl+Shift+F)">
            <button
              onClick={toggleFocusMode}
              aria-pressed={focusMode}
              aria-label="Chế độ tập trung"
              className={cn(
                "grid size-[24px] place-items-center rounded-md transition-colors",
                focusMode
                  ? "bg-white/[0.07] text-accent-300"
                  : "text-txt-dim hover:bg-white/[0.05] hover:text-txt-soft",
              )}
            >
              {focusMode ? (
                <Minimize2 className="size-[13px]" />
              ) : (
                <Maximize2 className="size-[13px]" />
              )}
            </button>
          </Tip>
        </div>
      )}

      <div className="no-drag ml-auto flex items-center gap-1">
        <Tip content={`${fullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"} (${fullscreenShortcut})`}>
          <Button variant="ghost" size="iconSm" aria-label={fullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
            onClick={() => void appWindow.toggleFullscreen().then(() => appWindow.isFullscreen()).then(setFullscreen).catch(() => {})}>
            {fullscreen ? <Shrink className="size-[15px]" /> : <Expand className="size-[15px]" />}
          </Button>
        </Tip>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Cài đặt"
          onClick={() => setNav("settings")}
        >
          <Settings className="size-[15px]" />
        </Button>
        <span className="mx-1.5 h-3.5 w-px bg-line" />
        <Button variant="ghost" size="iconSm" aria-label="Thu nhỏ" onClick={appWindow.minimize}>
          <Minus className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label={maximized ? "Thu về cửa sổ" : "Phóng to"}
          onClick={appWindow.toggleMaximize}
        >
          {maximized ? <Copy className="size-3 -scale-x-100" /> : <Square className="size-2.5" />}
        </Button>
        <Button
          variant="ghost"
          size="iconSm"
          aria-label="Đóng"
          onClick={appWindow.close}
          className="hover:bg-[#b96a6d] hover:text-white"
        >
          <X className="size-4" />
        </Button>
      </div>
    </header>
  );
}
