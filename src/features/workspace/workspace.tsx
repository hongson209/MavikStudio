import { ChapterBar } from "./chapter-bar";
import { ToolOptions } from "./tool-options";
import { PageStrip } from "./page-strip";
import { CanvasStage } from "./canvas-stage";
import { useAppStore } from "@/store/useAppStore";

export function Workspace() {
  const pageStripOpen = useAppStore((s) => s.pageStripOpen);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-line-soft bg-ink-900 shadow-[0_18px_40px_-28px_rgba(0,0,0,0.9)]">
      <ToolOptions />
      <ChapterBar />
      <div className="flex min-h-0 flex-1">
        {pageStripOpen && <PageStrip />}
        <CanvasStage />
      </div>
    </div>
  );
}
