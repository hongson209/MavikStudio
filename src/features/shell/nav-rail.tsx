import {
  FolderKanban,
  FolderInput,
  Home,
  Info,
  Library,
  Settings,
  Wrench,
} from "lucide-react";
import type { NavKey } from "@/data/config";
import { Tip } from "@/components/ui/tip";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const NAV: { key: NavKey; label: string; icon: typeof Home }[] = [
  { key: "home", label: "Trang chủ", icon: Home },
  { key: "import", label: "Nhập truyện", icon: FolderInput },
  { key: "projects", label: "Dự án", icon: FolderKanban },
  { key: "library", label: "Thư viện", icon: Library },
  { key: "tools", label: "Công cụ", icon: Wrench },
];

const BOTTOM: { key: NavKey; label: string; icon: typeof Home }[] = [
  { key: "settings", label: "Cài đặt", icon: Settings },
  { key: "about", label: "Giới thiệu", icon: Info },
];

function RailButton({
  label,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  icon: typeof Home;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tip content={label} side="right">
      <button
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          "relative grid size-[34px] place-items-center rounded-lg transition-colors duration-120 outline-none",
          "focus-visible:ring-2 focus-visible:ring-accent-500/60",
          active
            ? "bg-white/[0.09] text-white"
            : "text-txt-dim hover:bg-white/[0.05] hover:text-txt-soft",
        )}
      >
        <Icon className="size-[16px]" strokeWidth={1.9} />
        {active && (
          <span className="absolute -left-[7px] top-1/2 h-4 w-[2px] -translate-y-1/2 rounded-full bg-accent-500" />
        )}
      </button>
    </Tip>
  );
}

export function NavRail() {
  const nav = useAppStore((s) => s.nav);
  const setNav = useAppStore((s) => s.setNav);

  return (
    <aside className="flex w-[52px] shrink-0 flex-col items-center border-r border-line-soft bg-ink-950/80 py-2.5">
      <button
        onClick={() => setNav("home")}
        aria-label="Mavik Studio"
        className="mb-2.5 grid size-8 place-items-center rounded-lg transition hover:bg-white/[0.05]"
      >
        <img src="/assets/mavik-mark.png" alt="Mavik Studio" className="size-[30px] object-contain" />
      </button>

      <span className="mb-2.5 h-px w-5 bg-line-soft" />

      <nav className="flex flex-col items-center gap-0.5">
        {NAV.map((item) => (
          <RailButton
            key={item.key}
            label={item.label}
            icon={item.icon}
            active={nav === item.key}
            onClick={() => setNav(item.key)}
          />
        ))}
      </nav>

      <div className="mt-auto flex flex-col items-center gap-0.5">
        {BOTTOM.map((item) => (
          <RailButton
            key={item.key}
            label={item.label}
            icon={item.icon}
            active={nav === item.key}
            onClick={() => setNav(item.key)}
          />
        ))}
        <span className="mt-1.5 text-micro font-medium tracking-tight text-txt-dim/50">
          v2.0
        </span>
      </div>
    </aside>
  );
}
