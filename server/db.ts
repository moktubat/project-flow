import fs from "fs";
import path from "path";
import crypto from "crypto";
import mongoose from "mongoose";
import dotenv from "dotenv";
import os from "os";
import { hashToken } from "./security.js";
import { acrossWorkspaces, currentWorkspace, hasWorkspaceScope, inWorkspace, MAIN_ORGANIZATION, MAIN_WORKSPACE, requiredWorkspace, workspaceLimit, workspaceOnly } from "./tenant.js";
import { User, Project, Task, StatusChange, Team, Comment, Notification, Role, UserStatus, Activity, Invitation, Membership, Organization, OrganizationMember, OrganizationRole, Workspace } from "../src/types/index.js";

dotenv.config();

const STORE_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), "store.json")
  : path.join(process.cwd(), "server", "store.json");

// Short, URL/ID-safe random suffix generator backed by crypto.
function genId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
}

interface SessionRecord {
  /** SHA-256 of the cookie value. */
  token: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

interface DatabaseSchema {
  users: User[];
  projects: Project[];
  tasks: Task[];
  teams: Team[];
  comments: Comment[];
  notifications: Notification[];
  activities: Activity[];
  invitations: Invitation[];
  sessions: SessionRecord[];
  /** Before workspaces existed. Now one list per workspace, in recentAssignees. */
  workspaceRecentAssignees: string[];
  recentAssignees?: Record<string, string[]>;
  organizations?: Organization[];
  workspaces?: Workspace[];
  memberships?: Membership[];
  organizationMembers?: OrganizationMember[];
  auditLogs?: AuditRecord[];
}

export interface AuditRecord { at: string; action: string; actorId?: string; targetId?: string; ip?: string; detail?: string; workspaceId?: string; organizationId?: string }

/** An account: who someone is. What they may do is in their membership of a workspace. */
export type Account = Omit<User, "role" | "status" | "teamId">;

const initialDb: DatabaseSchema = {
  users: [],
  projects: [],
  tasks: [],
  teams: [],
  comments: [],
  notifications: [],
  activities: [],
  invitations: [],
  sessions: [],
  workspaceRecentAssignees: [],
};

// Ensure server folder exists
const serverDir = path.dirname(STORE_PATH);
if (!fs.existsSync(serverDir)) {
  fs.mkdirSync(serverDir, { recursive: true });
}

// The local file follows the same rule as MongoDB: only the current workspace's records are handed out.
const WORKSPACE_LISTS = ["projects", "tasks", "teams", "comments", "notifications", "activities", "invitations"] as const;
const heldBack = new WeakMap<object, Record<string, any[]>>();

function readDb(): DatabaseSchema {
  const db: any = readFile();
  const rest: Record<string, any[]> = {};
  for (const key of WORKSPACE_LISTS) {
    const all: any[] = db[key] ?? [];
    if (!hasWorkspaceScope()) {
      rest[key] = all;
      Object.defineProperty(db, key, { enumerable: false, get: () => workspaceLimit() });
      continue;
    }
    const id = workspaceLimit();
    db[key] = id === null ? all : all.filter((r) => r.workspaceId === id);
    rest[key] = id === null ? [] : all.filter((r) => r.workspaceId !== id);
  }
  heldBack.set(db, rest);
  return db;
}

function writeDb(data: DatabaseSchema): void {
  const whole: any = { ...data };
  for (const key of WORKSPACE_LISTS) {
    const own = Object.getOwnPropertyDescriptor(data, key)?.value ?? [];
    whole[key] = [...(heldBack.get(data)?.[key] ?? []), ...own.map((r: any) => (r.workspaceId ? r : { ...r, workspaceId: requiredWorkspace() }))];
  }
  writeFile(whole);
}

/** What was last written, so a read straight after a write never sees the older file. */
let latest: string | null = null;

function readFile(): DatabaseSchema {
  if (latest !== null) return JSON.parse(latest);
  try {
    if (!fs.existsSync(STORE_PATH)) {
      fs.writeFileSync(STORE_PATH, JSON.stringify(initialDb, null, 2));
      return JSON.parse(JSON.stringify(initialDb)); // deep clone
    }
    const data = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(data);
    // Backward-compat: older store.json files won't have a `sessions` array yet.
    if (!parsed.sessions) parsed.sessions = [];
    if (!parsed.activities) parsed.activities = [];
    if (!parsed.invitations) parsed.invitations = [];
    if (!parsed.workspaceRecentAssignees) parsed.workspaceRecentAssignees = []; // NEW
    return parsed;
  } catch (err) {
    console.error("Failed to read database store:", err);
    return JSON.parse(JSON.stringify(initialDb)); // deep clone
  }
}

let writeQueue: Promise<void> = Promise.resolve();

function writeFile(data: DatabaseSchema): void {
  const snapshot = JSON.stringify(data, null, 2);
  latest = snapshot;
  writeQueue = writeQueue.then(async () => {
    const tmp = STORE_PATH + ".tmp";
    try {
      await fs.promises.writeFile(tmp, snapshot, "utf8");
      await fs.promises.rename(tmp, STORE_PATH);
    } catch (err) {
      console.error("Failed to write to database store:", err);
      try { await fs.promises.unlink(tmp); } catch { /* ignore */ }
    }
  });
}

function purgeExpiredSessionsFromJson(): void {
  const db = readDb();
  const before = db.sessions.length;
  db.sessions = db.sessions.filter(s => new Date(s.expiresAt) > new Date());
  if (db.sessions.length !== before) {
    writeDb(db);
    console.log(`[SESSION GC] Purged ${before - db.sessions.length} expired sessions from local store.`);
  }
}

// Run the JSON session purge every hour when not using MongoDB.
let jsonSessionPurgeInterval: ReturnType<typeof setInterval> | null = null;

// ------ MONGOOSE CONFIGURATION AND FALLBACK ------
const MONGODB_URI = process.env.MONGODB_URI;
let isMongoConnected = false;
let jsonFallbackGcStarted = false;
let mongoConnectPromise: Promise<void> | null = null;
let lastMongoAttemptFailedAt = 0;
/** Nothing is served until older records have a workspace. */
let workspacesReady = false;
let localSetup: Promise<void> | null = null;
const MONGO_RETRY_COOLDOWN_MS = 5000;

function startJsonFallbackGcOnce() {
  if (jsonFallbackGcStarted) return;
  jsonFallbackGcStarted = true;
  purgeExpiredSessionsFromJson();
  jsonSessionPurgeInterval = setInterval(purgeExpiredSessionsFromJson, 60 * 60 * 1000);
}

mongoose.connection.on("connected", () => { isMongoConnected = true; });
mongoose.connection.on("reconnected", () => { isMongoConnected = true; });
mongoose.connection.on("disconnected", () => { isMongoConnected = false; });
mongoose.connection.on("error", (err: any) => {
  isMongoConnected = false;
  console.error("[MONGO CONNECTION ERROR]", err?.message ?? err);
});

async function connectMongo(): Promise<void> {
  try {
    await mongoose.connect(MONGODB_URI as string, {
      // Requests wait for this while the database is down, so it is kept short.
      serverSelectionTimeoutMS: 10000,
      socketTimeoutMS: 40000,
      maxPoolSize: 10,
    });
    isMongoConnected = true;
    console.log("[MONGO SUCCESS] Connected to MongoDB Atlas instance successfully.");
    if (!workspacesReady) await prepareWorkspaces();
  } catch (err: any) {
    if (mongoose.connection.readyState !== 1) isMongoConnected = false;
    lastMongoAttemptFailedAt = Date.now();
    console.error("[MONGO CONNECTION ERROR] Failed to connect to or prepare MongoDB:", err.message);
    if (!process.env.VERCEL) {
      console.error("[DATABASES] MongoDB is configured but unreachable. Requests are refused until it is back; the local file is not used in its place.");
    } else {
      console.error("[DATABASES] Running on Vercel with MongoDB unreachable — refusing ephemeral JSON fallback to avoid session loss. Requests will retry Mongo.");
    }
  } finally {
    mongoConnectPromise = null;
  }
}

export async function waitForDbReady(): Promise<void> {
  if (!MONGODB_URI) {
    startJsonFallbackGcOnce();
    if (!workspacesReady) await (localSetup ??= prepareWorkspaces().finally(() => { localSetup = null; }));
    return;
  }
  if (mongoose.connection.readyState === 1 && workspacesReady) {
    isMongoConnected = true;
    return;
  }
  if (mongoConnectPromise) {
    await mongoConnectPromise;
    return;
  }
  if (Date.now() - lastMongoAttemptFailedAt < MONGO_RETRY_COOLDOWN_MS) {
    return;
  }
  mongoConnectPromise = connectMongo();
  await mongoConnectPromise;
}

// Custom Mongoose Schemas using custom String primary keys (usr_..., proj_..., etc.)
const UserSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  username: { type: String, required: true },
  email: { type: String, required: true },
  // Only on accounts from before workspaces existed, and no longer read. Memberships hold these now.
  role: { type: String },
  status: { type: String },
  teamId: { type: String },
  /** True once the account has its memberships, so they are never given a second time. */
  workspacesReady: { type: Boolean },
  passwordHash: { type: String, required: true },
  createdAt: { type: String, required: true },
  resetToken: { type: String },
  resetTokenExpiry: { type: String },
}, { versionKey: false, _id: false });

const TeamSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  description: { type: String },
  leadId: { type: String, required: true },
}, { versionKey: false, _id: false });

const ProjectSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  richTextDescription: { type: String, default: "" },
  priority: { type: String, required: true },
  stage: { type: String },
  completedAt: { type: String },
  startDate: { type: String },
  endDate: { type: String },
  coverImageUrl: { type: String },
  ownerId: { type: String, required: true },
  tags: { type: [String], default: [] },
  members: { type: [String], default: [] },
  files: [{
    id: String,
    name: String,
    url: String,
    category: String,
    uploadedAt: String,
  }],
  recentAssignees: { type: [String], default: [] },
  deleted: { type: Boolean, default: false },
  deletedAt: { type: String },
}, { versionKey: false, _id: false });

const TaskSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  projectId: { type: String, required: true },
  title: { type: String, required: true },
  richTextDesc: { type: String, default: "" },
  images: { type: [String], default: [] },
  status: { type: String, required: true },
  priority: { type: String, required: true },
  category: { type: String, required: true },
  dueDate: { type: String, required: true },
  estimatedHours: { type: Number, default: 0 },
  assignees: [{ userId: String, teamId: String }],
  timeLogs: [{
    id: String, userId: String, hours: Number, note: String,
    startTime: String, endTime: String, createdAt: String,
  }],
  subTasks: [{
    id: String,
    title: String,
    completed: { type: Boolean, default: false },
    createdAt: String,
    images: { type: [String], default: [] },
  }],
  dependencies: [{
    id: String,
    taskId: String,
    userId: String,
    teamId: String,
    note: String,
  }],
  createdAt: { type: String },
  completedAt: { type: String },
  statusHistory: [{ _id: false, status: String, at: String, userId: String }],
  deleted: { type: Boolean, default: false },
  deletedAt: { type: String },
}, { versionKey: false, _id: false });

const CommentSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  taskId: { type: String, required: true },
  userId: { type: String, required: true },
  userName: { type: String, required: true },
  userRole: { type: String, required: true },
  content: { type: String, required: true },
  images: { type: [String], default: [] },
  resolved: { type: Boolean, default: false },
  createdAt: { type: String, required: true },
  editedAt: { type: String },
}, { versionKey: false, _id: false });

const NotificationSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  userId: { type: String, required: true },
  type: { type: String, required: true },
  message: { type: String, required: true },
  isRead: { type: Boolean, default: false },
  relatedProjectId: { type: String },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });

const ActivitySchema = new mongoose.Schema({
  _id: { type: String, required: true },
  projectId: { type: String, required: true },
  userId: { type: String, required: true },
  userName: { type: String, required: true },
  action: { type: String, required: true },
  details: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });

const InvitationSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  createdBy: { type: String, required: true },
  creatorName: { type: String },
  email: { type: String },
  role: { type: String, required: true },
  teamId: { type: String },
  teamName: { type: String },
  expiresAt: { type: String, required: true },
  usedCount: { type: Number, default: 0 },
  usedLimit: { type: Number, required: true },
  plan: { type: String, required: true },
  status: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });

// Sessions get a TTL index in Mongo so expired tokens are automatically reaped.
const SessionSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  userId: { type: String, required: true },
  createdAt: { type: String, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false, _id: false });

const WorkspaceMetaSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  recentAssignees: { type: [String], default: [] },
}, { versionKey: false, _id: false });

// Security events, kept for 180 days.
const AuditSchema = new mongoose.Schema({
  at: { type: Date, required: true, expires: 180 * 24 * 60 * 60 },
  action: { type: String, required: true },
  actorId: String, targetId: String, ip: String, detail: String,
  workspaceId: { type: String, index: true }, organizationId: String,
}, { versionKey: false });

const OrganizationSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  name: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });
const WorkspaceSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  organizationId: { type: String, required: true, index: true },
  name: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });
// The id is "workspace:user" (or "organization:user"), so nobody can be in one twice.
const MembershipSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  workspaceId: { type: String, required: true, index: true },
  organizationId: { type: String, required: true },
  userId: { type: String, required: true, index: true },
  role: { type: String, required: true },
  status: { type: String, required: true },
  teamId: { type: String },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });
const OrganizationMemberSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  organizationId: { type: String, required: true, index: true },
  userId: { type: String, required: true, index: true },
  role: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { versionKey: false, _id: false });

for (const schema of [TeamSchema, ProjectSchema, TaskSchema, CommentSchema, NotificationSchema, ActivitySchema, InvitationSchema]) workspaceOnly(schema);
const MongoOrganization = mongoose.models.Organization || mongoose.model("Organization", OrganizationSchema);
const MongoWorkspace = mongoose.models.Workspace || mongoose.model("Workspace", WorkspaceSchema);
const MongoMembership = mongoose.models.Membership || mongoose.model("Membership", MembershipSchema);
const MongoOrganizationMember = mongoose.models.OrganizationMember || mongoose.model("OrganizationMember", OrganizationMemberSchema);
// Failed sign-ins. Stored in the database because serverless instances do not share memory.
const LoginFailureSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true, expires: 0 },
}, { versionKey: false, _id: false });
const MongoAudit = mongoose.models.AuditLog || mongoose.model("AuditLog", AuditSchema);
const MongoLoginFailure = mongoose.models.LoginFailure || mongoose.model("LoginFailure", LoginFailureSchema);
const localLoginFailures = new Map<string, { count: number; expiresAt: number }>();

const MongoWorkspaceMeta = mongoose.models.WorkspaceMeta || mongoose.model("WorkspaceMeta", WorkspaceMetaSchema);

