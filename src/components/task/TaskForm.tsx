import React, { useState } from "react";
import { Input } from "../ui/Input.js";
import { Button } from "../ui/Button.js";
import { Select } from "../ui/Select.js";
import { Alert } from "../ui/Alert.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { AssigneePicker } from "../AssigneePicker.js";
import { User } from "../../types/index.js";

const STATUS_OPTS = ["To Do", "In Progress", "Review", "Done"];
const PRIORITY_OPTS = ["Low", "Medium", "High", "Critical"];
const CATEGORY_OPTS = ["Development", "Design", "QA", "Management", "Billing", "Others"];

export interface TaskFormProjectOption { id: string; name: string; }
export interface TaskFormTeamOption { id: string; name: string; }

export interface TaskFormSubmitPayload {
    projectId: string;
    title: string;
    richTextDesc: string;
    status: string;
    priority: string;
    category: string;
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
    const [status, setStatus] = useState("To Do");
    const [priority, setPriority] = useState("Medium");
    const [category, setCategory] = useState("Development");
    const [dueDate, setDueDate] = useState(defaultDueDate);
    const [estHours, setEstHours] = useState("");
    const [assignees, setAssignees] = useState<{ userId?: string; teamId?: string }[]>([]);
    const [dependencies, setDependencies] = useState<{ userId?: string; teamId?: string; note?: string }[]>([]);
    const [depNote, setDepNote] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (projects && !projectId) { setError("Select a project."); return; }
        if (!title.trim() || !dueDate) { setError("Title and due date are required."); return; }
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
        <form onSubmit={handleSubmit} className="space-y-4">
            <Alert type="error" message={error} />

            {projects && (
                <div>
                    <label className="block text-sm font-medium text-[#3D3D3D] mb-1">Project *</label>
                    <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                        <option value="" disabled>Select a project…</option>
                        {projects.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                    </Select>
                    {projects.length === 0 && (
                        <p className="text-xs text-red-600 mt-1">No projects found — create one first.</p>
                    )}
                </div>
            )}

            <Input
                label="Task title *"
                placeholder="e.g. Implement auth"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
            />

            <div className="grid grid-cols-2 gap-3">
                <Input
                    label="Est. hours"
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={estHours}
                    onChange={(e) => setEstHours(e.target.value)}
                    placeholder="4"
                />
                <Input
                    label="Due date *"
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    required
                />
            </div>

            <div className="grid grid-cols-3 gap-3">
                {(
                    [
                        ["Status", status, setStatus, STATUS_OPTS],
                        ["Priority", priority, setPriority, PRIORITY_OPTS],
                        ["Category", category, setCategory, CATEGORY_OPTS],
                    ] as const
                ).map(([lbl, val, set, opts]) => (
                    <div key={lbl}>
                        <label className="block text-xs text-slate-500 mb-1">{lbl}</label>
                        <Select value={val} onChange={(e) => set(e.target.value)}>
                            {opts.map((o) => (
                                <option key={o}>{o}</option>
                            ))}
                        </Select>
                    </div>
                ))}
            </div>

            <div>
                <label className="block text-xs text-slate-500 mb-1">Description</label>
                <MarkdownEditor value={desc} onChange={setDesc} projectId={projectId || undefined} />
            </div>

            {showAssigneesAndDependencies && (
                <>
                    <div>
                        <label className="block text-xs text-slate-500 mb-1.5">Assignees</label>
                        <AssigneePicker
                            users={users}
                            teams={teams}
                            selected={assignees}
                            onChange={(next) => setAssignees(next as any)}
                            recentIds={recentAssigneeIds}
                        />
                    </div>
                    <div>
                        <label className="block text-xs text-slate-500 mb-1.5">
                            Dependencies (person/team blockers)
                        </label>
                        <AssigneePicker
                            users={users}
                            teams={teams}
                            selected={dependencies.map((d) => ({ userId: d.userId, teamId: d.teamId }))}
                            onChange={(next) =>
                                setDependencies(next.map((n) => ({ ...n, note: depNote.trim() || undefined })))
                            }
                            recentIds={recentAssigneeIds}
                        />
                        {dependencies.length > 0 && (
                            <input
                                value={depNote}
                                onChange={(e) => setDepNote(e.target.value)}
                                placeholder="Optional note — why is this blocked?"
                                className="w-full mt-2 px-3 py-2 border border-[#D0D0D0] rounded-lg text-sm focus:outline-none focus:border-[#0038BC]"
                            />
                        )}
                    </div>
                </>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E8E8E8]">
                <Button type="button" variant="outline" onClick={onCancel}>
                    Cancel
                </Button>
                <Button type="submit" variant="primary" isLoading={busy} disabled={!!projects && projects.length === 0}>
                    {submitLabel}
                </Button>
            </div>
        </form>
    );
}