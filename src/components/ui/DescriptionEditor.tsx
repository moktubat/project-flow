import { useState } from "react";
import { FileText, Pencil, Sparkles } from "lucide-react";
import { generateWithGemini } from "../../lib/ai-generate.js";
import { notifyError } from "../../store/feedback-store.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { Button } from "./Button.js";
import { EmptyState } from "./EmptyState.js";
import { Field, Textarea } from "./Field.js";
import { Prose } from "./Prose.js";

interface DescriptionEditorProps { value?: string; onSave: (text: string) => Promise<unknown>; canEdit: boolean; projectId: string; aiPrompt: (notes: string) => string }

/** A description that can be read, edited, and drafted with AI. Nothing is saved until Save is pressed. */
export function DescriptionEditor({ value = "", onSave, canEdit, projectId, aiPrompt }: DescriptionEditorProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "ai" | null>(null);

  const save = async () => {
    setBusy("save");
    try { await onSave(draft ?? ""); setDraft(null); setNotes(null); } catch (e) { notifyError(e); } finally { setBusy(null); }
  };
  const generate = async () => {
    setBusy("ai");
    try { setDraft(await generateWithGemini(aiPrompt(notes ?? ""))); setNotes(null); } catch (e) { notifyError(e, "The AI draft could not be written."); } finally { setBusy(null); }
  };

  if (draft === null) {
    if (!value.trim()) return <EmptyState icon={FileText} title="No description" compact action={canEdit && <Button variant="outline" size="sm" onClick={() => setDraft("")}>Add description</Button>} />;
    return <><Prose text={value} mentions />{canEdit && <Button variant="outline" size="sm" className="mt-4" onClick={() => setDraft(value)}><Pencil className="size-3.5" aria-hidden="true" />Edit</Button>}</>;
  }
  return (
    <div className="space-y-3">
      <MarkdownEditor label="Description" value={draft} onChange={setDraft} projectId={projectId} placeholder="Goals, scope and details" />
      {notes !== null && (
        <div className="space-y-3 rounded-tile bg-surface-muted p-4">
          <Field label="What should the draft say?" optional hint="The draft replaces the text above. You can edit it before saving."><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => setNotes(null)}>Close</Button><Button variant="secondary" size="sm" isLoading={busy === "ai"} onClick={generate}>Write draft</Button></div>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" isLoading={busy === "save"} disabled={busy === "ai"} onClick={save}>Save</Button>
        <Button variant="outline" size="sm" onClick={() => { setDraft(null); setNotes(null); }}>Cancel</Button>
        {notes === null && <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setNotes("")}><Sparkles className="size-3.5" aria-hidden="true" />Draft with AI</Button>}
      </div>
    </div>
  );
}
