import { Checkbox } from "radix-ui";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  description?: string;
  className?: string;
};

export function CheckField({
  checked,
  onCheckedChange,
  label,
  description,
  className,
}: Props) {
  return (
    <label
      className={cn(
        "group flex cursor-pointer items-start gap-2.5 rounded-md py-[3px] select-none",
        className,
      )}
    >
      <Checkbox.Root
        checked={checked}
        onCheckedChange={(v) => onCheckedChange(v === true)}
        className={cn(
          "mt-[1px] flex size-[15px] shrink-0 items-center justify-center rounded-sm ring-1 ring-inset transition",
          "outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60",
          checked
            ? "bg-accent-500 ring-accent-400"
            : "bg-ink-800 ring-line group-hover:ring-ink-500",
        )}
      >
        <Checkbox.Indicator>
          <Check className="size-3 text-white" strokeWidth={3.2} />
        </Checkbox.Indicator>
      </Checkbox.Root>
      <span className="min-w-0">
        <span className="block text-body leading-snug text-txt-soft group-hover:text-txt">
          {label}
        </span>
        {description && (
          <span className="mt-0.5 block text-body-sm leading-snug text-txt-dim">
            {description}
          </span>
        )}
      </span>
    </label>
  );
}
