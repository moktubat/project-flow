import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart3, CheckCircle2, Clock, ShieldAlert, Timer } from "lucide-react";
import { Project, Task, User } from "../../types/index.js";
import { cx } from "../../lib/cx.js";
import { daysUntil, formatDay, formatHours, isOverdue, localDay, roleLabel, today } from "../../lib/format.js";
import { finishUnknown, wasDone } from "../../lib/project-status.js";
import { Avatar } from "../ui/Avatar.js";
import { Badge } from "../ui/Badge.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Progress } from "../ui/Progress.js";
import { Tabs } from "../ui/Tabs.js";

const DAY = 86_400_000;
const logged = (t: Task) => t.timeLogs.reduce((sum, l) => sum + l.hours, 0);
const sum = (tasks: Task[], of: (t: Task) => number) => tasks.reduce((total, t) => total + of(t), 0);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const STATUS_BARS: [Task["status"], string][] = [["To Do", "bg-muted"], ["In Progress", "bg-primary"], ["Review", "bg-warning-600"], ["Done", "bg-success"]];

export function ProjectSprintAnalytics({ tasks, users, project }: { tasks: Task[]; users: User[]; project: Project }) {
  const [tab, setTab] = useState<"burndown" | "workload" | "breakdown">("burndown");
  const weekAgo = Date.now() - 7 * DAY;
  const done = tasks.filter((t) => t.status === "Done").length;
  const late = tasks.filter((t) => isOverdue(t.dueDate, t.status)).length;
  const estimated = sum(tasks, (t) => t.estimatedHours);
  // Older finished tasks have no finish date, so the burndown cannot place them.
  const known = tasks.filter((t) => !finishUnknown(t));
  const measured = sum(known, (t) => t.estimatedHours);
  const thisWeek = sum(tasks, (t) => t.timeLogs.filter((l) => Date.parse(l.createdAt) >= weekAgo).reduce((a, l) => a + l.hours, 0));
  if (!tasks.length) return <EmptyState icon={BarChart3} title="Nothing to measure yet" subtitle="Add tasks to see progress, workload and time." />;

  const stats = [
    { label: "Done", value: `${Math.round((done / tasks.length) * 100)}%`, note: `${done} of ${tasks.length} tasks`, icon: CheckCircle2 },
    { label: "Estimated", value: formatHours(estimated), note: `${formatHours(sum(tasks, logged))} logged`, icon: Clock },
    { label: "Overdue", value: String(late), note: late === 1 ? "task past its due date" : "tasks past their due date", icon: ShieldAlert },
    { label: "Last 7 days", value: formatHours(thisWeek), note: "logged by everyone", icon: Timer },
  ];

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(({ label, value, note, icon: Icon }) => (
          <div key={label} className="rounded-tile bg-surface-muted p-4">
            <dt className="flex items-center gap-2 text-xs font-medium text-muted"><Icon className="size-3.5 text-primary" aria-hidden="true" />{label}</dt>
            <dd className="mt-1"><span className="block text-2xl font-semibold">{value}</span><span className="text-xs font-medium text-muted">{note}</span></dd>
          </div>
        ))}
      </dl>
      <Tabs label="Analytics" value={tab} onChange={setTab} tabs={[{ value: "burndown", label: "Burndown" }, { value: "workload", label: "Workload" }, { value: "breakdown", label: "Breakdown" }]} />
      {tab === "burndown" && !measured && <EmptyState icon={Clock} title="No estimates yet" subtitle="Add estimated hours to tasks to see the burndown." />}
      {tab === "burndown" && measured > 0 && <Burndown tasks={known} project={project} estimated={measured} leftOut={tasks.length - known.length} />}
      {tab === "workload" && <Workload tasks={tasks} users={users} />}
      {tab === "breakdown" && (
        <div className="grid gap-8 md:grid-cols-2">
          <Bars title="By status" total={tasks.length} rows={STATUS_BARS.map(([name, color]) => ({ name, color, count: tasks.filter((t) => t.status === name).length }))} />
          <Bars title="By category" total={tasks.length} rows={[...new Set(tasks.map((t) => t.category))].map((name) => ({ name, color: "bg-primary", count: tasks.filter((t) => t.category === name).length })).sort((a, b) => b.count - a.count)} />
        </div>
      )}
    </div>
  );
}

