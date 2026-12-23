import React, { useState } from "react";
import { Clock } from "lucide-react";
import { Task, User } from "../../types/index.js";
import { formatDateTime } from "../../lib/date.js";
import { formatHours } from "../../lib/format.js";
import { notify } from "../../store/feedback-store.js";
import { Alert } from "../ui/Alert.js";
import { Button } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { Field } from "../ui/Field.js";
import { Input } from "../ui/Input.js";
import { Progress } from "../ui/Progress.js";
import { TimePicker } from "../ui/TimePicker.js";

const minutes = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };

export function TimeTracking({ task, users, onLog }: { task: Task; users: User[]; onLog: (entry: { hours: number; note: string; startTime?: string; endTime?: string }) => Promise<unknown> }) {
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [hours, setHours] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const logged = task.timeLogs.reduce((sum, l) => sum + l.hours, 0);
  const isRange = !!start && !!end;
  const fromRange = isRange ? Math.round(((minutes(end) - minutes(start)) / 60) * 100) / 100 : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const total = fromRange ?? Number(hours);
    if (fromRange !== null && fromRange <= 0) { setError("The end time must be after the start time."); return; }
    if (!total || total <= 0) { setError("Enter the hours, or choose a start and end time."); return; }
    setBusy(true); setError(null);
    try {
      await onLog({ hours: total, note: note.trim() || "Manual entry.", startTime: start || undefined, endTime: end || undefined });
      setStart(""); setEnd(""); setHours(""); setNote("");
      notify(`${formatHours(total)} logged.`);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <Card icon={Clock} title="Time" note={`${formatHours(logged)} of ${formatHours(task.estimatedHours)} estimated`}>
      {task.estimatedHours > 0 && <Progress value={(logged / task.estimatedHours) * 100} label="Estimated time used" className="mb-4" />}
      <form onSubmit={submit} noValidate className="space-y-4">
        <Alert message={error} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Start"><TimePicker value={start} onChange={setStart} /></Field>
          <Field label="End"><TimePicker value={end} onChange={setEnd} /></Field>
          <Input label="Hours" type="number" min="0" step="0.25" value={fromRange !== null ? String(Math.max(0, fromRange)) : hours} onChange={(e) => setHours(e.target.value)} readOnly={isRange} hint={isRange ? "From the start and end time." : undefined} />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-48"><Input label="Note" optional value={note} onChange={(e) => setNote(e.target.value)} placeholder="What did you work on?" /></div>
          <Button type="submit" variant="secondary" size="lg" isLoading={busy}>Log time</Button>
        </div>
      </form>
      {task.timeLogs.length > 0 && (
        <ul className="mt-5 max-h-60 space-y-2 overflow-y-auto">
          {task.timeLogs.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-3 rounded-tile bg-surface-muted p-3">
              <div className="min-w-0"><p className="break-words">{l.note}</p><p className="text-xs font-medium text-muted">{l.userName ?? users.find((u) => u.id === l.userId)?.name ?? "Former member"} · {formatDateTime(l.createdAt)}{l.startTime && l.endTime && ` · ${l.startTime}–${l.endTime}`}</p></div>
              <span className="shrink-0 font-semibold">{formatHours(l.hours)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
