import * as React from "react";
import { cn } from "@/lib/utils";

export function SectionLabel({
  children,
  right,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center gap-1.5">
      <span className="text-caption font-semibold uppercase tracking-[0.06em] text-txt-dim">
        {children}
      </span>
      {right && <div className="ml-auto">{right}</div>}
    </div>
  );
}

export function Chip({
  active,
  onClick,
  children,
  className,
  title,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-[26px] items-center gap-1.5 rounded-md px-2 text-body-sm font-medium transition-all",
        "ring-1 ring-inset outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60",
        active
          ? "bg-accent-500/16 text-accent-200 ring-accent-500/40"
          : "bg-white/[0.03] text-txt-mute ring-line-soft hover:bg-white/[0.06] hover:text-txt-soft",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn("hairline my-2.5", className)} />;
}

export function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-1 text-caption leading-normal text-txt-dim">{children}</p>
  );
}
