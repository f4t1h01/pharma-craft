import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "./lib/cn";
import { CloseButton } from "./icon-button";
import { OverlayBackdrop } from "./overlay-backdrop";
import { useModalDialog } from "./overlay";
import { useMountTransition } from "./use-mount-transition";

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  /** `right` floats as a card on desktop; `bottom` is the phone sheet. Only this prop switches the shell. */
  side?: "right" | "bottom";
  children: ReactNode;
  footer?: ReactNode;
  /** Bottom-left of the footer, before the buttons. */
  aside?: ReactNode;
  /** Left of the close button, for a single "Save". */
  headerAction?: ReactNode;
};

const shell = {
  // Height comes from flex stretch, not h-full, otherwise the margins push the card off screen.
  right: "my-list-gap mr-list-gap w-full max-w-drawer-width overflow-hidden rounded-lg shadow-overlay",
  bottom: "max-h-sheet w-full rounded-t-2xl shadow-sheet",
} as const;

/**
 * Side panel. Rendered into document.body (own stacking context, no ancestor transform can glue it
 * to a scroll container). Background is `canvas`, not `card`, so white content blocks stand out in
 * front of it; the footer is separated by FILL (`surface-2`), not a line.
 */
export function Drawer({ open, onClose, title, description, side = "right", children, footer, aside, headerAction }: DrawerProps) {
  const { mounted, closing } = useMountTransition(open);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useModalDialog(ref, open, onClose);
  if (!mounted) return null;

  const motion = side === "right" ? (closing ? "drawer-out-right" : "drawer-in-right") : closing ? "drawer-out-up" : "drawer-in-up";
  return createPortal(
    <div className={cn("fixed inset-0 z-overlay flex", side === "right" ? "justify-end" : "items-end")}>
      <OverlayBackdrop closing={closing} onClick={onClose} />
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn("relative flex flex-col bg-canvas font-sans text-fg outline-none", shell[side], motion)}
      >
        <header className="flex items-start gap-3 px-6 pt-5 pb-3">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-heading-04-semibold">{title}</h2>
            {description && <p className="mt-1 text-body-02-regular text-fg-tertiary">{description}</p>}
          </div>
          {headerAction}
          <CloseButton onClick={onClose} />
        </header>
        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-5">{children}</div>
        {(footer || aside) && (
          <footer
            className="flex items-center gap-3 bg-surface-2 px-6 py-4"
            style={side === "bottom" ? { paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" } : undefined}
          >
            <div className="mr-auto min-w-0">{aside}</div>
            {footer}
          </footer>
        )}
      </section>
    </div>,
    document.body,
  );
}

/** A titled group inside a panel. */
export function DrawerSection({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 pb-6 last:pb-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-title-02">{title}</h3>
          {hint && <p className="text-caption-02-regular text-fg-tertiary">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
