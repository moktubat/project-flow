import { DndContext, DragOverlay } from "@dnd-kit/core";
import { Task, Team, User } from "../../types/index.js";
import { useDragDropBoard, BOARD_STATUSES } from "../../hooks/useDragDropBoard.js";
import { KanbanCard } from "./KanbanCard.js";
import { KanbanColumn } from "./KanbanColumn.js";

/** Tasks by status, as columns or (asRows) as a list. Both can be reordered by dragging. */
export function KanbanBoard({ tasks, users, teams, onTaskUpdated, asRows }: { tasks: Task[]; users: User[]; teams: Team[]; onTaskUpdated: () => void; asRows?: boolean }) {
  const { localTasks, activeTask, contextProps } = useDragDropBoard(tasks, onTaskUpdated);
  const target = activeTask && localTasks.find((t) => t.id === activeTask.id)?.status;
  return (
    <DndContext {...contextProps}>
      <div className={asRows ? "space-y-3" : "grid gap-3 sm:grid-cols-2 lg:grid-cols-4"}>
        {BOARD_STATUSES.map((status) => (
          <KanbanColumn key={status} status={status} tasks={localTasks.filter((t) => t.status === status && !t.deleted)} users={users} teams={teams} isTarget={target === status} asRows={asRows} />
        ))}
      </div>
      <DragOverlay dropAnimation={{ duration: 150, easing: "ease-out" }}>
        {activeTask && <KanbanCard task={activeTask} users={users} teams={teams} isDragOverlay isRow={asRows} />}
      </DragOverlay>
    </DndContext>
  );
}
