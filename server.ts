/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import "dotenv/config";
import express from "express";
import path from "path";
import crypto from "crypto";
import bcrypt from "bcrypt";
import cors from "cors";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import helmet from "helmet";
import { dbStore, waitForDbReady, memberId, memberships, organizationMembers, workspaces } from "./server/db.js";
import { Role, UserStatus, canGrantRole } from "./src/types/index.js";
import {
  RequestError, assertCanGrant, assertCanManage, hasOperatorKey, hashToken, ids, imageUrls, projectFields, publicUser, taskFields, text, webUrl,
} from "./server/security.js";
import {
  uploadToCloudinary,
  deleteFromCloudinary,
  deliverFormattedNotification,
  sendEmail,
  validateUpload,
  generateUploadSignature,
  isCloudinaryConfigured,
} from "./server/integrations.js";
import { passwordResetEmail, readMailConfig, verifyMail } from "./server/mail.js";
import cookieParser from "cookie-parser";
import { acrossWorkspaces, currentWorkspace, inWorkspace, MAIN_ORGANIZATION, MAIN_WORKSPACE } from "./server/tenant.js";
import { describeWorkspace, openMemberships, workspaceRoutes } from "./server/workspaces.js";

// ─── Startup environment guard ────────

// SETUP_TOKEN is only needed to create the first Super Admin. Without it, that is switched off.
const REQUIRED_ENV_VARS = ["APP_URL"] as const;
for (const key of REQUIRED_ENV_VARS) {
  if (!process.env[key]) {
    const msg = `[FATAL] Missing required environment variable: ${key}. Exiting.`;
    console.error(msg);
    throw new Error(msg);
  }
}

// ─── Global constants ────────
const APP_URL = process.env.APP_URL!.trim().replace(/\/+$/, "");

// ─── Utility helpers ────────
function genRouteId(prefix: string, bytes = 8): string {
  return `${prefix}_${crypto.randomBytes(bytes).toString("hex")}`;
}

function notify(
  userId: string,
  type: string,
  message: string,
  projectId?: string
) {
  return dbStore.createNotification(userId, type, message, projectId);
}

async function sendMail(
  user: { name: string; email?: string } | null | undefined,
  subject: string,
  heading: string,
  message: string,
  metaDetails?: { label: string; value: string }[],
  actionLabel = "Open Workspace",
  actionUrl = APP_URL
) {
  if (!user?.email) return;

  try {
    await deliverFormattedNotification({
      recipientName: user.name,
      recipientEmail: user.email,
      subject,
      heading,
      message,
      actionLabel,
      actionUrl,
      metaDetails,
    });
  } catch (e) {
    console.error(`[EMAIL] "${subject}" failed:`, e);
  }
}

/** Tells the person who runs the server whether email works, instead of leaving it to someone who waits for a reset link. */
async function reportMailSetup() {
  const read = readMailConfig();
  if ("problems" in read) { console.warn(`[EMAIL] Not set up, so password reset links cannot be sent. ${read.problems.join(" ")}`); return; }
  if (process.env.VERCEL && /\/\/(localhost|127\.0\.0\.1)/.test(APP_URL)) console.error("[EMAIL] APP_URL points to localhost, so the links in emails will not work.");
  if (process.env.VERCEL) return; // A new sign-in for every cold start would be too many.
  const result = await verifyMail(read.config);
  if ("reason" in result) console.error(`[EMAIL] Sending will fail. ${result.reason}`);
  else console.log("[EMAIL] Signed in to the mail server.");
}

/** Vercel stops a function once it has answered, unless it is told what is still running. Elsewhere this does nothing. */
function keepRunning(work: Promise<unknown>): boolean {
  const context = (globalThis as any)[Symbol.for("@vercel/request-context")]?.get?.();
  if (!context?.waitUntil) return false;
  context.waitUntil(work);
  return true;
}

const RESET_LINK_MINUTES = 30;
const BCRYPT_ROUNDS = 12;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
/** A site on Vercel is always public, so a NODE_ENV copied from a development .env must not switch its protections off. */
const IS_PRODUCTION = process.env.NODE_ENV === "production" || (!!process.env.VERCEL && process.env.VERCEL_ENV !== "development");
const SESSION_COOKIE = { httpOnly: true, secure: IS_PRODUCTION, sameSite: "strict", path: "/" } as const;
/** Tells the page that asking for the session makes sense. It says nothing about who, and the server never trusts it. */
const HINT_COOKIE = { ...SESSION_COOKIE, httpOnly: false } as const;
const CLOUDINARY_FOLDER = "projectflow_workspace";

// SETUP_TOKEN guard.
const SETUP_TOKEN = process.env.SETUP_TOKEN;
if (!SETUP_TOKEN) {
  console.warn(
    "[WARN] SETUP_TOKEN is not set. Initial workspace bootstrap is DISABLED until this " +
    "variable is defined. Set SETUP_TOKEN=<secure-random-value> in your .env file."
  );
}

// CORS allowlist — comma-separated origins in env, falls back to APP_URL.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || APP_URL)
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

if (!IS_PRODUCTION) {
  ["http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000"]
    .forEach((o) => {
      if (!ALLOWED_ORIGINS.includes(o)) ALLOWED_ORIGINS.push(o);
    });
}

// ─── Password hashing ──────
async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

// Compared against when the account does not exist, so both cases take equally long.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), BCRYPT_ROUNDS);

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const isLegacySha256 = /^[a-f0-9]{64}$/i.test(stored);
  if (isLegacySha256) {
    const legacyHash = crypto.createHash("sha256").update(password).digest();
    const storedBuf = Buffer.from(stored, "hex");
    if (legacyHash.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(legacyHash, storedBuf);
  }
  return bcrypt.compare(password, stored);
}

// ─── Session tokens ─────
function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

async function createSessionForUser(userId: string): Promise<string> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await dbStore.createSession(token, userId, expiresAt);
  return token;
}

function isAdminRole(role: Role): boolean {
  return role === Role.SUPER_ADMIN || role === Role.ADMIN;
}

function isManagerRole(role: Role): boolean {
  return role === Role.SUPER_ADMIN || role === Role.ADMIN || role === Role.PROJECT_MANAGER;
}

// CSV field escaping — wraps in quotes and doubles internal quotes; also
// neutralizes leading =,+,-,@ to defeat formula/CSV injection in Excel/Sheets.
function csvField(value: string): string {
  let v = String(value ?? "");
  if (/^[=+\-@]/.test(v)) v = "'" + v;
  return `"${v.replace(/"/g, '""')}"`;
}

type AsyncRouteHandler = (
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
) => Promise<any>;

