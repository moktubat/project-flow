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
      // Saves are sent one after another, so quick edits reach the server in the order they were made.
      mutationKey: ["update-task", taskId],
      scope: { id: `task-${taskId}` },
      // The change shows at once, and goes back if the server refuses it.
      onMutate: async (change) => {
        const before = queryClient.getQueryData<Task>(["task", taskId]);
        if (before) queryClient.setQueryData(["task", taskId], { ...before, ...change });
        await queryClient.cancelQueries({ queryKey: ["task", taskId] }, { revert: false });
        return { before };
      },
      onError: (_error, _change, context) => {
        const before = (context as { before?: Task } | undefined)?.before;
        if (before) queryClient.setQueryData(["task", taskId], before);
        queryClient.invalidateQueries({ queryKey: ["task", taskId] });
      },
      onSuccess: (updated) => {
        // An answer to an earlier edit must not undo a later one that is still being saved.
        if (queryClient.isMutating({ mutationKey: ["update-task", taskId] }) <= 1) queryClient.setQueryData(["task", taskId], updated);
        queryClient.invalidateQueries({ queryKey: ["tasks"] });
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
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["task", taskId] });
        queryClient.invalidateQueries({ queryKey: ["tasks"] });
      },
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