function Bars({ title, total, rows }: { title: string; total: number; rows: { name: string; color: string; count: number }[] }) {
  return (
    <section>
      <h3 className="mb-3 font-semibold">{title}</h3>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.name}>
            <p className="mb-1 flex justify-between"><span>{r.name}</span><span className="text-xs text-muted">{r.count} ({Math.round((r.count / total) * 100)}%)</span></p>
            <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-line"><div className={cx("h-full rounded-full", r.color)} style={{ width: `${(r.count / total) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Workload({ tasks, users }: { tasks: Task[]; users: User[] }) {
  const rows = users
    .map((user) => ({ user, own: tasks.filter((t) => t.assignees.some((a) => a.userId === user.id)) }))
    .filter((r) => r.own.length)
    .map((r) => ({ ...r, open: sum(r.own.filter((t) => t.status !== "Done"), (t) => t.estimatedHours) }))
    .sort((a, b) => b.open - a.open);
  if (!rows.length) return <EmptyState icon={BarChart3} title="No one is assigned yet" subtitle="Assign people to tasks to see their workload." />;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {rows.map(({ user, own, open }) => {
        const finished = own.filter((t) => t.status === "Done").length;
        return (
          <li key={user.id} className="rounded-tile bg-surface-muted p-4">
            <div className="flex items-center gap-3">
              <Avatar name={user.name} size="md" />
              <div className="min-w-0 flex-1"><p aria-hidden="true" className="truncate font-medium">{user.name}</p><p className="text-xs text-muted">{roleLabel(user.role)}</p></div>
              {open >= 30 && <Badge tone="danger">Over 30h open</Badge>}
            </div>
            <p className="mt-3 mb-1.5 flex flex-wrap justify-between gap-x-3 text-xs font-medium text-muted"><span>{finished} of {own.length} tasks done</span><span>{formatHours(open)} open · {formatHours(sum(own, logged))} logged on these tasks</span></p>
            <Progress value={(finished / own.length) * 100} label={`${user.name}: tasks done`} />
          </li>
        );
      })}
    </ul>
  );
}

const H = 240, LEFT = 44, RIGHT = 12, TOP = 12, BOTTOM = 28;

