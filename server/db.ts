import fs from "fs";
import path from "path";
import crypto from "crypto";
import mongoose from "mongoose";
import dotenv from "dotenv";
import os from "os";
import { hashToken } from "./security.js";
import { User, Project, Task, StatusChange, Team, Comment, Notification, Role, UserStatus, Activity, Invitation } from "../src/types/index.js";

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
  workspaceRecentAssignees: string[];
  auditLogs?: AuditRecord[];
}

export interface AuditRecord { at: string; action: string; actorId?: string; targetId?: string; ip?: string; detail?: string }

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

function readDb(): DatabaseSchema {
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

function writeDb(data: DatabaseSchema): void {
  const snapshot = JSON.stringify(data, null, 2);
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
  } catch (err: any) {
    isMongoConnected = false;
    lastMongoAttemptFailedAt = Date.now();
    console.error("[MONGO CONNECTION ERROR] Failed to connect to MongoDB:", err.message);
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
    return;
  }
  if (mongoose.connection.readyState === 1) {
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
  role: { type: String, required: true },
  status: { type: String, required: true },
  teamId: { type: String },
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
}, { versionKey: false });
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

export const dbStore = {
  /** False while a configured MongoDB is down. Nothing may be read or written then. */
  isAvailable: (): boolean => !MONGODB_URI || isMongoConnected,

  // --- SECURITY LOG ---
  audit: async (entry: Omit<AuditRecord, "at">): Promise<void> => {
    const at = new Date();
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
  getAuditLogs: async (limit: number): Promise<AuditRecord[]> => {
    if (isMongoConnected) return await MongoAudit.find({} as any, { _id: 0 } as any).sort({ at: -1 }).limit(limit).lean() as any;
    return [...(readDb().auditLogs ?? [])].reverse().slice(0, limit);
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
  getUsers: async (): Promise<User[]> => {
    if (isMongoConnected) {
      const docs = await MongoUser.find({} as any);
      return mapMongoDocs<User>(docs);
    }
    return readDb().users;
  },

  getUserById: async (id: string): Promise<User | null> => {
    if (typeof id !== "string") return null;
    if (isMongoConnected) {
      const doc = await MongoUser.findOne({ _id: id } as any);
      return mapMongoDoc<User>(doc);
    }
    if (process.env.MONGODB_URI) throw new Error("MongoDB disconnected");
    return readDb().users.find(u => u.id === id) || null;
  },

  getUserByUsernameOrEmail: async (login: string): Promise<User | null> => {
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
      return mapMongoDoc<User>(doc);
    }
    if (process.env.MONGODB_URI) throw new Error("MongoDB disconnected");
    return readDb().users.find(u => u.username.toLowerCase() === l || u.email.toLowerCase() === l) || null;
  },

  createUser: async (user: Omit<User, "id" | "createdAt"> & { passwordHash: string }): Promise<User> => {
    const id = genId("usr");
    const newUser = {
      _id: id,
      name: user.name,
      username: user.username,
      email: user.email,
      role: user.role,
      status: user.status,
      teamId: user.teamId,
      passwordHash: user.passwordHash,
      createdAt: new Date().toISOString(),
    };

    if (isMongoConnected) {
      const created = await MongoUser.create(newUser as any);
      return mapMongoDoc<User>(created);
    } else {
      const db = readDb();
      const localUser = { ...newUser, id };
      db.users.push(localUser as any);
      writeDb(db);
      return localUser as any;
    }
  },

  updateUserStatus: async (id: string, status: UserStatus): Promise<User | null> => {
    if (isMongoConnected) {
      const updated = await MongoUser.findOneAndUpdate({ _id: id } as any, { status } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<User>(updated);
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (user) { user.status = status; writeDb(db); }
      return user || null;
    }
  },

  updateUserRole: async (id: string, role: Role): Promise<User | null> => {
    if (isMongoConnected) {
      const updated = await MongoUser.findOneAndUpdate({ _id: id } as any, { role } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<User>(updated);
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (user) { user.role = role; writeDb(db); }
      return user || null;
    }
  },

  updateUserTeam: async (id: string, teamId: string | undefined): Promise<User | null> => {
    if (isMongoConnected) {
      const updated = await MongoUser.findOneAndUpdate({ _id: id } as any, { teamId } as any, { returnDocument: "after" } as any);
      return mapMongoDoc<User>(updated);
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (user) { user.teamId = teamId; writeDb(db); }
      return user || null;
    }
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

  setResetToken: async (id: string, rawToken: string, expiry: string): Promise<void> => {
    const token = hashToken(rawToken);
    if (isMongoConnected) {
      await MongoUser.updateOne({ _id: id } as any, { resetToken: token, resetTokenExpiry: expiry } as any);
    } else {
      const db = readDb();
      const user = db.users.find(u => u.id === id);
      if (user) {
        (user as any).resetToken = token;
        (user as any).resetTokenExpiry = expiry;
        writeDb(db);
      }
    }
  },
  /** Sets the new password and uses up the token in one step, so a token can never work twice. */
  consumeResetToken: async (rawToken: string, passwordHash: string): Promise<User | null> => {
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
  isAssetInUse: async (url: string): Promise<boolean> => {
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
  },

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
    let user: User | null = null;

    if (isMongoConnected) {
      const u = await MongoUser.findOne({ _id: userId } as any);
      user = mapMongoDoc<User>(u);
    } else {
      user = readDb().users.find(u => u.id === userId) || null;
    }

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
      await MongoUser.updateOne({ _id: leadId } as any, { teamId: id } as any);
      return mapMongoDoc<Team>(created);
    } else {
      const db = readDb();
      const localTeam = { ...team, id };
      db.teams.push(localTeam);
      const lead = db.users.find(u => u.id === leadId);
      if (lead) lead.teamId = id;
      writeDb(db);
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
      await MongoUser.updateMany({ teamId: id } as any, { $unset: { teamId: "" } } as any);
      return true;
    } else {
      const db = readDb();
      db.teams = db.teams.filter(t => t.id !== id);
      db.users.forEach(u => { if (u.teamId === id) u.teamId = undefined; });
      writeDb(db);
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
    if (isMongoConnected) {
      const doc = await MongoWorkspaceMeta.findOne({ _id: "singleton" } as any);
      return doc?.recentAssignees ?? [];
    }
    return readDb().workspaceRecentAssignees || [];
  },

  addWorkspaceRecentAssignees: async (ids: string[]): Promise<void> => {
    if (ids.length === 0) return;
    if (isMongoConnected) {
      const doc = await MongoWorkspaceMeta.findOne({ _id: "singleton" } as any);
      const existing = doc?.recentAssignees ?? [];
      const merged = [...ids, ...existing.filter((id: string) => !ids.includes(id))].slice(0, 25);
      await MongoWorkspaceMeta.findOneAndUpdate(
        { _id: "singleton" } as any,
        { $set: { recentAssignees: merged } } as any,
        { upsert: true } as any
      );
    } else {
      const db = readDb();
      const existing = db.workspaceRecentAssignees || [];
      const merged = [...ids, ...existing.filter((id: string) => !ids.includes(id))].slice(0, 25);
      db.workspaceRecentAssignees = merged;
      writeDb(db);
    }
  },
} as any;