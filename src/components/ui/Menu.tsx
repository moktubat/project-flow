import React, { useEffect, useRef, useState } from "react";

/** A button that opens a small panel. Closes on Escape, on a click elsewhere, and when focus leaves it. */
export function Menu({ button, children }: { button: (props: { onClick: () => void; "aria-expanded": boolean }) => React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector<HTMLElement>("[aria-expanded]")?.focus(); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("focusin", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {button({ onClick: () => setOpen((o) => !o), "aria-expanded": open })}
      {open && <div className="absolute right-0 z-30 mt-2 w-64 max-w-[calc(100vw-2rem)] animate-rise rounded-tile bg-surface p-2 shadow-float">{children(() => setOpen(false))}</div>}
    </div>
  );
}
export const menuItem = "flex h-10 w-full items-center gap-3 rounded-control px-3 text-left text-sm font-medium transition-colors hover:bg-surface-muted";
