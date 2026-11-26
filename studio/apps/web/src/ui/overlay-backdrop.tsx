import { cn } from "./lib/cn";

/**
 * The one dimmed, blurred layer behind every overlay (drawer, sheet, dialog).
 * The blur radius is CONSTANT and only opacity animates: the compositor never re-blurs while fading.
 * Changing how all overlays look = editing this file and the motion classes in styles.css.
 */
export function OverlayBackdrop({ closing, onClick }: { closing?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label="Close"
      onClick={onClick}
      className={cn("absolute inset-0 cursor-default bg-overlay-2 backdrop-blur-overlay", closing ? "overlay-out" : "overlay-in")}
    />
  );
}
