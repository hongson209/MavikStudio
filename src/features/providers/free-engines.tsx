import { BadgeCheck, FolderOpen, Languages, ScanText, Wifi, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { FREE_ENGINES } from "@/data/config";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";

/** Bộ máy offline tương ứng với gói model trong tab Model. */
const PACK_OF: Record<string, string> = {
  tesseract: "ocr-tess",
  "manga-ocr": "ocr-jp",
  rapidocr: "ocr-rapid",
};

/**
 * Bộ máy miễn phí: không cần key, không cần thẻ.
 * Dịch chạy qua mạng (không tải gì). OCR là gói tải riêng, bấm Tải ngay tại đây.
 */
export function FreeEngines() {
  const { freeEngine, setFreeEngine, freeOcr, setFreeOcr, models, openModelFolder } =
    useAppStore(
      useShallow((s) => ({
        freeEngine: s.freeEngine,
        setFreeEngine: s.setFreeEngine,
        freeOcr: s.freeOcr,
        setFreeOcr: s.setFreeOcr,
        models: s.models,
        openModelFolder: s.openModelFolder,
      })),
    );

  const translate = FREE_ENGINES.filter((e) => e.kind === "translate");
  const ocr = FREE_ENGINES.filter((e) => e.kind === "ocr");

  return (
    <div className="flex flex-col gap-2.5">
      <Group icon={Languages} title="Dịch miễn phí" hint="chạy qua mạng">
        {translate.map((e) => (
          <EngineRow
            key={e.id}
            name={e.name}
            note={e.note}
            quality={e.quality}
            online
            active={freeEngine === e.id}
            onClick={() => setFreeEngine(freeEngine === e.id ? null : e.id)}
          />
        ))}
      </Group>

      <Group icon={ScanText} title="OCR miễn phí" hint="tải khi dùng">
        {ocr.map((e) => {
          const pack = models.find((m) => m.id === PACK_OF[e.id]);
          // Manga OCR chạy qua engine của bản cũ (đã có model trong ComicTranslate),
          // không phụ thuộc gói ocr-jp trong tab Model.
          const installed = e.id === "manga-ocr" ? true : !pack || pack.installed;
          return (
            <EngineRow
              key={e.id}
              name={e.name}
              note={e.note}
              quality={e.quality}
              online={false}
              active={freeOcr === e.id}
              installed={installed}
              size={pack ? `${pack.mb} MB` : undefined}
              onClick={() => installed && setFreeOcr(freeOcr === e.id ? null : e.id)}
              onDownload={
                pack && e.id !== "manga-ocr"
                  ? () => void openModelFolder(pack.id)
                  : undefined
              }
            />
          );
        })}
      </Group>

      <p className="text-micro leading-snug text-txt-dim">
        Dịch miễn phí gọi thẳng qua mạng. Nhận diện chữ chạy bằng engine MavikStudio cũ
        (đã có model trên máy) qua nút <span className="text-txt-soft">Nhận diện &amp; xoá chữ</span>
        ở dưới — thiếu engine hoặc model thì app báo lỗi thật, không trả kết quả giả.
      </p>
    </div>
  );
}

function Group({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: typeof Languages;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-1.5">
        <Icon className="size-3 text-txt-dim" />
        <span className="text-caption font-semibold uppercase tracking-[0.05em] text-txt-dim">
          {title}
        </span>
        {hint && (
          <span className="ml-auto rounded-sm bg-white/[0.05] px-1 text-micro text-txt-dim">
            {hint}
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}

function EngineRow({
  name,
  note,
  quality,
  online,
  active,
  installed = true,
  size,
  onClick,
  onDownload,
}: {
  name: string;
  note: string;
  quality: string;
  online: boolean;
  active: boolean;
  installed?: boolean;
  size?: string;
  onClick: () => void;
  onDownload?: () => void;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 ring-1 ring-inset transition",
        active
          ? "bg-white/[0.07] ring-accent-500/45"
          : "bg-ink-800/50 ring-line-soft hover:bg-ink-800",
        !installed && "opacity-80",
      )}
    >
      <button
        onClick={onClick}
        disabled={!installed}
        className="flex min-w-0 flex-1 items-start gap-2 text-left disabled:cursor-default"
      >
        <span
          className={cn(
            "mt-[3px] grid size-[13px] shrink-0 place-items-center rounded-full",
            active ? "bg-accent-500 text-white" : "ring-1 ring-inset ring-line",
          )}
        >
          {active && <BadgeCheck className="size-2.5" strokeWidth={2.6} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-body-sm font-medium text-txt">{name}</span>
            <span className="shrink-0 rounded-sm bg-white/[0.06] px-1 text-micro font-medium text-txt-mute">
              {quality}
            </span>
            <span className="shrink-0 text-txt-dim">
              {online ? <Wifi className="size-2.5" /> : <WifiOff className="size-2.5" />}
            </span>
          </span>
          <span className="mt-[1px] block text-micro leading-snug text-txt-dim">{note}</span>

        </span>
      </button>

      {!installed && onDownload && (
        <button
          onClick={onDownload}
          title="Mở thư mục model để chép tệp vào"
          className="mt-[2px] flex h-[19px] shrink-0 items-center gap-1 rounded-sm bg-accent-500/15 px-1.5 text-caption font-semibold text-accent-300 ring-1 ring-inset ring-accent-500/35 transition hover:bg-accent-500/25"
        >
          <FolderOpen className="size-2.5" strokeWidth={2.6} />
          {size ?? "Mở"}
        </button>
      )}
    </div>
  );
}
