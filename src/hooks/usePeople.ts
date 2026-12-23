import { useQuery } from "@tanstack/react-query";
import { fetchAll } from "../lib/api.js";
import { Team, User, UserStatus } from "../types/index.js";

const NO_USERS: User[] = [], NO_TEAMS: Team[] = [];

/** Everyone in the workspace, and the teams. "active" leaves out people who can't sign in. */
export function usePeople() {
  const users = useQuery({ queryKey: ["users"], queryFn: () => fetchAll<User>("/api/users") });
  const teams = useQuery({ queryKey: ["teams"], queryFn: () => fetchAll<Team>("/api/teams") });
  const all = users.data ?? NO_USERS;
  return {
    users: all,
    active: all.filter((u) => u.status === UserStatus.APPROVED),
    teams: teams.data ?? NO_TEAMS,
    isLoading: users.isLoading || teams.isLoading,
    error: users.error?.message ?? teams.error?.message ?? null,
    refresh: () => Promise.all([users.refetch(), teams.refetch()]),
  };
}
export type People = ReturnType<typeof usePeople>;

/** The people and teams a task is given to, with names, for avatars. */
export function assigneeNames(assignees: { userId?: string; teamId?: string }[], users: User[], teams: Team[]) {
  return assignees.map((a) => a.teamId
    ? { name: teams.find((t) => t.id === a.teamId)?.name ?? "Deleted team", team: true }
    : { name: users.find((u) => u.id === a.userId)?.name ?? "Former member" });
}
