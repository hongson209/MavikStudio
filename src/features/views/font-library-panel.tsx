import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, FolderPlus, Type } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api, inTauri } from "@/lib/bridge";
import type { FontInfo } from "@/lib/bridge";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

/**
 * Thư viện font thật: lấy từ Rust `font_list()` — gồm font Windows có sẵn và
 * mọi file .ttf/.otf người dùng bỏ vào thư mục fonts của app.
 *
 * Nút "Thêm font" mở hộp thoại hệ thống rồi gọi `font_upload`, sau đó nạp lại
 * danh sách. Không dùng dữ liệu giả.
 */
export function FontLibraryPanel() {
  const fonts = useAppStore((s) => s.fonts);
  const loadFonts = useAppStore((s) => s.loadFonts);
  const toast = useAppStore((s) => s.toast);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    // Khi chạy browser dev (không có Tauri), vẫn hiện preset để review giao diện.
    const source: FontInfo[] =
      fonts.length || inTauri
        ? fonts
        : [
            "Be Vietnam Pro",
            "Patrick Hand",
            "Playpen Sans",
            "Shantell Sans",
            "Bangers",
            "Dela Gothic One",
            "Vina Sans",
            "Sigmar One",
          ].map((name, i) => ({ id: `preset-${i}`, name, path: "", builtin: true }));
    const q = query.trim().toLowerCase();
    const list = q ? source.filter((f) => f.name.toLowerCase().includes(q)) : source;
    // Font người dùng lên đầu — đó là thứ vừa thêm cần thấy ngay.
    return [...list].sort((a, b) => Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name));
  }, [fonts, query]);

  const addFont = async (path: string) => {
    if (!path) return;
    setBusy(true);
    try {
      await api.fontUpload(path);
      await loadFonts();
      toast("Đã thêm font vào thư viện", "ok");
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setBusy(false);
    }
  };

  const pickNative = async () => {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open({
        multiple: true,
        title: "Chọn font truyện tranh (.ttf, .otf)",
        filters: [{ name: "Font", extensions: ["ttf", "otf"] }],
      });
      const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
      for (const p of paths) await addFont(p);
    } catch (e) {
      toast(String(e), "error");
    }
  };

  // Đăng ký listener một lần. Dùng ref để không phải đăng ký lại mỗi lần render.
  const pickRef = useRef(pickNative);
  pickRef.current = pickNative;
  useEffect(() => {
    const onPick = () => void pickRef.current();
    window.addEventListener("mavik:pick-font", onPick);
    return () => window.removeEventListener("mavik:pick-font", onPick);
  }, []);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm font…"
          className="field h-7 min-w-0 flex-1 px-2 text-body-sm text-txt-soft outline-none placeholder:text-txt-dim"
        />
        <Button size="sm" variant="outline" onClick={() => void pickNative()} disabled={busy}>
          <FolderPlus className="size-3.5" />
          Thêm font
        </Button>
      </div>

      <div className="scroll-thin flex min-h-[180px] flex-1 flex-col overflow-y-auto rounded-md border border-line-soft bg-ink-950/40">
        {shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-body-sm text-txt-dim">
            {fonts.length === 0
              ? inTauri
                ? "Chưa có font. Bấm “Thêm font” để nạp font truyện tranh."
                : "Đang xem bản giao diện — danh sách font thật hiện trong ứng dụng desktop."
              : "Không tìm thấy font phù hợp."}
          </p>
        ) : (
          shown.map((f, i) => <FontRow key={`${f.id}-${i}`} font={f} first={i === 0} />)
        )}
      </div>
      <p className="text-caption leading-relaxed text-txt-dim">
        {fonts.length} font sẵn có · {fonts.filter((f) => !f.builtin).length} font đã cài thêm.
        Font bỏ vào thư mục <code className="text-txt-mute">fonts</code> cũng được tự nhận.
      </p>
    </div>
  );
}

function FontRow({ font, first }: { font: FontInfo; first: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 px-2.5 py-[7px]",
        !first && "border-t border-line-soft/70",
      )}
    >
      <span className="grid size-6 shrink-0 place-items-center rounded-md bg-white/[0.04] text-txt-mute">
        <Type className="size-3" />
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-body leading-tight text-txt-soft"
          style={{ fontFamily: `"${font.name.replace(/"/g, "")}", var(--font-sans)` }}
          title={font.path}
        >
          {font.name}
        </span>
        <span className="block truncate text-micro leading-tight text-txt-dim" title={font.path}>
          {font.builtin ? "có sẵn trên máy" : font.path}
        </span>
      </span>
      {!font.builtin && <CheckCircle2 className="size-3 shrink-0 text-txt-mute" />}
    </div>
  );
}
