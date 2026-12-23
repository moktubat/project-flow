import React, { useEffect, useState } from "react";
import { ListChecks, Plus, Sparkles, Trash2 } from "lucide-react";
import { SubTask } from "../../types/index.js";
import { generateWithGemini } from "../../lib/ai-generate.js";
import { cx } from "../../lib/cx.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { ImageAttachments } from "../ImageAttachments.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { Progress } from "../ui/Progress.js";

const newSubTask = (title: string): SubTask => ({ id: `sub_${crypto.randomUUID()}`, title, completed: false, createdAt: new Date().toISOString() });

/** onSave must throw when the server refuses, so the list can go back to what was saved. */
export function SubTasks({ subTasks, onSave }: { subTasks: SubTask[]; onSave: (next: SubTask[]) => Promise<unknown> }) {
  const [items, setItems] = useState(subTasks);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState<"save" | "ai" | null>(null);
  useEffect(() => setItems(subTasks), [subTasks]);
  const done = items.filter((s) => s.completed).length;

  const save = async (next: SubTask[]) => {
    setBusy("save"); setItems(next);
    try { await onSave(next); return true; } catch (e) { setItems(subTasks); notifyError(e); return false; } finally { setBusy(null); }
  };
  const change = (id: string, part: Partial<SubTask>) => save(items.map((s) => (s.id === id ? { ...s, ...part } : s)));
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim() && (await save([...items, newSubTask(title.trim())]))) setTitle("");
  };
  const remove = async (s: SubTask) => {
    if (await askToConfirm({ title: "Delete this sub-task?", body: `"${s.title}" will be deleted. This can't be undone.`, action: "Delete" })) await save(items.filter((x) => x.id !== s.id));
  };
  const suggest = async () => {
    setBusy("ai");
    try {
      const text = await generateWithGemini(`Given these existing sub-tasks for a software development task:\n${items.map((s) => `- ${s.title}`).join("\n") || "(none yet)"}\nSuggest 5 concise, actionable sub-tasks (each under 8 words). Return ONLY a plain list, one per line, no numbers or bullets.`);
      const ideas = text.split("\n").map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean).slice(0, 5);
      if (await save([...items, ...ideas.map(newSubTask)])) notify(`${ideas.length} suggestions added.`);
    } catch (e) { notifyError(e, "The suggestions could not be written."); } finally { setBusy(null); }
  };

  return (
    <Card icon={ListChecks} title="Sub-tasks" note={<>{items.length > 0 && <span>{done} of {items.length} done</span>}<Button variant="ghost" size="sm" isLoading={busy === "ai"} disabled={busy === "save"} onClick={suggest}><Sparkles className="size-3.5" aria-hidden="true" />Suggest with AI</Button></>}>
      {items.length > 0 && <Progress value={(done / items.length) * 100} label="Sub-tasks done" className="mb-3" />}
      <ul className="space-y-1">
        {items.map((s) => (
          <li key={s.id} className="rounded-tile px-2 py-1 hover:bg-surface-muted">
            <div className="flex items-center gap-2">
              <input type="checkbox" aria-label={`${s.title}: done`} checked={s.completed} disabled={busy !== null} onChange={() => change(s.id, { completed: !s.completed })} className="size-4 shrink-0 accent-success-700" />
              <SubTaskTitle subTask={s} onSave={(t) => change(s.id, { title: t })} />
              <IconButton icon={Trash2} label={`Delete ${s.title}`} danger disabled={busy !== null} onClick={() => remove(s)} />
            </div>
            <div className="pl-4"><ImageAttachments compact images={s.images ?? []} onChange={(images) => change(s.id, { images })} /></div>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <input aria-label="New sub-task" placeholder="Add a sub-task" value={title} onChange={(e) => setTitle(e.target.value)} className="field" />
        <Button type="submit" variant="outline" size="lg" disabled={!title.trim() || busy !== null}><Plus className="size-4" aria-hidden="true" />Add</Button>
      </form>
    </Card>
  );
}

/** The title is a text box that looks like text. It saves on Enter or when you leave it; Escape puts it back. */
function SubTaskTitle({ subTask, onSave }: { subTask: SubTask; onSave: (title: string) => void }) {
  const [draft, setDraft] = useState(subTask.title);
  useEffect(() => setDraft(subTask.title), [subTask.title]);
  const save = () => { const next = draft.trim(); if (next && next !== subTask.title) onSave(next); else setDraft(subTask.title); };
  return (
    <input
      aria-label="Sub-task title"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") setDraft(subTask.title); }}
      className={cx("h-9 min-w-0 flex-1 rounded-control bg-transparent px-2 text-sm", subTask.completed && "text-muted line-through")}
    />
  );
}
