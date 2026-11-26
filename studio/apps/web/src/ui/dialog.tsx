import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./lib/cn";
import { CloseButton } from "./icon-button";
import { OverlayBackdrop } from "./overlay-backdrop";
import { useModalDialog } from "./overlay";
import { useMountTransition } from "./use-mount-transition";

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
  footer?: ReactNode;
};

const widths = { sm: "max-w-modal-width-sm", md: "max-w-modal-width-md", lg: "max-w-modal-width-lg" } as const;

/**
 * Centered dialog. It owns no backdrop, focus handling or scroll lock: it imports them, exactly like
 * Drawer and Sheet. Sits above drawers (z-modal) so Esc closes only the topmost one.
 */
export function Dialog({ open, onClose, title, description, size = "md", children, footer }: DialogProps) {
  const { mounted, closing } = useMountTransition(open);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useModalDialog(ref, open, onClose);
  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-center justify-center p-page-padding">
      <OverlayBackdrop closing={closing} onClick={onClose} />
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-full w-full flex-col overflow-hidden rounded-lg bg-canvas font-sans text-fg shadow-overlay outline-none",
          widths[size],
          closing ? "modal-out" : "modal-in",
        )}
      >
        <header className="flex items-start gap-3 px-6 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-heading-04-semibold">{title}</h2>
            {description && <p className="mt-1 text-body-02-regular text-fg-tertiary">{description}</p>}
          </div>
          <CloseButton onClick={onClose} />
        </header>
        {children && <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">{children}</div>}
        {footer && <footer className="flex items-center justify-end gap-3 bg-surface-2 px-6 py-4">{footer}</footer>}
      </section>
    </div>,
    document.body,
  );
}
