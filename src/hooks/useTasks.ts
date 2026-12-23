import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useApiMutation } from "../lib/query-hooks.js";
import { fetchAll } from "../lib/api.js";
import { Task, TaskDependency } from "../types/index.js";

/** What a create request sends. The server gives each dependency its id. */
type NewTask = Omit<Partial<Task>, "dependencies"> & { dependencies?: Omit<TaskDependency, "id">[] };

export function useTasks(projectId?: string) {
  const queryClient = useQueryClient();

  const query = useQuery<Task[]>({
    queryKey: ["tasks", projectId],
    queryFn: () => fetchAll<Task>(projectId ? `/api/tasks?projectId=${projectId}` : "/api/tasks", "Failed to load tasks."),
  });

  const createMutation = useApiMutation<NewTask, Task>(
    {
      url: "/api/tasks",
      method: "POST",
      body: (taskData) => (projectId ? { ...taskData, projectId } : taskData),
      fallbackError: "Failed to create task.",
    },
    {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ["tasks"] }),
    }
  );

  const updateLocalTask = useCallback((updatedTask: Task) => {
    queryClient.setQueryData<Task[]>(["tasks", projectId], (old) =>
      old?.map((t) => (t.id === updatedTask.id ? updatedTask : t)) ?? []
    );
  }, [queryClient, projectId]);

  const updateTaskStatus = useCallback((taskId: string, newStatus: string) => {
    queryClient.setQueryData<Task[]>(["tasks", projectId], (old) =>
      old?.map((t) => (t.id === taskId ? { ...t, status: newStatus as Task["status"] } : t)) ?? []
    );
  }, [queryClient, projectId]);

  const setTasks = useCallback((updater: Task[] | ((prev: Task[]) => Task[])) => {
    queryClient.setQueryData<Task[]>(["tasks", projectId], (old) => {
      if (typeof updater === "function") return updater(old ?? []);
      return updater;
    });
  }, [queryClient, projectId]);

  return {
    tasks: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refresh: query.refetch,
    refreshSilent: query.refetch,
    updateLocalTask,
    updateTaskStatus,
    createTask: createMutation.mutateAsync,
    setTasks,
  };
}
