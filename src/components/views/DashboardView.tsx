import React from "react";
import { AlertCircle, ArrowRight, Calendar, CheckSquare, Clock, FolderKanban, TrendingUp, Users } from "lucide-react";
import { useUIStore } from "../../store/ui-store.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { Task, Role, UserStatus } from "../../types/index.js";
import { usePeople } from "../../hooks/usePeople.js";
import { useProjects } from "../../hooks/useProjects.js";
import { useTasks } from "../../hooks/useTasks.js";
import { cx } from "../../lib/cx.js";
import { daysUntil, formatDay, formatHours, isOverdue } from "../../lib/format.js";
import { Alert } from "../ui/Alert.js";
import { Avatar } from "../ui/Avatar.js";
import { OverdueBadge, PriorityBadge, StatusBadge } from "../ui/Badge.js";
import { Button } from "../ui/Button.js";
import { Card, IconChip, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Skeleton } from "../ui/Spinner.js";

function StatCard({ label, value, note, icon }: { label: string; value: string | number; note: string; icon: React.ElementType }) {
  return (
    <div className="rounded-card bg-surface p-5">
      <p className="flex items-center gap-2 text-sm font-medium"><IconChip icon={icon} />{label}</p>
      <p className="mt-3 text-2xl font-semibold">{value}</p>
      <p className="text-xs font-medium text-muted">{note}</p>
    </div>
  );
}

const TaskRow = ({ task, children }: { task: Task; children: React.ReactNode }) => (
  <li>
    <a href={`#/tasks/${task.id}`} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-3 transition-colors hover:bg-surface-muted">
      <span className="min-w-0 flex-1 basis-48"><span className="block truncate font-medium">{task.title}</span><span className="block truncate text-xs text-muted">{task.projectName ?? task.category} · Due {formatDay(task.dueDate)}</span></span>
      <span className="flex shrink-0 gap-1">{children}</span>
    </a>
  </li>
);
const rowList = "max-h-80 divide-y divide-line overflow-y-auto";
const cardLink = "inline-flex items-center gap-1 text-primary-700 hover:underline";

export function DashboardView() {
  usePageTitle("Dashboard", "Your ProjectFlow workspace overview — projects, tasks, deadlines, and team workload at a glance.");

  const user = useUIStore((s) => s.user);
  const navigate = useUIStore((s) => s.navigate);

  const { tasks, isLoading: tasksLoading, error: tasksError } = useTasks();
  const { projects, isLoading: projectsLoading, error: projectsError } = useProjects();
  const { users, isLoading: peopleLoading, error: peopleError } = usePeople();
  const isLoading = tasksLoading || projectsLoading || peopleLoading;
  const error = tasksError ?? projectsError ?? peopleError;

  const open = tasks.filter((t) => t.status !== "Done");
  const urgent = open.filter((t) => t.priority === "Critical" || t.priority === "High").length;
  const totalLogged = tasks.reduce((sum, t) => sum + t.timeLogs.reduce((a, l) => a + l.hours, 0), 0);
  const people = users.filter((u) => u.status === UserStatus.APPROVED);
  const pending = users.filter((u) => u.status === UserStatus.PENDING);
  const canApprove = !!user && [Role.SUPER_ADMIN, Role.ADMIN, Role.PROJECT_MANAGER].includes(user.role);

  const byDueDate = (a: Task, b: Task) => a.dueDate.localeCompare(b.dueDate);
  const myTasks = open.filter((t) => t.assignees.some((a) => a.userId === user?.id || (user?.teamId && a.teamId === user.teamId))).sort(byDueDate);
  const dueSoon = open.filter((t) => { const days = daysUntil(t.dueDate); return days >= 0 && days <= 7; }).sort(byDueDate);

  const workload = people
    .map((person) => ({ person, count: open.filter((t) => t.assignees.some((a) => a.userId === person.id)).length }))
    .sort((a, b) => b.count - a.count || a.person.name.localeCompare(b.person.name));
  const busiest = Math.max(1, ...workload.map((w) => w.count));

  if (isLoading) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">Loading your dashboard</span>
        <Skeleton className="h-12 w-64" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{[1, 2, 3, 4].map((n) => <Skeleton key={n} className="h-32 rounded-card" />)}</div>
        <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 rounded-card lg:col-span-2" /><Skeleton className="h-80 rounded-card" /></div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="mb-6">
        <PageHeader title={`Welcome back, ${user?.name?.split(" ")[0] ?? ""}`} note={new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}>
          <Button onClick={() => navigate("projects")}>View projects <ArrowRight className="size-4" aria-hidden="true" /></Button>
        </PageHeader>
      </div>
      <Alert message={error} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Projects" value={projects.length} note="You can open" icon={FolderKanban} />
        <StatCard label="Open tasks" value={open.length} note={`${tasks.length - open.length} done`} icon={CheckSquare} />
        <StatCard label="Urgent" value={urgent} note="High or critical" icon={AlertCircle} />
        <StatCard label="Time logged" value={formatHours(totalLogged)} note="Across these projects" icon={Clock} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card icon={CheckSquare} title="My tasks" note={<a href="#/tasks" className={cardLink}>All tasks <ArrowRight className="size-3" aria-hidden="true" /></a>} className="lg:col-span-2" flush>
          {myTasks.length ? (
            <ul className={rowList}>{myTasks.map((t) => <TaskRow key={t.id} task={t}>{isOverdue(t.dueDate, t.status) && <OverdueBadge dueDate={t.dueDate} />}<PriorityBadge priority={t.priority} /><StatusBadge status={t.status} /></TaskRow>)}</ul>
          ) : <EmptyState icon={CheckSquare} title="All clear" subtitle="You have no open tasks right now." />}
        </Card>
        <Card icon={Calendar} title="Due this week" flush>
          {dueSoon.length ? (
            <ul className={rowList}>{dueSoon.map((t) => <TaskRow key={t.id} task={t}><StatusBadge status={t.status} /></TaskRow>)}</ul>
          ) : <EmptyState icon={Calendar} title="Nothing due" subtitle="No open task is due in the next 7 days." />}
        </Card>
      </div>

      <div className={cx("grid gap-4", canApprove && "lg:grid-cols-2")}>
        <Card icon={TrendingUp} title="Team workload" note="Open tasks per person">
          <ul className="max-h-72 space-y-4 overflow-y-auto">
            {workload.map(({ person, count }) => (
              <li key={person.id} className="flex items-center gap-3">
                <Avatar name={person.name} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="mb-1 flex justify-between gap-3"><span aria-hidden="true" className="truncate font-medium">{person.name}</span><span className="shrink-0 text-xs text-muted">{count} {count === 1 ? "task" : "tasks"}</span></p>
                  <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(count / busiest) * 100}%` }} /></div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
        {canApprove && (
          <Card icon={Users} title="Access requests" note={pending.length ? `${pending.length} waiting` : undefined} flush>
            {pending.length ? (
              <ul className="max-h-72 divide-y divide-line overflow-y-auto">
                {pending.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0"><p className="truncate font-medium">{u.name}</p><p className="truncate text-xs text-muted">{u.email}</p></div>
                    <Button onClick={() => navigate("users")} variant="outline" size="sm">Review</Button>
                  </li>
                ))}
              </ul>
            ) : <EmptyState icon={Users} title="No requests" subtitle="New access requests appear here." />}
          </Card>
        )}
      </div>
    </div>
  );
}
