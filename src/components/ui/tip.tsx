import * as React from "react";
import { Tooltip as RadixTooltip } from "radix-ui";
import { cn } from "@/lib/utils";

export function Tip({
  content,
  children,
  side = "top",
  className,
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  return (
    <RadixTooltip.Provider delayDuration={180}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            side={side}
            sideOffset={7}
            className={cn(
              "z-50 max-w-56 rounded-lg border border-line bg-ink-850 px-2.5 py-1.5 text-body-sm leading-snug text-txt-soft shadow-[0_18px_40px_-16px_rgba(0,0,0,0.9)]",
              className,
            )}
          >
            {content}
            <RadixTooltip.Arrow className="fill-ink-850" />
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
