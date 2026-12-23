import { useEffect, useState } from "react";
import DOMPurify from "dompurify";
import { FileText, ImageIcon, SlidersHorizontal, Trash2, Users } from "lucide-react";
import { useTask } from "../../hooks/useTask.js";
import { useTasks } from "../../hooks/useTasks.js";
import { useProject } from "../../hooks/useProject.js";
import { usePeople } from "../../hooks/usePeople.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { formatDateTime } from "../../lib/date.js";
import { isOverdue } from "../../lib/format.js";
import { useUIStore } from "../../store/ui-store.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { Task } from "../../types/index.js";
import { AssigneePicker } from "../AssigneePicker.js";
import { ImageAttachments } from "../ImageAttachments.js";
import { CATEGORY_OPTS, PRIORITY_OPTS, STATUS_OPTS } from "../task/TaskForm.js";
import { Blockers } from "../taskdetails/Blockers.js";
import { Comments } from "../taskdetails/Comments.js";
import { SubTasks } from "../taskdetails/SubTasks.js";
import { TimeTracking } from "../taskdetails/TimeTracking.js";
import { Alert } from "../ui/Alert.js";
import { BackLink } from "../ui/BackLink.js";
import { Badge, OverdueBadge, PriorityBadge, StatusBadge } from "../ui/Badge.js";
import { IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { SingleDatePicker } from "../ui/DateRangePicker.js";
import { DescriptionEditor } from "../ui/DescriptionEditor.js";
import { Field } from "../ui/Field.js";
import { InlineEditText } from "../ui/InlineEditText.js";
import { Input } from "../ui/Input.js";
import { Select } from "../ui/Select.js";
import { Skeleton } from "../ui/Spinner.js";

const NO_SUBTASKS: NonNullable<Task["subTasks"]> = [];

export function TaskDetailsView({ taskId }: { taskId: string }) {
  const { task, isLoading, error, updateTask, logHours, deleteTask } = useTask(taskId);
  usePageTitle(task?.title ?? "Task");
  if (isLoading) return <div role="status" className="space-y-4"><span className="sr-only">Loading the task</span><Skeleton className="h-28 rounded-card" /><div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-96 rounded-card lg:col-span-2" /><Skeleton className="h-96 rounded-card" /></div></div>;
  if (error || !task) return <div className="space-y-4"><BackLink to="tasks">Tasks</BackLink><Alert message={error ?? "This task could not be found."} /></div>;
  return <TaskPage key={task.id} task={task} updateTask={updateTask} logHours={logHours} deleteTask={deleteTask} />;
}

type TaskActions = Pick<ReturnType<typeof useTask>, "updateTask" | "logHours" | "deleteTask">;

function TaskPage({ task, updateTask, logHours, deleteTask }: { task: Task } & TaskActions) {
  const people = usePeople();
  const { tasks: projectTasks } = useTasks(task.projectId);
  const { project } = useProject(task.projectId);
  const navigate = useUIStore((s) => s.navigate);
  const recentIds = project?.recentAssignees ?? [];

  const update = async (change: Partial<Task>) => { try { await updateTask(change); return true; } catch (e) { notifyError(e); return false; } };
  const remove = async () => {
    if (!(await askToConfirm({ title: "Move this task to the trash?", body: `"${task.title}" can be restored from the trash for 15 days.`, action: "Move to trash" }))) return;
    try { await deleteTask(); notify("Task moved to the trash."); navigate(`projects/${task.projectId}`); } catch (e) { notifyError(e); }
  };

  return (
    <div className="space-y-4">
      <BackLink to={`projects/${task.projectId}`}>{task.projectName ?? project?.name ?? "Project"}</BackLink>
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <span className="flex flex-wrap gap-1"><StatusBadge status={task.status} /><PriorityBadge priority={task.priority} /><Badge>{task.category}</Badge>{isOverdue(task.dueDate, task.status) && <OverdueBadge dueDate={task.dueDate} />}</span>
            <InlineEditText label="task title" value={task.title} onSave={(title) => updateTask({ title })} />
          </div>
          <IconButton icon={Trash2} label="Move task to trash" danger onClick={remove} />
        </div>
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:order-2">
          <Card icon={SlidersHorizontal} title="Details">
            <div className="space-y-4">
              <Field label="Status"><Select value={task.status} onChange={(e) => update({ status: e.target.value as Task["status"] })}>{STATUS_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
              <Field label="Priority"><Select value={task.priority} onChange={(e) => update({ priority: e.target.value as Task["priority"] })}>{PRIORITY_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
              <Field label="Category"><Select value={task.category} onChange={(e) => update({ category: e.target.value as Task["category"] })}>{CATEGORY_OPTS.map((o) => <option key={o}>{o}</option>)}</Select></Field>
              <Field label="Due date"><SingleDatePicker value={task.dueDate} onChange={(dueDate) => { if (dueDate) update({ dueDate }); else notifyError("A task needs a due date. Choose another day instead."); }} /></Field>
              {task.completedAt && <p className="text-xs font-medium text-muted">Finished {formatDateTime(task.completedAt)}</p>}
              <EstimateField value={task.estimatedHours} onSave={(estimatedHours) => update({ estimatedHours })} />
            </div>
          </Card>
          <Card icon={Users} title="Assignees">
            <AssigneePicker label="Assignees" users={people.active} teams={people.teams} selected={task.assignees} onChange={(assignees) => update({ assignees })} recentIds={recentIds} />
          </Card>
          <Blockers task={task} projectTasks={projectTasks} people={people} recentIds={recentIds} onSave={(dependencies) => update({ dependencies: dependencies as Task["dependencies"] })} />
        </div>

        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card icon={FileText} title="Description">
            <DescriptionEditor value={task.richTextDesc} canEdit projectId={task.projectId} onSave={(text) => updateTask({ richTextDesc: DOMPurify.sanitize(text) })} aiPrompt={(notes) => `Write a task description for: "${task.title}" (${task.category}, ${task.priority} priority). ${notes ? `Notes: ${notes}. ` : ""}2 paragraphs, plain text.`} />
          </Card>
          <SubTasks subTasks={task.subTasks ?? NO_SUBTASKS} onSave={(subTasks) => updateTask({ subTasks })} />
          <Card icon={ImageIcon} title="Images"><ImageAttachments images={task.images ?? []} onChange={(images) => updateTask({ images })} /></Card>
          <TimeTracking task={task} users={people.users} onLog={logHours} />
          <Comments taskId={task.id} projectId={task.projectId} />
        </div>
      </div>
    </div>
  );
}

/** Saves when you leave the box, not on every key. */
function EstimateField({ value, onSave }: { value: number; onSave: (hours: number) => Promise<boolean> }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const save = async () => {
    const hours = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(hours) || hours < 0 || (hours !== value && !(await onSave(hours)))) setDraft(String(value));
  };
  return <Input label="Estimated hours" type="number" min="0" step="0.5" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
