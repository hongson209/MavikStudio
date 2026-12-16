import { useEffect, useRef, useState } from "react";
import { Check, Pipette } from "lucide-react";
import { cn } from "@/lib/utils";

/** Chuyển hex ↔ rgb, chấp nhận cả "#fff" và "fff". */
function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return [255, 255, 255];
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number) {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

const SWATCHES = [
  "#ffffff",
  "#f5f5f5",
  "#111827",
  "#000000",
  "#ef4444",
  "#f97316",
  "#facc15",
  "#22c55e",
  "#14b8a6",
  "#38bdf8",
  "#3b82f6",
  "#a855f7",
  "#ec4899",
  "#78350f",
  "#fde68a",
  "#94a3b8",
];

/**
 * Chọn màu: ô màu hệ thống + 3 thanh RGB + ô dán mã hex.
 * Gõ hex hợp lệ là cập nhật ngay, không cần bấm nút.
 */
export function ColorField({
  value,
  onChange,
  label,
  recent = [],
}: {
  value: string;
  onChange: (hex: string) => void;
  label?: string;
  recent?: string[];
}) {
  const [text, setText] = useState(value);
  const [r, g, b] = hexToRgb(value);
  const typing = useRef(false);

  useEffect(() => {
    if (!typing.current) setText(value);
  }, [value]);

  const commitHex = (raw: string) => {
    setText(raw);
    const clean = raw.trim().replace("#", "");
    if (/^([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(clean)) {
      onChange(clean.length === 3
        ? `#${clean.split("").map((c) => c + c).join("")}`
        : `#${clean.toLowerCase()}`);
    }
  };

  const setChannel = (idx: 0 | 1 | 2, v: number) => {
    const next: [number, number, number] = [r, g, b];
    next[idx] = v;
    onChange(rgbToHex(...next));
  };

  return (
    <div className="flex flex-col gap-2">
      {label && (
        <span className="text-caption font-medium uppercase tracking-[0.05em] text-txt-dim">
          {label}
        </span>
      )}

      {/* Ô màu + hex */}
      <div className="flex items-center gap-1.5">
        <label
          className="relative size-[26px] shrink-0 cursor-pointer overflow-hidden rounded-md ring-1 ring-inset ring-white/20"
          style={{ background: value }}
          title="Mở bảng chọn màu"
        >
          <input
            type="color"
            value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"}
            onChange={(e) => onChange(e.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label="Chọn màu"
          />
        </label>
        <div className="flex h-[26px] min-w-0 flex-1 items-center gap-1 rounded-md bg-ink-800 px-2 ring-1 ring-inset ring-line focus-within:ring-accent-500/60">
          <span className="shrink-0 font-mono text-caption text-txt-dim">#</span>
          <input
            value={text.replace("#", "")}
            onChange={(e) => {
              typing.current = true;
              commitHex(e.target.value);
            }}
            onBlur={() => {
              typing.current = false;
              setText(value);
            }}
            placeholder="ffffff"
            spellCheck={false}
            maxLength={7}
            className="min-w-0 flex-1 bg-transparent font-mono text-body-sm uppercase text-txt outline-none placeholder:text-txt-dim/50"
          />
          <Pipette className="size-2.5 shrink-0 text-txt-dim/60" />
        </div>
      </div>

      {/* RGB */}
      <div className="flex flex-col gap-[3px]">
        {(["R", "G", "B"] as const).map((ch, i) => {
          const v = [r, g, b][i];
          const tint = ["#ef4444", "#22c55e", "#3b82f6"][i];
          return (
            <div key={ch} className="flex items-center gap-1.5">
              <span className="w-[9px] shrink-0 font-mono text-caption text-txt-dim">{ch}</span>
              <input
                type="range"
                min={0}
                max={255}
                value={v}
                onChange={(e) => setChannel(i as 0 | 1 | 2, Number(e.target.value))}
                aria-label={`Kênh ${ch}`}
                className="range-accent h-[3px] flex-1 cursor-pointer"
                style={{
                  background: `linear-gradient(to right, ${tint} 0%, ${tint} ${(v / 255) * 100}%, var(--color-ink-650) ${(v / 255) * 100}%, var(--color-ink-650) 100%)`,
                }}
              />
              <input
                type="number"
                min={0}
                max={255}
                value={v}
                onChange={(e) => setChannel(i as 0 | 1 | 2, Number(e.target.value))}
                className="h-[17px] w-[30px] shrink-0 rounded-sm bg-ink-800 text-center font-mono text-micro tabular-nums text-txt-soft ring-1 ring-inset ring-line outline-none focus:ring-accent-500/60"
              />
            </div>
          );
        })}
      </div>

      {/* Bảng màu nhanh */}
      <div className="flex flex-wrap gap-[5px]">
        {(recent.length ? recent : SWATCHES).map((c) => (
          <button
            key={c}
            onClick={() => onChange(c)}
            aria-label={`Màu ${c}`}
            className={cn(
              "grid size-[17px] place-items-center rounded-sm ring-1 transition",
              value.toLowerCase() === c.toLowerCase()
                ? "ring-2 ring-accent-400 ring-offset-1 ring-offset-ink-950"
                : "ring-white/15 hover:ring-white/40",
            )}
            style={{ background: c }}
          >
            {value.toLowerCase() === c.toLowerCase() && (
              <Check
                className="size-2"
                strokeWidth={4}
                style={{ color: ["#ffffff", "#facc15", "#fde68a", "#f5f5f5"].includes(c) ? "#111" : "#fff" }}
              />
            )}
          </button>
        ))}
      </div>
    </div>
  );
}
