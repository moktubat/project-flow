import React, { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cx } from "../../lib/cx.js";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { IconButton } from "./Button.js";

interface SlidePanelProps { isOpen: boolean; onClose: () => void; title: string; description?: string; children: React.ReactNode; size?: keyof typeof SIZES }
const SIZES = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg", xl: "max-w-2xl" };

export function SlidePanel({ isOpen, onClose, title, description, children, size = "md" }: SlidePanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(ref, isOpen, onClose);
  // Placed at the end of the page, so spacing around the place that opens it has no effect.
  return createPortal(
    <>
      <div aria-hidden="true" onClick={onClose} className={cx("fixed inset-0 z-40 bg-ink/40 transition-opacity duration-200", isOpen ? "opacity-100" : "pointer-events-none opacity-0")} />
      {/* "inert" keeps the keyboard and screen readers out while the panel is off screen. */}
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={!isOpen}
        className={cx("fixed inset-y-0 right-0 z-50 flex h-dvh w-full flex-col bg-surface transition-[translate,visibility] duration-200 ease-out", SIZES[size], isOpen ? "visible translate-x-0 shadow-float" : "invisible translate-x-full")}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line py-4 pr-3 pl-5">
          <div className="min-w-0 pt-1">
            <h2 id={titleId} className="text-base font-semibold break-words">{title}</h2>
            {description && <p className="mt-0.5 text-xs font-medium break-words text-muted">{description}</p>}
          </div>
          <IconButton icon={X} label="Close" onClick={onClose} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </>,
    document.body,
  );
}

/** The row of buttons at the end of a form in a panel. */
export const FormActions = ({ children }: { children: React.ReactNode }) => <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-4">{children}</div>;