const MongoUser = mongoose.models.User || mongoose.model("User", UserSchema);
const MongoTeam = mongoose.models.Team || mongoose.model("Team", TeamSchema);
const MongoProject = mongoose.models.Project || mongoose.model("Project", ProjectSchema);
const MongoTask = mongoose.models.Task || mongoose.model("Task", TaskSchema);
const MongoComment = mongoose.models.Comment || mongoose.model("Comment", CommentSchema);
const MongoNotification = mongoose.models.Notification || mongoose.model("Notification", NotificationSchema);
const MongoActivity = mongoose.models.Activity || mongoose.model("Activity", ActivitySchema);
const MongoInvitation = mongoose.models.Invitation || mongoose.model("Invitation", InvitationSchema);
const MongoSession = mongoose.models.Session || mongoose.model("Session", SessionSchema);

// Adapter mapper helpers
function mapMongoDoc<T>(doc: any): T {
  if (!doc) return null as any;
  const obj = doc.toObject ? doc.toObject() : doc;
  obj.id = obj._id;
  return obj;
}

function mapMongoDocs<T>(docs: any[]): T[] {
  return (docs || []).map(mapMongoDoc) as any;
}

function normalizeTaskDependencies(task: any): any {
  if (!task || !Array.isArray(task.dependencies)) return task;
  task.dependencies = task.dependencies.map((d: any) => {
    if (typeof d === "string") {
      return { id: "dep_legacy_" + d, taskId: d };
    }
    return d;
  });
  return task;
}

function normalizeTask(task: any): any {
  return normalizeTaskDependencies(task);
}

function normalizeTasks(tasks: any[]): any[] {
  return (tasks || []).map(normalizeTask);
}


const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The same few operations on a small list in MongoDB or in the local file. Filters are plain "field equals value". */
function table<T extends { id: string }>(model: any, key: "organizations" | "workspaces" | "memberships" | "organizationMembers") {
  type Row = Omit<T, "id">;
  const matches = (filter: any) => (row: any) => Object.entries(filter).every(([k, v]) => row[k] === v);
  const out = (doc: any): T | null => (doc ? { ...doc, id: String(doc._id) } : null);
  const local = () => { const db: any = readDb(); db[key] ??= []; return db; };
  return {
    find: async (filter: Partial<T> = {}): Promise<T[]> => isMongoConnected ? (await model.find(filter).sort({ createdAt: 1 }).lean()).map(out) : local()[key].filter(matches(filter)),
    get: async (id: string): Promise<T | null> => isMongoConnected ? out(await model.findOne({ _id: id }).lean()) : local()[key].find((r: any) => r.id === id) ?? null,
    /** False when a row with this id is already there. That row is left as it is. */
    add: async (id: string, row: Row): Promise<boolean> => {
      if (isMongoConnected) {
        try { await model.create({ _id: id, ...row }); return true; } catch (e: any) { if (e?.code === 11000) return false; throw e; }
      }
      const db = local();
      if (db[key].some((r: any) => r.id === id)) return false;
      db[key].push({ id, ...row }); writeDb(db);
      return true;
    },
    update: async (filter: any, change: any): Promise<number> => {
      if (isMongoConnected) return (await model.updateMany(filter, { $set: change })).matchedCount;
      const db = local(), rows = db[key].filter(matches(filter));
      rows.forEach((r: any) => Object.assign(r, change)); writeDb(db);
      return rows.length;
    },
    remove: async (filter: any): Promise<void> => {
      if (isMongoConnected) { await model.deleteMany(filter); return; }
      const db = local(), hit = matches(filter);
      db[key] = db[key].filter((r: any) => !hit(r)); writeDb(db);
    },
  };
}
export const organizations = table<Organization>(MongoOrganization, "organizations");
export const workspaces = table<Workspace>(MongoWorkspace, "workspaces");
export const memberships = table<Membership>(MongoMembership, "memberships");
export const organizationMembers = table<OrganizationMember>(MongoOrganizationMember, "organizationMembers");
export const memberId = (place: string, userId: string) => `${place}:${userId}`;

/** Leaves out the role, status and team that old accounts still carry, so nothing can use them by mistake. */
function toAccount(user: any): Account | null {
  if (!user) return null;
  const { role: _role, status: _status, teamId: _team, ...account } = user;
  return account;
}
const asMember = (account: Account | null, m: Membership | null | undefined): User | null =>
  account && m ? { ...account, role: m.role, status: m.status, teamId: m.teamId || undefined } : null;

/**
 * Gives records from before workspaces existed their place: one organization with one workspace. It only adds, and it can
 * run any number of times. An account gets memberships once, so someone who was removed never comes back this way.
 */
async function prepareWorkspaces(): Promise<void> {
  const createdAt = new Date().toISOString();
  await organizations.add(MAIN_ORGANIZATION, { name: "My organization", createdAt });
  await workspaces.add(MAIN_WORKSPACE, { organizationId: MAIN_ORGANIZATION, name: "Main workspace", createdAt });
  const giveMemberships = async (id: string, u: any) => {
    const status = u.status ?? UserStatus.PENDING, role = u.role ?? Role.JUNIOR;
    await memberships.add(memberId(MAIN_WORKSPACE, id), { workspaceId: MAIN_WORKSPACE, organizationId: MAIN_ORGANIZATION, userId: id, role, status, teamId: u.teamId, createdAt: u.createdAt ?? createdAt });
    if (status === UserStatus.APPROVED) await organizationMembers.add(memberId(MAIN_ORGANIZATION, id), { organizationId: MAIN_ORGANIZATION, userId: id, role: role === Role.SUPER_ADMIN ? "OWNER" : "MEMBER", createdAt });
  };
  if (isMongoConnected) {
    await acrossWorkspaces(async () => {
      for (const model of [MongoTeam, MongoProject, MongoTask, MongoComment, MongoNotification, MongoActivity, MongoInvitation] as any[]) await model.updateMany({ workspaceId: { $exists: false } } as any, { $set: { workspaceId: MAIN_WORKSPACE } } as any);
    });
    for (const u of await MongoUser.find({ workspacesReady: { $ne: true } } as any).lean() as any[]) {
      await giveMemberships(String(u._id), u);
      await MongoUser.updateOne({ _id: u._id } as any, { $set: { workspacesReady: true } } as any);
    }
    const old: any = await MongoWorkspaceMeta.findOne({ _id: "singleton" } as any).lean();
    if (old) await MongoWorkspaceMeta.updateOne({ _id: MAIN_WORKSPACE } as any, { $setOnInsert: { recentAssignees: old.recentAssignees ?? [] } } as any, { upsert: true });
  } else {
    acrossWorkspaces(() => {
      const db: any = readDb();
      for (const key of WORKSPACE_LISTS) for (const r of db[key]) r.workspaceId ??= MAIN_WORKSPACE;
      db.recentAssignees ??= { [MAIN_WORKSPACE]: db.workspaceRecentAssignees ?? [] };
      writeDb(db);
    });
    for (const u of readDb().users as any[]) if (!u.workspacesReady) await giveMemberships(u.id, u);
    const db = readDb();
    db.users.forEach((u: any) => { u.workspacesReady = true; });
    writeDb(db);
  }
  workspacesReady = true;
}

