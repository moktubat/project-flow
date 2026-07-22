import { useQueryClient } from "@tanstack/react-query";
import { useApiQuery, useApiMutation } from "../lib/query-hooks.js";
import { Task } from "../types/index.js";

export function useTask(taskId?: string) {
  const queryClient = useQueryClient();

  const query = useApiQuery<Task>(
    ["task", taskId],
    taskId ? `/api/tasks/${taskId}` : null,
    { fallbackError: "Failed to load task details." }
  );

  const updateTaskMutation = useApiMutation<Partial<Task>, Task>(
    {
      url: () => `/api/tasks/${taskId}`,
      method: "PUT",
      body: (data) => data,
      fallbackError: "Failed to update task.",
    },
    {
      onSuccess: (updated) => {
        queryClient.setQueryData(["task", taskId], updated);
        if ((updated as any).projectId) {
          queryClient.invalidateQueries({ queryKey: ["tasks", (updated as any).projectId] });
        }
      },
    }
  );

  const logHoursMutation = useApiMutation<
    { hours: number; note: string; startTime?: string; endTime?: string },
    any
  >(
    {
      url: () => `/api/tasks/${taskId}/log-hours`,
      method: "POST",
      body: (hoursData) => hoursData,
      fallbackError: "Failed to log time.",
    },
    {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ["task", taskId] }),
    }
  );

  const deleteTaskMutation = useApiMutation<void, unknown>(
    {
      url: () => `/api/tasks/${taskId}`,
      method: "DELETE",
      fallbackError: "Failed to delete task.",
    },
    {
      onSuccess: () => {
        queryClient.removeQueries({ queryKey: ["task", taskId] });
        queryClient.invalidateQueries({ queryKey: ["tasks"] });
      },
    }
  );

  return {
    task: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refresh: query.refetch,
    updateTask: updateTaskMutation.mutateAsync,
    logHours: logHoursMutation.mutateAsync,
    deleteTask: deleteTaskMutation.mutateAsync,
  };
}