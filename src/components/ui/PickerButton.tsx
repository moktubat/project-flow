import React from "react";
import { X } from "lucide-react";
import { cx } from "../../lib/cx.js";
import { useFieldInfo } from "./Field.js";

/** What the date and time pickers show while closed. */
export function PickerButton({ icon: Icon, text, emptyText, onClick, onClear, ref, label }: { icon: React.ElementType; text?: string; emptyText: string; onClick?: () => void; onClear: () => void; ref?: React.Ref<HTMLButtonElement>; label?: string }) {
  const field = useFieldInfo();
  return (
    <div className="relative">
      <button {...(label ? { "aria-label": `${label}: ${text ?? "not set"}` } : field)} ref={ref} type="button" onClick={onClick} className={cx("field flex items-center gap-2 text-left", text && "pr-9")}>
        <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
        <span className={cx("min-w-0 flex-1 truncate", !text && "text-muted")}>{text ?? emptyText}</span>
      </button>
      {text && <button type="button" aria-label="Clear" onClick={onClear} className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-control text-muted hover:text-ink"><X className="size-4" aria-hidden="true" /></button>}
    </div>
  );
}
