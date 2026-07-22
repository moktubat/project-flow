import React, { JSX, useState } from "react";
import { Check, X, Pencil } from "lucide-react";

interface InlineEditTextProps {
    value: string;
    onSave: (v: string) => Promise<void>;
    variant?: "hero" | "default";
    as?: keyof JSX.IntrinsicElements;
    className?: string;
    inputClassName?: string;
    placeholder?: string;
}

export function InlineEditText({
    value,
    onSave,
    variant = "default",
    as: Tag = "h2",
    className = "",
    inputClassName = "",
    placeholder = "Click to edit…",
}: InlineEditTextProps) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(value);
    const [saving, setSaving] = useState(false);
    const isHero = variant === "hero";

    const commit = async () => {
        if (!draft.trim() || draft === value) { setEditing(false); return; }
        setSaving(true);
        await onSave(draft.trim());
        setSaving(false);
        setEditing(false);
    };

    const cancel = () => { setDraft(value); setEditing(false); };
    const startEditing = () => { setDraft(value); setEditing(true); };

    if (editing) {
        return (
            <div className="flex items-center gap-2 w-full">
                <input
                    autoFocus
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter") commit();
                        if (e.key === "Escape") cancel();
                    }}
                    placeholder={placeholder}
                    className={
                        isHero
                            ? `flex-1 bg-transparent border-b-2 border-white focus:outline-none ${inputClassName}`
                            : `flex-1 text-lg font-semibold text-[#111111] border-b-2 border-[#0038BC] bg-transparent focus:outline-none py-0.5 ${inputClassName}`
                    }
                />
                <button
                    onClick={commit}
                    disabled={saving}
                    className={isHero ? "p-1 bg-white/20 hover:bg-white/30 rounded transition-colors" : "p-1 text-green-600 hover:bg-green-50 rounded"}
                >
                    {saving ? (
                        <div className={`w-3 h-3 border-2 ${isHero ? "border-white" : "border-green-600"} border-t-transparent rounded-full animate-spin`} />
                    ) : (
                        <Check className={`w-3.5 h-3.5 ${isHero ? "text-white" : ""}`} />
                    )}
                </button>
                <button
                    onClick={cancel}
                    className={isHero ? "p-1 hover:bg-white/20 rounded transition-colors" : "p-1 text-slate-500 hover:bg-[#F4F4F4] rounded"}
                >
                    <X className={`w-3.5 h-3.5 ${isHero ? "text-white/70" : ""}`} />
                </button>
            </div>
        );
    }

    if (isHero) {
        return (
            <div className={`group flex items-center gap-2 cursor-pointer ${className}`} onClick={startEditing}>
                <Tag className="leading-tight">{value || placeholder}</Tag>
                <Pencil className="w-3.5 h-3.5 text-white/50 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5" />
            </div>
        );
    }

    return (
        <div className={`flex items-start gap-2 group ${className}`}>
            <Tag className="text-lg font-semibold text-[#111111] leading-snug">{value}</Tag>
            <button
                onClick={startEditing}
                className="opacity-0 group-hover:opacity-100 p-1 text-[#A0A0A0] hover:text-[#0038BC] hover:bg-primary-light rounded transition-all mt-0.5"
                title="Edit title"
            >
                <Pencil className="w-3.5 h-3.5" />
            </button>
        </div>
    );
}