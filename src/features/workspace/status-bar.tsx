import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import { SELECTION_MODES } from "@/data/config";

const TOOL_NAME: Record<string, string> = {
  move: "Di chuyển",
  select: "Vùng chọn",
  wand: "Đũa thần AI",
  brush: "Cọ vẽ",
  clone: "Cọ sao chép",
  erase: "Cọ xóa LaMa",
  gradient: "Chuyển sắc",
  eyedropper: "Hút màu",
  line: "Đường & cong",
  text: "Chữ",
  bong: "Bong bóng",
  bubble: "Bong bóng",
  sfx: "Hiệu ứng SFX",
  image: "Chèn ảnh",
};

export function StatusBar() {
  // Chọn từng trường — thanh này hiện ở mọi màn, subscribe cả store thì mỗi
  // thay đổi nhỏ (một nét cọ, một khối chữ) đều vẽ lại nó.
  const stage = useAppStore((s) => s.stage);
  const percent = useAppStore((s) => s.percent);
  const currentPage = useAppStore((s) => s.currentPage);
  const totalPages = useAppStore((s) => s.totalPages);
  const cancelTranslation = useAppStore((s) => s.cancelTranslation);
  const lastMessage = useAppStore((s) => s.lastMessage);
  const lastError = useAppStore((s) => s.lastError);
  const zoom = useAppStore((s) => s.zoom);
  const selectionMode = useAppStore((s) => s.selectionMode);
  const tool = useAppStore((s) => s.tool);
  const eraseQueue = useAppStore((s) => s.eraseQueue);

  const running = stage !== "idle" && stage !== "done" && stage !== "error";
  const modeLabel = SELECTION_MODES.find((m) => m.value === selectionMode)?.label;

  const label =
    stage === "idle"
      ? "Chưa chạy"
      : stage === "loading"
        ? "Đang chuẩn bị…"
        : stage === "ocr"
          ? "Đang đọc chữ"
          : stage === "translating"
            ? "Đang dịch"
            : stage === "erase"
              ? "Đang xoá chữ gốc"
              : stage === "render"
                ? "Đang chèn bản dịch"
                : stage === "post"
                  ? "Đang xử lý kết quả…"
                  : stage === "error"
                    ? "Có lỗi"
                    : "Hoàn tất";

  return (
    <div className="relative flex h-[30px] shrink-0 items-center gap-3 border-t border-line-soft bg-ink-900 px-3">
      <div className="flex min-w-0 items-center gap-1.5">
        {running ? (
          <Loader2 className="size-3 shrink-0 animate-spin text-accent-400" />
        ) : (
          <span
            className={cn(
              "dot",
              stage === "done" && "dot-ok",
              stage === "error" && "dot-bad",
              stage !== "done" && stage !== "error" && "bg-ink-500",
            )}
          />
        )}
        <span className="truncate text-caption text-txt-soft">
          {lastError && stage === "error" ? lastError : lastMessage || label}
        </span>
        <span className="text-caption text-txt-dim">
          · Trang {currentPage}/{totalPages}
        </span>
        {eraseQueue > 0 && (
          <span className="flex shrink-0 items-center gap-1 rounded-full bg-accent-500/15 px-1.5 text-caption font-medium text-accent-200">
            <Loader2 className="size-2.5 animate-spin" />
            Đang xử lý · {eraseQueue} nét cọ
          </span>
        )}
      </div>

      <div className="hidden h-[4px] w-[170px] shrink-0 overflow-hidden rounded-full bg-white/[0.06] sm:block">
        <div
          className="h-full rounded-full bg-accent-500 transition-[width] duration-500 ease-out"
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="shrink-0 text-caption font-medium tabular-nums text-txt-mute">
        {Math.round(percent)}%
      </span>

      {running && (
        <>
          <button
            onClick={() => void cancelTranslation()}
            className="h-[20px] shrink-0 rounded-md px-1.5 text-caption font-medium text-txt-mute ring-1 ring-inset ring-line transition hover:bg-white/[0.05] hover:text-txt"
          >
            Huỷ
          </button>
        </>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-2.5 text-caption text-txt-dim">
        <span className="hidden lg:inline">
          {tool === "select" ? `Vùng chọn · ${modeLabel}` : (TOOL_NAME[tool] ?? tool)}
        </span>
        <span className="h-3 w-px bg-line" />
        <span className="tabular-nums">{zoom}%</span>
      </div>

    </div>
  );
}
