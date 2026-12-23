import React, { useState } from "react";
import { FileText, ImageIcon, Paperclip, Plus, Trash2 } from "lucide-react";
import { Project, ProjectFile } from "../../types/index.js";
import { apiSend } from "../../lib/api.js";
import { uploadFileToCloudinary } from "../../lib/cloudinary-upload.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { useProject } from "../../hooks/useProject.js";
import { Alert } from "../ui/Alert.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { ImageDialog } from "../ui/Dialog.js";
import { Dropzone } from "../ui/Dropzone.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Input } from "../ui/Input.js";
import { FormActions, SlidePanel } from "../ui/SlidePanel.js";

const IMAGE = /\.(jpe?g|png|gif|webp|bmp|svg)$/i;

export function ProjectFiles({ project, canEdit }: { project: Project; canEdit: boolean }) {
  const { refresh } = useProject(project.id);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<ProjectFile | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  const remove = async (file: ProjectFile) => {
    if (!(await askToConfirm({ title: "Remove this file?", body: `"${file.name}" will be removed from the project.`, action: "Remove" }))) return;
    setRemoving(file.id);
    try { await apiSend(`/api/files/${file.id}?projectId=${project.id}`, "DELETE"); await refresh(); notify("File removed."); } catch (e) { notifyError(e); } finally { setRemoving(null); }
  };

  return (
    <Card icon={Paperclip} title="Files" note={canEdit && <Button variant="ghost" size="sm" onClick={() => setAdding(true)}><Plus className="size-3.5" aria-hidden="true" />Add</Button>}>
      {project.files?.length ? (
        <ul className="max-h-80 space-y-2 overflow-y-auto">
          {project.files.map((f) => {
            const isImage = IMAGE.test(f.name) || IMAGE.test(f.url);
            const Icon = isImage ? ImageIcon : FileText;
            const inner = <><Icon className="size-4 shrink-0 text-muted" aria-hidden="true" /><span className="truncate font-medium">{f.name}</span></>;
            const style = "flex min-w-0 flex-1 items-center gap-2 py-2 text-left hover:underline";
            return (
              <li key={f.id} className="flex items-center gap-1 rounded-tile bg-surface-muted pr-1 pl-3">
                {isImage ? <button type="button" onClick={() => setPreview(f)} className={style}>{inner}</button> : <a href={f.url} target="_blank" rel="noopener noreferrer" className={style}>{inner}</a>}
                {canEdit && <IconButton icon={Trash2} label={`Remove ${f.name}`} danger isLoading={removing === f.id} onClick={() => remove(f)} />}
              </li>
            );
          })}
        </ul>
      ) : <EmptyState icon={Paperclip} title="No files yet" compact />}
      {preview && <ImageDialog url={preview.url} name={preview.name} onClose={() => setPreview(null)} />}
      <SlidePanel isOpen={adding} onClose={() => setAdding(false)} title="Add file" description="Upload a file, or link to one." size="md">
        {adding && <FileForm projectId={project.id} onClose={() => setAdding(false)} />}
      </SlidePanel>
    </Card>
  );
}

function FileForm({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { uploadFile } = useProject(projectId);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"upload" | "save" | null>(null);

  const upload = async (file: File) => {
    setBusy("upload"); setError(null); setName(file.name);
    try { setUrl((await uploadFileToCloudinary(file)).url); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) { setError("Give the file a name and an address."); return; }
    setBusy("save"); setError(null);
    try { await uploadFile({ name: name.trim(), url: url.trim() }); notify("File added."); onClose(); } catch (err) { setError((err as Error).message); setBusy(null); }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Alert message={error} />
      <Dropzone onFile={upload} accept="" label="Upload a file">{busy === "upload" ? <span role="status" className="text-muted">Uploading…</span> : null}</Dropzone>
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} required />
      <Input label="Address" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} hint="Filled in for you after an upload." required />
      <FormActions><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={busy === "save"} disabled={busy === "upload"}>Add file</Button></FormActions>
    </form>
  );
}
