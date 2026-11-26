import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CloseButton } from "./icon-button";
import { OverlayBackdrop } from "./overlay-backdrop";
import { useModalDialog } from "./overlay";
import { useMountTransition } from "./use-mount-transition";

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  footer?: ReactNode;
};

/** Bottom sheet for phones. Same three building blocks as Drawer and Dialog, different shell. */
export function Sheet({ open, onClose, title, children, footer }: SheetProps) {
  const { mounted, closing } = useMountTransition(open);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useModalDialog(ref, open, onClose);
  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-modal flex items-end">
      <OverlayBackdrop closing={closing} onClick={onClose} />
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative flex max-h-sheet w-full flex-col rounded-t-2xl bg-canvas font-sans text-fg shadow-sheet outline-none ${closing ? "drawer-out-up" : "drawer-in-up"}`}
      >
        <header className="flex items-center gap-3 px-6 pt-5 pb-3">
          <h2 id={titleId} className="min-w-0 flex-1 text-heading-04-semibold">{title}</h2>
          <CloseButton onClick={onClose} />
        </header>
        {children && <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">{children}</div>}
        {footer && (
          <footer
            className="flex items-center justify-end gap-3 bg-surface-2 px-6 py-4"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}
          >
            {footer}
          </footer>
        )}
      </section>
    </div>,
    document.body,
  );
}
