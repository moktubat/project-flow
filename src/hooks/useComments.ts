import { useQueryClient } from "@tanstack/react-query";
import { useApiQuery, useApiMutation } from "../lib/query-hooks.js";
import { Comment } from "../types/index.js";

export function useComments(taskId?: string) {
  const queryClient = useQueryClient();

  const query = useApiQuery<Comment[]>(
    ["comments", taskId],
    taskId ? `/api/comments?taskId=${taskId}` : null,
    { fallbackError: "Failed to load comments." }
  );

  const addCommentMutation = useApiMutation<{ content: string; images?: string[] }, Comment>(
    {
      url: "/api/comments",
      method: "POST",
      body: ({ content, images }) => ({ taskId, content, images: images ?? [] }),
      fallbackError: "Failed to add comment.",
    },
    {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ["comments", taskId] }),
    }
  );

  return {
    comments: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refresh: query.refetch,
    addComment: addCommentMutation.mutateAsync,
  };
}