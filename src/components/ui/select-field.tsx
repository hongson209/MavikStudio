import * as React from "react";
import { Select } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

type Option = { value: string; label: string; badge?: string };

type Props = {
  label?: string;
  ariaLabel?: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
  compact?: boolean;
};

export function SelectField({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  leading,
  trailing,
  hint,
  className,
  compact,
}: Props) {
  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div className={cn("w-full", className)}>
      {label && (
        <div className="mb-1.5 flex items-center gap-1.5">
          <span className="text-body-sm font-medium text-txt-mute">{label}</span>
          {hint}
        </div>
      )}
      <Select.Root value={value} onValueChange={onChange}>
        <Select.Trigger
          aria-label={ariaLabel ?? label}
          className={cn(
            "group flex w-full items-center gap-2 rounded-md bg-ink-900 px-2.5 text-left ring-1 ring-inset ring-line transition-colors",
            "hover:bg-ink-850 hover:ring-ink-600 data-[state=open]:ring-accent-500/60",
            "outline-none focus-visible:ring-accent-500/70",
            compact ? "h-8 text-body-sm" : "h-8 text-body",
          )}
        >
          {leading && <span className="shrink-0">{leading}</span>}
          <span className="min-w-0 flex-1 truncate text-txt">{current?.label}</span>
          {trailing}
          <Select.Icon>
            <ChevronDown className="size-3.5 shrink-0 text-txt-dim transition group-data-[state=open]:rotate-180" />
          </Select.Icon>
        </Select.Trigger>

        <Select.Portal>
          <Select.Content
            position="popper"
            sideOffset={6}
            className="z-50 max-h-64 w-[var(--radix-select-trigger-width)] overflow-hidden rounded-lg border border-line bg-ink-800 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]"
          >
            <Select.Viewport className="p-1">
              {options.map((opt) => (
                <Select.Item
                  key={opt.value}
                  value={opt.value}
                  className="relative flex h-7 cursor-pointer items-center gap-2 rounded-md px-2 pr-7 text-body text-txt-soft outline-none data-[highlighted]:bg-accent-500/15 data-[highlighted]:text-white"
                >
                  <Select.ItemText>{opt.label}</Select.ItemText>
                  <Select.ItemIndicator className="absolute right-2">
                    <Check className="size-3.5 text-accent-400" />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}
