import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 disabled:pointer-events-none disabled:opacity-45 select-none",
  {
    variants: {
      variant: {
        primary: "btn-primary text-white",
        subtle:
          "bg-white/[0.05] text-txt-soft hover:bg-white/[0.09] hover:text-txt",
        outline:
          "bg-transparent text-txt-soft ring-1 ring-inset ring-line hover:bg-white/[0.04] hover:text-txt",
        ghost: "bg-transparent text-txt-mute hover:bg-white/[0.06] hover:text-txt",
        danger:
          "bg-[#b96a6d]/12 text-[#d98d90] ring-1 ring-inset ring-[#b96a6d]/30 hover:bg-[#b96a6d]/20",
      },
      size: {
        sm: "h-7 px-2.5 text-body-sm",
        md: "h-8 px-3 text-body",
        lg: "h-9 px-4 text-body",
        icon: "h-8 w-8",
        iconSm: "h-7 w-7",
      },
    },
    defaultVariants: { variant: "subtle", size: "md" },
  },
);

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);
Button.displayName = "Button";

export { buttonVariants };
