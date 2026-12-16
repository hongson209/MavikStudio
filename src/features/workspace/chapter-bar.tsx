import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  FileText,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";

export function ChapterBar() {
  const {
    tabOpen,
    closeTab,
    currentPage,
    totalPages,
    nextPage,
    prevPage,
    zoom,
    zoomIn,
    zoomOut,
    chapters,
    activeChapterId,
    openChapterFromUi,
    fitZoom,
    setFitZoom,
    toggleFocusMode,
  } = useAppStore(
    useShallow((s) => ({
      tabOpen: s.tabOpen,
      closeTab: s.closeTab,
      currentPage: s.currentPage,
      totalPages: s.totalPages,
      nextPage: s.nextPage,
      prevPage: s.prevPage,
      zoom: s.zoom,
      zoomIn: s.zoomIn,
      zoomOut: s.zoomOut,
      chapters: s.chapters,
      activeChapterId: s.activeChapterId,
      openChapterFromUi: s.openChapterFromUi,
      fitZoom: s.fitZoom,
      setFitZoom: s.setFitZoom,
      toggleFocusMode: s.toggleFocusMode,
    })),
  );

  const chapter = chapters.find((c) => c.id === activeChapterId);
  const chapterName = chapter?.name ?? "Chưa mở chương nào";

  return (
    <div className="flex h-[34px] shrink-0 items-center gap-2 border-b border-line-soft bg-ink-900/70 pl-2 pr-1.5">
      {tabOpen ? (
        <div className="flex h-[23px] max-w-[280px] items-center gap-1.5 rounded-md bg-ink-750 pl-2 pr-1 ring-1 ring-inset ring-line">
          <FileText className="size-3 shrink-0 text-accent-400" />
          <select
            value={activeChapterId ?? ""}
            onChange={(e) => void openChapterFromUi(e.target.value)}
            className="min-w-0 max-w-[180px] cursor-pointer appearance-none truncate bg-transparent text-body-sm font-medium text-txt outline-none"
            aria-label="Chọn chương"
          >
            {chapters.length === 0 && <option value="">{chapterName}</option>}
            {chapters.map((c) => (
              <option key={c.id} value={c.id} className="bg-ink-800">
                {c.name}
              </option>
            ))}
          </select>
          <ChevronDown className="size-2.5 shrink-0 text-txt-dim" />
          <span className="shrink-0 rounded-sm bg-white/[0.06] px-1 text-caption text-txt-dim">
            {totalPages}
          </span>
          <button
            onClick={closeTab}
            aria-label="Đóng tab"
            className="ml-0.5 grid size-[15px] place-items-center rounded-sm text-txt-dim transition hover:bg-white/10 hover:text-txt"
          >
            <X className="size-2.5" />
          </button>
        </div>
      ) : (
        <span className="pl-1 text-body-sm text-txt-dim">Chưa mở trang nào</span>
      )}

      <div className="ml-auto flex items-center gap-1">
        <div className="flex items-center gap-0.5 rounded-md bg-white/[0.03] p-0.5 ring-1 ring-inset ring-line-soft">
          <button
            onClick={prevPage}
            disabled={currentPage <= 1}
            aria-label="Trang trước"
            className="grid size-[20px] place-items-center rounded-sm text-txt-mute transition hover:bg-white/[0.07] hover:text-txt disabled:opacity-30"
          >
            <ChevronLeft className="size-3" />
          </button>
          <span className="min-w-[46px] text-center text-caption tabular-nums">
            <span className="font-semibold text-txt">{currentPage}</span>
            <span className="text-txt-dim"> / {totalPages}</span>
          </span>
          <button
            onClick={nextPage}
            disabled={currentPage >= totalPages}
            aria-label="Trang sau"
            className="grid size-[20px] place-items-center rounded-sm text-txt-mute transition hover:bg-white/[0.07] hover:text-txt disabled:opacity-30"
          >
            <ChevronRight className="size-3" />
          </button>
        </div>

        <div className="flex items-center gap-0.5 rounded-md bg-white/[0.03] p-0.5 ring-1 ring-inset ring-line-soft">
          <button
            onClick={zoomOut}
            aria-label="Thu nhỏ"
            className="grid size-[20px] place-items-center rounded-sm text-txt-mute transition hover:bg-white/[0.07] hover:text-txt"
          >
            <ZoomOut className="size-3" />
          </button>
          <button
            onClick={() => setFitZoom(true)}
            title="Vừa khung"
            className={cn(
              "flex h-[20px] items-center gap-0.5 rounded-sm px-1 text-caption tabular-nums transition hover:bg-white/[0.07]",
              fitZoom ? "text-accent-300" : "text-txt-soft",
            )}
          >
            {fitZoom ? "Vừa" : `${zoom}%`}
            <ChevronDown className="size-2.5 text-txt-dim" />
          </button>
          <button
            onClick={zoomIn}
            aria-label="Phóng to"
            className="grid size-[20px] place-items-center rounded-sm text-txt-mute transition hover:bg-white/[0.07] hover:text-txt"
          >
            <ZoomIn className="size-3" />
          </button>
        </div>

        <button
          onClick={toggleFocusMode}
          aria-label="Chế độ tập trung"
          title="Tập trung (Tab)"
          className="grid size-[22px] place-items-center rounded-md text-txt-mute transition hover:bg-white/[0.07] hover:text-txt"
        >
          <Maximize2 className="size-3" />
        </button>
      </div>
    </div>
  );
}