function asyncHandler(fn: AsyncRouteHandler) {
  return (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/** Each workspace stores its files in a folder of its own. */
const workspaceFolder = () => `${CLOUDINARY_FOLDER}/${currentWorkspace()}`;
/** Files from before workspaces existed are not in a workspace folder. They belong to the main workspace. */
function ownsAsset(url: string): boolean {
  const at = url.indexOf(`/${CLOUDINARY_FOLDER}/`);
  if (at < 0) return false;
  const folder = url.slice(at + CLOUDINARY_FOLDER.length + 2).match(/^(ws_[a-z0-9]+)\//)?.[1];
  return (folder ?? MAIN_WORKSPACE) === currentWorkspace();
}

/** Deletes an uploaded file from Cloudinary, unless something still shows it. Call after the reference is removed. */
async function deleteUnusedAsset(url: string | undefined): Promise<boolean> {
  if (!url || !ownsAsset(url) || await dbStore.isAssetInUse(url)) return false;
  return deleteFromCloudinary(url).catch((e) => { console.error("[CLOUDINARY] delete failed:", e?.message ?? e); return false; });
}

// ─── Garbage Collection ────
// Defined at module scope so it can be invoked both by the local interval
// timer (non-Vercel) and, in the future, by a serverless cron route.
async function runTrashAutoCleanup() {
  const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  console.log(`[GARBAGE COLLECTION] Scanning for items soft-deleted before ${fifteenDaysAgo.toISOString()}`);
  try {
    const trashedProjects: any[] = await acrossWorkspaces(() => dbStore.getTrashedProjects());
    for (const proj of trashedProjects) await inWorkspace(proj.workspaceId, async () => {
      if (proj.deletedAt && new Date(proj.deletedAt) < fifteenDaysAgo) {
        console.log(`[GARBAGE COLLECTION] Permanently purging project ${proj.id}`);
        await dbStore.deleteProjectPermanent(proj.id);
        for (const url of [proj.coverImageUrl, ...(proj.files ?? []).map((f: any) => f.url)]) await deleteUnusedAsset(url);
      }
    });

    const trashedTasks: any[] = await acrossWorkspaces(() => dbStore.getTrashedTasks());
    for (const t of trashedTasks) await inWorkspace(t.workspaceId, async () => {
      if (t.deletedAt && new Date(t.deletedAt) < fifteenDaysAgo) {
        console.log(`[GARBAGE COLLECTION] Permanently purging task ${t.id}`);
        await dbStore.deleteTaskPermanent(t.id);
      }
    });
  } catch (err) {
    console.error("[GARBAGE COLLECTION] Error inside periodic vacuum job:", err);
  }
}

// ─── App builder ──────
async function buildApp() {
  try {
    await waitForDbReady();
  } catch (err) {
    console.error("[DB] Connection failed:", err);
  }

  const app = express();
  // How many proxies in front of the server to believe about the visitor's address. Vercel always is one.
  // Without a proxy this must be 0, or anyone could send a made-up address and avoid the rate limits.
  app.set("trust proxy", process.env.TRUST_PROXY !== undefined ? Number(process.env.TRUST_PROXY) || 0 : process.env.VERCEL ? 1 : 0);
  app.disable("x-powered-by");
  const PORT = Number(process.env.PORT) || 3000;
  app.use(cookieParser());

  app.use((req, res, next) => {
    waitForDbReady().finally(() => {
      if (/^\/api/i.test(req.path) && !dbStore.isAvailable()) {
        res.status(503).json({ error: "The database is not reachable right now. Please try again in a moment." });
        return;
      }
      next();
    });
  });

  // Add Helmet for security headers (X-Content-Type-Options,
  // The content policy is off in development because Vite's live reload needs inline scripts.
  // vercel.json carries the same policy for the pages Vercel serves itself: change both together.
  app.use(helmet({
    contentSecurityPolicy: IS_PRODUCTION ? {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:"], connectSrc: ["'self'", "https://api.cloudinary.com"], frameSrc: ["'self'", "https://res.cloudinary.com"],
        objectSrc: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"], frameAncestors: ["'none'"],
      },
    } : false,
    crossOriginEmbedderPolicy: false,
    frameguard: { action: "deny" },
  }));
  app.use("/api", (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) callback(null, true);
      else callback(null, false);
    },
    credentials: true,
  }));

  // Browsers always say where a change comes from. Refuse the ones that come from another site.
  app.use("/api", (req, res, next) => {
    const origin = req.headers.origin;
    if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !origin || ALLOWED_ORIGINS.includes(origin)) return next();
    res.status(403).json({ error: "This request came from a site that is not allowed." });
  });

  // Separate body-size limits.
  app.use((req, res, next) => {
    // The upload route reads its own large body, after it has checked who is asking.
    if (req.path.toLowerCase().replace(/\/+$/, "") === "/api/cloudinary/upload") next();
    else express.json({ limit: "256kb" })(req, res, next);
  });

  // MongoDB reads keys such as "$ne" as instructions. No real request contains them.
  const refuseOperators = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (hasOperatorKey(req.body) || hasOperatorKey(req.query)) {
      res.status(400).json({ error: "The request contains a field name that is not allowed." });
      return;
    }
    next();
  };
  app.use("/api", refuseOperators);

  // req.ip follows "trust proxy" above. Reading X-Forwarded-For directly would let a caller choose their own address.
  const rateLimitKeyGenerator = (req: express.Request) => ipKeyGenerator(req.ip ?? "unknown");

  // General API rate limiter
  const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 600,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: rateLimitKeyGenerator,
  });

  app.use("/api", apiLimiter);

  // Tight limiter for auth endpoints
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many attempts. Please try again later." },
    keyGenerator: rateLimitKeyGenerator,
  });

  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "AI generation rate limit reached. Please try again later." },
    keyGenerator: rateLimitKeyGenerator,
  });

  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many uploads. Please try again later." },
    keyGenerator: rateLimitKeyGenerator,
  });

  const inviteValidateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many validation attempts. Please try again later." },
    keyGenerator: rateLimitKeyGenerator,
  });

  // ─── Auth middleware ──────
  /** Records a security event. */
  const audit = (req: express.Request, action: string, about: { actorId?: string; targetId?: string; detail?: string; workspaceId?: string; organizationId?: string } = {}) =>
    dbStore.audit({ action, actorId: (req as any).user?.id, ip: req.ip, ...about });

  /** Finds out who is asking. Answers the request itself, and returns null, when nobody valid is. */
  async function readSession(req: express.Request, res: express.Response) {
    const token = req.cookies?.session_token || req.headers.authorization?.split(" ")[1];

    const forgetHint = () => { if (req.cookies?.signed_in) res.clearCookie("signed_in", HINT_COOKIE); };
    if (!token) {
      forgetHint();
      res.status(401).json({ error: "Unauthorized. Missing token." });
      return null;
    }
    const session = await dbStore.getSession(token);
    if (!session || new Date(session.expiresAt) < new Date()) {
      if (session) await dbStore.deleteSession(token);
      forgetHint();
      res.status(401).json({ error: "Session expired or invalid." });
      return null;
    }
    const account = await dbStore.getAccountById(session.userId);
    if (!account) {
      forgetHint();
      res.status(401).json({ error: "User not found." });
      return null;
    }
    const { all, open } = await openMemberships(account.id);
    if (!open.length) {
      res.status(403).json({ error: `Access Denied. Your account is currently ${all[0]?.status ?? "without a workspace"}.` });
      return null;
    }
    (req as any).sessionToken = token;
    return { account, open };
  }

  /** For what belongs to the account and not to one workspace. req.user has no role here. */
  const authenticateAccount = asyncHandler(async (req, res, next) => {
    const session = await readSession(req, res);
    if (!session) return;
    (req as any).user = session.account;
    next();
  });

  /**
   * Opens the workspace named in the X-Workspace-Id header, or the person's first one. From here on req.user has the
   * role they have in that workspace, and the database only answers for that workspace.
   */
  const authenticateUser = asyncHandler(async (req, res, next) => {
    const session = await readSession(req, res);
    if (!session) return;
    const wanted = req.headers["x-workspace-id"];
    const membership = wanted ? session.open.find((m) => m.workspaceId === wanted) : session.open[0];
    if (!membership) {
      res.status(403).json({ error: "You don't have access to this workspace.", code: "WORKSPACE_UNAVAILABLE" });
      return;
    }
    (req as any).user = dbStore.withMembership(session.account, membership);
    (req as any).membership = membership;
    inWorkspace(membership.workspaceId, next);
  });

  /** Loads a task and checks that the caller can open its project. */
  async function openTask(caller: any, id: string) {
    const task = await dbStore.getTaskById(id);
    if (!task) throw new RequestError(404, "Task not found.");
    const project = await dbStore.getProjectById(task.projectId);
    if (!project || !(isMemberOrManager(caller, project) || canEditTask(caller, project, task))) throw new RequestError(403, "You don't have access to this task.");
    return { task, project };
  }

  // Project Settings (Cover, Description, Files, Export CSV, Delete Project)
  const canManageProjectSettings = (caller: any, project: any): boolean => {
    if (isManagerRole(caller.role)) return true;
    if (project.ownerId === caller.id) return true;
    if (caller.role === Role.TEAM_LEAD && Array.isArray(project.members) && project.members.includes(caller.id)) return true;
    return false;
  };

  // Task Management (Create, Edit, Delete, Upload Images, Change Status)
  const canManageTasks = (caller: any, project: any): boolean => {
    if (isManagerRole(caller.role)) return true;
    if (project.ownerId === caller.id) return true;
    if (caller.role === Role.TEAM_LEAD && Array.isArray(project.members) && project.members.includes(caller.id)) return true;
    if (Array.isArray(project.members) && project.members.includes(caller.id)) return true;
    return false;
  };

  const canEditTask = (caller: any, project: any, task: any): boolean => {
    if (isManagerRole(caller.role)) return true;
    if (project.ownerId === caller.id) return true;
    if (Array.isArray(project.members) && project.members.includes(caller.id)) return true;
    if (Array.isArray(task.assignees) && task.assignees.some((a: any) => a.userId === caller.id)) return true;
    return false;
  };

  // Separate read-access check (member OR manager).
  // Used for read-only operations where members should be able to view data.
  const isMemberOrManager = (caller: any, project: any): boolean => {
    if (isManagerRole(caller.role)) return true;
    if (project.ownerId === caller.id) return true;
    if (Array.isArray(project.members) && project.members.includes(caller.id)) return true;
    return false;
  };

  // Loads req.params.id as a project, 404s if missing, 403s if `check` fails.
  // Attaches the loaded project to req.project so handlers don't re-fetch it.
  function requireProject(
    check: (caller: any, project: any) => boolean,
    forbiddenMsg = "You don't have access to this project."
  ) {
    return asyncHandler(async (req, res, next) => {
      const project = await dbStore.getProjectById(req.params.id);
      if (!project) {
        res.status(404).json({ error: "Project not found." });
        return;
      }
      if (!check((req as any).user, project)) {
        res.status(403).json({ error: forbiddenMsg });
        return;
      }
      (req as any).project = project;
      next();
    });
  }

  // --- API ROUTES ---

  workspaceRoutes(app, { signedIn: authenticateAccount, handler: asyncHandler as any, audit });

  /** Loads an invitation that this email address can still use, or explains why not. */
  async function usableInvitation(req: express.Request, link: unknown, email: string) {
    const invite: any = await dbStore.getInvitationByLink(text(link, "Invitation", 200));
    if (!invite || invite.status !== "active") throw new RequestError(400, "Invitation is invalid, expired, or already used up.");
    if (invite.email && invite.email.trim().toLowerCase() !== email.toLowerCase()) throw new RequestError(403, "This invitation was sent to a different email address.");
    // Checked again here, because the person who made the invitation may have lost their access since.
    const creator = await inWorkspace(invite.workspaceId, () => dbStore.getUserById(invite.createdBy));
    if (!creator || creator.status !== UserStatus.APPROVED || invite.role === Role.SUPER_ADMIN || !canGrantRole(creator.role, invite.role)) {
      await audit(req, "invitation.refused", { targetId: invite.createdBy, detail: String(invite.role), workspaceId: invite.workspaceId });
      throw new RequestError(403, "This invitation can no longer be used. Ask an administrator for a new one.");
    }
    return invite;
  }
  const organizationOf = async (workspaceId: string) => (await workspaces.get(workspaceId))!.organizationId;

  // ─── Auth ─────
  const checkNewPassword = (password: unknown) => {
    if (typeof password !== "string" || password.length < 8) throw new RequestError(400, "Password must be at least 8 characters.");
    // bcrypt ignores everything after 72 bytes, so a longer password would be weaker than it looks.
    if (Buffer.byteLength(password) > 72) throw new RequestError(400, "Password must be 72 characters or fewer.");
  };

  app.post("/api/auth/register", authLimiter, asyncHandler(async (req, res) => {
    // Role, team and status are never read from this request. They come from an invitation or an administrator.
    const { password, inviteToken } = req.body;
    if (!req.body.name || !req.body.username || !req.body.email || !password) {
      res.status(400).json({ error: "All fields are required." });
      return;
    }
    const name = text(req.body.name, "Name", 100, true).trim();
    const username = text(req.body.username, "Username", 100).trim();
    const email = text(req.body.email, "Email", 254).trim();
    if (!/^[a-zA-Z0-9._-]{3,20}$/.test(username)) {
      res.status(400).json({ error: "Username must be 3-20 characters: letters, numbers, dots, hyphens, or underscores only — no spaces." });
      return;
    }
    if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email)) {
      res.status(400).json({ error: "Enter a valid email address." });
      return;
    }
    checkNewPassword(password);

    const existing = await dbStore.getAccountByLogin(username) || await dbStore.getAccountByLogin(email);
    if (existing) {
      res.status(400).json({ error: "Username or email already exists." });
      return;
    }

    const invite = inviteToken ? await usableInvitation(req, inviteToken, email) : null;

    const existingUsersCount = await dbStore.countAccounts();
    let bootstrapSuperAdmin = false;
    if (existingUsersCount === 0) {
      const providedToken = typeof req.body.setupToken === "string" ? req.body.setupToken : "";
      const expectedToken = SETUP_TOKEN ?? "";
      const digest = (v: string) => crypto.createHash("sha256").update(v).digest();
      const tokensMatch = expectedToken.length > 0 && crypto.timingSafeEqual(digest(providedToken), digest(expectedToken));

      if (!tokensMatch) {
        await audit(req, "setup.refused");
        res.status(403).json({
          error: "Initial workspace setup requires a valid setup token. Contact your administrator.",
        });
        return;
      }
      bootstrapSuperAdmin = true;
    }

    const passwordHash = await hashPassword(password);
    if (invite && !(await inWorkspace(invite.workspaceId, () => dbStore.useInvitation(invite.id)))) {
      res.status(400).json({ error: "Invitation is invalid, expired, or already used up." });
      return;
    }
    // Without an invitation, a request goes to the main workspace and waits there for approval.
    const workspaceId = invite?.workspaceId ?? MAIN_WORKSPACE;
    const account = await dbStore.createUser({ name, username, email, passwordHash });
    try {
      if (bootstrapSuperAdmin) await dbStore.addToOrganization(MAIN_ORGANIZATION, account.id, "OWNER");
      const organizationId = await organizationOf(workspaceId);
      await inWorkspace(workspaceId, () => dbStore.addMember(account.id, {
        role: bootstrapSuperAdmin ? Role.SUPER_ADMIN : invite?.role ?? Role.JUNIOR,
        status: bootstrapSuperAdmin || invite ? UserStatus.APPROVED : UserStatus.PENDING,
        teamId: invite?.teamId,
        organizationId,
      }));
    } catch (e) {
      await dbStore.deleteUser(account.id);
      throw e;
    }
    const user = await inWorkspace(workspaceId, () => dbStore.getUserById(account.id));
    await audit(req, bootstrapSuperAdmin ? "setup.super_admin_created" : "user.registered", { actorId: user.id, detail: user.role, workspaceId });

    const isAutoApproved = user.status === UserStatus.APPROVED;

    res.status(201).json({
      message: isAutoApproved
        ? "Registration completed successfully! Your account is active and you can sign in."
        : "Registration successful. Please wait for an administrator to approve your account.",
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        email: user.email,
        role: user.role,
        status: user.status,
      },
    });
  }));

  app.post("/api/auth/login", authLimiter, asyncHandler(async (req, res) => {
    const { usernameOrEmail, password } = req.body;
    if (!usernameOrEmail || !password) {
      res.status(400).json({ error: "Username/Email and Password are required." });
      return;
    }

    if (typeof usernameOrEmail !== "string" || typeof password !== "string" || usernameOrEmail.length > 254 || password.length > 1000) {
      res.status(400).json({ error: "Invalid credentials." });
      return;
    }

    // Counted per account as well as per address, so guessing from many addresses is slowed down too.
    const login = usernameOrEmail.trim().toLowerCase();
    const failureKeys: [string, number][] = [[hashToken(`${login}|${req.ip}`), 10], [hashToken(login), 50]];
    for (const [key, max] of failureKeys) {
      if (await dbStore.countLoginFailures(key) >= max) {
        await audit(req, "login.blocked", { detail: hashToken(login).slice(0, 12) });
        res.status(429).json({ error: "Too many failed sign-ins. Please wait 15 minutes, or reset your password." });
        return;
      }
    }

    const user = await dbStore.getAccountByLogin(login);
    const passwordOk = await verifyPassword(password, (user as any)?.passwordHash ?? DUMMY_HASH);

    if (!user || !passwordOk) {
      for (const [key] of failureKeys) await dbStore.addLoginFailure(key, 15 * 60 * 1000);
      await audit(req, "login.failed", { targetId: user?.id });
      res.status(400).json({ error: "Invalid credentials." });
      return;
    }
    const { all, open } = await openMemberships(user.id);
    if (!open.length) {
      res.status(403).json({ error: `Account is ${all[0]?.status ?? "not in any workspace"}.` });
      return;
    }

    if (/^[a-f0-9]{64}$/i.test((user as any).passwordHash)) {
      await dbStore.updateUserPasswordHash?.(user.id, await hashPassword(password));
    }

    for (const [key] of failureKeys) await dbStore.clearLoginFailures(key);
    const token = await createSessionForUser(user.id);
    res.cookie("session_token", token, { ...SESSION_COOKIE, maxAge: SESSION_TTL_MS });
    res.cookie("signed_in", "1", { ...HINT_COOKIE, maxAge: SESSION_TTL_MS });
    await audit(req, "login.succeeded", { actorId: user.id });
    res.json({ message: "Login successful.", user: publicUser(dbStore.withMembership(user, open[0])), workspace: await describeWorkspace(open[0]) });
  }));

  app.post("/api/auth/logout", authenticateAccount, asyncHandler(async (req, res) => {
    await dbStore.deleteSession((req as any).sessionToken);
    res.clearCookie("session_token", SESSION_COOKIE);
    res.clearCookie("signed_in", HINT_COOKIE);
    res.json({ success: true });
  }));

  app.post("/api/auth/logout-all", authenticateAccount, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    await dbStore.deleteSessionsForUser(caller.id);
    await audit(req, "sessions.ended");
    res.clearCookie("session_token", SESSION_COOKIE);
    res.clearCookie("signed_in", HINT_COOKIE);
    res.json({ success: true, message: "Logged out from all devices." });
  }));

  app.get("/api/auth/session", authenticateUser, asyncHandler(async (req, res) => {
    // For people who signed in before this cookie existed.
    if (req.cookies?.session_token && !req.cookies.signed_in) res.cookie("signed_in", "1", { ...HINT_COOKIE, maxAge: SESSION_TTL_MS });
    res.json({ user: publicUser((req as any).user), workspace: await describeWorkspace((req as any).membership) });
  }));

  app.post("/api/auth/forgot-password", authLimiter, asyncHandler(async (req, res) => {
    const { email } = req.body;
    if (!email || typeof email !== "string") return res.status(400).json({ error: "Email is required." });
    if (email.length > 254 || !/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(email.trim())) return res.status(400).json({ error: "Enter a valid email address." });

    // The answer and the time it takes are the same whether or not the account exists.
    const sendLink = async () => {
      const user = await dbStore.getAccountByLogin(email);
      if (!user || user.email.trim().toLowerCase() !== email.trim().toLowerCase()) { console.log("[EMAIL] Password reset: no account has the address that was entered, so nothing was sent."); return; }
      const token = crypto.randomBytes(32).toString("hex");
      const expiry = new Date(Date.now() + RESET_LINK_MINUTES * 60 * 1000).toISOString();
      if (!(await dbStore.setResetToken(user.id, token, expiry))) { console.log("[EMAIL] Password reset: a link was made less than a minute ago, so no other was sent."); return; }
      await audit(req, "password.reset_requested", { targetId: user.id });
      const sent = await sendEmail({ to: user.email.trim(), ...passwordResetEmail({ name: user.name, url: `${APP_URL}/#/reset-password?token=${token}`, minutes: RESET_LINK_MINUTES }) });
      if (sent) console.log("[EMAIL] The mail server accepted a password reset email.");
      else await dbStore.dropResetToken(user.id, token);
    };
    // The answer does not wait for the mail server, because that would show which accounts exist.
    const work = sendLink().catch((e) => console.error("[AUTH] Password reset failed:", e?.message ?? e));
    const pause = new Promise((resolve) => setTimeout(resolve, 1500));
    await (process.env.VERCEL && !keepRunning(work) ? Promise.all([work, pause]) : pause);

    res.json({ success: true, message: "If an account with that email exists, a reset link has been sent." });
  }));

  app.post("/api/auth/reset-password", authLimiter, asyncHandler(async (req, res) => {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ error: "Token and new password are required." });
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return res.status(400).json({ error: "Invalid or expired reset token." });
    checkNewPassword(newPassword);

    const user = await dbStore.consumeResetToken(token, await hashPassword(newPassword));
    if (!user) {
      await audit(req, "password.reset_refused");
      return res.status(400).json({ error: "Invalid or expired reset token." });
    }
    await dbStore.deleteSessionsForUser(user.id); // Invalidate all active sessions
    await dbStore.clearLoginFailures(hashToken(user.username.toLowerCase()));
    await dbStore.clearLoginFailures(hashToken(user.email.toLowerCase()));
    await audit(req, "password.reset", { actorId: user.id });

    res.json({ success: true, message: "Password has been reset successfully. You can now log in with your new password." });
  }));

  // ─── Users ─────
  /** Someone who runs the organization can always let themselves back in, so taking them out of one workspace would not hold. */
  async function assertNotRunningOrganization(req: express.Request, userId: string) {
    const { organizationId } = (req as any).membership;
    const own = await organizationMembers.get(memberId(organizationId, userId));
    if (own && own.role !== "MEMBER") throw new RequestError(409, "This person runs the organization. An owner has to change their organization role to member first, on the Workspaces page.");
  }

  app.get("/api/users", authenticateUser, asyncHandler(async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const manager = isManagerRole((req as any).user.role);
    // Everyone needs names to assign work. Email addresses and undecided sign-ups are for managers only.
    const allUsers = (await dbStore.getUsers()).filter((u) => manager || u.status === UserStatus.APPROVED || u.status === UserStatus.INACTIVE);
    const paginated = allUsers.slice(skip, skip + limit);
    res.json({
      data: paginated.map((u) => (manager ? publicUser(u) : { ...publicUser(u), email: undefined })),
      pagination: { page, limit, total: allUsers.length, totalPages: Math.ceil(allUsers.length / limit) }
    });
  }));

  app.put("/api/users/:id/status", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can approve accounts." });
      return;
    }
    const { status } = req.body;
    if (!status || !Object.values(UserStatus).includes(status)) {
      res.status(400).json({ error: "Invalid user status." });
      return;
    }
    const target = await dbStore.getUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    assertCanManage(caller, target);
    if (status !== UserStatus.APPROVED) await assertNotRunningOrganization(req, target.id);
    const updated = await dbStore.updateUserStatus(target.id, status);
    await audit(req, "user.status_changed", { targetId: target.id, detail: `${target.status} to ${status}` });
    await notify(
      req.params.id,
      "approval",
      `Your account status has been updated to ${status} by ${caller.name}.`
    );

    await sendMail(
      updated,
      `Workspace Profile Update: ${status}`,
      `Account Status Update`,
      `Your ProjectFlow portal account registration status has been updated to "${status}" by workspace moderator ${caller.name}.`,
      [
        { label: "Account Username", value: updated.username },
        { label: "Profile Status", value: updated.status },
        { label: "Assigned Work Role", value: updated.role },
      ],
      "Access Workspace Dashboard"
    );

    res.json({ success: true, user: publicUser(updated) });
  }));

  app.put("/api/users/:id/details", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "You don't have permission to edit this user." });
      return;
    }
    const { role, teamId } = req.body;
    const userElem = await dbStore.getUserById(req.params.id);
    if (!userElem) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    const newRole = role && role !== userElem.role ? role : undefined;
    if (newRole) {
      if (!Object.values(Role).includes(newRole)) throw new RequestError(400, "Invalid user role.");
      assertCanManage(caller, userElem);
      assertCanGrant(caller, newRole);
    }
    if (teamId !== undefined) {
      if (teamId && teamId !== "none" && !(await dbStore.getTeamById(teamId))) throw new RequestError(400, "Team not found.");
    }
    if (newRole) {
      await dbStore.updateUserRole(userElem.id, newRole);
      await audit(req, "user.role_changed", { targetId: userElem.id, detail: `${userElem.role} to ${newRole}` });
    }
    if (teamId !== undefined) await dbStore.updateUserTeam(userElem.id, teamId === "none" ? undefined : (teamId || undefined));

    const updated = await dbStore.getUserById(req.params.id);
    res.json({ success: true, user: publicUser(updated) });
  }));

  app.put("/api/users/:id/role", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isAdminRole(caller.role)) {
      res.status(403).json({ error: "Only administrators can assign roles." });
      return;
    }
    const { role } = req.body;
    if (!role || !Object.values(Role).includes(role)) {
      res.status(400).json({ error: "Invalid user role." });
      return;
    }
    const target = await dbStore.getUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    assertCanManage(caller, target);
    assertCanGrant(caller, role);
    const updated = await dbStore.updateUserRole(target.id, role);
    await audit(req, "user.role_changed", { targetId: target.id, detail: `${target.role} to ${role}` });
    await notify(
      req.params.id,
      "approval",
      `Your core role has been updated to ${role} by Administrator ${caller.name}.`
    );

    await sendMail(
      updated,
      `Workspace Role Update: ${updated.role}`,
      "Account Role Update",
      `Your ProjectFlow portal role has been updated to "${updated.role}" by workspace moderator ${caller.name}.`,
      [
        { label: "Account Username", value: updated.username },
        { label: "Assigned Role", value: updated.role },
      ],
      "Access Workspace Dashboard"
    );

    res.json({ success: true, user: publicUser(updated) });
  }));

  app.delete("/api/users/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isAdminRole(caller.role)) {
      return res.status(403).json({ error: "Only administrators can delete users." });
    }
    if (caller.id === req.params.id) {
      return res.status(400).json({ error: "You cannot delete your own account." });
    }

    const target = await dbStore.getUserById(req.params.id);
    if (!target) return res.status(404).json({ error: "User not found." });
    assertCanManage(caller, target);
    await assertNotRunningOrganization(req, target.id);
    const { accountDeleted } = await dbStore.removeMember(target.id);
    await audit(req, accountDeleted ? "user.deleted" : "member.removed", { targetId: target.id, detail: `${target.name}, ${target.role}` });

    res.json({ success: true });
  }));

  // Security events, newest first.
  app.get("/api/audit-logs", authenticateUser, asyncHandler(async (req, res) => {
    if (!isAdminRole((req as any).user.role)) return res.status(403).json({ error: "Only administrators can read the security log." });
    const { organizationId, userId } = (req as any).membership;
    const own = await organizationMembers.get(memberId(organizationId, userId));
    const events: any[] = await dbStore.getAuditLogs(Math.min(500, Math.max(1, Number(req.query.limit) || 100)), own && own.role !== "MEMBER" ? organizationId : undefined);
    const names = new Map((await dbStore.getAccounts([...new Set(events.flatMap((e) => [e.actorId, e.targetId]).filter(Boolean))])).map((a: any) => [a.id, a.name]));
    res.json({ data: events.map((e) => ({ ...e, actorName: names.get(e.actorId), targetName: names.get(e.targetId) })) });
  }));

  // What people did in this workspace, newest first.
  app.get("/api/workspace/activity", authenticateUser, asyncHandler(async (req, res) => {
    if (!isAdminRole((req as any).user.role)) return res.status(403).json({ error: "Only administrators can read the activity log." });
    const { page, limit, skip } = getPagination(req.query);
    const [{ rows, total }, projects] = await Promise.all([dbStore.getActivityPage(skip, limit), dbStore.getProjects(true)]);
    const names = new Map(projects.map((p: any) => [p.id, p.name]));
    res.json({ data: rows.map((a: any) => ({ ...a, projectName: names.get(a.projectId) })), pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } });
  }));

  // ─── Projects ──────
  async function assertUsersExist(userIds: string[]) {
    const known = new Set((await dbStore.getUsers()).map((u) => u.id));
    if (!userIds.every((id) => known.has(id))) throw new RequestError(400, "One of the people you chose no longer exists.");
  }

  app.get("/api/projects", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const projects = await dbStore.getProjects();
    const visible = isManagerRole(caller.role)
      ? projects
      : projects.filter((p) => isMemberOrManager(caller, p));
    res.json(visible);
  }));

  app.get("/api/projects/:id", authenticateUser, requireProject(isMemberOrManager), asyncHandler(async (req, res) => {
    res.json((req as any).project);
  }));

  app.post("/api/projects", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { name, richTextDescription, priority, stage, startDate, endDate, coverImageUrl, tags, members } = projectFields(req.body);
    if (!name) {
      res.status(400).json({ error: "Project name is required." });
      return;
    }
    if (members) await assertUsersExist(members);
    if ((startDate && !endDate) || (endDate && !startDate)) {
      res.status(400).json({ error: "Provide both a start and end date, or leave both blank." });
      return;
    }

    const project = await dbStore.createProject({
      name,
      richTextDescription: richTextDescription || "",
      priority: priority || "Low",
      stage: stage || "Planning",
      completedAt: stage === "Completed" ? new Date().toISOString() : undefined,
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      coverImageUrl,
      ownerId: caller.id,
      tags: tags || [],
      members: members?.length ? members : [caller.id],
    });

    if (Array.isArray(members) && members.length > 0) {
      await dbStore.addWorkspaceRecentAssignees(members);
    }

    await dbStore.createActivity(project.id, caller.id, caller.name, "project_created", `Created project: "${project.name}"`);

    for (const mId of project.members) {
      if (mId !== caller.id) {
        await notify(mId, "assignment", `You have been added to the project: ${project.name}`, project.id);
        const memberUser = await dbStore.getUserById(mId);
        await sendMail(
          memberUser,
          `Project Invitation: ${project.name}`,
          "You've Been Added To A Project",
          `${caller.name} added you to project "${project.name}".`,
          [
            { label: "Project", value: project.name },
            { label: "Added By", value: caller.name },
          ],
          "Open Project Workspace"
        );
      }
    }

    res.status(201).json(project);
  }));

  app.put("/api/projects/:id", authenticateUser,
    requireProject(canManageProjectSettings, "You don't have permission to edit this project."),
    asyncHandler(async (req, res) => {
      const caller = (req as any).user;
      const project = (req as any).project;

      const patch = projectFields(req.body);
      // People who have since been deleted may still be listed; only newly added ones are checked.
      if (patch.members) await assertUsersExist(patch.members.filter((id) => !project.members.includes(id)));
      const newStage = patch.stage && patch.stage !== project.stage ? patch.stage : undefined;
      if (newStage) patch.completedAt = newStage === "Completed" ? new Date().toISOString() : "";
      const updated = await dbStore.updateProject(project.id, patch);
      if (patch.coverImageUrl !== undefined && patch.coverImageUrl !== project.coverImageUrl) await deleteUnusedAsset(project.coverImageUrl);
      if (updated) {
        if (newStage) await dbStore.createActivity(req.params.id, caller.id, caller.name, "project_stage", project.stage ? `Moved the project from "${project.stage}" to "${newStage}"` : `Set the project stage to "${newStage}"`);
        if (!newStage || Object.keys(patch).some((k) => k !== "stage" && k !== "completedAt")) await dbStore.createActivity(req.params.id, caller.id, caller.name, "project_updated", `Updated project settings / details`);
      }
      res.json(updated);
    }));

  app.delete("/api/projects/:id", authenticateUser,
    requireProject(canManageProjectSettings, "You don't have permission to delete this project."),
    asyncHandler(async (req, res) => {
      const caller = (req as any).user;
      const project = (req as any).project;

      await dbStore.deleteProject(req.params.id);
      await dbStore.createActivity(req.params.id, caller.id, caller.name, "project_trashed", `Moved project "${project.name}" to Trash box`);
      res.json({ success: true, message: "Project and tasks sheets moved to Trash box (will be deleted permanently in 15 days)." });
    }));

  // Mentions autocomplete
  app.get("/api/projects/:id/mentionable", authenticateUser, requireProject(isMemberOrManager), asyncHandler(async (req, res) => {
    const q = (req.query.q || "").toString().toLowerCase();
    const project = (req as any).project;

    const allUsers = (await dbStore.getUsers()).filter(u => u.status === UserStatus.APPROVED);
    const projectUsers = allUsers.filter(u => project.members.includes(u.id));
    const teams = await dbStore.getTeams();

    const filteredUsers = projectUsers.filter(u =>
      u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q)
    );

    const filteredTeams = teams.filter(t => t.name.toLowerCase().includes(q));

    res.json({
      users: filteredUsers.map(u => ({ id: u.id, name: u.name, username: u.username })),
      teams: filteredTeams.map(t => ({ id: t.id, name: t.name, description: t.description })),
    });
  }));

  // CSV Hour Tracking Export
  app.get("/api/projects/:id/hours/export", authenticateUser,
    requireProject(canManageProjectSettings, "You don't have permission to export this project's hours."),
    asyncHandler(async (req, res) => {
      const project = (req as any).project;

      const tasks = await dbStore.getTasks(project.id);
      const users = await dbStore.getUsers();

      let csvContent = "Task Title,Category,Worker,Hours,Manual/Tracked,Logged At,Note\n";

      tasks.forEach(task => {
        task.timeLogs.forEach(log => {
          const worker = users.find(u => u.id === log.userId)?.name || "Unknown";
          const loggedDate = log.createdAt ? log.createdAt.split("T")[0] : "";
          const trackingType = log.startTime ? "Tracked Interval" : "Manual";
          csvContent += [
            csvField(task.title),
            csvField(task.category),
            csvField(worker),
            csvField(String(log.hours)),
            csvField(trackingType),
            csvField(loggedDate),
            csvField(log.note || ""),
          ].join(",") + "\n";
        });
      });

      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", `attachment; filename=project_${project.id}_hours.csv`);
      res.status(200).send(csvContent);
    }));

  // ─── Tasks ───────────────────────────────────────────────────────────────────
  function getPagination(query: any) {
    const page = Math.max(1, parseInt(query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit) || 50));
    return { page, limit, skip: (page - 1) * limit };
  }

  async function ensureAssigneesAreMembers(project: any, assignees: { userId?: string; teamId?: string }[], allUsers: any[]) {
    const idsToAdd = new Set<string>();
    for (const a of assignees) {
      if (a.userId) idsToAdd.add(a.userId);
      if (a.teamId) allUsers.filter(u => u.teamId === a.teamId).forEach(u => idsToAdd.add(u.id));
    }
    const current = new Set(project.members || []);
    let changed = false;
    for (const id of idsToAdd) {
      if (!current.has(id)) { current.add(id); changed = true; }
    }
    if (changed) {
      await dbStore.updateProject(project.id, { members: Array.from(current) } as any);
    }
  }

  app.get("/api/tasks", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { projectId } = req.query;
    if (projectId) {
      const project = await dbStore.getProjectById(String(projectId));
      if (!project) return res.status(404).json({ error: "Project not found." });
      if (!isMemberOrManager(caller, project)) return res.status(403).json({ error: "You don't have access to this project." });
    }

    const tasks = await dbStore.getTasks(projectId ? String(projectId) : undefined);
    const projectIds = [...new Set<string>(tasks.map(t => t.projectId))];
    const projectMap: Record<string, any> = {};
    await Promise.all(projectIds.map(async id => { projectMap[id] = await dbStore.getProjectById(id); }));

    const visibleTasks = tasks.filter((t) => {
      const proj = projectMap[t.projectId];
      return proj && isMemberOrManager(caller, proj);
    });

    const { page, limit, skip } = getPagination(req.query);
    const paginated = visibleTasks.slice(skip, skip + limit);

    res.json({
      data: paginated.map(t => ({ ...t, projectName: projectMap[t.projectId]?.name ?? "Unknown Project" })),
      pagination: { page, limit, total: visibleTasks.length, totalPages: Math.ceil(visibleTasks.length / limit) }
    });
  }));

  app.get("/api/tasks/:id", authenticateUser, asyncHandler(async (req, res) => {
    const { task, project } = await openTask((req as any).user, req.params.id);
    res.json({ ...task, projectName: project.name });
  }));

  app.post("/api/tasks", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { projectId } = req.body;
    const { title, richTextDesc, status, priority, category, dueDate, estimatedHours, assignees, dependencies } = taskFields(req.body);
    if (!projectId || !title || !category || !dueDate) {
      res.status(400).json({ error: "ProjectId, title, category, and due date are required." });
      return;
    }

    const project = await dbStore.getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    if (!canManageTasks(caller, project)) {
      res.status(403).json({ error: "You don't have permission to add tasks to this project." });
      return;
    }

    const cleanAssignees: { userId?: string; teamId?: string }[] = [];
    if (Array.isArray(assignees)) {
      for (const a of assignees) {
        if (a.userId) {
          const u = await dbStore.getUserById(a.userId);
          if (u) cleanAssignees.push({ userId: u.id });
        } else if (a.teamId) {
          const t = await dbStore.getTeamById(a.teamId);
          if (t) cleanAssignees.push({ teamId: t.id });
        }
      }
    }

    const cleanDependencies: { id: string; taskId?: string; userId?: string; teamId?: string; note?: string }[] = [];
    if (Array.isArray(dependencies) && dependencies.length > 0) {
      const projectTasks = await dbStore.getTasks(projectId, true);
      const validTaskIds = new Set(projectTasks.map(t => t.id));
      for (const dep of dependencies) {
        if (!dep || typeof dep !== "object") continue;
        const note = typeof dep.note === "string" ? dep.note.slice(0, 280) : undefined;
        if (dep.taskId && validTaskIds.has(dep.taskId)) {
          cleanDependencies.push({
            id: genRouteId("dep"),
            taskId: dep.taskId,
            note
          });
        } else if (dep.userId) {
          const u = await dbStore.getUserById(dep.userId);
          if (u) cleanDependencies.push({
            id: genRouteId("dep"),
            userId: u.id,
            note
          });
        } else if (dep.teamId) {
          const t = await dbStore.getTeamById(dep.teamId);
          if (t) cleanDependencies.push({
            id: genRouteId("dep"),
            teamId: t.id,
            note
          });
        }
      }
    }

    const allUsers = await dbStore.getUsers();
    await ensureAssigneesAreMembers(project, cleanAssignees, allUsers);

    const createdAt = new Date().toISOString();
    const task = await dbStore.createTask({
      projectId,
      title,
      richTextDesc: richTextDesc || "",
      status: status || "To Do",
      createdAt,
      completedAt: status === "Done" ? createdAt : undefined,
      statusHistory: [{ status: status || "To Do", at: createdAt, userId: caller.id }],
      priority: priority || "Medium",
      category,
      dueDate,
      estimatedHours: Number(estimatedHours) || 0,
      assignees: cleanAssignees,
      dependencies: cleanDependencies,
    } as any);

    if (cleanAssignees.length > 0) {
      const ids = cleanAssignees.map(a => a.userId || a.teamId).filter(Boolean) as string[];
      const existing = (project as any).recentAssignees || [];
      const merged = [...ids, ...existing.filter((id: string) => !ids.includes(id))].slice(0, 25);
      await dbStore.updateProject(projectId, { recentAssignees: merged } as any);
    }

    // In-app notifications are cheap and reliable — keep these awaited so
    // they're guaranteed to exist by the time the response is sent.
    // Emails go out in parallel and are fire-and-forget: a slow/failed
    // provider call must never block or fail task creation.
    const emailJobs: Promise<void>[] = [];

    for (const asn of task.assignees) {
      if (asn.userId) {
        await notify(
          asn.userId,
          "assignment",
          `You have been assigned to task: "${task.title}" in project "${project.name}"`,
          project.id
        );

        const memberUser = allUsers.find(u => u.id === asn.userId);

        if (memberUser) {
          emailJobs.push(
            sendMail(
              memberUser,
              `New Task Assignment: ${task.title}`,
              "You Have Been Assigned a Task",
              `Hello, you have been assigned to the task "${task.title}" under project "${project.name}".`,
              [
                { label: "Task Work", value: task.title },
                { label: "Work Category", value: task.category },
                { label: "Specified Due Date", value: task.dueDate },
                { label: "Target Workspace Duration", value: `${task.estimatedHours} Hours` },
              ],
              "View Assignment Boards"
            )
          );
        }

      } else if (asn.teamId) {
        const teamMembers = allUsers.filter(u => u.teamId === asn.teamId);

        for (const u of teamMembers) {
          await notify(
            u.id,
            "assignment",
            `Your team has been assigned task: "${task.title}" in "${project.name}"`,
            project.id
          );

          emailJobs.push(
            sendMail(
              u,
              `Team Task Assigned: ${task.title}`,
              "Assigned Squad Task Alert",
              `Your professional squad has been assigned task item "${task.title}" under project board "${project.name}".`,
              [
                { label: "Task Header", value: task.title },
                { label: "Squad Allocation", value: "Assigned Squad" },
                { label: "Due Date", value: task.dueDate },
              ],
              "Inspect Board Details"
            )
          );
        }
      }
    }

    await dbStore.createActivity(task.projectId, caller.id, caller.name, "task_created", `Created task: "${task.title}" (Priority: ${task.priority})`);

    // Give emails a bounded window to finish before responding — on Vercel,
    // background work isn't guaranteed to run after the response is sent,
    // but we also don't want task creation to hang waiting on all of them.
    await Promise.race([
      Promise.allSettled(emailJobs),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);

    res.status(201).json(task);
  }));

  app.put("/api/tasks/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const task = await dbStore.getTaskById(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Task not found" });
      return;
    }

    const project = await dbStore.getProjectById(task.projectId);
    if (!project || !canEditTask(caller, project, task)) {
      res.status(403).json({ error: "You don't have permission to edit this task." });
      return;
    }

    const patch: any = taskFields(req.body);
    if (patch.status === "Done") {
      const deps = (task.dependencies ?? []) as any[];
      if (deps.length > 0) {
        const blockers: string[] = [];

        const taskDepIds = deps.filter(d => d.taskId).map(d => d.taskId);
        if (taskDepIds.length > 0) {
          const projectTasks = await dbStore.getTasks(task.projectId);
          const incompleteDeps = projectTasks.filter(t => taskDepIds.includes(t.id) && t.status !== "Done" && !t.deleted);
          blockers.push(...incompleteDeps.map(t => `"${t.title}" is not Done`));
        }

        const personDeps = deps.filter(d => d.userId || d.teamId);
        for (const d of personDeps) {
          const isAssigned = d.userId
            ? task.assignees.some(a => a.userId === d.userId)
            : task.assignees.some(a => a.teamId === d.teamId);
          if (!isAssigned) {
            const label = d.userId
              ? (await dbStore.getUserById(d.userId))?.name || d.userId
              : (await dbStore.getTeamById(d.teamId))?.name || d.teamId;
            blockers.push(`waiting on ${label} to be assigned`);
          }
        }

        if (blockers.length > 0) {
          res.status(400).json({
            error: `Cannot set to Done. Blocked: ${blockers.join(", ")}`,
          });
          return;
        }
      }
    }

    if (Array.isArray(patch.assignees)) {
      const cleanAssignees: { userId?: string; teamId?: string }[] = [];
      for (const a of patch.assignees) {
        if (a.userId) {
          const u = await dbStore.getUserById(a.userId);
          if (u) cleanAssignees.push({ userId: u.id });
        } else if (a.teamId) {
          const t = await dbStore.getTeamById(a.teamId);
          if (t) cleanAssignees.push({ teamId: t.id });
        }
      }
      patch.assignees = cleanAssignees;
    }

    if (Array.isArray(patch.dependencies)) {
      const projectTasks = await dbStore.getTasks(task.projectId, true);
      const validTaskIds = new Set(projectTasks.filter(t => t.id !== task.id).map(t => t.id));
      const cleaned: { id: string; taskId?: string; userId?: string; teamId?: string; note?: string }[] = [];
      for (const dep of patch.dependencies) {
        if (!dep || typeof dep !== "object") continue;
        const note = typeof dep.note === "string" ? dep.note.slice(0, 280) : undefined;
        const id = typeof dep.id === "string" ? dep.id : "dep_" + crypto.randomBytes(6).toString("hex");
        if (dep.taskId && validTaskIds.has(dep.taskId)) {
          cleaned.push({ id, taskId: dep.taskId, note });
        } else if (dep.userId) {
          const u = await dbStore.getUserById(dep.userId);
          if (u) cleaned.push({ id, userId: u.id, note });
        } else if (dep.teamId) {
          const t = await dbStore.getTeamById(dep.teamId);
          if (t) cleaned.push({ id, teamId: t.id, note });
        }
      }
      patch.dependencies = cleaned;
    }

    // NEW: track recently-used assignees on update too, same as on create.
    if (Array.isArray(patch.assignees) && patch.assignees.length > 0) {
      const ids = patch.assignees.map((a: any) => a.userId || a.teamId).filter(Boolean) as string[];
      if (ids.length > 0 && project) {
        const existing = (project as any).recentAssignees || [];
        const merged = [...ids, ...existing.filter((id: string) => !ids.includes(id))].slice(0, 25);
        const [, allUsersForMembership] = await Promise.all([
          dbStore.updateProject(task.projectId, { recentAssignees: merged } as any),
          dbStore.getUsers(),
        ]);
        await ensureAssigneesAreMembers(project, patch.assignees, allUsersForMembership);
      }
    }

    const originalStatus = task.status;
    const move = patch.status && patch.status !== originalStatus ? { from: originalStatus, change: { status: patch.status, at: new Date().toISOString(), userId: caller.id } } : undefined;
    const updated = await dbStore.updateTask(req.params.id, patch, move);
    if (!updated) throw new RequestError(409, "Someone else just changed this task. Reload it and try again.");

    // People and teams added to an existing task hear about it, as they do when a task is created.
    if (updated && Array.isArray(patch.assignees)) {
      const added = updated.assignees.filter((n) => !task.assignees.some((o) => (n.userId ? o.userId === n.userId : o.teamId === n.teamId)));
      const teamIds = added.map((n) => n.teamId).filter(Boolean);
      const people = teamIds.length ? (await dbStore.getUsers()).filter((u) => u.teamId && teamIds.includes(u.teamId)) : [];
      const ids = new Set([...added.map((n) => n.userId), ...people.map((u) => u.id)].filter((id): id is string => !!id && id !== caller.id));
      await Promise.all([...ids].map((id) => notify(id, "assignment", `You have been assigned to task: "${updated.title}" in project "${project.name}"`, project.id)));
    }

    if (updated) {
      if (originalStatus !== updated.status) {
        await dbStore.createActivity(
          updated.projectId,
          caller.id,
          caller.name,
          "task_moved",
          `Moved task "${updated.title}" from "${originalStatus}" to "${updated.status}"`
        );

        const allUsersForNotify = await dbStore.getUsers();

        const notifyJobs = updated.assignees.flatMap((asn) => {
          if (asn.userId && asn.userId !== caller.id) {
            return [
              notify(
                asn.userId,
                "status_change",
                `Task "${updated.title}" moved from "${originalStatus}" to "${updated.status}"`,
                updated.projectId
              ),
            ];
          }

          if (asn.teamId) {
            return allUsersForNotify
              .filter((u) => u.teamId === asn.teamId && u.id !== caller.id)
              .map((tu) =>
                notify(
                  tu.id,
                  "status_change",
                  `Task "${updated.title}" (your team) moved from "${originalStatus}" to "${updated.status}"`,
                  updated.projectId
                )
              );
          }

          return [];
        });

        await Promise.all(notifyJobs);

      } else {
        await dbStore.createActivity(
          updated.projectId,
          caller.id,
          caller.name,
          "task_updated",
          `Updated task "${updated.title}"`
        );
      }
    }

    if (updated && originalStatus !== "Done" && updated.status === "Done") {
      const owner = project ? await dbStore.getUserById(project.ownerId) : null;

      if (owner) {
        await notify(
          owner.id,
          "status_change",
          `Task "${updated.title}" has been completed/marked as Done!`,
          project?.id
        );

        await sendMail(
          owner,
          `Task Finished Checklist: ${updated.title}`,
          "Task Completed Successfully",
          `Good news! Your project task listed under "${updated.title}" in project board "${project?.name}" has been completed/marked as Done.`,
          [
            { label: "Completed Task name", value: updated.title },
            { label: "Source Project Board", value: project?.name || "Unknown project" },
            { label: "Delivery Date", value: new Date().toLocaleDateString() },
          ],
          "Access Workspace Board"
        );
      }

      for (const asn of updated.assignees) {
        if (asn.userId && asn.userId !== (owner ? owner.id : "")) {
          const assignee = await dbStore.getUserById(asn.userId);
          await sendMail(
            assignee,
            `Completed Task Broadcast: ${updated.title}`,
            "Assigned Task Accomplished",
            `Your assigned task item "${updated.title}" has been successfully archived as Completed.`,
            [
              { label: "Closed task name", value: updated.title },
              { label: "Parent Board", value: project?.name || "Unknown project" },
            ],
            "Revisit Project Dashboard"
          );
        }
      }
    }

    res.json(updated);
  }));

  app.delete("/api/tasks/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const task = await dbStore.getTaskById(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return;
    }

    const project = await dbStore.getProjectById(task.projectId);
    if (!project || !canManageTasks(caller, project)) {
      res.status(403).json({ error: "You don't have permission to delete this task." });
      return;
    }

    await dbStore.deleteTask(req.params.id);
    await dbStore.createActivity(task.projectId, caller.id, caller.name, "task_trashed", `Moved task "${task.title}" to Trash box`);
    res.json({ success: true, message: "Task moved to Trash box (will be deleted permanently in 15 days)." });
  }));

  app.post("/api/tasks/:id/log-hours", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { hours, note, startTime, endTime } = req.body;
    if (!(Number(hours) > 0) || Number(hours) > 1000) {
      res.status(400).json({ error: "Valid hours log is required." });
      return;
    }

    const { task, project } = await openTask(caller, req.params.id);
    if (!canEditTask(caller, project, task)) throw new RequestError(403, "You don't have permission to log time on this task.");

    const log = await dbStore.addTaskLog(task.id, {
      userId: caller.id,
      hours: Number(hours),
      note: text(note, "Note", 2000),
      startTime: text(startTime, "Start time", 40) || undefined,
      endTime: text(endTime, "End time", 40) || undefined,
    });

    res.status(201).json({ success: true, log });
  }));

  // ─── Comments ─────
  app.get("/api/comments", authenticateUser, asyncHandler(async (req, res) => {
    const { taskId } = req.query;
    if (!taskId) {
      res.status(400).json({ error: "TaskId is required." });
      return;
    }
    const { task } = await openTask((req as any).user, String(taskId));
    const comments = await dbStore.getComments(task.id);
    res.json(comments);
  }));

  app.post("/api/comments", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { taskId } = req.body;
    const content = text(req.body.content, "Comment", 20_000);
    const safeImages = req.body.images ? imageUrls(req.body.images) : [];
    if (!taskId || (!content.trim() && safeImages.length === 0)) {
      res.status(400).json({ error: "TaskId and either comment text or at least one image are required." });
      return;
    }
    const { task: taskObj } = await openTask(caller, taskId);
    const comment = await dbStore.createComment(taskObj.id, caller.id, content || "[Image attachment]", safeImages);

    if (taskObj) {
      const strippedContent = (content || "").replace(/<[^>]*>/g, "").substring(0, 60) || "[Image attachment]";
      await dbStore.createActivity(taskObj.projectId, caller.id, caller.name, "comment_added", `Commented on task "${taskObj.title}": "${strippedContent}..."`);

      // ─── @mention notifications ─────────
      const mentionHandles = [...new Set(
        (content.match(/@([a-zA-Z0-9_.-]+)/g) || []).map((m: string) => m.slice(1).toLowerCase())
      )];

      if (mentionHandles.length > 0) {
        const project = await dbStore.getProjectById(taskObj.projectId);
        const allUsers = await dbStore.getUsers();
        const projectMemberIds = new Set(project?.members ?? []);

        const mentionedUsers = allUsers.filter(
          (u) =>
            mentionHandles.includes(u.username.toLowerCase()) &&
            u.id !== caller.id &&
            projectMemberIds.has(u.id)
        );

        for (const mUser of mentionedUsers) {
          await notify(
            mUser.id,
            "mention",
            `${caller.name} mentioned you in a comment on task "${taskObj.title}"`,
            taskObj.projectId
          );

          await sendMail(
            mUser,
            `You were mentioned in "${taskObj.title}"`,
            "New Mention",
            `${caller.name} mentioned you in a comment: "${strippedContent}..."`,
            [
              { label: "Task", value: taskObj.title },
              { label: "Mentioned By", value: caller.name },
            ],
            "View Task"
          );
        }
      }
    }

    res.status(201).json(comment);
  }));

  app.put("/api/comments/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { images, resolved } = req.body;
    const content = req.body.content === undefined ? undefined : text(req.body.content, "Comment", 20_000);

    const existing = await dbStore.getCommentById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Comment not found." });
      return;
    }
    await openTask(caller, existing.taskId);

    const isResolvedOnlyUpdate = content === undefined && images === undefined && typeof resolved === "boolean";
    if (isResolvedOnlyUpdate) {
      const updated = await dbStore.updateComment(req.params.id, existing.content, undefined, resolved);
      res.json(updated);
      return;
    }

    const safeImages = Array.isArray(images) ? imageUrls(images) : undefined;
    if ((!content || !content.trim()) && (!safeImages || safeImages.length === 0)) {
      res.status(400).json({ error: "Comment text or at least one image is required." });
      return;
    }
    if (existing.userId !== caller.id && !isAdminRole(caller.role)) {
      res.status(403).json({ error: "You can only edit your own comments." });
      return;
    }

    const updated = await dbStore.updateComment(req.params.id, content || "[Image attachment]", safeImages, typeof resolved === "boolean" ? resolved : undefined);
    res.json(updated);
  }));

  app.delete("/api/comments/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const existing = await dbStore.getCommentById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Comment not found." });
    if (!isAdminRole(caller.role)) await openTask(caller, existing.taskId);
    if (existing.userId !== caller.id && !isAdminRole(caller.role)) {
      return res.status(403).json({ error: "You can only delete your own comments." });
    }
    await dbStore.deleteComment(req.params.id);
    res.json({ success: true });
  }));

  // ─── Teams ─────
  app.get("/api/teams", authenticateUser, asyncHandler(async (req, res) => {
    const teamsList = await dbStore.getTeams();
    const allUsers = await dbStore.getUsers();
    const resolvedTeams = teamsList.map(t => ({
      ...t,
      membersCount: allUsers.filter(u => u.teamId === t.id).length,
    }));
    res.json(resolvedTeams);
  }));

  app.post("/api/teams", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can create teams." });
      return;
    }
    const { name, description, leadId } = req.body;
    if (!name || !leadId) {
      res.status(400).json({ error: "Team name and team lead assignment are required." });
      return;
    }

    const lead = await dbStore.getUserById(leadId);
    if (!lead) throw new RequestError(400, "The team lead no longer exists.");
    const team = await dbStore.createTeam(text(name, "Team name", 100, true), text(description, "Description", 2000), lead.id);
    await audit(req, "team.created", { targetId: team.id, detail: team.name });
    res.status(201).json(team);
  }));

  app.put("/api/teams/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Access Denied. Only workspace administrators or project managers can edit teams." });
      return;
    }

    const team = await dbStore.getTeamById(req.params.id);
    if (!team) {
      res.status(404).json({ error: "Team not found." });
      return;
    }

    const { name, description, leadId } = req.body;
    if (leadId && !(await dbStore.getUserById(leadId))) throw new RequestError(400, "The team lead no longer exists.");
    const updated = await dbStore.updateTeam(req.params.id, {
      ...(name ? { name: text(name, "Team name", 100, true) } : {}),
      ...(description !== undefined ? { description: text(description, "Description", 2000) } : {}),
      ...(leadId ? { leadId } : {}),
    });
    await audit(req, "team.updated", { targetId: team.id, detail: updated.name });

    res.json(updated);
  }));

  app.delete("/api/teams/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Access Denied. Only workspace administrators or project managers can disband teams." });
      return;
    }
    const team = await dbStore.getTeamById(req.params.id);
    if (!team) throw new RequestError(404, "Team not found.");
    await dbStore.deleteTeam(team.id);
    await audit(req, "team.deleted", { targetId: team.id, detail: team.name });
    res.json({ success: true });
  }));

  // ─── Invitations ──────
  app.get("/api/invitations", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can view invitations." });
      return;
    }
    // An invitation's id is its secret link. Show only those the caller could have made themselves.
    const invitations = (await dbStore.getInvitations()).filter((i: any) => canGrantRole(caller.role, i.role));
    res.json(invitations);
  }));

  app.post("/api/invitations", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can create invitations." });
      return;
    }
    const { role, usedLimit } = req.body;
    if (!role || !Object.values(Role).includes(role)) {
      res.status(400).json({ error: "A valid role is required." });
      return;
    }
    if (role === Role.SUPER_ADMIN) throw new RequestError(403, "Super admins can't be invited. Invite the person, then change their role.");
    assertCanGrant(caller, role);
    const email = text(req.body.email, "Email", 254).trim();
    const plan = text(req.body.plan, "Plan", 40);
    const team = req.body.teamId ? await dbStore.getTeamById(req.body.teamId) : null;
    if (req.body.teamId && !team) throw new RequestError(400, "Team not found.");

    const safeUsedLimit =
      typeof usedLimit === "number" && Number.isFinite(usedLimit) && usedLimit >= 0
        ? Math.floor(usedLimit)
        : 1;

    const id = genRouteId("inv", 9);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const invitation = await dbStore.createInvitation({
      id,
      createdBy: caller.id,
      creatorName: caller.name,
      email: email || undefined,
      role,
      teamId: team?.id,
      teamName: team?.name,
      usedLimit: safeUsedLimit,
      plan: plan || "Free",
      expiresAt,
    } as any);
    await audit(req, "invitation.created", { detail: role });

    res.status(201).json(invitation);
  }));

  app.get("/api/invitations/validate/:token", inviteValidateLimiter, asyncHandler(async (req, res) => {
    const invite = await dbStore.getInvitationByLink(req.params.token);
    if (!invite) {
      res.status(404).json({ valid: false, error: "Invitation not found." });
      return;
    }
    if (invite.status !== "active") {
      res.status(400).json({ valid: false, error: "Invitation is no longer valid.", reason: invite.status });
      return;
    }
    res.json({
      valid: true,
      invite: {
        role: invite.role,
        teamId: invite.teamId,
        teamName: invite.teamName,
        email: invite.email,
        workspaceName: (await workspaces.get(invite.workspaceId))?.name,
      },
    });
  }));

  /** Joins another workspace with an account that exists already. */
  app.post("/api/invitations/:id/accept", inviteValidateLimiter, authenticateAccount, asyncHandler(async (req, res) => {
    const account = (req as any).user;
    const invite = await usableInvitation(req, req.params.id, account.email);
    const { workspaceId } = invite;
    // Checked before the invitation is used up. An old link must not undo a deactivation either.
    const existing = await memberships.get(memberId(workspaceId, account.id));
    if (existing) throw new RequestError(409, existing.status === UserStatus.APPROVED ? "You are in this workspace already." : "An administrator of this workspace has to approve you.");
    if (!(await inWorkspace(workspaceId, () => dbStore.useInvitation(invite.id)))) throw new RequestError(400, "Invitation is invalid, expired, or already used up.");
    const organizationId = await organizationOf(workspaceId);
    await inWorkspace(workspaceId, () => dbStore.addMember(account.id, { role: invite.role, status: UserStatus.APPROVED, teamId: invite.teamId, organizationId }));
    await audit(req, "member.joined", { workspaceId, targetId: account.id, detail: invite.role });
    res.json({ success: true, workspaceId });
  }));

  app.post("/api/invitations/:id/revoke", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can revoke invitations." });
      return;
    }
    const invite = await dbStore.getInvitationById(req.params.id);
    if (!invite || !canGrantRole(caller.role, invite.role) || !(await dbStore.revokeInvitation(invite.id))) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }
    await audit(req, "invitation.revoked", { detail: invite.role });
    res.json({ success: true });
  }));

  // ─── Workspace-level recent assignees (used by New Project member picker) ────
  app.get("/api/workspace/recent-assignees", authenticateUser, asyncHandler(async (req, res) => {
    const list = await dbStore.getWorkspaceRecentAssignees();
    res.json({ recentAssignees: list });
  }));

  // ─── Notifications ────
  app.get("/api/notifications", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { page, limit, skip } = getPagination(req.query);
    const allNotifs = await dbStore.getNotifications(caller.id);
    const paginated = allNotifs.slice(skip, skip + limit);
    res.json({
      data: paginated,
      pagination: { page, limit, total: allNotifs.length, totalPages: Math.ceil(allNotifs.length / limit) }
    });
  }));

  app.post("/api/notifications/read-all", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    await dbStore.markAllNotificationsAsRead(caller.id);
    res.json({ success: true });
  }));

  app.put("/api/notifications/:id/read", authenticateUser, asyncHandler(async (req, res) => {
    const updated = await dbStore.markNotificationAsRead(req.params.id, (req as any).user.id);
    if (!updated) return res.status(404).json({ error: "Notification not found." });
    res.json({ success: true });
  }));

  // ─── Cloudinary File Upload ─────
  app.post("/api/cloudinary/upload", authenticateUser, uploadLimiter, express.json({ limit: "22mb" }), refuseOperators, asyncHandler(async (req, res) => {
    const { base64Data, filename, kind } = req.body;
    if (!base64Data || !filename || typeof base64Data !== "string" || typeof filename !== "string") {
      res.status(400).json({ error: "base64Data and filename parameters are mandatory." });
      return;
    }

    const validation = validateUpload(base64Data, filename, kind);
    if (validation.ok === false) {
      res.status(400).json({ error: validation.error });
      return;
    }

    if (!isCloudinaryConfigured) {
      res.status(503).json({ error: "File storage is not set up on this server." });
      return;
    }
    try {
      const result = await uploadToCloudinary(base64Data, filename, workspaceFolder());
      res.status(201).json({ url: result.url });
    } catch (err: any) {
      res.status(502).json({ error: "The file could not be stored. Please try again." });
    }
  }));

  app.post("/api/cloudinary/sign", authenticateUser, uploadLimiter, asyncHandler(async (req, res) => {
    const sig = generateUploadSignature(workspaceFolder());
    if (!sig) {
      res.status(503).json({ error: "Cloudinary is not configured on this server." });
      return;
    }
    res.json({ ...sig, folder: workspaceFolder() });
  }));

  app.post("/api/cloudinary/delete", authenticateUser, asyncHandler(async (req, res) => {
    if (!isManagerRole((req as any).user.role)) throw new RequestError(403, "Only Admins or Project Managers can delete stored files.");
    const url = webUrl(req.body.url, "File link");
    if (!ownsAsset(url)) {
      res.status(400).json({ error: "URL is not a managed ProjectFlow asset." });
      return;
    }
    if (await dbStore.isAssetInUse(url)) throw new RequestError(409, "This file is still used in a project, task or comment.");
    res.status(200).json({ success: await deleteUnusedAsset(url) });
  }));

  // ─── File Attachments ─────
  app.post("/api/files/confirm", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { projectId } = req.body;
    if (!projectId || !req.body.name || !req.body.url) {
      res.status(400).json({ error: "Project, file name, and file link are required." });
      return;
    }
    const name = text(req.body.name, "File name", 300, true);
    const url = webUrl(req.body.url, "File link");
    const category = text(req.body.category, "Category", 60);

    const project = await dbStore.getProjectById(projectId);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    if (!canManageProjectSettings(caller, project)) {
      res.status(403).json({ error: "You don't have permission to attach files to this project." });
      return;
    }

    const fileItem = {
      id: genRouteId("file"),
      name,
      url,
      category: category || "Specification",
      uploadedAt: new Date().toISOString(),
    };

    project.files.push(fileItem);
    await dbStore.updateProject(projectId, { files: project.files });

    await dbStore.createActivity(projectId, caller.id, caller.name, "file_uploaded", `Uploaded & registered document "${name}" under "${category || "Specification"}"`);

    res.status(201).json(fileItem);
  }));

  // ─── Activities ────
  app.get("/api/projects/:id/activities", authenticateUser, requireProject(isMemberOrManager), asyncHandler(async (req, res) => {
    try {
      const activities = await dbStore.getActivities(req.params.id);
      res.json(activities);
    } catch (err: any) {
      console.error("[ACTIVITIES]", err?.message ?? err);
      res.status(500).json({ error: "Failed to fetch activities." });
    }
  }));

  app.delete("/api/files/:fileId", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { projectId } = req.query;
    if (!projectId) {
      res.status(400).json({ error: "projectId query parameter is required." });
      return;
    }

    const project = await dbStore.getProjectById(String(projectId));
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }

    if (!canManageProjectSettings(caller, project)) {
      res.status(403).json({ error: "You don't have permission to remove files from this project." });
      return;
    }

    const fileItem = (project.files ?? []).find((f) => f.id === req.params.fileId);
    if (!fileItem) {
      res.status(404).json({ error: "File not found on this project." });
      return;
    }

    const remainingFiles = project.files.filter((f) => f.id !== req.params.fileId);
    await dbStore.updateProject(String(projectId), { files: remainingFiles });
    await deleteUnusedAsset(fileItem.url);

    await dbStore.createActivity(
      String(projectId),
      caller.id,
      caller.name,
      "file_uploaded",
      `Removed document "${fileItem.name}"`
    );

    res.json({ success: true, message: "File removed." });
  }));

  // ─── Trash ────
  /** Loads a trashed item the caller may restore or delete. */
  async function openTrashed(caller: any, type: string, id: string) {
    if (type === "project") {
      const project = await dbStore.getProjectById(id);
      if (!project?.deleted) throw new RequestError(404, "Project not found in trash.");
      if (!canManageProjectSettings(caller, project)) throw new RequestError(403, "You don't have permission to change this project.");
      return { project, task: null };
    }
    if (type === "task") {
      const task = await dbStore.getTaskById(id);
      if (!task?.deleted) throw new RequestError(404, "Task not found in trash.");
      const project = await dbStore.getProjectById(task.projectId);
      if (project ? !canManageTasks(caller, project) : !isManagerRole(caller.role)) throw new RequestError(403, "You don't have permission to change this task.");
      return { project, task };
    }
    throw new RequestError(400, "Invalid entity type. Must be project or task.");
  }

  app.get("/api/trash", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const [trashedProjects, trashedTasks, liveProjects] = await Promise.all([dbStore.getTrashedProjects(), dbStore.getTrashedTasks(), dbStore.getProjects()]);
    const byId = new Map<string, any>([...liveProjects, ...trashedProjects].map((p: any) => [p.id, p]));
    res.json({
      projects: trashedProjects.filter((p) => isMemberOrManager(caller, p)),
      tasks: trashedTasks.filter((t) => (byId.has(t.projectId) ? isMemberOrManager(caller, byId.get(t.projectId)) : isManagerRole(caller.role))),
    });
  }));

  app.post("/api/trash/restore/:type/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { project, task } = await openTrashed(caller, req.params.type, req.params.id);
    if (task) {
      await dbStore.restoreTask(task.id);
      await dbStore.createActivity(task.projectId, caller.id, caller.name, "task_restored", `Restored task "${task.title}" from Trash box`);
      res.json({ success: true, message: "Task card restored successfully." });
    } else {
      await dbStore.restoreProject(project.id);
      await dbStore.createActivity(project.id, caller.id, caller.name, "project_restored", `Restored project "${project.name}" from Trash box`);
      res.json({ success: true, message: "Project and assigned task cards restored successfully." });
    }
  }));

  app.delete("/api/trash/delete/:type/:id", authenticateUser, asyncHandler(async (req, res) => {
    const caller = (req as any).user;
    const { project, task } = await openTrashed(caller, req.params.type, req.params.id);
    if (task) {
      await dbStore.deleteTaskPermanent(task.id);
      await audit(req, "task.deleted_forever", { targetId: task.id, detail: task.title });
      res.json({ success: true, message: "Task card and logged comments deleted permanently." });
    } else {
      await dbStore.deleteProjectPermanent(project.id);
      for (const url of [project.coverImageUrl, ...(project.files ?? []).map((f: any) => f.url)]) await deleteUnusedAsset(url);
      await audit(req, "project.deleted_forever", { targetId: project.id, detail: project.name });
      res.json({ success: true, message: "Project and linked Cloudinary documents permanently deleted." });
    }
  }));

  // ─── AI Proxy ────
  app.post("/api/ai/generate", authenticateUser, aiLimiter, asyncHandler(async (req, res) => {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== "string") {
      res.status(400).json({ error: "A prompt string is required." });
      return;
    }
    if (prompt.length > 4000) {
      res.status(400).json({ error: "Prompt must be 4000 characters or fewer." });
      return;
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: "AI generation is not configured on this server." });
      return;
    }
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent`,
        {
          method: "POST",
          // Sent as a header, because web addresses end up in logs.
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
          signal: controller.signal,
        }
      );
      clearTimeout(timeoutId);
      if (!r.ok) {
        res.status(502).json({ error: `AI provider error: ${r.status}` });
        return;
      }
      const data = await r.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const sanitizedText = text
        .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
        .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
        .replace(/on\w+\s*=\s*["'][^"']*["']/gi, "")
        .replace(/on\w+\s*=\s*[^\s>]*/gi, "");
      res.json({ text: sanitizedText });
    } catch (err: any) {
      clearTimeout(timeoutId);
      if (err.name === "AbortError") {
        return res.status(504).json({ error: "AI generation timed out." });
      }
      res.status(500).json({ error: "AI generation failed." });
    }
  }));

  // ─── Static / Vite ───────────────────────────────────────────────────────────
  if (!IS_PRODUCTION && !process.env.VERCEL) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else if (!process.env.VERCEL) {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // ─── Centralized error handler ────────────────────────────────────────────────
  app.use(
    (
      err: any,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      if (err instanceof RequestError) return res.status(err.status).json({ error: err.message });
      if (err?.type === "entity.too.large") return res.status(413).json({ error: "The request is too large." });
      if (err?.type?.startsWith("entity.") || err?.type === "encoding.unsupported" || err instanceof URIError) return res.status(400).json({ error: "The request could not be read." });
      console.error("[UNHANDLED ROUTE ERROR]", err);

      res.status(500).json({
        error:
          IS_PRODUCTION
            ? "Internal Server Error"
            : err?.message ?? String(err),
      });
    }
  );

  return { app, PORT };
}

// ─── Exported accessor for serverless entrypoints (e.g. api/index.ts) ────────
let cachedAppPromise: Promise<express.Express> | null = null;

export async function getApp(): Promise<express.Express> {
  if (!cachedAppPromise) {
    cachedAppPromise = buildApp().then(({ app }) => app);
    reportMailSetup().catch(() => console.error("[EMAIL] The settings could not be checked."));
  }
  return cachedAppPromise;
}

// ─── Local / traditional-server entrypoint ────────────────────────────────────
if (!process.env.VERCEL) {
  buildApp()
    .then(({ app, PORT }) => {
      app.listen(PORT, "0.0.0.0", () => {
        console.log(`ProjectFlow full-stack server running on http://localhost:${PORT}`);
        reportMailSetup().catch(() => console.error("[EMAIL] The settings could not be checked."));

        setTimeout(() => {
          runTrashAutoCleanup().catch(e => console.error("Initial cleanup pass failed:", e));
        }, 10000);

        setInterval(() => {
          runTrashAutoCleanup().catch(e => console.error("Periodic cleanup pass failed:", e));
        }, 30 * 60 * 1000);
      });
    })
    .catch(err => {
      console.error("Failed to start server:", err);
      process.exit(1);
    });
}