import { useRef, useState } from "react";
import { X, Upload } from "lucide-react";
import { askToConfirm, notifyError } from "../store/feedback-store.js";
import { Alert } from "./ui/Alert.js";
import { Button } from "./ui/Button.js";
import { ImageDialog } from "./ui/Dialog.js";
import { uploadFileToCloudinary } from "../lib/cloudinary-upload.js";
import { cloudinaryThumb } from "../lib/cloudinary-thumb.js";

const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

interface ImageAttachmentsProps {
    images: string[];
    onChange?: (next: string[]) => Promise<unknown> | void;
    compact?: boolean;
    readOnly?: boolean;
}

export function ImageAttachments({ images, onChange = () => {}, compact, readOnly }: ImageAttachmentsProps) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [preview, setPreview] = useState<string | null>(null);

    const handleFiles = async (files: FileList | null) => {
        if (!files || files.length === 0) return;
        setUploading(true);
        setError(null);
        try {
            const uploaded: string[] = [];
            for (const file of Array.from(files)) {
                if (!ACCEPTED_TYPES.includes(file.type)) {
                    setError(`Skipped "${file.name}" — use PNG, JPG, GIF or WEBP.`);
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

    const removeImage = async (url: string) => {
        if (await askToConfirm({ title: "Remove this image?", body: "It will no longer be attached here.", action: "Remove" })) await Promise.resolve(onChange(images.filter((i) => i !== url))).catch(notifyError);
    };

    return (
        <div className="space-y-2">
            {!readOnly && (
                <>
                    <Button variant={compact ? "ghost" : "outline"} size="sm" isLoading={uploading} onClick={() => inputRef.current?.click()}><Upload className="size-3.5" aria-hidden="true" />Add images</Button>
                    <input ref={inputRef} type="file" accept={ACCEPTED_TYPES.join(",")} multiple hidden onChange={(e) => handleFiles(e.target.files)} />
                </>
            )}
            <Alert message={error} />
            {images.length > 0 && (
                <ul className="flex flex-wrap gap-2">
                    {images.map((url, i) => (
                        <li key={url} className="relative">
                            <button type="button" aria-label={`Open image ${i + 1}`} onClick={() => setPreview(url)} className={`block overflow-hidden rounded-tile bg-surface-muted ${compact ? "size-16" : "size-24"}`}>
                                <img src={cloudinaryThumb(url, 200)} alt="" loading="lazy" className="size-full object-cover" />
                            </button>
                            {!readOnly && <button type="button" aria-label={`Remove image ${i + 1}`} title="Remove" onClick={() => removeImage(url)} className="absolute top-1 right-1 inline-flex size-6 items-center justify-center rounded-md bg-surface text-ink hover:bg-danger-100 hover:text-danger-700"><X className="size-3.5" aria-hidden="true" /></button>}
                        </li>
                    ))}
                </ul>
            )}
            {preview && <ImageDialog url={preview} name="Image" onClose={() => setPreview(null)} />}
        </div>
    );
}
