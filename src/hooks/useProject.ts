import { useQueryClient } from "@tanstack/react-query";
import { useApiQuery, useApiMutation } from "../lib/query-hooks.js";
import { Project } from "../types/index.js";

export function useProject(projectId?: string) {
  const queryClient = useQueryClient();

  const query = useApiQuery<Project>(
    ["project", projectId],
    projectId ? `/api/projects/${projectId}` : null,
    { fallbackError: "Failed to load project details." }
  );

  const updateProjectMutation = useApiMutation<Partial<Project>, Project>(
    {
      url: () => `/api/projects/${projectId}`,
      method: "PUT",
      body: (data) => data,
      fallbackError: "Failed to update project.",
    },
    {
      onSuccess: (updated) => {
        queryClient.setQueryData(["project", projectId], updated);
        queryClient.invalidateQueries({ queryKey: ["projects"] });
      },
    }
  );

  const deleteProjectMutation = useApiMutation<void, unknown>(
    {
      url: () => `/api/projects/${projectId}`,
      method: "DELETE",
      fallbackError: "Failed to delete project.",
    },
    {
      onSuccess: () => {
        queryClient.removeQueries({ queryKey: ["project", projectId] });
        queryClient.invalidateQueries({ queryKey: ["projects"] });
      },
    }
  );

  const uploadFileMutation = useApiMutation<
    { name: string; url: string; category?: string },
    any
  >(
    {
      url: "/api/files/confirm",
      method: "POST",
      body: ({ name, url, category }) => ({ projectId, name, url, category }),
      fallbackError: "Failed to confirm file upload.",
    },
    {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ["project", projectId] }),
    }
  );

  return {
    project: query.data ?? null,
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refresh: query.refetch,
    updateProject: updateProjectMutation.mutateAsync,
    deleteProject: deleteProjectMutation.mutateAsync,
    uploadFile: uploadFileMutation.mutateAsync,
  };
}