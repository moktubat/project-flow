import React, { useMemo, useState } from "react";
import { Calendar, FolderKanban, Plus, Search } from "lucide-react";
import { useProjects } from "../../hooks/useProjects.js";
import { useTasks } from "../../hooks/useTasks.js";
import { usePeople } from "../../hooks/usePeople.js";
import { useUIStore } from "../../store/ui-store.js";
import { notify } from "../../store/feedback-store.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { useApiQuery } from "../../lib/query-hooks.js";
import { projectHealth, projectStage } from "../../lib/project-status.js";
import { formatDay } from "../../lib/format.js";
import { Project, PROJECT_STAGES, ProjectStage, Task } from "../../types/index.js";
import { AssigneePicker } from "../AssigneePicker.js";
import { MarkdownEditor } from "../editor/MarkdownEditor.js";
import { CoverField, ProjectCover } from "../project/ProjectCover.js";
import { PRIORITY_OPTS } from "../task/TaskForm.js";
import { Alert } from "../ui/Alert.js";
import { AvatarGroup } from "../ui/Avatar.js";
import { PriorityBadge, StatusBadge } from "../ui/Badge.js";
import { Button } from "../ui/Button.js";
import { PageHeader } from "../ui/Card.js";
import { DateRangePicker } from "../ui/DateRangePicker.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Field } from "../ui/Field.js";
import { Input } from "../ui/Input.js";
import { Progress } from "../ui/Progress.js";
import { Select } from "../ui/Select.js";
import { FormActions, SlidePanel } from "../ui/SlidePanel.js";
import { Skeleton } from "../ui/Spinner.js";
import { Tabs } from "../ui/Tabs.js";

type Filter = "All" | ProjectStage;
/** The words of a description without its formatting. */
const plainText = (text = "") => text.replace(/<[^>]*>/g, "").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^- /gm, "").replace(/[*`#]/g, "").trim();

export function ProjectsView() {
  usePageTitle("Projects", "Manage all your projects, deadlines, and teams in ProjectFlow.");
  const { projects, isLoading, error } = useProjects();
  const { tasks } = useTasks();
  const { users } = usePeople();
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");

  const rows = useMemo(() => {
    const byProject = new Map<string, Task[]>();
    for (const t of tasks) byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t]);
    return projects.map((project) => {
      const own = byProject.get(project.id) ?? [];
      return { project, total: own.length, done: own.filter((t) => t.status === "Done").length, stage: projectStage(project, own), health: projectHealth(project, own) };
    });
  }, [projects, tasks]);
  const words = query.trim().toLowerCase();
  const found = rows.filter((r) => (filter === "All" || r.stage === filter) && `${r.project.name} ${plainText(r.project.richTextDescription)}`.toLowerCase().includes(words));
  const clear = () => { setQuery(""); setFilter("All"); };

  return (
    <div className="space-y-6">
      <PageHeader title="Projects" note="Plans, deadlines and the people working on them">
        <Button onClick={() => setIsPanelOpen(true)}><Plus className="size-4" aria-hidden="true" />New project</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs label="Show projects" value={filter} onChange={setFilter} tabs={(["All", ...PROJECT_STAGES] as const).map((f) => ({ value: f, label: f, count: f === "All" ? rows.length : rows.filter((r) => r.stage === f).length }))} />
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input type="search" aria-label="Search projects" placeholder="Search projects" value={query} onChange={(e) => setQuery(e.target.value)} className="field pl-9" />
        </div>
      </div>

      {isLoading ? (
        <div role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><span className="sr-only">Loading projects</span>{[1, 2, 3, 4, 5, 6].map((n) => <Skeleton key={n} className="h-56 rounded-card" />)}</div>
      ) : error ? <Alert message={error} /> : found.length === 0 ? (
        <div className="rounded-card bg-surface">
          {projects.length === 0
            ? <EmptyState icon={FolderKanban} title="No projects yet" subtitle="Create your first project to plan tasks, dates and people." />
            : <EmptyState icon={Search} title="No projects match" subtitle="Try another word or clear the filters." action={<Button variant="outline" onClick={clear}>Clear filters</Button>} />}
        </div>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {found.map(({ project: p, total, done, stage, health }) => {
            const pct = total ? Math.round((done / total) * 100) : 0;
            return (
              <li key={p.id}>
                <a href={`#/projects/${p.id}`} className="group flex h-full flex-col rounded-card bg-surface p-5 transition-shadow duration-150 hover:shadow-float">
                  {p.coverImageUrl && <ProjectCover url={p.coverImageUrl} size={480} className="mb-4 h-32 rounded-tile" />}
                  <span className="mb-2 flex flex-wrap gap-1"><StatusBadge status={stage} /><PriorityBadge priority={p.priority} />{health && <StatusBadge status={health.label} />}</span>
                  <h2 className="line-clamp-2 text-base font-semibold break-words group-hover:text-primary-700">{p.name}</h2>
                  <p className="mt-1 mb-4 line-clamp-2 text-xs font-medium text-muted">{plainText(p.richTextDescription) || "No description"}</p>
                  <div className="mt-auto space-y-4">
                    <div>
                      <p className="mb-1.5 flex justify-between text-xs font-medium text-muted"><span>{total ? `${done} of ${total} tasks done` : "No tasks yet"}</span><span className="text-ink">{pct}%</span></p>
                      <Progress value={pct} label="Tasks done" />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <AvatarGroup people={(p.members ?? []).map((id) => ({ name: users.find((u) => u.id === id)?.name ?? "Former member" }))} empty="No members" />
                      {p.startDate && p.endDate && <span className="flex items-center gap-1 text-xs font-medium text-muted"><Calendar className="size-3" aria-hidden="true" />{formatDay(p.startDate)} – {formatDay(p.endDate)}</span>}
                    </div>
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      )}

      <SlidePanel isOpen={isPanelOpen} onClose={() => setIsPanelOpen(false)} title="New project" description="Start with a name. You can fill in the rest later." size="lg">
        {isPanelOpen && <ProjectForm onClose={() => setIsPanelOpen(false)} />}
      </SlidePanel>
    </div>
  );
}

