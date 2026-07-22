import { useQueryClient } from "@tanstack/react-query";
import { useApiQuery, useApiMutation } from "../lib/query-hooks.js";
import { Project } from "../types/index.js";

export function useProjects() {
  const queryClient = useQueryClient();

  const query = useApiQuery<Project[]>(["projects"], "/api/projects", {
    fallbackError: "Failed to load projects.",
  });

  const createMutation = useApiMutation<Partial<Project>, Project>(
    {
      url: "/api/projects",
      method: "POST",
      body: (projectData) => projectData,
      fallbackError: "Failed to create project.",
    },
    {
      onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projects"] }),
    }
  );

  return {
    projects: query.data ?? [],
    isLoading: query.isLoading,
    error: query.error?.message ?? null,
    refresh: query.refetch,
    createProject: createMutation.mutateAsync,
  };
}