import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type MenuItem =
  | { kind?: "item"; label: string; hint?: string; icon?: React.ReactNode; disabled?: boolean; danger?: boolean; onSelect: () => void }
  | { kind: "sep" };

/**
 * Menu chuột phải của ứng dụng.
 *
 * Dùng thay menu của webview: nền phẳng, viền 1px, chữ 11.5px, phím tắt in mờ
 * bên phải — đúng kiểu menu ngữ cảnh của Photoshop / Premiere.
 */
export function AppContextMenu({
  at,
  items,
  onClose,
}: {
  at: { x: number; y: number } | null;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // Menu ngữ cảnh đóng khi cuộn — giống mọi app desktop.
    window.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onClose, { passive: true });
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [at, onClose]);

  if (!at) return null;

  // Giữ menu trong khung nhìn: ước lượng kích thước để lật khi sát mép.
  const width = 218;
  const height = items.length * 26 + 12;
  const x = Math.min(at.x, window.innerWidth - width - 8);
  const y = Math.min(at.y, window.innerHeight - height - 8);

  return (
    <div
      ref={ref}
      role="menu"
      style={{ left: x, top: y, width }}
      className="fixed z-[60] rounded-md border border-line bg-ink-850 p-1.5 shadow-[0_18px_44px_-14px_rgba(0,0,0,0.9)]"
    >
      {items.map((item, i) =>
        item.kind === "sep" ? (
          <div key={`s${i}`} className="my-1 h-px bg-line-soft" />
        ) : (
          <button
            key={item.label}
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={cn(
              "flex h-[26px] w-full items-center gap-2 rounded-md px-2 text-left text-body-sm transition-colors",
              item.disabled
                ? "cursor-default text-txt-dim/60"
                : item.danger
                  ? "text-txt-soft hover:bg-white/[0.07] hover:text-txt"
                  : "text-txt-soft hover:bg-white/[0.07] hover:text-txt",
            )}
          >
            <span className="grid size-3.5 shrink-0 place-items-center text-txt-dim">
              {item.icon}
            </span>
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.hint && (
              <span className="shrink-0 font-mono text-micro text-txt-dim">{item.hint}</span>
            )}
          </button>
        ),
      )}
    </div>
  );
}
