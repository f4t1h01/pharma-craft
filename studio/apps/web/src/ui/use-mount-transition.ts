import { useLayoutEffect, useRef, useState } from "react";

/** Keep in sync with the exit durations of the motion classes in styles.css (one place for the numbers). */
export const OVERLAY_EXIT_MS = 280;
export const POPOVER_EXIT_MS = 160;

const reducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Lets an exit animation play before the node is removed.
 * `mounted` is true while open and for `exitMs` after closing; `closing` is true during that tail.
 * With prefers-reduced-motion the node unmounts immediately.
 */
export function useMountTransition(open: boolean, exitMs: number = OVERLAY_EXIT_MS) {
  const [exiting, setExiting] = useState(false);
  const wasOpen = useRef(open);

  // Layout effect: flips `exiting` before paint so the node never flickers away between renders.
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (open) {
      setExiting(false);
    } else if (wasOpen.current && !reducedMotion()) {
      setExiting(true);
      timer = setTimeout(() => setExiting(false), exitMs);
    }
    wasOpen.current = open;
    return () => clearTimeout(timer);
  }, [open, exitMs]);

  return { mounted: open || exiting, closing: !open && exiting };
}
