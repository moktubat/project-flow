import React from "react";
import { cx } from "../../lib/cx.js";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-primary-700 text-white hover:bg-primary-800",
  secondary: "border border-primary bg-surface text-primary-800 hover:bg-primary-100",
  outline: "border border-edge bg-surface text-ink hover:bg-surface-muted",
  ghost: "text-ink hover:bg-surface-muted",
  danger: "bg-danger-600 text-white hover:bg-danger-700",
};
const SIZES = { sm: "h-8 px-3 text-xs gap-1.5", md: "h-9 px-4 text-sm gap-2", lg: "h-11 px-4 text-sm gap-2" };

interface ButtonProps extends React.ComponentProps<"button"> {
  variant?: Variant;
  size?: keyof typeof SIZES;
  isLoading?: boolean;
}

export function Button({ children, variant = "primary", size = "md", isLoading, className, disabled, ...props }: ButtonProps) {
  return (
    <button
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      className={cx("inline-flex shrink-0 items-center justify-center rounded-control font-medium whitespace-nowrap transition-colors duration-150 select-none disabled:opacity-50", VARIANTS[variant], SIZES[size], className)}
      {...props}
    >
      {isLoading && <span aria-hidden="true" className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent" />}
      {children}
    </button>
  );
}

/** A button that shows only an icon. The label is required: it is read out and shown as a tooltip. */
export function IconButton({ icon: Icon, label, danger, isLoading, className, disabled, ...props }: { icon: React.ElementType; label: string; danger?: boolean; isLoading?: boolean } & Omit<React.ComponentProps<"button">, "children">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled || isLoading}
      className={cx("inline-flex size-9 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-150 disabled:opacity-50", danger ? "hover:bg-danger-100 hover:text-danger-700" : "hover:bg-surface-muted hover:text-ink", className)}
      {...props}
    >
      {isLoading ? <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon className="size-4" aria-hidden="true" />}
    </button>
  );
}
