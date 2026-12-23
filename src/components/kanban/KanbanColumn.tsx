import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Task, Team, User } from "../../types/index.js";
import { cx } from "../../lib/cx.js";
import { Badge, statusTone } from "../ui/Badge.js";
import { KanbanCard } from "./KanbanCard.js";

interface KanbanColumnProps { status: Task["status"]; tasks: Task[]; users: User[]; teams: Team[]; isTarget: boolean; asRows?: boolean }

export function KanbanColumn({ status, tasks, users, teams, isTarget, asRows }: KanbanColumnProps) {
  const { setNodeRef } = useDroppable({ id: status });
  return (
    <section ref={setNodeRef} aria-label={status} className={cx("min-w-0 rounded-tile p-3 outline-2 -outline-offset-2 transition-colors duration-150", isTarget ? "bg-primary-100 outline-primary" : "bg-surface-muted outline-transparent", !asRows && "flex flex-col lg:min-h-96")}>
      <h3 className="mb-3 flex items-center justify-between"><Badge tone={statusTone(status)}>{status}</Badge><span className="text-xs font-medium text-muted">{tasks.length}<span className="sr-only"> tasks</span></span></h3>
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        <div className={cx("space-y-2", !asRows && "-m-1 flex-1 overflow-y-auto p-1 lg:max-h-[65vh]")}>
          {tasks.map((t) => <KanbanCard key={t.id} task={t} users={users} teams={teams} isRow={asRows} />)}
          {tasks.length === 0 && <p className="py-6 text-center text-xs font-medium text-muted">{isTarget ? "Drop it here" : "No tasks"}</p>}
        </div>
      </SortableContext>
    </section>
  );
}
