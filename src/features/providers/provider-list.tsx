import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "@/store/useAppStore";
import { Tip } from "@/components/ui/tip";

/**
 * Danh sách nhà cung cấp đã thêm + nút thêm mới.
 * Bấm một dòng để chọn làm provider đang dùng.
 */
export function ProviderList({ compact }: { compact?: boolean }) {
  const { providers, activeProviderId, setActiveProvider, removeProvider, openProviderDialog } =
    useAppStore(
      useShallow((s) => ({
        providers: s.providers,
        activeProviderId: s.activeProviderId,
        setActiveProvider: s.setActiveProvider,
        removeProvider: s.removeProvider,
        openProviderDialog: s.openProviderDialog,
      })),
    );

  return (
    <div className="flex flex-col gap-1">
      {providers.map((p) => {
        const active = p.id === activeProviderId;
        return (
          <div
            key={p.id}
            className={cn(
              "group flex items-center gap-1.5 rounded-md px-2 ring-1 ring-inset transition",
              compact ? "h-[30px]" : "h-[34px]",
              active
                ? "bg-accent-500/10 ring-accent-500/40"
                : "bg-ink-800/50 ring-line-soft hover:bg-ink-800",
            )}
          >
            <button
              onClick={() => setActiveProvider(p.id)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <span
                className={cn(
                  "grid size-[13px] shrink-0 place-items-center rounded-full",
                  active
                    ? "bg-accent-500 text-white"
                    : "bg-transparent ring-1 ring-inset ring-line",
                )}
              >
                {active && <Check className="size-2.5" strokeWidth={3} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body-sm font-medium text-txt">
                  {p.name}
                </span>
                {!compact && (
                  <span className="block truncate font-mono text-micro text-txt-dim">
                    {p.model || "chưa chọn model"}
                  </span>
                )}
              </span>
            </button>

            <span
              className={cn(
                "dot",
                p.state === "ready" && "dot-ok",
                p.state === "error" && "dot-bad",
                p.state === "idle" && "bg-ink-500",
              )}
            />
            <Tip content="Sửa nhà cung cấp">
              <button
                onClick={() => openProviderDialog(p.presetId, p)}
                aria-label={`Sửa ${p.name}`}
                className="grid size-5 shrink-0 place-items-center rounded-sm text-txt-dim opacity-0 transition hover:bg-white/[0.08] hover:text-txt group-hover:opacity-100"
              >
                <Pencil className="size-2.5" />
              </button>
            </Tip>
            <Tip content="Xoá">
              <button
                onClick={() => removeProvider(p.id)}
                aria-label={`Xoá ${p.name}`}
                className="grid size-5 shrink-0 place-items-center rounded-sm text-txt-dim opacity-0 transition hover:bg-white/[0.08] hover:text-txt group-hover:opacity-100"
              >
                <Trash2 className="size-2.5" />
              </button>
            </Tip>
          </div>
        );
      })}

      <button
        onClick={() => openProviderDialog()}
        className="mt-0.5 flex h-[30px] w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-line text-body-sm font-medium text-txt-mute transition hover:border-accent-500/50 hover:bg-accent-500/[0.06] hover:text-accent-300"
      >
        <Plus className="size-3" />
        Thêm nhà cung cấp
      </button>
    </div>
  );
}