export const dbStore = {
  /** False while a configured MongoDB is down. Nothing may be read or written then. */
  isAvailable: (): boolean => workspacesReady && (!MONGODB_URI || isMongoConnected),

  // --- SECURITY LOG ---
  audit: async (about: Omit<AuditRecord, "at">): Promise<void> => {
    const at = new Date();
    const entry = { ...about, workspaceId: about.workspaceId ?? (about.organizationId ? undefined : currentWorkspace()) };
    try {
      if (isMongoConnected) await MongoAudit.create({ ...entry, at } as any);
      else {
        const db = readDb();
        db.auditLogs = [...(db.auditLogs ?? []), { ...entry, at: at.toISOString() }].slice(-1000);
        writeDb(db);
      }
    } catch (err: any) {
      console.error("[AUDIT] Could not record", entry.action, err?.message ?? err);
    }
  },
  /**
   * Security events of the current workspace. The main workspace also shows sign-ins and other events of the server itself.
   * Give an organization to include the changes made to it.
   */
  getAuditLogs: async (limit: number, organizationId?: string): Promise<AuditRecord[]> => {
    const workspaceId = requiredWorkspace(), main = workspaceId === MAIN_WORKSPACE;
    // Sign-ins and password resets belong to no workspace. The main one shows them, but not those of people who are only in others.
    const everyone = main ? await memberships.find({}) : [];
    const here = new Set(everyone.filter((m) => m.workspaceId === workspaceId).map((m) => m.userId));
    const outsiders = [...new Set(everyone.map((m) => m.userId))].filter((id) => !here.has(id));
    if (isMongoConnected) {
      const any = [{ workspaceId }, ...(main ? [{ workspaceId: null, organizationId: null, actorId: { $nin: outsiders }, targetId: { $nin: outsiders } }] : []), ...(organizationId ? [{ workspaceId: null, organizationId }] : [])];
      return await MongoAudit.find({ $or: any } as any, { _id: 0 } as any).sort({ at: -1 }).limit(limit).lean() as any;
    }
    return [...(readDb().auditLogs ?? [])].reverse().filter((e) => (e.workspaceId ? e.workspaceId === workspaceId : e.organizationId ? e.organizationId === organizationId : main && !outsiders.includes(e.actorId!) && !outsiders.includes(e.targetId!))).slice(0, limit);
  },


  countLoginFailures: async (key: string): Promise<number> => {
    if (isMongoConnected) {
      const doc = await MongoLoginFailure.findOne({ _id: key, expiresAt: { $gt: new Date() } } as any);
      return doc?.count ?? 0;
    }
    const f = localLoginFailures.get(key);
    return f && f.expiresAt > Date.now() ? f.count : 0;
  },
  addLoginFailure: async (key: string, windowMs: number): Promise<void> => {
    const now = Date.now();
    if (isMongoConnected) {
      // MongoDB removes expired rows about once a minute, so an old count is cleared here first.
      await MongoLoginFailure.deleteOne({ _id: key, expiresAt: { $lte: new Date(now) } } as any);
      await MongoLoginFailure.updateOne({ _id: key } as any, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(now + windowMs) } } as any, { upsert: true });
      return;
    }
    if (localLoginFailures.size > 10_000) for (const [k, v] of localLoginFailures) if (v.expiresAt <= now) localLoginFailures.delete(k);
    const f = localLoginFailures.get(key);
    if (f && f.expiresAt > now) f.count++;
    else localLoginFailures.set(key, { count: 1, expiresAt: now + windowMs });
  },
  clearLoginFailures: async (key: string): Promise<void> => {
    if (isMongoConnected) await MongoLoginFailure.deleteOne({ _id: key } as any);
    else localLoginFailures.delete(key);
  },

  // --- USERS ---
  /** Accounts on this server, whatever their workspace. For signing in and for the server's own checks. */
  countAccounts: async (): Promise<number> => isMongoConnected ? MongoUser.countDocuments({} as any) : readDb().users.length,

  getAccounts: async (ids: string[]): Promise<Account[]> => {
    if (isMongoConnected) return mapMongoDocs<User>(await MongoUser.find({ _id: { $in: ids } } as any)).map((u) => toAccount(u)!);
    return readDb().users.filter((u) => ids.includes(u.id)).map((u) => toAccount(u)!);
  },
  getAccountById: async (id: string): Promise<Account | null> => {
    if (typeof id !== "string") return null;
    if (!isMongoConnected && process.env.MONGODB_URI) throw new Error("MongoDB disconnected");
    return (await dbStore.getAccounts([id]))[0] ?? null;
  },

  /** People in the current workspace, with the role, status and team they have there. */
  getUsers: async (): Promise<User[]> => {
    const rows = new Map((await memberships.find({ workspaceId: requiredWorkspace() })).map((m) => [m.userId, m]));
    return (await dbStore.getAccounts([...rows.keys()])).map((a: Account) => asMember(a, rows.get(a.id))!);
  },
  /** Null for people who are not in the current workspace. */
  getUserById: async (id: string): Promise<User | null> => {
    if (typeof id !== "string") return null;
    const m = await memberships.get(memberId(requiredWorkspace(), id));
    return m ? asMember(await dbStore.getAccountById(id), m) : null;
  },
  withMembership: asMember,

  /** Adds a person to the current workspace. False when they are in it already. */
  addMember: async (userId: string, about: { role: Role; status: UserStatus; teamId?: string; organizationId: string }): Promise<boolean> => {
    const workspaceId = requiredWorkspace(), createdAt = new Date().toISOString();
    const added = await memberships.add(memberId(workspaceId, userId), { workspaceId, userId, createdAt, ...about });
    if (added && about.status === UserStatus.APPROVED) await dbStore.addToOrganization(about.organizationId, userId);
    return added;
  },
  addToOrganization: (organizationId: string, userId: string, role: OrganizationRole = "MEMBER"): Promise<boolean> =>
    organizationMembers.add(memberId(organizationId, userId), { organizationId, userId, role, createdAt: new Date().toISOString() }),

  /** Takes a person out of the current workspace. An account that is left with no workspace and no organization is deleted. */
  removeMember: async (userId: string): Promise<{ accountDeleted: boolean }> => {
    const m = await memberships.get(memberId(requiredWorkspace(), userId));
    if (!m) return { accountDeleted: false };
    await memberships.remove({ workspaceId: m.workspaceId, userId });
    const left = await memberships.find({ userId });
    if (!left.some((o) => o.organizationId === m.organizationId)) await organizationMembers.remove({ organizationId: m.organizationId, userId, role: "MEMBER" });
    if (!left.length && !(await organizationMembers.find({ userId })).length) { await dbStore.deleteUser(userId); return { accountDeleted: true }; }
    if (!left.some((o) => o.status === UserStatus.APPROVED)) await dbStore.deleteSessionsForUser(userId);
    return { accountDeleted: false };
  },

  getAccountByLogin: async (login: string): Promise<Account | null> => {
    if (typeof login !== "string") return null;
    const l = login.trim().toLowerCase();
    // Older sign-ups could be saved with spaces around the name.
    const exact = new RegExp(`^\\s*${escapeRegex(l)}\\s*$`, "i");
    if (isMongoConnected) {
      const doc = await MongoUser.findOne({
        $or: [
          { username: { $regex: exact } },
          { email: { $regex: exact } },
        ],
      } as any);
      return toAccount(mapMongoDoc<User>(doc));
    }
    if (process.env.MONGODB_URI) throw new Error("MongoDB disconnected");
    return toAccount(readDb().users.find(u => u.username.toLowerCase() === l || u.email.toLowerCase() === l));
  },

  /** Creates the account only. addMember lets it into a workspace. */
  createUser: async (user: Omit<Account, "id" | "createdAt"> & { passwordHash: string }): Promise<Account> => {
    const id = genId("usr");
    const newUser = {
      _id: id,
      name: user.name,
      username: user.username,
      email: user.email,
      passwordHash: user.passwordHash,
      workspacesReady: true,
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoUser.create(newUser as any);
      return toAccount(mapMongoDoc<User>(created))!;
    } else {
      const db = readDb();
      const localUser = { ...newUser, id };
      db.users.push(localUser as any);
      writeDb(db);
      return localUser as any;
    }
  },

  updateUserStatus: async (id: string, status: UserStatus): Promise<User | null> => {
    const m = await memberships.get(memberId(requiredWorkspace(), id));
    if (!m) return null;
    await memberships.update({ workspaceId: m.workspaceId, userId: id }, { status });
    if (status === UserStatus.APPROVED) await dbStore.addToOrganization(m.organizationId, id);
    // Access to this workspace ends at once. Someone with another workspace stays signed in there.
    else if (!(await memberships.find({ userId: id, status: UserStatus.APPROVED })).length) await dbStore.deleteSessionsForUser(id);
    return dbStore.getUserById(id);
  },

  updateUserRole: async (id: string, role: Role): Promise<User | null> => {
    await memberships.update({ workspaceId: requiredWorkspace(), userId: id }, { role });
    return dbStore.getUserById(id);
  },

  updateUserTeam: async (id: string, teamId: string | undefined): Promise<User | null> => {
    await memberships.update({ workspaceId: requiredWorkspace(), userId: id }, { teamId: teamId ?? "" });
    return dbStore.getUserById(id);
  },

  updateUserPasswordHash: async (id: string, passwordHash: string): Promise<void> => {
    if (isMongoConnected) {
      await MongoUser.updateOne({ _id: id } as any, { passwordHash } as any);
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (user) { (user as any).passwordHash = passwordHash; writeDb(db); }
    }
  },

  // --- SESSIONS ---
  // The cookie holds the token; the database only ever sees its hash.
  createSession: async (rawToken: string, userId: string, expiresAt: string): Promise<void> => {
    const token = hashToken(rawToken);
    const createdAt = new Date().toISOString();
    if (isMongoConnected) {
      await MongoSession.create({ _id: token, userId, createdAt, expiresAt: new Date(expiresAt) } as any);
    } else {
      const db = readDb();
      db.sessions.push({ token, userId, createdAt, expiresAt });
      writeDb(db);
    }
  },

  getSession: async (rawToken: string): Promise<{ userId: string; expiresAt: string } | null> => {
    if (typeof rawToken !== "string") return null;
    const token = hashToken(rawToken);
    if (isMongoConnected) {
      const doc = await MongoSession.findOne({ _id: token } as any);
      if (!doc) return null;
      return { userId: doc.userId, expiresAt: doc.expiresAt.toISOString() };
    }
    // CRITICAL FIX: If Mongo is configured but disconnected, do not fall back to JSON.
    // Throw an error so the server returns 500 instead of 401, preventing frontend auto-logout.
    if (process.env.MONGODB_URI) throw new Error("MongoDB disconnected");
    const session = readDb().sessions.find(s => s.token === token);
    return session ? { userId: session.userId, expiresAt: session.expiresAt } : null;
  },

  deleteSession: async (rawToken: string): Promise<void> => {
    const token = hashToken(rawToken);
    if (isMongoConnected) {
      await MongoSession.deleteOne({ _id: token } as any);
    } else {
      const db = readDb();
      db.sessions = db.sessions.filter(s => s.token !== token);
      writeDb(db);
    }
  },

  deleteSessionsForUser: async (userId: string): Promise<void> => {
    if (isMongoConnected) {
      await MongoSession.deleteMany({ userId } as any);
    } else {
      const db = readDb();
      db.sessions = db.sessions.filter(s => s.userId !== userId);
      writeDb(db);
    }
  },

  /** Answers false, and changes nothing, when the last link was made less than a minute ago. Nobody can flood a mailbox this way.
   *  A link that expires much later than this one was made under an older, longer limit, so it says nothing about the last minute. */
  setResetToken: async (id: string, rawToken: string, expiry: string): Promise<boolean> => {
    const token = hashToken(rawToken);
    const recent = new Date(Date.parse(expiry) - 60_000).toISOString();
    const latest = new Date(Date.parse(expiry) + 60_000).toISOString();
    if (isMongoConnected) {
      const res = await MongoUser.updateOne({ _id: id, resetTokenExpiry: { $not: { $gt: recent, $lte: latest } } } as any, { resetToken: token, resetTokenExpiry: expiry } as any);
      return res.modifiedCount > 0;
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (!user || ((user as any).resetTokenExpiry > recent && (user as any).resetTokenExpiry <= latest)) return false;
      (user as any).resetToken = token;
      (user as any).resetTokenExpiry = expiry;
      writeDb(db);
      return true;
    }
  },
  /** For a link that could not be sent, so that the person can ask for another one at once. */
  dropResetToken: async (id: string, rawToken: string): Promise<void> => {
    const token = hashToken(rawToken);
    if (isMongoConnected) {
      await MongoUser.updateOne({ _id: id, resetToken: token } as any, { $unset: { resetToken: "", resetTokenExpiry: "" } } as any);
      return;
    }
    const db = readDb();
    const user = db.users.find((u: any) => u.id === id && u.resetToken === token) as any;
    if (!user) return;
    delete user.resetToken;
    delete user.resetTokenExpiry;
    writeDb(db);
  },
  /** Sets the new password and uses up the token in one step, so a token can never work twice. */
  consumeResetToken: async (rawToken: string, passwordHash: string): Promise<Account | null> => {
    if (typeof rawToken !== "string" || !rawToken) return null;
    const token = hashToken(rawToken);
    const now = new Date().toISOString();
    if (isMongoConnected) {
      const doc = await MongoUser.findOneAndUpdate(
        { resetToken: token, resetTokenExpiry: { $gt: now } } as any,
        { $set: { passwordHash }, $unset: { resetToken: "", resetTokenExpiry: "" } } as any,
        { returnDocument: "after" } as any
      );
      return mapMongoDoc<User>(doc);
    }
    const db = readDb();
    const user = db.users.find((u: any) => u.resetToken === token && u.resetTokenExpiry > now) as any;
    if (!user) return null;
    user.passwordHash = passwordHash;
    delete user.resetToken;
    delete user.resetTokenExpiry;
    writeDb(db);
    return user;
  },
  deleteUser: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      const res = await MongoUser.deleteOne({ _id: id } as any);
      await MongoSession.deleteMany({ userId: id } as any);
      return res.deletedCount > 0;
    } else {
      const db = readDb();
      const initialLength = db.users.length;
      db.users = db.users.filter(u => u.id !== id);
      db.sessions = db.sessions.filter(s => s.userId !== id);
      if (db.users.length !== initialLength) {
        writeDb(db);
        return true;
      }
      return false;
    }
  },

  // --- PROJECTS ---
  getProjects: async (includeDeleted = false): Promise<Project[]> => {
    if (isMongoConnected) {
      const query = includeDeleted ? {} : { $or: [{ deleted: false }, { deleted: { $exists: false } }, { deleted: null }] };
      const docs = await MongoProject.find(query as any);
      return mapMongoDocs<Project>(docs);
    }
    const projects = readDb().projects;
    return includeDeleted ? projects : projects.filter(p => !p.deleted);
  },

  getProjectById: async (id: string): Promise<Project | null> => {
    if (typeof id !== "string") return null;
    if (isMongoConnected) {
      const doc = await MongoProject.findOne({ _id: id } as any);
      return mapMongoDoc<Project>(doc);
    }
    return readDb().projects.find(p => p.id === id) || null;
  },

  createProject: async (project: Omit<Project, "id" | "files">): Promise<Project> => {
    const id = genId("proj");
    const newProj = { _id: id, ...project, files: [], deleted: false };

    if (isMongoConnected) {
      const created = await MongoProject.create(newProj as any);
      return mapMongoDoc<Project>(created);
    } else {
      const db = readDb();
      const localProj = { ...newProj, id };
      db.projects.push(localProj);
      writeDb(db);
      return localProj;
    }
  },

  updateProject: async (id: string, data: Partial<Project>): Promise<Project | null> => {
    if (isMongoConnected) {
      const updated = await MongoProject.findOneAndUpdate({ _id: id } as any, { $set: data } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<Project>(updated);
    } else {
      const db = readDb();
      const index = db.projects.findIndex(p => p.id === id);
      if (index === -1) return null;
      db.projects[index] = { ...db.projects[index], ...data };
      writeDb(db);
      return db.projects[index];
    }
  },

  deleteProject: async (id: string): Promise<boolean> => {
    const deletedAt = new Date().toISOString();
    if (isMongoConnected) {
      await MongoProject.updateOne({ _id: id } as any, { deleted: true, deletedAt } as any);
      await MongoTask.updateMany({ projectId: id } as any, { deleted: true, deletedAt } as any);
      return true;
    } else {
      const db = readDb();
      const proj = db.projects.find(p => p.id === id);
      if (proj) { proj.deleted = true; proj.deletedAt = deletedAt; }
      db.tasks.forEach(t => { if (t.projectId === id) { t.deleted = true; t.deletedAt = deletedAt; } });
      writeDb(db);
      return true;
    }
  },

  deleteProjectPermanent: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoProject.deleteOne({ _id: id } as any);
      await MongoTask.deleteMany({ projectId: id } as any);
      return true;
    } else {
      const db = readDb();
      db.projects = db.projects.filter(p => p.id !== id);
      db.tasks = db.tasks.filter(t => t.projectId !== id);
      writeDb(db);
      return true;
    }
  },

  restoreProject: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoProject.updateOne({ _id: id } as any, { deleted: false, $unset: { deletedAt: "" } } as any);
      await MongoTask.updateMany({ projectId: id } as any, { deleted: false, $unset: { deletedAt: "" } } as any);
      return true;
    } else {
      const db = readDb();
      const proj = db.projects.find(p => p.id === id);
      if (proj) { proj.deleted = false; proj.deletedAt = undefined; }
      db.tasks?.forEach(t => { if (t.projectId === id) { t.deleted = false; t.deletedAt = undefined; } });
      writeDb(db);
      return true;
    }
  },

  getTrashedProjects: async (): Promise<Project[]> => {
    if (isMongoConnected) {
      const docs = await MongoProject.find({ deleted: true } as any);
      return mapMongoDocs<Project>(docs);
    }
    return readDb().projects.filter(p => p.deleted === true);
  },

  // --- TASKS ---
  getTasks: async (projectId?: string, includeDeleted = false): Promise<Task[]> => {
    if (isMongoConnected) {
      const query: any = includeDeleted ? {} : { $or: [{ deleted: false }, { deleted: { $exists: false } }, { deleted: null }] };
      if (projectId) query.projectId = projectId;
      const docs = await MongoTask.find(query as any);
      return normalizeTasks(mapMongoDocs<Task>(docs));
    }
    const tasks = readDb().tasks;
    const filtered = includeDeleted ? tasks : tasks.filter(t => !t.deleted);
    const scoped = projectId ? filtered.filter(t => t.projectId === projectId) : filtered;
    return normalizeTasks(scoped);
  },

  getTaskById: async (id: string): Promise<Task | null> => {
    if (typeof id !== "string") return null;
    if (isMongoConnected) {
      const doc = await MongoTask.findOne({ _id: id } as any);
      return normalizeTask(mapMongoDoc<Task>(doc));
    }
    return normalizeTask(readDb().tasks.find(t => t.id === id) || null);
  },

  createTask: async (task: Omit<Task, "id" | "timeLogs">): Promise<Task> => {
    const id = genId("tsk");
    const newTsk = { _id: id, ...task, timeLogs: [], deleted: false };

    if (isMongoConnected) {
      const created = await MongoTask.create(newTsk as any);
      return mapMongoDoc<Task>(created);
    } else {
      const db = readDb();
      const localTsk = { ...newTsk, id };
      db.tasks.push(localTsk);
      writeDb(db);
      return localTsk;
    }
  },

  /** With `move`, saves only while the task still has the status it is moved from, and records the change with it. */
  updateTask: async (id: string, data: Partial<Task>, move?: { from: Task["status"]; change: StatusChange }): Promise<Task | null> => {
    const finished = move?.change.status === "Done";
    if (isMongoConnected) {
      const set = finished ? { ...data, completedAt: move!.change.at } : data;
      const updated = await MongoTask.findOneAndUpdate(
        { _id: id, ...(move ? { status: move.from } : {}) } as any,
        { $set: set, ...(move ? { $push: { statusHistory: move.change } } : {}), ...(move && !finished ? { $unset: { completedAt: "" } } : {}) } as any,
        { returnDocument: "after" } as any
      );
      return mapMongoDoc<Task>(updated);
    } else {
      const db = readDb();
      const index = db.tasks.findIndex(t => t.id === id);
      if (index === -1 || (move && db.tasks[index].status !== move.from)) return null;
      const old = db.tasks[index];
      db.tasks[index] = { ...old, ...data, ...(move ? { completedAt: finished ? move.change.at : undefined, statusHistory: [...(old.statusHistory ?? []), move.change] } : {}) };
      writeDb(db);
      return db.tasks[index];
    }
  },

  deleteTask: async (id: string): Promise<boolean> => {
    const deletedAt = new Date().toISOString();
    if (isMongoConnected) {
      await MongoTask.updateOne({ _id: id } as any, { deleted: true, deletedAt } as any);
      return true;
    } else {
      const db = readDb();
      const t = db.tasks.find(x => x.id === id);
      if (t) { t.deleted = true; t.deletedAt = deletedAt; }
      writeDb(db);
      return true;
    }
  },

  deleteTaskPermanent: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoTask.deleteOne({ _id: id } as any);
      await MongoComment.deleteMany({ taskId: id } as any);
      return true;
    } else {
      const db = readDb();
      db.tasks = db.tasks.filter(t => t.id !== id);
      db.comments = db.comments.filter(c => c.taskId !== id);
      writeDb(db);
      return true;
    }
  },

  restoreTask: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoTask.updateOne({ _id: id } as any, { deleted: false, $unset: { deletedAt: "" } } as any);
      return true;
    } else {
      const db = readDb();
      const t = db.tasks.find(x => x.id === id);
      if (t) { t.deleted = false; t.deletedAt = undefined; }
      writeDb(db);
      return true;
    }
  },

  getTrashedTasks: async (): Promise<Task[]> => {
    if (isMongoConnected) {
      const docs = await MongoTask.find({ deleted: true } as any);
      return mapMongoDocs<Task>(docs);
    }
    return readDb().tasks.filter(t => t.deleted === true);
  },

  addTaskLog: async (taskId: string, log: Omit<any, "id" | "createdAt">): Promise<any> => {
    const logId = genId("log");
    const newLog = { ...log, id: logId, createdAt: new Date().toISOString() };

    if (isMongoConnected) {
      const updated = await MongoTask.findOneAndUpdate(
        { _id: taskId } as any,
        { $push: { timeLogs: newLog } } as any,
        { returnDocument: "after" } as any
      );
      return updated ? newLog : null;
    } else {
      const db = readDb();
      const task = db.tasks.find(t => t.id === taskId);
      if (!task) return null;
      task.timeLogs.push(newLog as any);
      writeDb(db);
      return newLog;
    }
  },

  /** True while any project, task or comment still shows this uploaded file. */
  isAssetInUse: (url: string): Promise<boolean> => acrossWorkspaces(async () => {
    if (isMongoConnected) {
      const part = { $regex: escapeRegex(url) };
      const found = await Promise.all([
        MongoProject.exists({ $or: [{ coverImageUrl: url }, { "files.url": url }, { richTextDescription: part }] } as any),
        MongoTask.exists({ $or: [{ images: url }, { "subTasks.images": url }, { richTextDesc: part }] } as any),
        MongoComment.exists({ $or: [{ images: url }, { content: part }] } as any),
      ]);
      return found.some(Boolean);
    }
    const { projects, tasks, comments } = readDb();
    return JSON.stringify([projects, tasks, comments]).includes(JSON.stringify(url).slice(1, -1));
  }),

  // --- COMMENTS ---
  getComments: async (taskId?: string): Promise<Comment[]> => {
    if (isMongoConnected) {
      const query = taskId ? { taskId } : {};
      const docs = await MongoComment.find(query as any);
      const comments = mapMongoDocs<Comment>(docs);
      return comments.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }
    const comments = readDb().comments;
    if (taskId) {
      return comments.filter(c => c.taskId === taskId).sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }
    return comments;
  },

  getCommentById: async (id: string): Promise<Comment | null> => {
    if (isMongoConnected) {
      const doc = await MongoComment.findOne({ _id: id } as any);
      return mapMongoDoc<Comment>(doc);
    }
    return readDb().comments.find(c => c.id === id) || null;
  },

  createComment: async (taskId: string, userId: string, content: string, images: string[] = []): Promise<Comment | null> => {
    const id = genId("cmt");
    const user: User | null = await dbStore.getUserById(userId);

    if (!user) return null;

    const comment = {
      _id: id,
      taskId,
      userId,
      userName: user.name,
      userRole: user.role,
      content,
      images,
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoComment.create(comment as any);
      return mapMongoDoc<Comment>(created);
    } else {
      const db = readDb();
      const localCmt = { ...comment, id };
      db.comments.push(localCmt);
      writeDb(db);
      return localCmt;
    }
  },

  updateComment: async (id: string, content: string, images?: string[], resolved?: boolean): Promise<Comment | null> => {
    const editedAt = new Date().toISOString();
    if (isMongoConnected) {
      const updated = await MongoComment.findOneAndUpdate(
        { _id: id } as any,
        { $set: { content, editedAt, ...(images !== undefined ? { images } : {}), ...(resolved !== undefined ? { resolved } : {}) } } as any,
        { returnDocument: "after" } as any
      );
      return mapMongoDoc<Comment>(updated);
    } else {
      const db = readDb();
      const comment = db.comments.find(c => c.id === id);
      if (!comment) return null;
      comment.content = content;
      (comment as any).editedAt = editedAt;
      if (images !== undefined) (comment as any).images = images;
      if (resolved !== undefined) (comment as any).resolved = resolved;
      writeDb(db);
      return comment;
    }
  },

  deleteComment: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      const res = await MongoComment.deleteOne({ _id: id } as any);
      return res.deletedCount > 0;
    } else {
      const db = readDb();
      const initialLength = db.comments.length;
      db.comments = db.comments.filter(c => c.id !== id);
      if (db.comments.length !== initialLength) {
        writeDb(db);
        return true;
      }
      return false;
    }
  },

  // --- TEAMS ---
  getTeams: async (): Promise<Team[]> => {
    if (isMongoConnected) {
      const docs = await MongoTeam.find({} as any);
      return mapMongoDocs<Team>(docs);
    }
    return readDb().teams;
  },

  getTeamById: async (id: string): Promise<Team | null> => {
    if (typeof id !== "string") return null;
    if (isMongoConnected) {
      const doc = await MongoTeam.findOne({ _id: id } as any);
      return mapMongoDoc<Team>(doc);
    }
    return readDb().teams.find(t => t.id === id) || null;
  },

  createTeam: async (name: string, description: string, leadId: string): Promise<Team> => {
    const id = genId("team");
    const team = { _id: id, name, description, leadId, membersCount: 0 };

    if (isMongoConnected) {
      const created = await MongoTeam.create(team as any);
      await dbStore.updateUserTeam(leadId, id);
      return mapMongoDoc<Team>(created);
    } else {
      const db = readDb();
      const localTeam = { ...team, id };
      db.teams.push(localTeam);
      writeDb(db);
      await dbStore.updateUserTeam(leadId, id);
      return localTeam;
    }
  },

  updateTeam: async (id: string, data: Partial<Team>): Promise<Team | null> => {
    if (isMongoConnected) {
      const updated = await MongoTeam.findOneAndUpdate({ _id: id } as any, { $set: data } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<Team>(updated);
    } else {
      const db = readDb();
      const item = db.teams.find(t => t.id === id);
      if (item) { Object.assign(item, data); writeDb(db); }
      return item || null;
    }
  },

  deleteTeam: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoTeam.deleteOne({ _id: id } as any);
      await memberships.update({ workspaceId: requiredWorkspace(), teamId: id }, { teamId: "" });
      return true;
    } else {
      const db = readDb();
      db.teams = db.teams.filter(t => t.id !== id);
      writeDb(db);
      await memberships.update({ workspaceId: requiredWorkspace(), teamId: id }, { teamId: "" });
      return true;
    }
  },

  // --- NOTIFICATIONS ---
  getNotifications: async (userId: string): Promise<Notification[]> => {
    if (isMongoConnected) {
      const docs = await MongoNotification.find({ userId } as any);
      const notifs = mapMongoDocs<Notification>(docs);
      return notifs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return readDb().notifications
      .filter(n => n.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  createNotification: async (userId: string, type: string, message: string, relatedProjectId?: string): Promise<Notification> => {
    const id = genId("notif");
    const notification = {
      _id: id,
      userId,
      type,
      message,
      isRead: false,
      relatedProjectId,
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoNotification.create(notification as any);
      return mapMongoDoc<Notification>(created);
    } else {
      const db = readDb();
      const localNotif = { ...notification, id };
      db.notifications.push(localNotif);
      writeDb(db);
      return localNotif;
    }
  },

  /** Unread notifications of one person, counted per workspace. */
  countUnread: async (userId: string, workspaceIds: string[]): Promise<Record<string, number>> => {
    const counts = await Promise.all(workspaceIds.map((id) => inWorkspace(id, async () =>
      isMongoConnected ? await MongoNotification.countDocuments({ userId, isRead: { $ne: true } } as any) : readDb().notifications.filter((n) => n.userId === userId && !n.isRead).length)));
    return Object.fromEntries(workspaceIds.map((id, i) => [id, counts[i]]));
  },

  markNotificationAsRead: async (id: string, userId: string): Promise<Notification | null> => {
    if (isMongoConnected) {
      const updated = await MongoNotification.findOneAndUpdate({ _id: id, userId } as any, { isRead: true } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<Notification>(updated);
    } else {
      const db = readDb();
      const target = db.notifications.find(n => n.id === id && n.userId === userId);
      if (target) { target.isRead = true; writeDb(db); }
      return target || null;
    }
  },

  markAllNotificationsAsRead: async (userId: string): Promise<boolean> => {
    if (isMongoConnected) {
      await MongoNotification.updateMany({ userId } as any, { isRead: true } as any);
      return true;
    } else {
      const db = readDb();
      db.notifications.forEach(n => { if (n.userId === userId) n.isRead = true; });
      writeDb(db);
      return true;
    }
  },

  // --- ACTIVITIES ---
  getActivities: async (projectId?: string): Promise<Activity[]> => {
    if (isMongoConnected) {
      const query = projectId ? { projectId } : {};
      const docs = await MongoActivity.find(query as any);
      const activities = mapMongoDocs<Activity>(docs);
      return activities.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    const activities = readDb().activities || [];
    if (projectId) {
      return activities.filter(a => a.projectId === projectId).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    return activities.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  },

  /** One page of everything that happened in the current workspace, newest first. */
  getActivityPage: async (skip: number, limit: number): Promise<{ rows: Activity[]; total: number }> => {
    if (isMongoConnected) {
      const [docs, total] = await Promise.all([MongoActivity.find({} as any).sort({ createdAt: -1, _id: 1 }).skip(skip).limit(limit), MongoActivity.countDocuments({} as any)]);
      return { rows: mapMongoDocs<Activity>(docs), total };
    }
    const all = await dbStore.getActivities();
    return { rows: all.slice(skip, skip + limit), total: all.length };
  },

  createActivity: async (projectId: string, userId: string, userName: string, action: string, details: string): Promise<Activity> => {
    const id = genId("act");
    const activity = {
      _id: id,
      projectId,
      userId,
      userName,
      action,
      details,
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoActivity.create(activity as any);
      return mapMongoDoc<Activity>(created);
    } else {
      const db = readDb();
      if (!db.activities) db.activities = [];
      const localAct = { ...activity, id };
      db.activities.push(localAct);
      writeDb(db);
      return localAct;
    }
  },

  // --- INVITATIONS ---
  getInvitations: async (): Promise<Invitation[]> => {
    let list: Invitation[] = [];
    if (isMongoConnected) {
      const docs = await MongoInvitation.find({} as any);
      list = mapMongoDocs<Invitation>(docs);
    } else {
      list = readDb().invitations || [];
    }

    const now = new Date();
    let dbChanged = false;
    const processed = list.map(inv => {
      if (inv.status === "active" && new Date(inv.expiresAt) < now) {
        inv.status = "expired";
        dbChanged = true;
      }
      return inv;
    });

    if (dbChanged && !isMongoConnected) {
      const db = readDb();
      db.invitations = processed;
      writeDb(db);
    } else if (dbChanged && isMongoConnected) {
      for (const item of processed) {
        if (item.status === "expired") {
          await MongoInvitation.updateOne({ _id: item.id } as any, { $set: { status: "expired" } });
        }
      }
    }

    return processed;
  },

  getInvitationById: async (id: string): Promise<Invitation | null> => {
    if (typeof id !== "string") return null;
    let invite: Invitation | null = null;
    if (isMongoConnected) {
      const doc = await MongoInvitation.findOne({ _id: id } as any);
      invite = mapMongoDoc<Invitation>(doc);
    } else {
      invite = (readDb().invitations || []).find(i => i.id === id) || null;
    }

    if (invite && invite.status === "active" && new Date(invite.expiresAt) < new Date()) {
      invite.status = "expired";
      if (isMongoConnected) {
        await MongoInvitation.updateOne({ _id: id } as any, { $set: { status: "expired" } });
      } else {
        const db = readDb();
        const index = (db.invitations || []).findIndex(i => i.id === id);
        if (index !== -1) { db.invitations[index].status = "expired"; writeDb(db); }
      }
    }

    return invite;
  },

  /** For someone holding an invitation link, who is not in the workspace yet. The link itself is the secret. */
  getInvitationByLink: (id: string): Promise<(Invitation & { workspaceId: string }) | null> => acrossWorkspaces(() => dbStore.getInvitationById(id)),

  /** Deletes a workspace that has no projects, with what is left in it. The caller checks that first. */
  deleteWorkspace: async (id: string): Promise<void> => {
    await inWorkspace(id, async () => {
      if (isMongoConnected) for (const model of [MongoTeam, MongoProject, MongoTask, MongoComment, MongoNotification, MongoActivity, MongoInvitation]) await model.deleteMany({} as any);
      else { const db: any = readDb(); for (const key of WORKSPACE_LISTS) db[key] = []; writeDb(db); }
    });
    await memberships.remove({ workspaceId: id });
    if (isMongoConnected) { await MongoWorkspaceMeta.deleteOne({ _id: id } as any); await MongoWorkspace.deleteOne({ _id: id } as any); }
    else await workspaces.remove({ id });
  },

  createInvitation: async (invitation: Omit<Invitation, "status" | "usedCount" | "createdAt" | "expiresAt"> & { expiresAt: string }): Promise<Invitation> => {
    const defaultInvitation: Invitation = {
      ...invitation,
      usedCount: 0,
      status: "active",
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoInvitation.create({ _id: invitation.id, ...defaultInvitation } as any);
      return mapMongoDoc<Invitation>(created);
    } else {
      const db = readDb();
      if (!db.invitations) db.invitations = [];
      db.invitations.push(defaultInvitation);
      writeDb(db);
      return defaultInvitation;
    }
  },

  useInvitation: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      // Checked and counted in one step, so two people cannot share the last use.
      const used: any = await MongoInvitation.findOneAndUpdate(
        { _id: id, status: "active", $or: [{ usedLimit: 0 }, { $expr: { $lt: ["$usedCount", "$usedLimit"] } }] } as any,
        { $inc: { usedCount: 1 } } as any,
        { returnDocument: "after" } as any
      );
      if (used && used.usedLimit > 0 && used.usedCount >= used.usedLimit) await MongoInvitation.updateOne({ _id: id } as any, { $set: { status: "used_up" } });
      return !!used;
    }
    const invite = await dbStore.getInvitationById(id);
    if (!invite || invite.status !== "active") return false;

    const newUsedCount = invite.usedCount + 1;
    let newStatus: "active" | "used_up" | "expired" = "active";
    if (invite.usedLimit > 0 && newUsedCount >= invite.usedLimit) {
      newStatus = "used_up";
    }

    const db = readDb();
    if (!db.invitations) db.invitations = [];
    const index = db.invitations.findIndex(i => i.id === id);
    if (index === -1) return false;
    db.invitations[index].usedCount = newUsedCount;
    db.invitations[index].status = newStatus;
    writeDb(db);
    return true;
  },

  revokeInvitation: async (id: string): Promise<boolean> => {
    if (isMongoConnected) {
      const res = await MongoInvitation.updateOne({ _id: id } as any, { $set: { status: "expired" } });
      return res.modifiedCount > 0;
    } else {
      const db = readDb();
      if (!db.invitations) db.invitations = [];
      const index = db.invitations.findIndex(i => i.id === id);
      if (index === -1) return false;
      db.invitations[index].status = "expired";
      writeDb(db);
      return true;
    }
  },

  getWorkspaceRecentAssignees: async (): Promise<string[]> => {
    const id = requiredWorkspace();
    if (isMongoConnected) return (await MongoWorkspaceMeta.findOne({ _id: id } as any))?.recentAssignees ?? [];
    return readDb().recentAssignees?.[id] ?? [];
  },

  addWorkspaceRecentAssignees: async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    const id = requiredWorkspace();
    const existing: string[] = await dbStore.getWorkspaceRecentAssignees();
    const recentAssignees = [...ids, ...existing.filter((old) => !ids.includes(old))].slice(0, 25);
    if (isMongoConnected) {
      await MongoWorkspaceMeta.findOneAndUpdate({ _id: id } as any, { $set: { recentAssignees } } as any, { upsert: true } as any);
    } else {
      const db = readDb();
      db.recentAssignees = { ...db.recentAssignees, [id]: recentAssignees };
      writeDb(db);
    }
  },
} as any;