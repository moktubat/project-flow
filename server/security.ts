import crypto from "crypto";
import { Project, PROJECT_STAGES, Role, Task, User, canGrantRole, canManageUser } from "../src/types/index.js";

/** A problem with the request that is safe to explain to the caller. */
export class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Session and reset tokens are stored as hashes, so a leaked database cannot be used to sign in. */
export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/** The only user fields that may leave the server. */
export function publicUser(u: User) {
  return { id: u.id, name: u.name, username: u.username, email: u.email, role: u.role, status: u.status, teamId: u.teamId, createdAt: u.createdAt };
}

/** Finds keys such as "$ne" that MongoDB would read as query operators. */
export function hasOperatorKey(value: unknown, depth = 0): boolean {
  if (value === null || typeof value !== "object") return false;
  if (depth > 20) return true;
  return Object.entries(value).some(([k, v]) => k.startsWith("$") || k === "__proto__" || hasOperatorKey(v, depth + 1));
}

// ─── Reading request fields ───────────────────────────────────────────────────
export function text(value: unknown, label: string, max: number, required = false): string {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string") throw new RequestError(400, `${label} must be text.`);
  if (value.length > max) throw new RequestError(400, `${label} is too long.`);
  if (required && !value.trim()) throw new RequestError(400, `${label} is required.`);
  return value;
}
function oneOf<T extends string>(value: unknown, label: string, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw new RequestError(400, `${label} is not valid.`);
  return value as T;
}
function list(value: unknown, label: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new RequestError(400, `${label} is not valid.`);
  return value;
}
export const ids = (value: unknown, label: string, max = 500) => [...new Set(list(value, label, max).map((v) => text(v, label, 100, true)))];

/** Web links only: "javascript:" and similar would run when someone clicks them. */
export function webUrl(value: unknown, label: string): string {
  const v = text(value, label, 2000, true);
  let url: URL;
  try { url = new URL(v); } catch { throw new RequestError(400, `${label} must be a web link.`); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new RequestError(400, `${label} must be a web link.`);
  return v;
}
export const imageUrls = (value: unknown) => list(value, "Images", 50).map((v) => webUrl(v, "Image"));
const day = (value: unknown, label: string) => {
  const v = text(value, label, 40);
  if (v && Number.isNaN(Date.parse(v))) throw new RequestError(400, `${label} is not a valid date.`);
  return v;
};

const STATUSES = ["To Do", "In Progress", "Review", "Done"] as const;
const PRIORITIES = ["Low", "Medium", "High", "Critical"] as const;
const CATEGORIES = ["Development", "Design", "QA", "Management", "Billing", "Others"] as const;

/** Only these project fields can be changed through the API. Owner, files and trash state have their own rules. */
export function projectFields(body: any): Partial<Project> {
  const out: any = {};
  if (body.name !== undefined) out.name = text(body.name, "Project name", 200, true);
  if (body.richTextDescription !== undefined) out.richTextDescription = text(body.richTextDescription, "Description", 100_000);
  if (body.priority !== undefined) out.priority = oneOf(body.priority, "Priority", PRIORITIES);
  if (body.stage !== undefined) out.stage = oneOf(body.stage, "Stage", PROJECT_STAGES);
  if (body.startDate !== undefined) out.startDate = day(body.startDate, "Start date");
  if (body.endDate !== undefined) out.endDate = day(body.endDate, "End date");
  if (out.startDate && out.endDate && Date.parse(out.endDate) < Date.parse(out.startDate)) throw new RequestError(400, "The end date is before the start date.");
  if (body.coverImageUrl !== undefined) out.coverImageUrl = body.coverImageUrl ? webUrl(body.coverImageUrl, "Cover image") : "";
  if (body.tags !== undefined) out.tags = list(body.tags, "Tags", 50).map((t) => text(t, "Tag", 60));
  if (body.members !== undefined) out.members = ids(body.members, "Members");
  return out;
}

/** Only these task fields can be changed through the API. Project, logged time, finish dates and trash state cannot. */
export function taskFields(body: any): Partial<Task> {
  const out: any = {};
  if (body.title !== undefined) out.title = text(body.title, "Title", 300, true);
  if (body.richTextDesc !== undefined) out.richTextDesc = text(body.richTextDesc, "Description", 100_000);
  if (body.images !== undefined) out.images = imageUrls(body.images);
  if (body.status !== undefined) out.status = oneOf(body.status, "Status", STATUSES);
  if (body.priority !== undefined) out.priority = oneOf(body.priority, "Priority", PRIORITIES);
  if (body.category !== undefined) out.category = oneOf(body.category, "Category", CATEGORIES);
  if (body.dueDate !== undefined) { out.dueDate = day(body.dueDate, "Due date"); if (!out.dueDate) throw new RequestError(400, "Due date is required."); }
  if (body.estimatedHours !== undefined) {
    const n = Number(body.estimatedHours);
    if (!Number.isFinite(n) || n < 0 || n > 100_000) throw new RequestError(400, "Estimated hours is not valid.");
    out.estimatedHours = n;
  }
  if (body.subTasks !== undefined) {
    out.subTasks = list(body.subTasks, "Subtasks", 500).map((s: any) => ({
      id: text(s?.id, "Subtask", 100) || `sub_${crypto.randomBytes(6).toString("hex")}`, title: text(s?.title, "Subtask title", 500, true), completed: s.completed === true,
      createdAt: text(s.createdAt, "Subtask date", 40) || new Date().toISOString(), images: s.images === undefined ? [] : imageUrls(s.images),
    }));
  }
  for (const key of ["assignees", "dependencies"] as const) {
    if (body[key] === undefined) continue;
    out[key] = list(body[key], key === "assignees" ? "Assignees" : "Dependencies", 200).filter((a) => a && typeof a === "object").map((a: any) => {
      const item: any = {};
      for (const f of key === "assignees" ? ["userId", "teamId"] : ["id", "taskId", "userId", "teamId"]) if (a[f]) item[f] = text(a[f], "Id", 200);
      if (key === "dependencies" && a.note) item.note = text(a.note, "Note", 5000).slice(0, 280);
      return item;
    });
  }
  return out;
}

// ─── Who may change whom ──────────────────────────────────────────────────────
export function assertCanManage(caller: User, target: User): void {
  if (caller.id === target.id) throw new RequestError(403, "You can't change your own role or status. Ask another administrator.");
  if (!canManageUser(caller.role, target.role)) throw new RequestError(403, "This person's role is the same as or higher than yours, so you can't change their account.");
}
export function assertCanGrant(caller: User, role: Role): void {
  if (!canGrantRole(caller.role, role)) throw new RequestError(403, "You can only give people a role below your own.");
}
