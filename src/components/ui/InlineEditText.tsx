import React, { useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import { IconButton } from "./Button.js";
import { notifyError } from "../../store/feedback-store.js";

/** A title that turns into a text box. Enter saves, Escape cancels. */
export function InlineEditText({ value, onSave, label, as: Tag = "h1", className = "text-xl font-semibold" }: { value: string; onSave: (v: string) => Promise<unknown>; label: string; as?: "h1" | "h2" | "h3"; className?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const next = draft?.trim();
    if (!next || next === value) { setDraft(null); return; }
    setSaving(true);
    try { await onSave(next); setDraft(null); } catch (e) { notifyError(e); } finally { setSaving(false); }
  };

  if (draft === null) {
    return (
      <div className="flex min-w-0 items-start gap-1">
        <Tag className={`${className} min-w-0 break-words`}>{value}</Tag>
        <IconButton icon={Pencil} label={`Edit ${label}`} onClick={() => setDraft(value)} className="-my-0.5" />
      </div>
    );
  }
  return (
    <div className="flex w-full items-center gap-1">
      <input autoFocus aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { e.stopPropagation(); setDraft(null); } }} className="field text-base font-semibold" />
      <IconButton icon={Check} label="Save" isLoading={saving} onClick={save} />
      <IconButton icon={X} label="Cancel" onClick={() => setDraft(null)} />
    </div>
  );
}
