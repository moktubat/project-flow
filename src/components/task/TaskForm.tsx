import React, { useState } from "react";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { Select } from "../ui/Select.js";
import { Alert } from "../ui/Alert.js";
import { SingleDatePicker } from "../ui/DateRangePicker.js";
import { Field } from "../ui/Field.js";
import { FormActions } from "../ui/SlidePanel.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { AssigneePicker } from "../AssigneePicker.js";
import { Task, User } from "../../types/index.js";

export const STATUS_OPTS = ["To Do", "In Progress", "Review", "Done"];
export const PRIORITY_OPTS = ["Low", "Medium", "High", "Critical"];
export const CATEGORY_OPTS = ["Development", "Design", "QA", "Management", "Billing", "Others"];

export interface TaskFormProjectOption { id: string; name: string; }
export interface TaskFormTeamOption { id: string; name: string; }

export interface TaskFormSubmitPayload {
    projectId: string;
    title: string;
    richTextDesc: string;
    status: Task["status"];
    priority: Task["priority"];
    category: Task["category"];
    dueDate: string;
    estimatedHours: number;
    assignees?: { userId?: string; teamId?: string }[];
    dependencies?: { taskId?: string; userId?: string; teamId?: string; note?: string }[];
}

interface TaskFormProps {
    projects?: TaskFormProjectOption[];
    fixedProjectId?: string;
    showAssigneesAndDependencies?: boolean;
    users?: User[];
    teams?: TaskFormTeamOption[];
    recentAssigneeIds?: string[];
    defaultDueDate?: string;
    submitLabel?: string;
    onSubmit: (payload: TaskFormSubmitPayload) => Promise<void>;
    onCancel: () => void;
}

export function TaskForm({
    projects,
    fixedProjectId,
    showAssigneesAndDependencies = false,
    users = [],
    teams = [],
    recentAssigneeIds = [],
    defaultDueDate = "",
    submitLabel = "Create task",
    onSubmit,
    onCancel,
}: TaskFormProps) {
    const [projectId, setProjectId] = useState(fixedProjectId ?? projects?.[0]?.id ?? "");
    const [title, setTitle] = useState("");
    const [desc, setDesc] = useState("");
    const [status, setStatus] = useState<Task["status"]>("To Do");
    const [priority, setPriority] = useState<Task["priority"]>("Medium");
    const [category, setCategory] = useState<Task["category"]>("Development");
    const [dueDate, setDueDate] = useState(defaultDueDate);
    const [estHours, setEstHours] = useState("");
    const [assignees, setAssignees] = useState<{ userId?: string; teamId?: string }[]>([]);
    const [dependencies, setDependencies] = useState<{ userId?: string; teamId?: string; note?: string }[]>([]);
    const [depNote, setDepNote] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (projects && !projectId) { setError("Choose a project."); return; }
        if (!title.trim() || !dueDate) { setError("Give the task a title and a due date."); return; }
        setBusy(true);
        setError(null);
        try {
            await onSubmit({
                projectId,
                title: title.trim(),
                richTextDesc: desc,
                status,
                priority,
                category,
                dueDate,
                estimatedHours: Number(estHours) || 0,
                ...(showAssigneesAndDependencies
                    ? {
                        assignees,
                        dependencies: dependencies.map((d) =>
                            depNote.trim() ? { ...d, note: depNote.trim() } : d
                        ),
                    }
                    : {}),
            });
        } catch (err: any) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
            <Alert message={error} />
            {projects && (
                <Field label="Project" hint={projects.length === 0 ? "There are no projects yet. Create one first." : undefined}>
                    <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                        <option value="" disabled>Choose a project</option>
                        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </Select>
                </Field>
            )}
            <Input label="Title" placeholder="e.g. Implement auth" value={title} onChange={(e) => setTitle(e.target.value)} required />
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Due date"><SingleDatePicker value={dueDate} onChange={setDueDate} /></Field>
                <Input label="Estimated hours" optional type="number" min="0" step="0.5" value={estHours} onChange={(e) => setEstHours(e.target.value)} />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Status"><Select value={status} onChange={(e) => setStatus(e.target.value as Task["status"])}>{STATUS_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
                <Field label="Priority"><Select value={priority} onChange={(e) => setPriority(e.target.value as Task["priority"])}>{PRIORITY_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
                <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value as Task["category"])}>{CATEGORY_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
            </div>
            <Field label="Description" optional><MarkdownEditor value={desc} onChange={setDesc} projectId={projectId || undefined} placeholder="What needs to be done?" /></Field>
            {showAssigneesAndDependencies && (
                <>
                    <div>
                        <p className="field-label">Assignees</p>
                        <AssigneePicker label="Assignees" users={users} teams={teams} selected={assignees} onChange={setAssignees} recentIds={recentAssigneeIds} />
                    </div>
                    <div>
                        <p className="field-label">Blocked by <span className="text-muted">(optional)</span></p>
                        <AssigneePicker label="Blocked by" users={users} teams={teams} selected={dependencies.map((d) => ({ userId: d.userId, teamId: d.teamId }))} onChange={setDependencies} recentIds={recentAssigneeIds} />
                        {dependencies.length > 0 && <Input label="Why is it blocked?" optional value={depNote} onChange={(e) => setDepNote(e.target.value)} />}
                    </div>
                </>
            )}
            <FormActions>
                <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
                <Button type="submit" isLoading={busy} disabled={!!projects && projects.length === 0}>{submitLabel}</Button>
            </FormActions>
        </form>
    );
}
