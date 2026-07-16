import React, { useRef } from "react";
import { Upload } from "lucide-react";
export function Dropzone({ onFile, accept = "image/*", children, className = "" }: { onFile: (file: File) => void; accept?: string; children?: React.ReactNode; className?: string; }) {
    const inputRef = useRef<HTMLInputElement>(null);
    return (
        <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) onFile(f); }} onClick={() => inputRef.current?.click()} className={`border-2 border-dashed border-[#D0D0D0] rounded-xl p-6 text-center cursor-pointer hover:border-[#0038BC] transition-colors ${className}`}>
            <input ref={inputRef} type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); if (inputRef.current) inputRef.current.value = ""; }} />
            {children || <div className="flex flex-col items-center text-[#A0A0A0]"><Upload className="w-6 h-6 mb-2" /><span className="text-sm">Drop or click to upload</span></div>}
        </div>
    );
}