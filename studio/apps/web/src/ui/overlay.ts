import { useEffect, useRef, type RefObject } from "react";

/** Element that becomes `inert` while any overlay is open (the app root; portals live outside it). */
export const APP_ROOT_ID = "root";

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Portals append in opening order, so the last aria-modal element is the topmost dialog. */
export function isTopmostDialog(el: HTMLElement | null) {
  if (!el) return false;
  const all = document.querySelectorAll('[aria-modal="true"]');
  return all[all.length - 1] === el;
}

// A counter, not a boolean: stacked overlays must not unlock the page when only the top one closes.
let locks = 0;
let saved = { html: "", body: "" };
function lock() {
  if (locks++ > 0) return;
  saved = { html: document.documentElement.style.overflow, body: document.body.style.overflow };
  // iOS Safari scrolls the page under a sheet if only body is locked, so lock both.
  document.documentElement.style.overflow = "hidden";
  document.body.style.overflow = "hidden";
  document.getElementById(APP_ROOT_ID)?.setAttribute("inert", "");
}
function unlock() {
  if (--locks > 0) return;
  document.documentElement.style.overflow = saved.html;
  document.body.style.overflow = saved.body;
  document.getElementById(APP_ROOT_ID)?.removeAttribute("inert");
}

/**
 * Everything a modal needs, in one hook shared by every overlay:
 * focus in and back, Tab trap, Esc for the topmost dialog only, page scroll lock and inert root.
 */
export function useModalDialog(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  // Read from a ref so a new arrow function each render never re-runs the effect.
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    lock();

    let frames = 0;
    let raf = 0;
    const focusIn = () => {
      const panel = ref.current;
      if (panel) (panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel).focus();
      else if (frames++ < 10) raf = requestAnimationFrame(focusIn); // the panel mounts a frame late
    };
    focusIn();

    const onKey = (e: KeyboardEvent) => {
      const panel = ref.current;
      if (!panel || !isTopmostDialog(panel)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        close.current();
      } else if (e.key === "Tab") {
        const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!items.length) return e.preventDefault();
        const first = items[0];
        const last = items[items.length - 1];
        const active = document.activeElement;
        if (e.shiftKey && (active === first || active === panel)) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && active === last) (e.preventDefault(), first.focus());
        else if (!panel.contains(active)) (e.preventDefault(), first.focus());
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
      unlock();
      opener?.focus?.();
    };
  }, [open, ref]);
}
