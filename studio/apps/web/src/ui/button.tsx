import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-soft" | "success";
export type ButtonSize = "sm" | "md" | "lg";

/** Adding a variant = one line here; TypeScript then flags nothing else because the base is shared. */
const variants: Record<ButtonVariant, string> = {
  primary: "bg-brand text-on-brand hover:opacity-90 active:opacity-80",
  secondary: "bg-surface-3 text-fg hover:bg-surface-4 active:bg-surface-4",
  ghost: "text-fg-secondary hover:bg-hover active:bg-pressed",
  danger: "bg-danger text-on-danger hover:opacity-90 active:opacity-80",
  "danger-soft": "bg-danger-subtle text-fg-danger hover:brightness-95 active:brightness-90",
  success: "bg-success text-on-success hover:opacity-90 active:opacity-80",
};
// Heights come from control-height tokens, never from numbers.
const sizes: Record<ButtonSize, string> = {
  sm: "h-control-height-sm px-3 gap-1.5 rounded-sm text-button-small-medium",
  md: "h-control-height-lg px-4 gap-2 rounded-sm text-button-medium-medium",
  lg: "h-control-height-xl px-5 gap-2 rounded-md text-button-large-medium",
};

// One disabled look for every variant, defined once. `aria-disabled` covers non-<button> elements.
const base =
  "inline-flex shrink-0 select-none items-center border-0 bg-transparent font-sans no-underline justify-center whitespace-nowrap outline-none " +
  "transition-[opacity,background-color] duration-150 " +
  "focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-canvas " +
  "disabled:cursor-not-allowed disabled:bg-disabled disabled:text-fg-disabled disabled:opacity-100 " +
  "aria-disabled:cursor-not-allowed aria-disabled:bg-disabled aria-disabled:text-fg-disabled";

export type ButtonClassOptions = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  className?: string;
};

/**
 * The only place button classes live. `Button` uses it, and so does anything that must LOOK like a
 * button but is not one (an `<a href>`, a router link). Never copy these classes elsewhere.
 */
export function buttonClass({ variant = "primary", size = "md", fullWidth, className }: ButtonClassOptions = {}) {
  return cn(base, variants[variant], sizes[size], fullWidth && "w-full", className);
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> &
  ButtonClassOptions & {
    /** Shows a spinner instead of the icon, disables the button and keeps its width. */
    loading?: boolean;
    icon?: ReactNode;
  };

export function Button({
  variant,
  size,
  fullWidth,
  loading,
  icon,
  className,
  children,
  disabled,
  type = "button", // never submits a form by accident
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClass({ variant, size, fullWidth, className })}
      {...rest}
    >
      {loading ? <Loader2 className="size-icon-md animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}
