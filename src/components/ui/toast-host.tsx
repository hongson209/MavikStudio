import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const ICONS = {
  ok: CheckCircle2,
  error: AlertCircle,
  info: Info,
} as const;

const TONES = {
  ok: "text-[#86c8a4] ring-line",
  error: "text-[#d98d90] ring-line",
  info: "text-txt-mute ring-line",
} as const;

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismiss = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-[42px] left-1/2 z-[90] flex w-[min(520px,calc(100vw-48px))] -translate-x-1/2 flex-col gap-2">
      {toasts.map((t) => {
        const Icon = ICONS[t.kind];
        return (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex items-start gap-2 rounded-md bg-ink-800/97 px-3 py-2 shadow-[0_18px_40px_-18px_rgba(0,0,0,0.9)] ring-1 backdrop-blur",
              TONES[t.kind],
            )}
          >
            <Icon className="mt-[1px] size-3.5 shrink-0" />
            <p className="min-w-0 flex-1 break-words text-body-sm leading-snug text-txt-soft">
              {t.text}
            </p>
            <button
              onClick={() => dismiss(t.id)}
              className="grid size-4 shrink-0 place-items-center rounded text-txt-dim transition hover:text-txt"
              aria-label="Đóng"
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
