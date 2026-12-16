import { useCallback, useEffect, useRef } from "react";
import { TitleBar } from "@/features/shell/title-bar";
import { NavRail } from "@/features/shell/nav-rail";
import { ToolRail } from "@/features/shell/tool-rail";
import { ActionBar } from "@/features/workspace/action-bar";
import { Workspace } from "@/features/workspace/workspace";
import { ProjectLibrary } from "@/features/views/home-empty";
import { StatusBar } from "@/features/workspace/status-bar";
import { RightPanel } from "@/features/inspector/right-panel";
import { SplashScreen } from "@/features/splash/splash-screen";
import { SecondaryView } from "@/features/views/secondary-views";
import { ProviderDialog } from "@/features/providers/provider-dialog";
import { ToolDialogs } from "@/features/tools/tool-dialogs";
import { BubbleDrawer } from "@/features/workspace/bubble-drawer";
import { ToastHost } from "@/components/ui/toast-host";
import { ErrorBoundary } from "@/components/error-boundary";
import { api, assetUrl, inTauri, onDownload, onModelsChanged, type DownloadProgress } from "@/lib/bridge";
import { matches } from "@/data/shortcuts";
import { useAppStore } from "@/store/useAppStore";

export default function App() {
  const nav = useAppStore((s) => s.nav);
  const inEditor = useAppStore((s) => s.nav === "home" && s.tabOpen);
  const openImport = useAppStore((s) => s.openImport);
  const toolRailOpen = useAppStore((s) => s.toolRailOpen);
  const toggleFocusMode = useAppStore((s) => s.toggleFocusMode);
  const toggleAllPanels = useAppStore((s) => s.toggleAllPanels);
  const rightWidth = useAppStore((s) => s.rightWidth);
  const setRightWidth = useAppStore((s) => s.setRightWidth);
  const dragging = useRef(false);

  const loadRealModels = useAppStore((s) => s.loadRealModels);
  const loadFonts = useAppStore((s) => s.loadFonts);
  const fonts = useAppStore((s) => s.fonts);
  const toast = useAppStore((s) => s.toast);
  const splashDone = useAppStore((s) => s.splashDone);

  useEffect(() => { void loadFonts(); }, [loadFonts]);
  useEffect(() => {
    const sheet = document.createElement("style");
    sheet.textContent = fonts.filter((font) => font.path && !font.builtin).map((font) => {
      const format = font.path.toLowerCase().endsWith(".otf") ? "opentype" : "truetype";
      return `@font-face{font-family:${JSON.stringify(font.name)};src:url(${JSON.stringify(assetUrl(font.path))}) format("${format}");font-display:swap}`;
    }).join("\n");
    document.head.appendChild(sheet);
    return () => sheet.remove();
  }, [fonts]);

  useEffect(() => {
    if (!inTauri || !splashDone) return;
    let active = true;
    void api.info().then(({ nvidia }) => {
      if (active && nvidia) toast(`${nvidia.name} · vào Model để cài ONNX Runtime NVIDIA. Cần CUDA 13 và cuDNN 9.`, "info");
    }).catch(() => {});
    return () => { active = false; };
  }, [splashDone, toast]);

  /* Nạp danh sách model do màn khởi động điều phối — ở đây chỉ giữ listener.
     Vẫn đọc một lần khi mount để cửa sổ mở lại sau khi tải model luôn đúng. */
  useEffect(() => {
    void loadRealModels();
  }, [loadRealModels]);

  /* Tiến độ tải model/runtime là byte thật từ Rust — hiện thẳng vào panel. */
  useEffect(() => {
    const offDl = onDownload((p: DownloadProgress) =>
      useAppStore.setState((s) => ({ downloading: { ...s.downloading, [p.id]: p } })),
    );
    const offChanged = onModelsChanged((id) => {
      void useAppStore.getState().loadRealModels();
      const info = useAppStore.getState().realModels.find((m) => m.id === id);
      if (info) toast(`${info.title} đã sẵn sàng`, "ok");
    });
    return () => {
      offDl();
      offChanged();
    };
  }, [toast]);

  /* Phím tắt — đọc từ cấu hình người dùng (Cài đặt → Phím tắt). */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (el?.isContentEditable) return;
      const st = useAppStore.getState();
      if (st.nav !== "home" || !st.tabOpen) return;
      const map = st.shortcuts;
      const hit = (id: string) => matches(e, map[id] ?? "");

      if (hit("view.focus")) {
        e.preventDefault();
        toggleFocusMode();
        return;
      }
      if (hit("view.panels")) {
        e.preventDefault();
        toggleAllPanels();
        return;
      }
      if (hit("edit.undo")) {
        e.preventDefault();
        void st.undoErase();
        return;
      }
      if (hit("edit.undo5")) {
        e.preventDefault();
        void st.undoSteps(5);
        return;
      }
      if (hit("edit.reset")) {
        e.preventDefault();
        void st.resetErase();
        return;
      }
      const modes: [string, "rect" | "ellipse" | "polygon" | "smart"][] = [
        ["sel.mode.rect", "rect"],
        ["sel.mode.ellipse", "ellipse"],
        ["sel.mode.polygon", "polygon"],
        ["sel.mode.lasso", "polygon"],
        ["sel.mode.smart", "smart"],
      ];
      for (const [id, mode] of modes) {
        if (hit(id)) {
          e.preventDefault();
          st.setSelectionMode(mode);
          return;
        }
      }
      if (hit("sel.clear")) {
        if (!st.selection) return;
        e.preventDefault();
        st.setSelection(null);
        return;
      }
      if (hit("sel.erase")) {
        if (!st.selection) return;
        e.preventDefault();
        void st.eraseSelection();
        return;
      }
      if (hit("sel.captureText") && st.selection?.kind === "smart") {
        e.preventDefault();
        st.captureSmartText();
        return;
      }
      if (hit("page.next")) {
        e.preventDefault();
        st.nextPage();
        return;
      }
      if (hit("page.prev")) {
        e.preventDefault();
        st.prevPage();
        return;
      }
      if (hit("zoom.fit")) {
        e.preventDefault();
        st.setFitZoom(true);
        return;
      }
      if (hit("zoom.in")) {
        e.preventDefault();
        st.zoomIn();
        return;
      }
      if (hit("zoom.out")) {
        e.preventDefault();
        st.zoomOut();
        return;
      }
      const tools: [string, Parameters<typeof st.setTool>[0]][] = [
        ["tool.move", "move"],
        ["tool.select", "select"],
        ["tool.brush", "brush"],
        ["tool.clone", "clone"],
        ["tool.erase", "erase"],
        ["tool.wand", "wand"],
        ["tool.line", "line"],
        ["tool.gradient", "gradient"],
        ["tool.text", "text"],
        ["tool.bubble", "bubble"],
        ["tool.sfx", "sfx"],
        ["tool.image", "image"],
        ["tool.eyedropper", "eyedropper"],
      ];
      for (const [id, key] of tools) {
        if (hit(id)) {
          e.preventDefault();
          st.setTool(key);
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFocusMode, toggleAllPanels]);

  /* Kéo thanh chia để đổi chiều rộng panel phải.
     Trong lúc kéo chỉ đổi biến CSS trên phần tử gốc — không set state, nên
     không có một lần render React nào cho mỗi frame; nhả tay mới ghi vào store. */
  const rootRef = useRef<HTMLDivElement>(null);
  const onDragStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const root = rootRef.current;
      if (!root) return;
      dragging.current = true;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      let last = useAppStore.getState().rightWidth;
      let frame = 0;

      const apply = (x: number) => {
        const w = Math.min(460, Math.max(268, Math.round(window.innerWidth - x)));
        last = w;
        root.style.setProperty("--right-w", `${w}px`);
      };
      const move = (ev: PointerEvent) => {
        if (!dragging.current || frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          apply(ev.clientX);
        });
      };
      const up = () => {
        dragging.current = false;
        if (frame) cancelAnimationFrame(frame);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        setRightWidth(last);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    },
    [setRightWidth],
  );

  return (
    <div
      ref={rootRef}
      className="flex h-screen w-screen flex-col overflow-hidden bg-ink-925"
      style={{ "--right-w": `${rightWidth}px` } as React.CSSProperties}
    >
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <NavRail />

        {inEditor ? (
          <>
            {toolRailOpen && <ToolRail />}
            <main className="flex min-w-0 flex-1 flex-col bg-ink-925">
              <ActionBar
                onOpenImage={() => openImport("files")}
                onOpenFolder={() => openImport("folder")}
                onPasteLink={() => openImport("url")}
              />
              <div className="flex min-h-0 flex-1 px-2 pt-2 pb-2">
                <ErrorBoundary area="Khung vẽ">
                  <Workspace />
                </ErrorBoundary>
              </div>
            </main>

            <div
              onPointerDown={onDragStart}
              role="separator"
              aria-orientation="vertical"
              aria-label="Kéo để đổi chiều rộng bảng"
              className="group relative w-[3px] shrink-0 cursor-col-resize"
            >
              <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-line-soft transition group-hover:bg-accent-500/60" />
            </div>

            <ErrorBoundary area="Bảng bên phải">
              <RightPanel />
            </ErrorBoundary>
          </>
        ) : nav === "home" || nav === "projects" ? (
          <ProjectLibrary />
        ) : (
          <ErrorBoundary area="Trang này">
            <SecondaryView nav={nav} />
          </ErrorBoundary>
        )}
      </div>

      {inEditor && <StatusBar />}

      <ProviderDialog />
      <ToolDialogs />
      <BubbleDrawer />
      <ToastHost />
      <SplashScreen />
    </div>
  );
}
