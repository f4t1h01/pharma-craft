import type { ButtonHTMLAttributes, ReactNode } from "react";
import { X } from "lucide-react";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./button";
import { cn } from "./lib/cn";

const square: Record<ButtonSize, string> = {
  sm: "w-control-height-sm",
  md: "w-control-height-lg",
  lg: "w-control-height-xl",
};

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> & {
  /** Required by the type: an icon-only control has no other accessible name. */
  "aria-label": string;
  icon: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize;
};

/** Square button with the same control heights as `Button`. */
export function IconButton({ icon, variant = "ghost", size = "md", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button type={type} className={buttonClass({ variant, size, className: cn("px-0", square[size], className) })} {...rest}>
      {icon}
    </button>
  );
}

/** Every panel needs one; built on `IconButton` so it follows the same tokens. */
export function CloseButton({ label = "Close", ...rest }: Omit<IconButtonProps, "aria-label" | "icon"> & { label?: string }) {
  return <IconButton aria-label={label} icon={<X className="size-icon-md" aria-hidden />} {...rest} />;
}
