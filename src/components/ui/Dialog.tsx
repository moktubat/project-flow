import React, { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cx } from "../../lib/cx.js";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { IconButton } from "./Button.js";

/** A centred window. Render it only while it is open. */
export function Dialog({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, true, onClose);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex animate-fade items-center justify-center bg-ink/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cx("flex max-h-full w-full animate-rise flex-col rounded-card bg-surface shadow-float", wide ? "max-w-4xl" : "max-w-md")}>
        <div className="flex items-center justify-between gap-3 border-b border-line py-3 pr-3 pl-5">
          <h2 id={titleId} className="min-w-0 truncate text-base font-semibold">{title}</h2>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Shows one picture large, with a link to the original. */
export function ImageDialog({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  return (
    <Dialog title={name} onClose={onClose} wide footer={<a href={url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary-700 hover:underline">Open original</a>}>
      <img src={url} alt={name} className="mx-auto max-h-[70vh] max-w-full rounded-tile object-contain" />
    </Dialog>
  );
}
