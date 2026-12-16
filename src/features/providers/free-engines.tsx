import { BadgeCheck, Languages, Wifi } from "lucide-react";
import { cn } from "@/lib/utils";
import { FREE_ENGINES } from "@/data/config";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";

/**
 * Bộ máy miễn phí: không cần key, không cần thẻ, chạy thẳng qua mạng.
 */
export function FreeEngines() {
  const { freeEngine, setFreeEngine } = useAppStore(
    useShallow((s) => ({
      freeEngine: s.freeEngine,
      setFreeEngine: s.setFreeEngine,
    })),
  );

  const translate = FREE_ENGINES.filter((e) => e.kind === "translate");

  return (
    <div className="flex flex-col gap-2.5">
      <Group icon={Languages} title="Dịch miễn phí" hint="chạy qua mạng">
        {translate.map((e) => (
          <EngineRow
            key={e.id}
            name={e.name}
            note={e.note}
            quality={e.quality}
            active={freeEngine === e.id}
            onClick={() => setFreeEngine(freeEngine === e.id ? null : e.id)}
          />
        ))}
      </Group>

      <p className="text-micro leading-snug text-txt-dim">
        Dịch miễn phí gọi thẳng qua mạng (Google Translate / MyMemory). Nhận diện chữ
        offline dùng các gói RT-DETR + Manga OCR / PP-OCR trong mục <span className="text-txt-soft">Model</span>.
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
  active,
  onClick,
}: {
  name: string;
  note: string;
  quality: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md px-2 py-1.5 ring-1 ring-inset transition",
        active
          ? "bg-white/[0.07] ring-accent-500/45"
          : "bg-ink-800/50 ring-line-soft hover:bg-ink-800",
      )}
    >
      <button
        onClick={onClick}
        className="flex min-w-0 flex-1 items-start gap-2 text-left"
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
              <Wifi className="size-2.5" />
            </span>
          </span>
          <span className="mt-[1px] block text-micro leading-snug text-txt-dim">{note}</span>
        </span>
      </button>
    </div>
  );
}
