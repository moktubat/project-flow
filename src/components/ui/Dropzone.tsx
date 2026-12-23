import React, { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { cx } from "../../lib/cx.js";

export function Dropzone({ onFile, accept = "image/*", children, className, label = "Choose a file" }: { onFile: (file: File) => void; accept?: string; children?: React.ReactNode; className?: string; label?: string }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }}
        onClick={() => inputRef.current?.click()}
        className={cx("block w-full rounded-tile border border-dashed p-6 text-center text-sm transition-colors", over ? "border-primary bg-primary-100" : "border-edge bg-surface-muted hover:border-muted", className)}
      >
        {children || <span className="flex flex-col items-center text-muted"><Upload className="mb-2 size-5" aria-hidden="true" />Drop a file here, or click to choose one</span>}
      </button>
      <input ref={inputRef} type="file" accept={accept} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }} />
    </>
  );
}
