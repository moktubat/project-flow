import { Project, PROJECT_STAGES, ProjectStage, Task } from "../types/index.js";
import { daysUntil, formatDay, isOverdue, localDay } from "./format.js";

/** Projects saved before stages existed have none, so theirs follows from the tasks. */
export function projectStage(project: Pick<Project, "stage">, tasks: Task[]): ProjectStage {
  if (project.stage && PROJECT_STAGES.includes(project.stage)) return project.stage;
  return tasks.length > 0 && tasks.every((t) => t.status === "Done") ? "Completed" : "Active";
}

export interface ProjectHealth { label: "On track" | "At risk" | "Overdue"; reason: string }
const BEHIND = 0.25;

/** How a project is doing, and why. Null when there is nothing to judge: finished, on hold, or no dates and no tasks. */
export function projectHealth(project: Project, tasks: Task[]): ProjectHealth | null {
  const stage = projectStage(project, tasks);
  if (stage === "Completed" || stage === "On hold") return null;
  if (project.endDate && daysUntil(project.endDate) < 0) return { label: "Overdue", reason: `The end date was ${formatDay(project.endDate)}` };
  const late = tasks.filter((t) => isOverdue(t.dueDate, t.status)).length;
  if (late) return { label: "At risk", reason: late === 1 ? "1 task is overdue" : `${late} tasks are overdue` };
  if (!tasks.length) return null;
  if (project.startDate && project.endDate) {
    const length = daysUntil(project.endDate) - daysUntil(project.startDate);
    const passed = length > 0 ? Math.max(0, -daysUntil(project.startDate) / length) : 0;
    const done = tasks.filter((t) => t.status === "Done").length / tasks.length;
    if (passed - done > BEHIND) return { label: "At risk", reason: `${Math.round(passed * 100)}% of the time has passed, ${Math.round(done * 100)}% of tasks are done` };
  }
  return { label: "On track", reason: "No overdue tasks" };
}

/** True for tasks finished before finish dates were recorded. */
export const finishUnknown = (task: Task) => task.status === "Done" && !task.statusHistory?.length;

/** Whether a task was done at the end of a day, from its recorded status changes. Reopened tasks count as open again. */
export function wasDone(task: Task, day: string): boolean {
  let done = false;
  for (const change of task.statusHistory ?? []) if (localDay(change.at) <= day) done = change.status === "Done";
  return done;
}
