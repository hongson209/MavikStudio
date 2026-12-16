import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

type Props = {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  className?: string;
  style?: CSSProperties;
  "aria-label"?: string;
};

/**
 * Range input with a value-driven track fill.
 * The native track is styled by `.range-accent`; the filled portion is computed
 * here so the visual position always matches the thumb and the printed value.
 */
export function Range({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  className,
  style,
  "aria-label": ariaLabel,
}: Props) {
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) && max > lo ? max : lo + 1;
  const raw = Number.isFinite(value) ? value : lo;
  const safe = Math.min(hi, Math.max(lo, raw));
  const pct = ((safe - lo) / (hi - lo)) * 100;

  return (
    <input
      type="range"
      min={lo}
      max={hi}
      step={step}
      value={safe}
      aria-label={ariaLabel}
      onChange={(e) => {
        const next = Number(e.target.value);
        if (Number.isFinite(next)) onChange(Math.min(hi, Math.max(lo, next)));
      }}
      className={cn("range-accent cursor-pointer", className)}
      style={{
        background: `linear-gradient(to right, var(--color-accent-500) 0%, var(--color-accent-500) ${pct}%, var(--color-ink-650) ${pct}%, var(--color-ink-650) 100%)`,
        ...style,
      }}
    />
  );
}
