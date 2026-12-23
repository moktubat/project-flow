/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

// User Roles & Statuses
export enum Role {
  SUPER_ADMIN = "SUPER_ADMIN",
  ADMIN = "ADMIN",
  PROJECT_MANAGER = "PROJECT_MANAGER",
  TEAM_LEAD = "TEAM_LEAD",
  DEVELOPER = "DEVELOPER",
  DESIGNER = "DESIGNER",
  SENIOR = "SENIOR",
  JUNIOR = "JUNIOR"
}

const ROLE_RANK: Record<Role, number> = {
  [Role.SUPER_ADMIN]: 4, [Role.ADMIN]: 3, [Role.PROJECT_MANAGER]: 2, [Role.TEAM_LEAD]: 1,
  [Role.DEVELOPER]: 0, [Role.DESIGNER]: 0, [Role.SENIOR]: 0, [Role.JUNIOR]: 0,
};
/** People can only give out roles below their own. A super admin can give any role. The server enforces this. */
export const canGrantRole = (own: Role, role: Role) => own === Role.SUPER_ADMIN || ROLE_RANK[role] < ROLE_RANK[own];
export const canManageUser = (own: Role, target: Role) => own === Role.SUPER_ADMIN || (ROLE_RANK[target] ?? 4) < ROLE_RANK[own];

export enum UserStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  INACTIVE = "INACTIVE"
}

export interface User {
  id: string;
  name: string;
  username: string;
  email: string;
  role: Role;
  status: UserStatus;
  teamId?: string;
  createdAt: string;
}

export const ORGANIZATION_ROLES = ["OWNER", "ADMIN", "MEMBER"] as const;
/** What someone may do for the whole organization. Their Role says what they may do inside one workspace. */
export type OrganizationRole = (typeof ORGANIZATION_ROLES)[number];
export interface Organization { id: string; name: string; createdAt: string }
export interface Workspace { id: string; organizationId: string; name: string; createdAt: string }
export interface Membership { id: string; workspaceId: string; organizationId: string; userId: string; role: Role; status: UserStatus; teamId?: string; createdAt: string }
export interface OrganizationMember { id: string; organizationId: string; userId: string; role: OrganizationRole; createdAt: string }
/** The workspace a page is showing. */
export interface CurrentWorkspace { id: string; name: string; organizationId: string; organizationName: string; organizationRole: OrganizationRole | null }
/** A workspace in the list to choose from. */
export interface WorkspaceChoice { id: string; name: string; organizationId: string; role: Role; unread: number }

export interface Team {
  id: string;
  name: string;
  description: string;
  leadId: string;
  membersCount: number;
}

export interface ProjectFile {
  id: string;
  name: string;
  url: string;
  category: string;
  uploadedAt: string;
}

export const PROJECT_STAGES = ["Planning", "Active", "On hold", "Completed"] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];

export interface Project {
  id: string;
  name: string;
  richTextDescription?: string;
  priority: "Low" | "Medium" | "High" | "Critical";
  /** Missing on projects saved before stages existed. */
  stage?: ProjectStage;
  completedAt?: string;
  startDate?: string;
  endDate?: string;
  coverImageUrl?: string;
  ownerId: string;
  tags: string[];
  members: string[];
  files: ProjectFile[];
  recentAssignees?: string[];
  deleted?: boolean;
  deletedAt?: string;
}

export interface TimeLog {
  id: string;
  userId: string;
  userName?: string;
  startTime?: string;
  endTime?: string;
  hours: number;
  note: string;
  createdAt: string;
}

export interface TaskAssignee {
  userId?: string;
  teamId?: string;
}

export interface SubTask {
  id: string;
  title: string;
  completed: boolean;
  createdAt: string;
  images?: string[];
}

export interface TaskDependency {
  id: string;
  taskId?: string;
  userId?: string;
  teamId?: string;
  note?: string;
}

export interface StatusChange { status: Task["status"]; at: string; userId?: string }

export interface Task {
  id: string;
  projectId: string;
  projectName?: string;
  title: string;
  richTextDesc?: string;
  images?: string[];
  status: "To Do" | "In Progress" | "Review" | "Done";
  priority: "Low" | "Medium" | "High" | "Critical";
  category: "Development" | "Design" | "QA" | "Management" | "Billing" | "Others";
  dueDate: string;
  estimatedHours: number;
  assignees: TaskAssignee[];
  timeLogs: TimeLog[];
  subTasks?: SubTask[];
  dependencies?: TaskDependency[];
  legacyDependencies?: string[];
  /** Set by the server. Missing on tasks saved before these were recorded. */
  createdAt?: string;
  completedAt?: string;
  statusHistory?: StatusChange[];
  deleted?: boolean;
  deletedAt?: string;
}

export interface Comment {
  id: string;
  taskId: string;
  userId: string;
  userName: string;
  userRole: string;
  content: string;
  images?: string[];
  resolved?: boolean;
  createdAt: string;
  editedAt?: string;
}

export interface Notification {
  id: string;
  userId: string;
  type: string;
  message: string;
  isRead: boolean;
  relatedProjectId?: string;
  createdAt: string;
}

export interface Activity {
  id: string;
  projectId: string;
  userId: string;
  userName: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface Invitation {
  id: string;
  createdBy: string;
  creatorName?: string;
  email?: string;
  role: Role;
  teamId?: string;
  teamName?: string;
  expiresAt: string;
  usedCount: number;
  usedLimit: number;
  plan: "Free" | "Paid" | "Enterprise";
  status: "active" | "expired" | "used_up";
  createdAt: string;
}