import { useApiQuery } from "../lib/query-hooks.js";
import { OrganizationRole, WorkspaceChoice } from "../types/index.js";

interface Workspaces { workspaces: WorkspaceChoice[]; organizations: { id: string; name: string; role: OrganizationRole | null }[]; canCreateOrganization: boolean }

/** Every workspace and organization this account is in. */
export const useWorkspaces = () => useApiQuery<Workspaces>(["workspaces"], "/api/workspaces", { fallbackError: "Your workspaces could not be loaded.", refetchInterval: 60_000 });
