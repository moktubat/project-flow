import React from "react";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Calendar, Clock, GitMerge } from "lucide-react";
import { Task, Team, User } from "../../types/index.js";
import { useUIStore } from "../../store/ui-store.js";
import { assigneeNames } from "../../hooks/usePeople.js";
import { cx } from "../../lib/cx.js";
import { formatDay, formatHours, isOverdue } from "../../lib/format.js";
import { AvatarGroup } from "../ui/Avatar.js";
import { PriorityBadge } from "../ui/Badge.js";

interface KanbanCardProps { task: Task; users: User[]; teams: Team[]; isDragOverlay?: boolean; isRow?: boolean }

/** A task on the board, or as a row in the list. Drag it, or press Space and use the arrow keys. */
export function KanbanCard({ task, users, teams, isDragOverlay, isRow }: KanbanCardProps) {
  const navigate = useUIStore((s) => s.navigate);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: task.id, disabled: isDragOverlay });
  const logged = task.timeLogs.reduce((sum, l) => sum + l.hours, 0);
  const late = isOverdue(task.dueDate, task.status);

  const title = <a href={`#/tasks/${task.id}`} draggable={false} className="font-medium break-words hover:underline">{task.title}</a>;
  const meta = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium text-muted">
      <span className={cx("flex items-center gap-1", late && "text-danger-700")}><Calendar className="size-3" aria-hidden="true" />{late ? "Overdue: " : <span className="sr-only">Due </span>}{formatDay(task.dueDate)}</span>
      <span className="flex items-center gap-1" title="Logged / estimated"><Clock className="size-3" aria-hidden="true" />{formatHours(logged)} / {formatHours(task.estimatedHours)}</span>
      {!!task.dependencies?.length && <span className="flex items-center gap-1" title="Blockers"><GitMerge className="size-3" aria-hidden="true" />{task.dependencies.length}<span className="sr-only"> blockers</span></span>}
    </div>
  );
  const people = <AvatarGroup people={assigneeNames(task.assignees, users, teams)} max={3} />;

  return (
    <div
      ref={(el) => { setNodeRef(el); setActivatorNodeRef(el); }}
      style={{ transform: CSS.Transform.toString(transform), transition } as React.CSSProperties}
      {...attributes}
      {...listeners}
      role="group"
      aria-label={task.title}
      onClick={(e) => { if (!isDragging && !(e.target as HTMLElement).closest("a")) navigate(`tasks/${task.id}`); }}
      className={cx("cursor-grab touch-manipulation rounded-tile bg-surface p-3 select-none", isDragging && "opacity-40", isDragOverlay ? "cursor-grabbing shadow-float" : "hover:bg-surface/60", isRow && "sm:flex sm:items-center sm:gap-4")}
    >
      {isRow ? (
        <>
          <div className="min-w-0 flex-1 space-y-1">{title}{meta}</div>
          <div className="mt-3 flex items-center justify-between gap-4 sm:mt-0"><PriorityBadge priority={task.priority} />{people}</div>
        </>
      ) : (
        <>
          <div className="mb-2 flex items-center justify-between gap-2"><span className="truncate text-xs font-medium text-muted">{task.category}</span><PriorityBadge priority={task.priority} /></div>
          {title}
          <div className="mt-2">{meta}</div>
          <div className="mt-3">{people}</div>
        </>
      )}
    </div>
  );
}
