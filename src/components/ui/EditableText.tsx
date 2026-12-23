import React, { JSX, useState } from "react";
import { Pencil, Check, X } from "lucide-react";
// Unifies InlineEditText (ProjectDetails) and EditableTitle (TaskDetails)
export function EditableText({ value, onSave, className = "", inputClassName = "", placeholder = "Click to edit…", as: Tag = "h2" }: { value: string; onSave: (v: string) => Promise<void> | void; className?: string; inputClassName?: string; placeholder?: string; as?: keyof JSX.IntrinsicElements; }) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value);
    const [saving, setSaving] = useState(false);
    const commit = async () => { if (!draft.trim() || draft === value) { setEditing(false); return; } setSaving(true); try { await onSave(draft.trim()); } finally { setSaving(false); setEditing(false); } };

    if (editing) {
        return (
            <div className={`flex items-center gap-2 w-full ${className}`}>
                <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setDraft(value); setEditing(false); } }} className={`flex-1 bg-transparent border-b-2 border-[#0038BC] focus:outline-none ${inputClassName}`} placeholder={placeholder} />
                <button onClick={commit} disabled={saving} className="p-1 text-green-600 hover:bg-green-50 rounded">{saving ? <div className="w-3.5 h-3.5 border-2 border-green-600 border-t-transparent rounded-full animate-spin" /> : <Check className="w-3.5 h-3.5" />}</button>
                <button onClick={() => { setDraft(value); setEditing(false); }} className="p-1 text-slate-500 hover:bg-[#F4F4F4] rounded"><X className="w-3.5 h-3.5" /></button>
            </div>
        );
    }
    return (
        <div className={`group flex items-center gap-2 cursor-pointer ${className}`} onClick={() => { setDraft(value); setEditing(true); }}>
            <Tag className="leading-tight">{value || placeholder}</Tag>
            <Pencil className="w-3.5 h-3.5 text-[#A0A0A0] opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5" />
        </div>
    );
}