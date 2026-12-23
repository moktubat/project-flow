import { useEffect, useRef, useState } from "react";
import { closestCorners, CollisionDetection, DndContextProps, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Task } from "../types/index.js";
import { apiSend } from "../lib/api.js";
import { notifyError } from "../store/feedback-store.js";

export const BOARD_STATUSES: Task["status"][] = ["To Do", "In Progress", "Review", "Done"];

/** What the pointer is over. Between columns, and with the keyboard, the nearest one. */
const findTarget: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length ? under : closestCorners(args);
};

/** Moves a task between statuses. The move shows at once and goes back if the server refuses it. */
export function useDragDropBoard(tasks: Task[], onTaskUpdated: () => void) {
  const [localTasks, setLocalTasks] = useState(tasks);
  const [activeTask, setActiveTask] = useState<Task | null>(null);
  const isDragging = useRef(false);
  useEffect(() => { if (!isDragging.current) setLocalTasks(tasks); }, [tasks]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] } }),
  );
  const nameOf = (id: string | number) => localTasks.find((t) => t.id === id)?.title ?? "The task";
  const statusOf = (id: string | number | undefined) => BOARD_STATUSES.find((s) => s === id) ?? localTasks.find((t) => t.id === id)?.status;
  const stop = () => { isDragging.current = false; setActiveTask(null); };

  const contextProps: DndContextProps = {
    sensors,
    collisionDetection: findTarget,
    accessibility: {
      screenReaderInstructions: { draggable: "Press Space to pick up the task, the arrow keys to move it to another status, Space again to drop it, or Escape to cancel." },
      announcements: {
        onDragStart: ({ active }) => `Picked up ${nameOf(active.id)}.`,
        onDragOver: ({ active, over }) => (over ? `${nameOf(active.id)} is over ${statusOf(over.id)}.` : undefined),
        onDragEnd: ({ active }) => `Dropped ${nameOf(active.id)} in ${statusOf(active.id)}.`,
        onDragCancel: ({ active }) => `${nameOf(active.id)} was not moved.`,
      },
    },
    onDragStart: ({ active }) => {
      isDragging.current = true;
      setActiveTask(localTasks.find((t) => t.id === active.id) ?? null);
    },
    onDragOver: ({ active, over }) => {
      const status = statusOf(over?.id);
      if (status && status !== statusOf(active.id)) setLocalTasks((prev) => prev.map((t) => (t.id === active.id ? { ...t, status } : t)));
    },
    onDragCancel: () => { stop(); setLocalTasks(tasks); },
    onDragEnd: async ({ active, over }) => {
      stop();
      const status = statusOf(active.id);
      if (!over) { setLocalTasks(tasks); return; }
      if (!status || tasks.find((t) => t.id === active.id)?.status === status) return;
      try {
        await apiSend(`/api/tasks/${active.id}`, "PUT", { status });
        onTaskUpdated();
      } catch (e) {
        setLocalTasks(tasks);
        notifyError(e, "The task could not be moved, so it was put back.");
        onTaskUpdated();
      }
    },
  };
  return { localTasks, activeTask, contextProps };
}
