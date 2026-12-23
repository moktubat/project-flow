import { useState } from "react";
import { ImageIcon } from "lucide-react";
import { cloudinaryThumb } from "../../lib/cloudinary-thumb.js";
import { notifyError } from "../../store/feedback-store.js";
import { uploadFileToCloudinary } from "../../lib/cloudinary-upload.js";
import { cx } from "../../lib/cx.js";
import { Dropzone } from "../ui/Dropzone.js";
import { Input } from "../ui/Input.js";
import { Field } from "../ui/Field.js";

/** The project's picture, or a quiet placeholder when it has none or it can't be loaded. */
export function ProjectCover({ url, size, className }: { url?: string; size: number; className?: string }) {
  const [broken, setBroken] = useState<string>();
  return (
    <div className={cx("flex items-center justify-center overflow-hidden bg-surface-muted text-muted", className)}>
      {url && broken !== url ? <img src={cloudinaryThumb(url, size)} alt="" loading="lazy" onError={() => setBroken(url)} className="size-full object-cover" /> : <ImageIcon className="size-6" aria-hidden="true" />}
    </div>
  );
}

/** Upload a picture or paste its address. */
export function CoverField({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    setUploading(true);
    try { onChange((await uploadFileToCloudinary(file)).url); } catch (e) { notifyError(e, "The image could not be uploaded."); } finally { setUploading(false); }
  };
  return (
    <div className="space-y-3">
      <div>
        <p className="field-label">Cover image <span className="text-muted">(optional)</span></p>
        <Dropzone onFile={upload} label="Upload a cover image" className={value ? "!p-0" : undefined}>
          {uploading ? <span role="status" className="block py-6 text-muted">Uploading…</span> : value ? <ProjectCover url={value} size={600} className="h-32 rounded-tile" /> : null}
        </Dropzone>
      </div>
      <Field label="Or paste an image address"><Input type="url" placeholder="https://" value={value} onChange={(e) => onChange(e.target.value)} /></Field>
    </div>
  );
}
