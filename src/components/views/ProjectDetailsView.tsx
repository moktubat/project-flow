import { useState } from "react";
import { Activity, Calendar, Clock, FileSpreadsheet, FileText, FolderKanban, ImageIcon, Plus, Trash2, TrendingUp, Users } from "lucide-react";
import DOMPurify from "dompurify";
import { useProject } from "../../hooks/useProject.js";
import { useTasks } from "../../hooks/useTasks.js";
import { usePeople } from "../../hooks/usePeople.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { useUIStore } from "../../store/ui-store.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { apiFetch } from "../../lib/api.js";
import { formatDay, formatHours, today } from "../../lib/format.js";
import { canManageProject } from "../../lib/permissions.js";
import { projectHealth, projectStage } from "../../lib/project-status.js";
import { Project, PROJECT_STAGES, ProjectStage } from "../../types/index.js";
import { ActivityStream } from "../ActivityStream.js";
import { KanbanBoard } from "../kanban/KanbanBoard.js";
import { CoverField, ProjectCover } from "../project/ProjectCover.js";
import { ProjectFiles } from "../project/ProjectFiles.js";
import { ProjectMembers } from "../project/ProjectMembers.js";
import { ProjectSprintAnalytics } from "../project/ProjectSprintAnalytics.js";
import { TaskForm } from "../task/TaskForm.js";
import { Alert } from "../ui/Alert.js";
import { AvatarGroup } from "../ui/Avatar.js";
import { BackLink } from "../ui/BackLink.js";
import { PriorityBadge, StatusBadge } from "../ui/Badge.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card } from "../ui/Card.js";
import { DateRangePicker } from "../ui/DateRangePicker.js";
import { DescriptionEditor } from "../ui/DescriptionEditor.js";
import { InlineEditText } from "../ui/InlineEditText.js";
import { Progress } from "../ui/Progress.js";
import { Select } from "../ui/Select.js";
import { FormActions, SlidePanel } from "../ui/SlidePanel.js";
import { Skeleton, SkeletonRows } from "../ui/Spinner.js";
import { Tabs } from "../ui/Tabs.js";

