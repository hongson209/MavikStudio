import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { assetUrl } from "@/lib/bridge";
import { useAppStore } from "@/store/useAppStore";
import { AppContextMenu, type MenuItem } from "@/components/ui/context-menu";

const ITEM = 104;

export function PageStrip() {
  const parentRef = useRef<HTMLDivElement>(null);
  const pages = useAppStore((s) => s.pages);
  const currentPage = useAppStore((s) => s.currentPage);
  const setPage = useAppStore((s) => s.setPage);
  const totalPages = useAppStore((s) => s.totalPages);
  const thumbs = useAppStore((s) => s.thumbs);
  const loadThumb = useAppStore((s) => s.loadThumb);
  const deletePage = useAppStore((s) => s.deletePage);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; pageId: string } | null>(null);

  const virtualizer = useVirtualizer({
    count: totalPages,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ITEM,
    overscan: 4,
  });

  // Chỉ xin ảnh nhỏ cho ô đang nhìn thấy — mỗi ô là một JPEG 200px thay vì cả
  // trang PNG nhiều MB, nên cuộn không còn giật vì giải mã ảnh.
  const items = virtualizer.getVirtualItems();
  useEffect(() => {
    for (const row of items) {
      const id = pages[row.index]?.id;
      if (id && !thumbs[id]) void loadThumb(id);
    }
  }, [items, pages, thumbs, loadThumb]);

  const menuItems: MenuItem[] = menuAt
    ? [
        {
          label: "Xoá trang này",
          hint: "dồn trang sau lên",
          icon: <Trash2 className="size-3" />,
          danger: true,
          onSelect: () => {
            if (window.confirm("Xoá trang này khỏi chương? Các trang phía sau sẽ được dồn lên. Ảnh gốc trên đĩa vẫn giữ nguyên.")) {
              void deletePage(menuAt.pageId);
            }
          },
        },
      ]
    : [];

  return (
    <div className="relative w-[76px] shrink-0 border-r border-line-soft bg-ink-950/40">
      <div ref={parentRef} className="scroll-thin h-full overflow-y-auto py-2">
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {items.map((row) => {
            const page = pages[row.index];
            const num = row.index + 1;
            const active = num === currentPage;
            const src = page ? (thumbs[page.id] ?? page.path) : "";
            return (
              <div
                key={row.key}
                className="absolute inset-x-0 flex justify-center"
                style={{ height: ITEM, transform: `translateY(${row.start}px)` }}
              >
                <button
                  onClick={() => setPage(num)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!page) return;
                    setMenuAt({ x: e.clientX, y: e.clientY, pageId: page.id });
                  }}
                  className="group relative w-[54px] pt-1 outline-none"
                  aria-label={`Trang ${num}`}
                >
                  <span
                    className={cn(
                      "absolute left-[1px] top-[3px] z-10 rounded-sm px-[2px] text-micro font-semibold leading-none tabular-nums",
                      active ? "bg-accent-500 text-white" : "bg-black/55 text-white/75",
                    )}
                  >
                    {num}
                  </span>
                  <span
                    className={cn(
                      "block overflow-hidden rounded-md bg-white",
                      active
                        ? "ring-2 ring-accent-500"
                        : "ring-1 ring-white/10 group-hover:ring-accent-400/60",
                    )}
                  >
                    <img
                      src={assetUrl(src)}
                      alt=""
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      className={cn(
                        "aspect-[2/3] w-full object-cover",
                        active ? "opacity-100" : "opacity-75 group-hover:opacity-95",
                      )}
                    />
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
      <AppContextMenu
        at={menuAt ? { x: menuAt.x, y: menuAt.y } : null}
        items={menuItems}
        onClose={() => setMenuAt(null)}
      />
    </div>
  );
}
