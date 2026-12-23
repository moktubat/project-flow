import React, { useRef, useState } from "react";
import { ImageIcon, X, Upload, Download } from "lucide-react";
import { uploadFileToCloudinary } from "../lib/cloudinary-upload.js";
import { cloudinaryThumb } from "../lib/cloudinary-thumb.js";

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

interface ImageAttachmentsProps {
    images: string[];
    onChange: (next: string[]) => Promise<void> | void;
    label?: string;
    compact?: boolean;
    hideTrigger?: boolean;
}

export function ImageAttachments({ images, onChange, label = "Images", compact = false, hideTrigger = false }: ImageAttachmentsProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);

    const handleFiles = async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        setUploading(true);
        setError(null);
        try {
            const uploaded: string[] = [];
            for (const file of Array.from(files)) {
                if (!ACCEPTED_TYPES.includes(file.type)) {
                    setError(`Skipped "${file.name}" — use PNG, JPG, GIF, WEBP, or SVG.`);
                    continue;
                }
                const data = await uploadFileToCloudinary(file);
                if (data.url) {
                    uploaded.push(data.url);
                }
            }
            if (uploaded.length > 0) {
                const newImages = [...images, ...uploaded];
                await onChange(newImages);
            }
        } catch (e: any) {
            setError(e.message || "Upload failed.");
        } finally {
            setUploading(false);
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    const removeImage = async (url: string) => onChange(images.filter((i) => i !== url));

    return (
        <div className="space-y-2">
            <div className="flex items-center justify-between">
                {!compact && (
                    <p className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                        <ImageIcon className="w-3.5 h-3.5" /> {label}
                        {images.length > 0 && <span className="text-[#A0A0A0] font-normal">({images.length})</span>}
                    </p>
                )}
                {!hideTrigger && (
                    <button
                        type="button"
                        onClick={() => inputRef.current?.click()}
                        disabled={uploading}
                        className="flex items-center gap-1 text-xs text-[#0038BC] hover:underline font-medium disabled:opacity-50"
                    >
                        <Upload className="w-3 h-3" /> {uploading ? "Uploading…" : compact ? "Add image" : "Add images"}
                    </button>
                )}
                {!hideTrigger && (
                    <input
                        ref={inputRef}
                        type="file"
                        accept={ACCEPTED_TYPES.join(",")}
                        multiple
                        className="hidden"
                        onChange={(e) => handleFiles(e.target.files)}
                    />
                )}
            </div>
            {error && <p className="text-xs text-red-600">{error}</p>}
            {images.length > 0 && (
                <div className={`grid gap-2 ${compact ? "grid-cols-6" : "grid-cols-4 sm:grid-cols-6"}`}>
                    {images.map((url) => (
                        <div key={url} className="relative group aspect-square rounded-lg overflow-hidden border border-[#E8E8E8] bg-[#F7F8FA]">
                            <img
                                src={cloudinaryThumb(url, 150)}
                                alt=""
                                loading="lazy"
                                className="w-full h-full object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                onClick={() => setPreviewUrl(url)}
                            />
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); removeImage(url); }}
                                className="absolute top-1 right-1 p-1 bg-black/60 hover:bg-black/80 text-white rounded-md opacity-0 group-hover:opacity-100 transition-opacity"
                                title="Remove image"
                            >
                                <X className="w-3 h-3" />
                            </button>
                        </div>
                    ))}
                </div>
            )}
            {previewUrl && (
                <div
                    className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setPreviewUrl(null)}
                >
                    <button
                        onClick={() => setPreviewUrl(null)}
                        className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors"
                        aria-label="Close preview"
                    >
                        <X className="w-5 h-5" />
                    </button>
                    <div className="max-w-4xl max-h-[85vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
                        <img
                            src={previewUrl}
                            alt="Preview"
                            className="max-w-full max-h-[75vh] object-contain rounded-lg shadow-2xl"
                        />
                        <a
                            href={previewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 text-xs text-white bg-white/10 hover:bg-white/20 px-2.5 py-1.5 rounded-lg transition-colors"
                        >
                            <Download className="w-3 h-3" /> Open original
                        </a>
                    </div>
                </div>
            )}
        </div>
    );
}