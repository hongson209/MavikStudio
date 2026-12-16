import {
  BookOpen,
  Crop,
  Database,
  FileDown,
  Languages,
  Layers,
  MessageSquare,
  Palette,
  Search,
  Sparkles,
  Type,
  Wand2,
  Zap,
} from "lucide-react";
import type { NavKey } from "@/data/config";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useAppStore, type ToolKey, type ToolDialog } from "@/store/useAppStore";
import { ImportView } from "./import-view";
import { FontLibraryPanel } from "./font-library-panel";
import { SettingsView } from "./settings-view";

const TITLES: Record<Exclude<NavKey, "home" | "import" | "settings" | "projects">, { title: string; sub: string }> = {
  library: { title: "Thư viện", sub: "Font chữ Việt hoá, bảng thuật ngữ và ngữ cảnh." },
  tools: { title: "Công cụ", sub: "Bộ công cụ scanlation rời, dùng độc lập với pipeline." },
  about: { title: "Giới thiệu", sub: "Mavik Studio v2 — viết lại trên Tauri 2 + React." },
};

function Panel({
  title,
  children,
  className,
  action,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <section className={cn("card p-3.5", className)}>
      <div className="mb-3 flex items-center gap-2">
        <h3 className="text-body font-semibold text-txt">{title}</h3>
        {action && <div className="ml-auto">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/**
 * Công cụ trong trang "Công cụ".
 *
 * `to` = mở đúng chỗ làm việc đó; `tool` = chọn công cụ trong khung vẽ;
 * không có cả hai thì công cụ chưa có backend và được đánh dấu rõ ràng —
 * không bày ra nút bấm được mà bấm không có gì xảy ra.
 */
const TOOLS: {
  icon: typeof Crop;
  name: string;
  desc: string;
  to?: "home" | "library" | "projects";
  tool?: ToolKey;
  /** Mở hộp thoại công cụ (xuất bản / cắt-ghép / soát lỗi / PSD / hàng loạt). */
  dialog?: Exclude<ToolDialog, null>;
  /** Chạy thẳng một hành động (không cần hộp thoại). */
  action?: "redraw";
  soon?: string;
}[] = [
  {
    icon: Wand2,
    name: "Xoá chữ (LaMa)",
    desc: "Tô vùng cần xóa, nhả chuột để LaMa vá ngay.",
    to: "home",
    tool: "erase",
  },
  {
    icon: Type,
    name: "Dàn chữ",
    desc: "Đặt và sửa khối chữ ngay trên trang.",
    to: "home",
    tool: "text",
  },
  {
    icon: MessageSquare,
    name: "Bong bóng thoại",
    desc: "Vẽ bong bóng mới, đổi ruột và viền.",
    to: "home",
    tool: "bubble",
  },
  {
    icon: Palette,
    name: "Retouch",
    desc: "Cọ màu, hút màu, chuyển sắc.",
    to: "home",
    tool: "brush",
  },
  {
    icon: Languages,
    name: "Glossary & Context",
    desc: "Bảng thuật ngữ và giọng dịch cho cả bộ.",
    to: "library",
  },
  {
    icon: Database,
    name: "Thư viện dự án",
    desc: "SQLite lưu chương, khối chữ, lịch sử sửa.",
    to: "projects",
  },
  {
    icon: Crop,
    name: "Cắt / ghép trang",
    desc: "Tách đôi trang, ghép spread, cắt webtoon dài.",
    dialog: "pages",
  },
  {
    icon: FileDown,
    name: "Xuất bản",
    desc: "PNG, CBZ, PDF, bảng CSV song ngữ.",
    dialog: "export",
  },
  {
    icon: Layers,
    name: "PSD Interop",
    desc: "Xuất PSD 2 layer, nhập PSD thành trang.",
    dialog: "psd",
  },
  {
    icon: Search,
    name: "Soát lỗi QC",
    desc: "Quét chỗ thiếu / lệch bản dịch, tìm & thay thế.",
    dialog: "qc",
  },
  {
    icon: Zap,
    name: "Batch pipeline",
    desc: "Dịch hàng loạt chương, tự chuyển chương.",
    dialog: "batch",
  },
  {
    icon: Sparkles,
    name: "Vẽ lại bong bóng",
    desc: "Vá nền rồi dựng bong bóng sạch quanh khối thoại.",
    action: "redraw",
  },
];

/**
 * Bảng thuật ngữ + ngữ cảnh — cùng dữ liệu mà pipeline dịch dùng
 * (`settings.glossary` / `settings.context`), nên sửa ở đây là đổi ngay cách dịch.
 */
function GlossaryPanel() {
  const glossary = useAppStore((s) => s.settings.glossary);
  const context = useAppStore((s) => s.settings.context);
  const patchSettings = useAppStore((s) => s.patchSettings);
  const rows = glossary
    .split("\n")
    .map((line) => line.split("="))
    .filter((p) => p.length >= 2 && p[0].trim() && p[1].trim())
    .map(([src, dst]) => ({ src: src.trim(), dst: dst.trim() }));

  return (
    <>
      <Panel title={`Bảng thuật ngữ · ${rows.length}`}>
        <textarea
          value={glossary}
          onChange={(e) => patchSettings({ glossary: e.target.value })}
          placeholder="Mỗi dòng một cặp nguồn=đích&#10;Ví dụ: ルフィ=Luffy"
          rows={6}
          className="w-full resize-y rounded-md bg-ink-900/60 p-2 font-mono text-body-sm leading-relaxed text-txt-soft outline-none ring-1 ring-inset ring-line-soft placeholder:text-txt-dim focus:ring-accent-500/60"
        />
        <p className="mt-1.5 text-caption leading-relaxed text-txt-dim">
          Áp dụng cho mọi lần dịch của bộ truyện này — AI buộc dùng đúng nghĩa đích.
        </p>
      </Panel>
      <Panel title="Ngữ cảnh bộ truyện">
        <div className="flex flex-wrap gap-1">
          {CONTEXTS.map((c) => (
            <button
              key={c.value}
              onClick={() => patchSettings({ context: c.value })}
              className={cn(
                "h-[22px] rounded-md px-2 text-caption font-medium transition",
                context === c.value
                  ? "bg-accent-500 text-white"
                  : "text-txt-mute ring-1 ring-inset ring-line-soft hover:bg-white/[0.05] hover:text-txt-soft",
              )}
            >
              {c.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-caption leading-relaxed text-txt-dim">
          {CONTEXTS.find((c) => c.value === context)?.desc}
        </p>
      </Panel>
    </>
  );
}

const CONTEXTS = [
  { value: "auto", label: "Tự nhận diện", desc: "Để model tự chọn giọng theo nội dung từng trang." },
  { value: "school", label: "Học đường", desc: "Xưng cậu – tớ, thầy – em; từ ngữ đời thường." },
  { value: "wuxia", label: "Kiếm hiệp", desc: "Dùng Hán-Việt, xưng ta – ngươi, huynh – muội." },
  { value: "fantasy", label: "Dị giới", desc: "Giữ tên kỹ năng ngắn, đại từ trung tính." },
  { value: "action", label: "Hành động", desc: "Câu ngắn, dứt khoát, bỏ từ nối thừa." },
  { value: "romance", label: "Tình cảm", desc: "Giữ sắc thái mềm, chú ý đại từ thân mật." },
];

export function SecondaryView({ nav }: { nav: Exclude<NavKey, "home" | "projects"> }) {
  if (nav === "import") return <ImportView />;
  if (nav === "settings") return <SettingsView />;

  const { title, sub } = TITLES[nav];

  return (
    <main className="scroll-thin relative min-w-0 flex-1 overflow-y-auto bg-texture p-5">
      <div className="bg-texture-veil pointer-events-none absolute inset-0" />
      <div key={nav} className="view-enter relative flex h-full min-h-0 flex-col">
      <header className="mb-4 flex shrink-0 items-end gap-3">
        <div>
          <h1 className="text-title font-semibold tracking-[-0.01em] text-white">{title}</h1>
          <p className="mt-1 text-body text-txt-mute">{sub}</p>
        </div>
        <div className="ml-auto flex gap-2">
          {nav === "library" && (
            <Button
              variant="subtle"
              size="md"
              onClick={() => window.dispatchEvent(new Event("mavik:pick-font"))}
            >
              <Type className="size-3.5" />
              Thêm font
            </Button>
          )}
        </div>
      </header>

      {nav === "library" && (
        <div className="grid min-h-0 flex-1 grid-cols-[1.15fr_1fr] gap-3">
          <Panel title="Font chữ · thư viện thật" className="flex min-h-0 flex-col">
            <FontLibraryPanel />
          </Panel>

          <div className="flex min-h-0 flex-col gap-3">
            <GlossaryPanel />
          </div>
        </div>
      )}

      {nav === "tools" && (
        <div className="grid grid-cols-4 gap-2.5">
          {TOOLS.map(({ icon: Icon, name, desc, to, tool, dialog, action, soon }) => {
            const usable = !!to || !!tool || !!dialog || !!action;
            return (
              <button
                key={name}
                disabled={!usable}
                onClick={() => {
                  if (!usable) return;
                  const st = useAppStore.getState();
                  if (tool) st.setTool(tool);
                  if (dialog) st.openToolDialog(dialog);
                  if (action === "redraw") {
                    if (st.activePageId) void st.redrawBubbles();
                    else {
                      st.setNav("home");
                      st.toast("Mở một trang rồi bấm lại để vẽ lại bong bóng.", "info");
                    }
                    return;
                  }
                  if (to) st.setNav(to);
                }}
                title={soon ? `${name} — ${soon}` : undefined}
                className={cn(
                  "card card-interactive group p-3 text-left",
                  usable
                    ? "hover:border-line hover:bg-ink-800"
                    : "cursor-not-allowed opacity-55",
                )}
              >
                <span className="grid size-8 place-items-center rounded-lg bg-ink-750 text-accent-300 ring-1 ring-inset ring-line transition group-hover:text-accent-400">
                  <Icon className="size-4" strokeWidth={1.9} />
                </span>
                <p className="mt-2 flex items-center gap-1.5 text-body font-semibold text-txt">
                  {name}
                  {soon && (
                    <span className="rounded-sm bg-white/[0.06] px-1 py-px text-caption font-medium text-txt-dim ring-1 ring-inset ring-line-soft">
                      {soon}
                    </span>
                  )}
                </p>
                <p className="mt-1 text-caption leading-snug text-txt-dim">{desc}</p>
              </button>
            );
          })}
        </div>
      )}

      {nav === "about" && (
        <div className="flex max-w-3xl flex-col gap-3">
          <Panel title="Mavik Studio">
            <div className="flex items-start gap-3">
              <img src="/assets/mavik-mark.png" alt="Mavik Studio" className="size-[52px] object-contain" />
              <div>
                <p className="text-lead font-semibold text-white">
                  Mavik Studio v2.0.0
                </p>
                <p className="mt-1 text-body-sm leading-relaxed text-txt-mute">
                  Bộ công cụ dịch và dàn trang truyện tranh, chạy hoàn toàn cục bộ.
                  Nhân bản từ ba thế hệ trước: MavikStudio (pipeline Python),
                  KŌMA Studio (kiến trúc Tauri) và TD Manga Studio (bộ công cụ chữ).
                </p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[
                "Tauri 2",
                "Rust",
                "Tokio",
                "SQLite",
                "React 19",
                "TypeScript",
                "Vite 8",
                "Tailwind 4",
                "Radix UI",
                "Zustand",
                "TanStack Query",
                "Konva",
              ].map((t) => (
                <span
                  key={t}
                  className="rounded-md bg-white/[0.045] px-1.5 py-0.5 text-caption text-txt-mute ring-1 ring-inset ring-line-soft"
                >
                  {t}
                </span>
              ))}
            </div>
          </Panel>
          <Panel title="Nguồn kế thừa">
            <div className="grid grid-cols-3 gap-2">
              {[
                ["MavikStudio", "Pipeline, import đa nguồn, PSD, webtoon"],
                ["KŌMA Studio", "Kiến trúc Tauri, 6 stage, typesetter"],
                ["TD Manga Studio", "Font catalog, hiệu ứng chữ, SFX"],
              ].map(([n, d]) => (
                <div key={n} className="rounded-lg bg-ink-850/70 p-2.5 ring-1 ring-inset ring-line-soft">
                  <p className="flex items-center gap-1.5 text-body-sm font-semibold text-txt">
                    <BookOpen className="size-3 text-accent-400" />
                    {n}
                  </p>
                  <p className="mt-1 text-caption leading-snug text-txt-dim">{d}</p>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}
      </div>
    </main>
  );
}