export function ProjectDetailsView({ projectId }: { projectId: string }) {
  const { project, isLoading, error, updateProject, deleteProject } = useProject(projectId);
  const { tasks, isLoading: tasksLoading, error: tasksError, refresh: refreshTasks, createTask } = useTasks(projectId);
  const people = usePeople();
  const user = useUIStore((s) => s.user);
  const navigate = useUIStore((s) => s.navigate);
  usePageTitle(project ? project.name : "Project", project ? `${project.name}: tasks, progress, and team in ProjectFlow.` : undefined);

  const [about, setAbout] = useState<"description" | "activity">("description");
  const [view, setView] = useState<"board" | "list" | "analytics">("board");
  const [panel, setPanel] = useState<"task" | "members" | "cover" | null>(null);
  const close = () => setPanel(null);

  if (isLoading) return <div role="status" className="space-y-4"><span className="sr-only">Loading the project</span><Skeleton className="h-32 rounded-card" /><Skeleton className="h-48 rounded-card" /><Skeleton className="h-96 rounded-card" /></div>;
  if (error || !project) return <div className="space-y-4"><BackLink to="projects">Projects</BackLink><Alert message={error ?? "This project could not be found."} /></div>;

  const canManage = canManageProject(user, project);
  const done = tasks.filter((t) => t.status === "Done").length;
  const progress = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const stage = projectStage(project, tasks);
  const health = tasksLoading ? null : projectHealth(project, tasks);
  const logged = tasks.reduce((sum, t) => sum + t.timeLogs.reduce((a, l) => a + l.hours, 0), 0);
  const estimated = tasks.reduce((sum, t) => sum + (t.estimatedHours ?? 0), 0);
  const hasDates = !!project.startDate && !!project.endDate;

  const update = async (change: Partial<Project>) => { try { await updateProject(change); notify("Project updated."); } catch (e) { notifyError(e); } };
  const changeStage = async (next: ProjectStage) => {
    const open = tasks.length - done;
    if (next === "Completed" && open > 0 && !(await askToConfirm({ title: "Complete this project?", body: `${open === 1 ? "1 task is" : `${open} tasks are`} still open. ${open === 1 ? "It stays" : "They stay"} open, and you can change the stage back at any time.`, action: "Complete project" }))) return;
    await update({ stage: next });
  };
  const exportHours = async () => {
    try {
      const res = await apiFetch(`/api/projects/${projectId}/hours/export`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The hours could not be exported.");
      const url = URL.createObjectURL(await res.blob());
      Object.assign(document.createElement("a"), { href: url, download: `project_${projectId}_hours.csv` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { notifyError(e); }
  };
  const remove = async () => {
    if (!(await askToConfirm({ title: "Move this project to the trash?", body: `"${project.name}" and its tasks can be restored from the trash for 15 days.`, action: "Move to trash" }))) return;
    try { await deleteProject(); notify("Project moved to the trash."); navigate("projects"); } catch (e) { notifyError(e); }
  };

  return (
    <div className="space-y-4">
      <BackLink to="projects">Projects</BackLink>

      <Card>
        <div className="flex flex-col gap-5 md:flex-row">
          {project.coverImageUrl && (
            <div className="relative shrink-0 md:w-56">
              <ProjectCover url={project.coverImageUrl} size={600} className="h-36 w-full rounded-tile" />
              {canManage && <IconButton icon={ImageIcon} label="Change cover image" onClick={() => setPanel("cover")} className="absolute right-2 bottom-2 bg-surface hover:bg-surface-muted" />}
            </div>
          )}
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap gap-1"><StatusBadge status={stage} /><PriorityBadge priority={project.priority} />{health && <StatusBadge status={health.label} />}</span>
              {canManage && <span className="flex items-center gap-1">{!project.coverImageUrl && <IconButton icon={ImageIcon} label="Add cover image" onClick={() => setPanel("cover")} />}<Button variant="outline" size="sm" onClick={exportHours}><FileSpreadsheet className="size-3.5" aria-hidden="true" />Export hours</Button><IconButton icon={Trash2} label="Move project to trash" danger onClick={remove} /></span>}
            </div>
            {canManage ? <InlineEditText label="project name" value={project.name} onSave={(name) => updateProject({ name })} /> : <h1 className="text-xl font-semibold break-words">{project.name}</h1>}
            {canManage
              ? <div className="flex flex-wrap gap-3"><Select aria-label="Project stage" className="w-full sm:w-40" value={stage} onChange={(e) => changeStage(e.target.value as ProjectStage)}>{PROJECT_STAGES.map((s) => <option key={s}>{s}</option>)}</Select><div className="w-full sm:w-72"><DateRangePicker label="Project dates" value={{ start: project.startDate ?? "", end: project.endDate ?? "" }} onChange={({ start, end }) => update({ startDate: start, endDate: end })} /></div></div>
              : <p className="flex items-center gap-1.5 text-xs font-medium text-muted"><Calendar className="size-3.5" aria-hidden="true" />{hasDates ? `${formatDay(project.startDate)} – ${formatDay(project.endDate)}` : "No dates set"}</p>}
          </div>
        </div>
        <dl className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-tile bg-surface-muted p-4">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted"><TrendingUp className="size-3.5 text-primary" aria-hidden="true" />Progress</dt>
            <dd className="mt-1 space-y-2"><p><strong className="text-lg font-semibold">{progress}%</strong> <span className="text-xs font-medium text-muted">{done} of {tasks.length} tasks</span></p><Progress value={progress} label="Tasks done" />{health && <p className="text-xs font-medium text-muted">{health.reason}</p>}{stage === "Completed" && project.completedAt && <p className="text-xs font-medium text-muted">Completed {formatDay(project.completedAt)}</p>}</dd>
          </div>
          <div className="rounded-tile bg-surface-muted p-4">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted"><Clock className="size-3.5 text-primary" aria-hidden="true" />Time logged</dt>
            <dd className="mt-1"><strong className="text-lg font-semibold">{formatHours(logged)}</strong> <span className="text-xs font-medium text-muted">of {formatHours(estimated)} estimated</span></dd>
          </div>
          <div className="rounded-tile bg-surface-muted p-4">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted"><Users className="size-3.5 text-primary" aria-hidden="true" />Members</dt>
            <dd className="mt-1 flex items-center justify-between gap-2"><AvatarGroup people={project.members.map((id) => ({ name: people.users.find((u) => u.id === id)?.name ?? "Former member" }))} empty="No members" /><Button variant="outline" size="sm" onClick={() => setPanel("members")}>{canManage ? "Manage" : "View"}</Button></dd>
          </div>
        </dl>
      </Card>

      <Card icon={FolderKanban} title="Tasks" note={<><Tabs label="Show tasks as" value={view} onChange={setView} tabs={[{ value: "board", label: "Board" }, { value: "list", label: "List" }, { value: "analytics", label: "Analytics" }]} /><Button onClick={() => setPanel("task")}><Plus className="size-4" aria-hidden="true" />New task</Button></>}>
        {tasksLoading ? <SkeletonRows rows={4} /> : tasksError ? <Alert message={tasksError} />
          : view === "analytics" ? <ProjectSprintAnalytics tasks={tasks} users={people.users} project={project} />
          : <KanbanBoard key={view} tasks={tasks} users={people.users} teams={people.teams} onTaskUpdated={refreshTasks} asRows={view === "list"} />}
      </Card>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card icon={about === "description" ? FileText : Activity} title={about === "description" ? "Description" : "Activity"} note={<Tabs label="About this project" value={about} onChange={setAbout} tabs={[{ value: "description", label: "Description" }, { value: "activity", label: "Activity" }]} />} className="lg:col-span-2">
          {about === "activity" ? <ActivityStream projectId={projectId} /> : (
            <DescriptionEditor key={projectId} value={project.richTextDescription} canEdit={canManage} projectId={projectId} onSave={(text) => updateProject({ richTextDescription: DOMPurify.sanitize(text) })} aiPrompt={(notes) => `Write a professional project description for a software project management tool.\nProject name: "${project.name}"\nAdditional context: ${notes || "none"}\nWrite 2-3 clear paragraphs covering objectives, scope, and expected outcomes. Use plain text, no markdown.`} />
          )}
        </Card>
        <ProjectFiles project={project} canEdit={canManage} />
      </div>

      <SlidePanel isOpen={panel === "task"} onClose={close} title="New task" description={project.name} size="lg">
        {panel === "task" && <TaskForm defaultDueDate={today()} fixedProjectId={projectId} showAssigneesAndDependencies users={people.active} teams={people.teams} recentAssigneeIds={project.recentAssignees} onCancel={close} onSubmit={async (payload) => { await createTask(payload); close(); notify("Task created."); }} />}
      </SlidePanel>
      <SlidePanel isOpen={panel === "members"} onClose={close} title="Members" description={project.name} size="xl">
        {panel === "members" && <ProjectMembers project={project} people={people} canManage={canManage} />}
      </SlidePanel>
      <SlidePanel isOpen={panel === "cover"} onClose={close} title="Cover image" size="md">
        {panel === "cover" && <CoverForm url={project.coverImageUrl ?? ""} onCancel={close} onSave={async (coverImageUrl) => { await update({ coverImageUrl }); close(); }} />}
      </SlidePanel>
    </div>
  );
}

function CoverForm({ url, onSave, onCancel }: { url: string; onSave: (url: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(url);
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSave(draft.trim()); setBusy(false); }}>
      <CoverField value={draft} onChange={setDraft} />
      <FormActions><Button type="button" variant="outline" onClick={onCancel}>Cancel</Button><Button type="submit" isLoading={busy}>Save</Button></FormActions>
    </form>
  );
}
