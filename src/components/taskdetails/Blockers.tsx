import { useState } from "react";
import { GitMerge, X } from "lucide-react";
import { Task, TaskDependency } from "../../types/index.js";
import { People } from "../../hooks/usePeople.js";
import { AssigneePicker } from "../AssigneePicker.js";
import { StatusBadge, Badge } from "../ui/Badge.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { Input } from "../ui/Input.js";

interface BlockersProps { task: Task; projectTasks: Task[]; people: People; recentIds: string[]; onSave: (next: Omit<TaskDependency, "id">[]) => Promise<boolean> }

/** The tasks, people and teams this task is waiting for. */
export function Blockers({ task, projectTasks, people, recentIds, onSave }: BlockersProps) {
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [chosen, setChosen] = useState<{ userId?: string; teamId?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const blockers = task.dependencies ?? [];

  const save = async (next: Omit<TaskDependency, "id">[]) => { setBusy(true); const ok = await onSave(next); setBusy(false); return ok; };
  const add = async () => { if (await save([...blockers, ...chosen.map((c) => ({ ...c, note: note.trim() || undefined }))])) { setAdding(false); setNote(""); setChosen([]); } };

  return (
    <Card icon={GitMerge} title="Blocked by">
      {blockers.length > 0 ? (
        <ul className="space-y-2">
          {blockers.map((d) => {
            const waitsFor = d.taskId ? projectTasks.find((t) => t.id === d.taskId) : undefined;
            const name = d.taskId ? waitsFor?.title ?? "Deleted task" : d.teamId ? people.teams.find((t) => t.id === d.teamId)?.name ?? "Deleted team" : people.users.find((u) => u.id === d.userId)?.name ?? "Former member";
            const assigned = task.assignees.some((a) => (d.userId ? a.userId === d.userId : !!d.teamId && a.teamId === d.teamId));
            return (
              <li key={d.id} className="flex items-start gap-2 rounded-tile bg-surface-muted p-3">
                <div className="min-w-0 flex-1 space-y-1">
                  {waitsFor ? <a href={`#/tasks/${waitsFor.id}`} className="font-medium break-words hover:underline">{name}</a> : <p className="font-medium break-words">{name}</p>}
                  {d.note && <p className="text-xs break-words text-muted">{d.note}</p>}
                  {waitsFor ? <StatusBadge status={waitsFor.status} /> : !d.taskId && <Badge tone={assigned ? "success" : "warning"}>{assigned ? "Assigned" : "Not assigned yet"}</Badge>}
                </div>
                <IconButton icon={X} label={`Remove blocker ${name}`} danger disabled={busy} onClick={() => save(blockers.filter((x) => x.id !== d.id))} className="-my-1.5 -mr-1.5" />
              </li>
            );
          })}
        </ul>
      ) : !adding && <p className="text-xs font-medium text-muted">Nothing is blocking this task.</p>}
      {adding ? (
        <div className="mt-4 space-y-3">
          <AssigneePicker label="Who is blocking this task" users={people.active} teams={people.teams} selected={chosen} onChange={setChosen} recentIds={recentIds} />
          <Input label="Why is it blocked?" optional value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={!chosen.length} isLoading={busy} onClick={add}>Add</Button><Button size="sm" variant="ghost" onClick={() => { setAdding(false); setChosen([]); }}>Cancel</Button></div>
        </div>
      ) : <Button size="sm" variant="outline" className="mt-3" onClick={() => setAdding(true)}>Add blocker</Button>}
    </Card>
  );
}
