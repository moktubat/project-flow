import { Project, Role, User } from "../types/index.js";

/**
 * Which controls to show. These follow the rules in server.ts, and the server checks every request
 * again, so a mistake here can only show or hide a button.
 */
export const isManager = (user: User | null) => !!user && [Role.SUPER_ADMIN, Role.ADMIN, Role.PROJECT_MANAGER].includes(user.role);
export const isAdmin = (user: User | null) => !!user && [Role.SUPER_ADMIN, Role.ADMIN].includes(user.role);
export const canManageProject = (user: User | null, project: Project) =>
  isManager(user) || (!!user && (project.ownerId === user.id || (user.role === Role.TEAM_LEAD && project.members.includes(user.id))));
