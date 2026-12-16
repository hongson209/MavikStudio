import { Crop, FileDown, FolderOpen, ImagePlus, Link2, Play, Square, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

type Props = {
  onOpenImage: () => void;
  onOpenFolder: () => void;
  onPasteLink: () => void;
};

function Action({
  icon,
  label,
  primary,
  compact,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  primary?: boolean;
  compact?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-body-sm font-medium transition-colors",
        "outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60",
        primary
          ? "btn-primary text-white"
          : "bg-white/[0.04] text-txt-soft ring-1 ring-inset ring-line-soft hover:bg-white/[0.07] hover:text-txt",
      )}
    >
      {icon}
      <span className={compact ? "hidden xl:inline" : undefined}>{label}</span>
    </button>
  );
}

export function ActionBar({ onOpenImage, onOpenFolder, onPasteLink }: Props) {
  const stage = useAppStore((s) => s.stage);
  const start = useAppStore((s) => s.startTranslation);
  const cancel = useAppStore((s) => s.cancelTranslation);
  const activeChapterId = useAppStore((s) => s.activeChapterId);
  const openToolDialog = useAppStore((s) => s.openToolDialog);
  const running =
    stage === "loading" ||
    stage === "ocr" ||
    stage === "translating" ||
    stage === "erase" ||
    stage === "render" ||
    stage === "post";

  return (
    <div className="flex h-[40px] shrink-0 items-center gap-1.5 px-2 pt-2">
      <Action
        primary
        compact
        icon={<ImagePlus className="size-3.5" />}
        label="Mở ảnh truyện"
        onClick={onOpenImage}
      />
      <Action
        compact
        icon={<FolderOpen className="size-3.5" />}
        label="Mở thư mục"
        onClick={onOpenFolder}
      />
      <Action
        compact
        icon={<Link2 className="size-3.5" />}
        label="Dán link"
        onClick={onPasteLink}
      />

      <div className="ml-auto flex items-center gap-1.5">
        <Action
          icon={<Crop className="size-3.5" />}
          label="Trang"
          onClick={() => openToolDialog("pages")}
        />
        <Action
          icon={<FileDown className="size-3.5" />}
          label="Xuất bản"
          onClick={() => openToolDialog("export")}
        />
        {running ? (
          <button
            onClick={() => void cancel()}
            className="flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-white/[0.07] px-2.5 text-body-sm font-medium text-txt ring-1 ring-inset ring-line transition hover:bg-white/[0.12]"
          >
            <Square className="size-3" fill="currentColor" strokeWidth={0} />
            Huỷ dịch
          </button>
        ) : (
          <button
            onClick={() => void start()}
            disabled={!activeChapterId}
            className="flex h-[28px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md bg-accent-500/15 px-2.5 text-body-sm font-medium text-accent-200 ring-1 ring-inset ring-accent-500/30 transition hover:bg-accent-500/25 disabled:opacity-40"
          >
            <Zap className="size-3.5" fill="currentColor" strokeWidth={0} />
            Dịch cả chương
            <Play className="size-3 text-accent-300/70" />
          </button>
        )}
      </div>
    </div>
  );
}
