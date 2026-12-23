import { useState } from "react";
import { CheckSquare, Plus, Search } from "lucide-react";
import { useTasks } from "../../hooks/useTasks.js";
import { useProjects } from "../../hooks/useProjects.js";
import { assigneeNames, usePeople } from "../../hooks/usePeople.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { cx } from "../../lib/cx.js";
import { formatDay, formatHours, isOverdue, today } from "../../lib/format.js";
import { notify } from "../../store/feedback-store.js";
import { Alert } from "../ui/Alert.js";
import { AvatarGroup } from "../ui/Avatar.js";
import { PriorityBadge, StatusBadge } from "../ui/Badge.js";
import { Button } from "../ui/Button.js";
import { PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Pagination } from "../ui/Pagination.js";
import { Select } from "../ui/Select.js";
import { SlidePanel } from "../ui/SlidePanel.js";
import { SkeletonRows } from "../ui/Spinner.js";
import { CATEGORY_OPTS, PRIORITY_OPTS, STATUS_OPTS, TaskForm } from "../task/TaskForm.js";

const NO_FILTERS = { text: "", status: "", priority: "", category: "" };
const PER_PAGE = 25;
const COLUMNS = "md:grid md:grid-cols-[minmax(0,1fr)_7rem_5.5rem_7rem_6rem_5.5rem] md:items-center md:gap-4";

export function TasksListView() {
  usePageTitle("Tasks", "View and manage all your tasks across every project in ProjectFlow.");
  const { tasks, isLoading, error, createTask } = useTasks();
  const { projects } = useProjects();
  const { users, teams } = usePeople();
  const [filters, setFilters] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [isPanelOpen, setIsPanelOpen] = useState(false);

  const filter = (change: Partial<typeof NO_FILTERS>) => { setFilters({ ...filters, ...change }); setPage(1); };
  const isFiltered = Object.values(filters).some(Boolean);
  const found = tasks
    .filter((t) => (!filters.status || t.status === filters.status) && (!filters.priority || t.priority === filters.priority) && (!filters.category || t.category === filters.category)
      && `${t.title} ${t.projectName ?? ""}`.toLowerCase().includes(filters.text.trim().toLowerCase()))
    .sort((a, b) => Number(a.status === "Done") - Number(b.status === "Done") || a.dueDate.localeCompare(b.dueDate));
  const totalPages = Math.ceil(found.length / PER_PAGE);
  const current = Math.min(page, Math.max(1, totalPages));

  return (
    <div className="space-y-6">
      <PageHeader title="Tasks" note="Every task in the projects you can open">
        <Button onClick={() => setIsPanelOpen(true)}><Plus className="size-4" aria-hidden="true" />New task</Button>
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input type="search" aria-label="Search tasks" placeholder="Search tasks" value={filters.text} onChange={(e) => filter({ text: e.target.value })} className="field pl-9" />
        </div>
        {([["status", "Any status", STATUS_OPTS], ["priority", "Any priority", PRIORITY_OPTS], ["category", "Any category", CATEGORY_OPTS]] as const).map(([key, any, options]) => (
          <Select key={key} aria-label={`Filter by ${key}`} value={filters[key]} onChange={(e) => filter({ [key]: e.target.value })} className="min-w-32 flex-1 sm:flex-none">
            <option value="">{any}</option>
            {options.map((o) => <option key={o}>{o}</option>)}
          </Select>
        ))}
        {isFiltered && <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>}
        <p role="status" className="ml-auto text-xs font-medium text-muted">{isLoading ? "" : `${found.length} ${found.length === 1 ? "task" : "tasks"}`}</p>
      </div>

      {isLoading ? <SkeletonRows rows={6} /> : error ? <Alert message={error} /> : (
        <div className="overflow-hidden rounded-card bg-surface">
          {found.length === 0 ? (
            isFiltered
              ? <EmptyState icon={Search} title="No tasks match" subtitle="Try another word or clear the filters." action={<Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>Clear filters</Button>} />
              : <EmptyState icon={CheckSquare} title="No tasks yet" subtitle="Create the first task to start tracking work." />
          ) : (
            <>
              <div aria-hidden="true" className={cx("hidden border-b border-line px-5 py-3 text-xs font-medium text-muted", COLUMNS)}><span>Task</span><span>Status</span><span>Priority</span><span>Due</span><span>Hours</span><span>Assignees</span></div>
              <ul className="divide-y divide-line">
                {found.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((t) => {
                  const late = isOverdue(t.dueDate, t.status);
                  return (
                    <li key={t.id}>
                      <a href={`#/tasks/${t.id}`} className={cx("flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 transition-colors hover:bg-surface-muted focus-visible:-outline-offset-2", COLUMNS)}>
                        <span className="w-full min-w-0 md:w-auto"><span className="block truncate font-medium">{t.title}</span><span className="block truncate text-xs text-muted">{t.projectName} · {t.category}</span></span>
                        <span><StatusBadge status={t.status} /></span>
                        <span><PriorityBadge priority={t.priority} /></span>
                        <span className={cx("text-xs font-medium", late ? "text-danger-700" : "text-muted")}>{late && "Overdue: "}{formatDay(t.dueDate)}</span>
                        <span className="text-xs font-medium text-muted"><span className="sr-only">Logged and estimated hours: </span>{formatHours(t.timeLogs.reduce((sum, l) => sum + l.hours, 0))} / {formatHours(t.estimatedHours)}</span>
                        <span className="ml-auto md:ml-0"><AvatarGroup people={assigneeNames(t.assignees, users, teams)} max={3} empty="None" /></span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </div>
      )}
      <Pagination page={current} totalPages={totalPages} onPageChange={setPage} />

      <SlidePanel isOpen={isPanelOpen} onClose={() => setIsPanelOpen(false)} title="New task" size="lg">
        {isPanelOpen && <TaskForm projects={projects} defaultDueDate={today()} onCancel={() => setIsPanelOpen(false)} onSubmit={async (payload) => { await createTask(payload); setIsPanelOpen(false); notify("Task created."); }} />}
      </SlidePanel>
    </div>
  );
}