function Burndown({ tasks, project, estimated, leftOut }: { tasks: Task[]; project: Project; estimated: number; leftOut: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at its real width, so the text keeps its size on every screen.
  const [W, setW] = useState(640);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setW(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const points = useMemo(() => {
    const dates = tasks.map((t) => t.dueDate.slice(0, 10)).filter(Boolean).sort();
    const start = Date.parse(project.startDate || dates[0] || toDay(Date.now()));
    const planEnd = Math.max(Date.parse(project.endDate || dates.at(-1) || ""), start + DAY) || start + 14 * DAY;
    // Work that runs past the plan stays on the chart: up to today, or to the day the last task was finished.
    const lastChange = tasks.flatMap((t) => (t.statusHistory ?? []).map((c) => localDay(c.at))).sort().at(-1);
    const end = Math.max(planEnd, Date.parse(tasks.some((t) => t.status !== "Done") ? today() : lastChange ?? today()));
    const days = Math.round((end - start) / DAY);
    // Long projects are drawn at even steps, always with the first and last day.
    const steps = Math.min(days, 40);
    return Array.from({ length: steps + 1 }, (_, i) => {
      const at = start + Math.round((i / steps) * days) * DAY;
      const day = toDay(at);
      const left = sum(tasks.filter((t) => !wasDone(t, day)), (t) => t.estimatedHours);
      return { day, planned: estimated * Math.max(0, 1 - (at - start) / (planEnd - start)), left: daysUntil(day) <= 0 ? left : null };
    });
  }, [tasks, project.startDate, project.endDate, estimated]);

  const x = (i: number) => LEFT + (i / (points.length - 1)) * (W - LEFT - RIGHT);
  const y = (hours: number) => TOP + (1 - hours / estimated) * (H - TOP - BOTTOM);
  const actual = points.map((p, i) => (p.left === null ? null : `${x(i)},${y(p.left)}`)).filter(Boolean);
  const shown = hover === null ? null : points[hover];
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const at = (((e.clientX - rect.left) / rect.width) * W - LEFT) / (W - LEFT - RIGHT);
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(at * (points.length - 1)))));
  };

  return (
    <figure>
      <figcaption className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <span><span className="block font-semibold">Hours left</span><span className="text-xs font-medium text-muted">Each task leaves the chart on the day it was finished.{leftOut > 0 && ` ${leftOut === 1 ? "1 older task is" : `${leftOut} older tasks are`} left out, because the finish date wasn't recorded.`}</span></span>
        <span className="flex gap-4 text-xs font-medium text-muted">
          <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-muted" />Even pace</span>
          <span className="flex items-center gap-1.5"><span className="w-5 border-t-2 border-primary-600" />Left</span>
        </span>
      </figcaption>
      <div ref={box} className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Hours left, from ${formatDay(points[0].day)} to ${formatDay(points.at(-1)!.day)}. The table below has the numbers.`} onPointerMove={move} onPointerLeave={() => setHover(null)} className="h-auto w-full touch-pan-y">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={LEFT} x2={W - RIGHT} y1={y(estimated * f)} y2={y(estimated * f)} className="stroke-line" />
              <text x={LEFT - 8} y={y(estimated * f) + 4} textAnchor="end" className="fill-muted text-xs">{formatHours(Math.round(estimated * f * 10) / 10)}</text>
            </g>
          ))}
          <text x={LEFT} y={H - 6} className="fill-muted text-xs">{formatDay(points[0].day)}</text>
          <text x={W - RIGHT} y={H - 6} textAnchor="end" className="fill-muted text-xs">{formatDay(points.at(-1)!.day)}</text>
          <polyline points={points.map((p, i) => `${x(i)},${y(p.planned)}`).join(" ")} fill="none" strokeWidth={2} strokeDasharray="5 5" className="stroke-muted" />
          <polyline points={actual.join(" ")} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-primary-600" />
          {actual.length === 1 && <circle cx={x(0)} cy={y(points[0].left!)} r={4} className="fill-primary-600" />}
          {shown && hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={H - BOTTOM} className="stroke-edge" />
              {shown.left !== null && <circle cx={x(hover)} cy={y(shown.left)} r={5} strokeWidth={2} className="fill-primary-600 stroke-surface" />}
            </g>
          )}
        </svg>
        {shown && hover !== null && (
          <div className={cx("pointer-events-none absolute top-2 rounded-control bg-ink px-3 py-2 text-xs text-white", hover > points.length / 2 ? "left-14" : "right-3")}>
            <p className="font-semibold">{formatDay(shown.day)}</p>
            {shown.left !== null && <p>Left: {formatHours(shown.left)}</p>}
            <p>Even pace: {formatHours(Math.round(shown.planned * 10) / 10)}</p>
          </div>
        )}
      </div>
      <details className="mt-3">
        <summary className="inline-block rounded text-xs font-medium text-primary-700 hover:underline">Show as a table</summary>
        <div className="mt-2 max-h-60 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted"><tr><th className="py-1.5 font-medium">Day</th><th className="font-medium">Left</th><th className="font-medium">Even pace</th></tr></thead>
            <tbody className="divide-y divide-line">{points.map((p) => <tr key={p.day}><td className="py-1.5">{formatDay(p.day)}</td><td>{p.left === null ? "–" : formatHours(p.left)}</td><td>{formatHours(Math.round(p.planned * 10) / 10)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