function ProjectForm({ onClose }: { onClose: () => void }) {
  const { createProject } = useProjects();
  const { active, teams } = usePeople();
  const { data: recent } = useApiQuery<{ recentAssignees: string[] }>(["recent-assignees"], "/api/workspace/recent-assignees");
  const user = useUIStore((s) => s.user);
  const [name, setName] = useState("");
  const [cover, setCover] = useState("");
  const [description, setDescription] = useState("");
  const [dates, setDates] = useState({ start: "", end: "" });
  const [stage, setStage] = useState<ProjectStage>("Planning");
  const [priority, setPriority] = useState<Project["priority"]>("Medium");
  const [members, setMembers] = useState<{ userId?: string; teamId?: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) { setError("Give the project a name."); return; }
    setBusy(true); setError(null);
    try {
      // A chosen team stands for the people in it.
      const ids = new Set(members.flatMap((m) => (m.userId ? [m.userId] : active.filter((u) => u.teamId === m.teamId).map((u) => u.id))));
      if (!ids.size && user) ids.add(user.id);
      await createProject({ name: name.trim(), coverImageUrl: cover, richTextDescription: description, startDate: dates.start, endDate: dates.end, stage, priority, members: [...ids] });
      notify("Project created.");
      onClose();
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Alert message={error} />
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Website relaunch" required />
      <Field label="Start and end dates" optional><DateRangePicker value={dates} onChange={setDates} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Stage"><Select value={stage} onChange={(e) => setStage(e.target.value as ProjectStage)}>{PROJECT_STAGES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
        <Field label="Priority"><Select value={priority} onChange={(e) => setPriority(e.target.value as Project["priority"])}>{PRIORITY_OPTS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
      </div>
      <Field label="Description" optional><MarkdownEditor value={description} onChange={setDescription} placeholder="Goals and scope" /></Field>
      <div>
        <p className="field-label">Members</p>
        <AssigneePicker label="Members" users={active} teams={teams} selected={members} onChange={setMembers} recentIds={recent?.recentAssignees} />
      </div>
      <CoverField value={cover} onChange={setCover} />
      <FormActions><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" isLoading={busy}>Create project</Button></FormActions>
    </form>
  );
}
