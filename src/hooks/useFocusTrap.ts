import { RefObject, useEffect, useRef } from "react";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** While open: keeps the keyboard inside, closes on Escape, stops the page scrolling. Afterwards focus goes back to where it was. */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const items = () => [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null);
    (ref.current?.querySelector<HTMLElement>("[data-autofocus]") ?? items().find((el) => el.matches("input, select, textarea")) ?? items()[0])?.focus();

    const onKey = (e: KeyboardEvent) => {
      // A dialog opened on top of this one handles its own keys.
      const top = [...document.querySelectorAll('[aria-modal="true"]:not([inert])')].at(-1);
      if (top && top !== ref.current) return;
      if (e.key === "Escape") { if (!e.defaultPrevented) close.current(); return; }
      if (e.key !== "Tab" || !ref.current?.contains(document.activeElement)) return;
      const all = items(), first = all[0], last = all[all.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open, ref]);
}
