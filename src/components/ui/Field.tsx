import React, { createContext, useContext, useId } from "react";
import { cx } from "../../lib/cx.js";

interface FieldInfo { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }
const FieldContext = createContext<FieldInfo | null>(null);
/** What a control needs to be tied to the label, hint and error of the Field around it. */
export const useFieldInfo = () => useContext(FieldContext);

interface FieldProps { label?: React.ReactNode; hint?: React.ReactNode; error?: string | null; id?: string; optional?: boolean; className?: string; children: React.ReactNode }
export function Field({ label, hint, error, id, optional, className, children }: FieldProps) {
  const auto = useId();
  const fieldId = id ?? auto;
  const noteId = error || hint ? `${fieldId}-note` : undefined;
  return (
    <div className={cx("w-full min-w-0", className)}>
      {label && <label htmlFor={fieldId} className="field-label">{label}{optional && <span className="text-muted"> (optional)</span>}</label>}
      <FieldContext value={{ id: fieldId, "aria-describedby": noteId, "aria-invalid": error ? true : undefined }}>{children}</FieldContext>
      {noteId && <p id={noteId} className={cx("mt-1 text-xs font-medium", error ? "text-danger-700" : "text-muted")}>{error || hint}</p>}
    </div>
  );
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea {...useFieldInfo()} rows={3} className={cx("field", className)} {...props} />;
}
