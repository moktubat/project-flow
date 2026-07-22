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
import { dbStore, waitForDbReady } from "./server/db.js";
import { Role, UserStatus } from "./src/types/index.js";
import {
  uploadToCloudinary,
  deleteFromCloudinary,
  deliverFormattedNotification,
  validateUpload,
  generateUploadSignature,
} from "./server/integrations.js";
import cookieParser from "cookie-parser";

// ─── Startup environment guard ────────

const REQUIRED_ENV_VARS = ["APP_URL", "SETUP_TOKEN"] as const;
for (const key of REQUIRED_ENV_VARS) {
  if (!process.env[key]) {
    const msg = `[FATAL] Missing required environment variable: ${key}. Exiting.`;
    console.error(msg);
    throw new Error(msg);
  }
}

const BCRYPT_ROUNDS = 12;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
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
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || process.env.APP_URL || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim().replace(/\/+$/, ""))
  .filter(Boolean);

if (process.env.NODE_ENV !== "production") {
  ["http://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000"]
    .forEach((o) => { if (!ALLOWED_ORIGINS.includes(o)) ALLOWED_ORIGINS.push(o); });
}

// ─── Password hashing ──────
async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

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

// ─── Garbage Collection ────
// Defined at module scope so it can be invoked both by the local interval
// timer (non-Vercel) and, in the future, by a serverless cron route.
async function runTrashAutoCleanup() {
  const fifteenDaysAgo = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000);
  console.log(`[GARBAGE COLLECTION] Scanning for items soft-deleted before ${fifteenDaysAgo.toISOString()}`);
  try {
    const trashedProjects = await dbStore.getTrashedProjects();
    for (const proj of trashedProjects) {
      if (proj.deletedAt && new Date(proj.deletedAt) < fifteenDaysAgo) {
        console.log(`[GARBAGE COLLECTION] Permanently purging project "${proj.name}" (ID: ${proj.id})`);
        if (proj.coverImageUrl?.includes(`/${CLOUDINARY_FOLDER}/`)) {
          await deleteFromCloudinary(proj.coverImageUrl).catch(e => console.error("[GC] Cloudinary cover delete failed:", e));
        }
        if (proj.files && proj.files.length > 0) {
          for (const f of proj.files) {
            if (f.url?.includes(`/${CLOUDINARY_FOLDER}/`)) {
              await deleteFromCloudinary(f.url).catch(e => console.error("[GC] Cloudinary file delete failed:", e));
            }
          }
        }
        await dbStore.deleteProjectPermanent(proj.id);
      }
    }

    const trashedTasks = await dbStore.getTrashedTasks();
    for (const t of trashedTasks) {
      if (t.deletedAt && new Date(t.deletedAt) < fifteenDaysAgo) {
        console.log(`[GARBAGE COLLECTION] Permanently purging task "${t.title}" (ID: ${t.id})`);
        await dbStore.deleteTaskPermanent(t.id);
      }
    }
  } catch (err) {
    console.error("[GARBAGE COLLECTION] Error inside periodic vacuum job:", err);
  }
}

// ─── App builder ──────
async function buildApp() {
  try {
    await waitForDbReady();
  } catch (err) {
    console.error("[DB] Connection failed, proceeding with JSON fallback:", err);
  }

  const app = express();
  app.set("trust proxy", 1);
  const PORT = Number(process.env.PORT) || 3000;
  app.use(cookieParser());

  app.use((req, res, next) => {
    waitForDbReady().finally(next);
  });

  // Add Helmet for security headers (X-Content-Type-Options,
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || ALLOWED_ORIGINS.includes(origin)) callback(null, true);
      else callback(new Error("Not allowed by CORS"));
    },
    credentials: true,
  }));

  // Separate body-size limits.
  app.use((req, res, next) => {
    if (req.path === "/api/cloudinary/upload") {
      express.json({ limit: "22mb" })(req, res, next);
    } else {
      express.json({ limit: "256kb" })(req, res, next);
    }
  });

  // Vercel's proxy sends both X-Forwarded-For and a standardized Forwarded
  // header; express-rate-limit refuses to guess between them. Resolve the
  // client IP ourselves so the limiter never throws mid-request.
  const resolveClientIp = (req: express.Request): string => {
    const xff = req.headers["x-forwarded-for"];
    if (typeof xff === "string" && xff.length > 0) {
      return xff.split(",")[0].trim();
    }
    return req.ip ?? req.socket.remoteAddress ?? "unknown";
  };

  const rateLimitKeyGenerator = (req: express.Request) => {
    return ipKeyGenerator(resolveClientIp(req));
  };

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

  const inviteValidateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many validation attempts. Please try again later." },
    keyGenerator: rateLimitKeyGenerator,
  });

  // ─── Auth middleware ──────
  const authenticateUser = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const token = req.cookies?.session_token || req.headers.authorization?.split(" ")[1];

    if (!token) {
      res.status(401).json({ error: "Unauthorized. Missing token." });
      return;
    }
    const session = await dbStore.getSession(token);
    if (!session || new Date(session.expiresAt) < new Date()) {
      if (session) await dbStore.deleteSession(token);
      res.status(401).json({ error: "Session expired or invalid." });
      return;
    }
    const user = await dbStore.getUserById(session.userId);
    if (!user) {
      res.status(401).json({ error: "User not found." });
      return;
    }
    if (user.status !== UserStatus.APPROVED) {
      res.status(403).json({ error: `Access Denied. Your account is currently ${user.status}.` });
      return;
    }
    (req as any).user = user;
    (req as any).sessionToken = token;
    next();
  };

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

  // --- API ROUTES ---

  // ─── Auth ─────
  app.post("/api/auth/register", authLimiter, async (req, res) => {
    const { name, username, email, password, isInvitation, inviteToken, role, teamId } = req.body;
    if (!name || !username || !email || !password) {
      res.status(400).json({ error: "All fields are required." });
      return;
    }
    const USERNAME_RE = /^[a-zA-Z0-9._-]{3,20}$/;
    const cleanUsername = String(username).trim();
    if (!USERNAME_RE.test(cleanUsername)) {
      res.status(400).json({ error: "Username must be 3-20 characters: letters, numbers, dots, hyphens, or underscores only — no spaces." });
      return;
    }
    if (typeof password !== "string" || password.length < 8) {
      res.status(400).json({ error: "Password must be at least 8 characters." });
      return;
    }

    const existing = await dbStore.getUserByUsernameOrEmail(username) || await dbStore.getUserByUsernameOrEmail(email);
    if (existing) {
      res.status(400).json({ error: "Username or email already exists." });
      return;
    }

    let resolvedRole: Role | undefined;
    let resolvedTeamId: string | undefined;
    let resolvedAutoApprove = false;
    let invite: any = null;

    if (inviteToken) {
      invite = await dbStore.getInvitationById(inviteToken);
      if (!invite || invite.status !== "active") {
        res.status(400).json({ error: "Invitation is invalid, expired, or already used up." });
        return;
      }
      resolvedRole = invite.role;
      resolvedTeamId = invite.teamId;
      resolvedAutoApprove = true;
    }

    const existingUsersCount = (await dbStore.getUsers()).length;
    let bootstrapSuperAdmin = false;
    if (existingUsersCount === 0) {
      const providedToken = typeof req.body.setupToken === "string" ? req.body.setupToken : "";
      const expectedToken = SETUP_TOKEN ?? "";
      const tokensMatch =
        expectedToken.length > 0 &&
        providedToken.length === expectedToken.length &&
        crypto.timingSafeEqual(Buffer.from(providedToken), Buffer.from(expectedToken));

      if (!tokensMatch) {
        res.status(403).json({
          error: "Initial workspace setup requires a valid setup token. Contact your administrator.",
        });
        return;
      }
      bootstrapSuperAdmin = true;
    }

    const passwordHash = await hashPassword(password);
    const user = await dbStore.createUser({
      name,
      username,
      email,
      passwordHash,
      role: bootstrapSuperAdmin
        ? Role.SUPER_ADMIN
        : resolvedRole ?? (isInvitation ? (role || Role.JUNIOR) : Role.JUNIOR),
      status: bootstrapSuperAdmin || resolvedAutoApprove ? UserStatus.APPROVED : UserStatus.PENDING,
      teamId: resolvedTeamId ?? (isInvitation ? (teamId || undefined) : undefined),
    });

    if (invite) {
      await dbStore.useInvitation(invite.id);
    }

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
  });

  app.post("/api/auth/login", authLimiter, async (req, res) => {
    const { usernameOrEmail, password } = req.body;
    if (!usernameOrEmail || !password) {
      res.status(400).json({ error: "Username/Email and Password are required." });
      return;
    }

    const user = await dbStore.getUserByUsernameOrEmail(usernameOrEmail);
    const compareTarget = (user as any)?.passwordHash ?? "$2b$12$invalidinvalidinvalidinvalidinvalidinv";
    const passwordOk = await verifyPassword(password, compareTarget);

    if (!user || !passwordOk) {
      res.status(400).json({ error: "Invalid credentials." });
      return;
    }
    if (user.status !== UserStatus.APPROVED) {
      res.status(403).json({ error: `Account is ${user.status}.` });
      return;
    }

    if (/^[a-f0-9]{64}$/i.test((user as any).passwordHash)) {
      await dbStore.updateUserPasswordHash?.(user.id, await hashPassword(password));
    }

    const token = await createSessionForUser(user.id);
    res.cookie("session_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: SESSION_TTL_MS,
      path: "/",
    });
    res.json({ message: "Login successful.", user });
  });

  app.post("/api/auth/logout", authenticateUser, async (req, res) => {
    const token = req.cookies?.session_token || req.headers.authorization?.split(" ")[1];
    if (token) await dbStore.deleteSession(token);
    res.clearCookie("session_token");
    res.json({ success: true });
  });

  app.post("/api/auth/logout-all", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    await dbStore.deleteSessionsForUser(caller.id);
    res.json({ success: true, message: "Logged out from all devices." });
  });

  app.get("/api/auth/session", authenticateUser, async (req, res) => {
    res.json({ user: (req as any).user });
  });

  app.post("/api/auth/forgot-password", authLimiter, async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: "Email is required." });

    const user = await dbStore.getUserByUsernameOrEmail(email);
    if (!user) {
      return res.json({ success: true, message: "If an account with that email exists, a reset link has been sent." });
    }

    const token = crypto.randomBytes(32).toString("hex");
    const expiry = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour
    await dbStore.updateUserResetToken(user.id, token, expiry);

    const resetUrl = `${process.env.APP_URL || "http://localhost:3000"}/#/reset-password?token=${token}`;

    try {
      await deliverFormattedNotification({
        recipientName: user.name,
        recipientEmail: user.email,
        subject: "Password Reset Request",
        heading: "Reset Your Password",
        message: "We received a request to reset your password. Click the button below to choose a new password. This link will expire in 1 hour.",
        actionLabel: "Reset Password",
        actionUrl: resetUrl,
      });
    } catch (e) {
      console.error("[EMAIL] forgot-password failed:", e);
    }

    res.json({ success: true, message: "If an account with that email exists, a reset link has been sent." });
  });

  app.post("/api/auth/reset-password", authLimiter, async (req, res) => {
    const { token, newPassword } = req.body;
    if (!token || !newPassword) return res.status(400).json({ error: "Token and new password are required." });
    if (typeof newPassword !== "string" || newPassword.length < 8) {
      return res.status(400).json({ error: "Password must be at least 8 characters." });
    }

    const user = await dbStore.getUserByResetToken(token);
    if (!user || !(user as any).resetTokenExpiry || new Date((user as any).resetTokenExpiry) < new Date()) {
      return res.status(400).json({ error: "Invalid or expired reset token." });
    }

    const passwordHash = await hashPassword(newPassword);
    await dbStore.updateUserPasswordHash(user.id, passwordHash);
    await dbStore.updateUserResetToken(user.id, null, null);
    await dbStore.deleteSessionsForUser(user.id); // Invalidate all active sessions

    res.json({ success: true, message: "Password has been reset successfully. You can now log in with your new password." });
  });

  // ─── Users ─────
  app.get("/api/users", authenticateUser, async (req, res) => {
    const { page, limit, skip } = getPagination(req.query);
    const allUsers = await dbStore.getUsers();
    const paginated = allUsers.slice(skip, skip + limit);
    res.json({
      data: paginated.map(u => ({ id: u.id, name: u.name, username: u.username, email: u.email, role: u.role, status: u.status, teamId: u.teamId, createdAt: u.createdAt })),
      pagination: { page, limit, total: allUsers.length, totalPages: Math.ceil(allUsers.length / limit) }
    });
  });

  app.put("/api/users/:id/status", authenticateUser, async (req, res) => {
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
    const updated = await dbStore.updateUserStatus(req.params.id, status);
    if (!updated) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    await dbStore.createNotification(
      req.params.id,
      "approval",
      `Your account status has been updated to ${status} by ${caller.name}.`
    );

    if (updated.email) {
      try {
        await deliverFormattedNotification({
          recipientName: updated.name,
          recipientEmail: updated.email,
          subject: `Workspace Profile Update: ${status}`,
          heading: `Account Status Update`,
          message: `Your ProjectFlow portal account registration status has been updated to "${status}" by workspace moderator ${caller.name}.`,
          actionLabel: "Access Workspace Dashboard",
          actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
          metaDetails: [
            { label: "Account Username", value: updated.username },
            { label: "Profile Status", value: updated.status },
            { label: "Assigned Work Role", value: updated.role },
          ],
        });
      } catch (e) {
        console.error("[EMAIL] status-update notification failed:", e);
      }
    }

    res.json({ success: true, user: updated });
  });

  app.put("/api/users/:id/details", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role) && caller.id !== req.params.id) {
      res.status(403).json({ error: "You don't have permission to edit this user." });
      return;
    }
    const { role, teamId } = req.body;
    const userElem = await dbStore.getUserById(req.params.id);
    if (!userElem) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    if (role && Object.values(Role).includes(role)) {
      if (!isManagerRole(caller.role)) {
        res.status(403).json({ error: "Only Admins or Project Managers can change roles." });
        return;
      }
      await dbStore.updateUserRole(req.params.id, role);
    }
    await dbStore.updateUserTeam(req.params.id, teamId === "none" ? undefined : (teamId || undefined));

    const updated = await dbStore.getUserById(req.params.id);
    res.json({ success: true, user: updated });
  });

  app.put("/api/users/:id/role", authenticateUser, async (req, res) => {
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
    const updated = await dbStore.updateUserRole(req.params.id, role);
    if (!updated) {
      res.status(404).json({ error: "User not found." });
      return;
    }
    await dbStore.createNotification(
      req.params.id,
      "approval",
      `Your core role has been updated to ${role} by Administrator ${caller.name}.`
    );

    if (updated.email) {
      try {
        await deliverFormattedNotification({
          recipientName: updated.name,
          recipientEmail: updated.email,
          subject: `Workspace Promotion: ${role}`,
          heading: `Assigned Role Elevation`,
          message: `Your ProjectFlow authority has been elevated to "${role}" by administrator ${caller.name}.`,
          actionLabel: "Launch Developer Console",
          actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
          metaDetails: [
            { label: "Designated Role", value: updated.role },
            { label: "Promotion Date", value: new Date().toLocaleDateString() },
          ],
        });
      } catch (e) {
        console.error("[EMAIL] role-update notification failed:", e);
      }
    }

    res.json({ success: true, user: updated });
  });

  app.delete("/api/users/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isAdminRole(caller.role)) {
      return res.status(403).json({ error: "Only administrators can delete users." });
    }
    if (caller.id === req.params.id) {
      return res.status(400).json({ error: "You cannot delete your own account." });
    }

    const deleted = await dbStore.deleteUser(req.params.id);
    if (!deleted) return res.status(404).json({ error: "User not found." });

    res.json({ success: true });
  });

  // ─── Projects ──────
  app.get("/api/projects", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const projects = await dbStore.getProjects();
    const visible = isManagerRole(caller.role)
      ? projects
      : projects.filter((p) => isMemberOrManager(caller, p));
    res.json(visible);
  });

  app.get("/api/projects/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    if (!isMemberOrManager(caller, project)) {
      res.status(403).json({ error: "You don't have access to this project." });
      return;
    }
    res.json(project);
  });

  app.post("/api/projects", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { name, richTextDescription, priority, startDate, endDate, coverImageUrl, tags, members } = req.body;
    if (!name) {
      res.status(400).json({ error: "Project name is required." });
      return;
    }
    if ((startDate && !endDate) || (endDate && !startDate)) {
      res.status(400).json({ error: "Provide both a start and end date, or leave both blank." });
      return;
    }

    const project = await dbStore.createProject({
      name,
      richTextDescription: richTextDescription || "",
      priority: priority || "Low",
      startDate: startDate || undefined,
      endDate: endDate || undefined,
      coverImageUrl,
      ownerId: caller.id,
      tags: tags || [],
      members: members || [caller.id],
    });

    if (Array.isArray(members) && members.length > 0) {
      await dbStore.addWorkspaceRecentAssignees(members);
    }

    await dbStore.createActivity(project.id, caller.id, caller.name, "project_created", `Created project: "${project.name}"`);

    for (const mId of project.members) {
      if (mId !== caller.id) {
        await dbStore.createNotification(mId, "assignment", `You have been added to the project: ${project.name}`, project.id);
        const memberUser = await dbStore.getUserById(mId);
        if (memberUser && memberUser.email) {
          try {
            await deliverFormattedNotification({
              recipientName: memberUser.name,
              recipientEmail: memberUser.email,
              subject: `Project Assignment Invitation: ${project.name}`,
              heading: `Added to New Project Board`,
              message: `You have been added as a core project member / engineer under the team board "${project.name}".`,
              actionLabel: "Access Project Board",
              actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
              metaDetails: [
                { label: "Project Title", value: project.name },
                { label: "Strategic Priority", value: project.priority },
                { label: "Target Timeline", value: `${project.startDate} to ${project.endDate}` },
              ],
            });
          } catch (e) {
            console.error("[EMAIL] project-assignment notification failed:", e);
          }
        }
      }
    }

    res.status(201).json(project);
  });

  app.put("/api/projects/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    if (!canManageProjectSettings(caller, project)) {
      res.status(403).json({ error: "You don't have permission to edit this project." });
      return;
    }

    if (
      req.body.coverImageUrl &&
      project.coverImageUrl &&
      req.body.coverImageUrl !== project.coverImageUrl &&
      project.coverImageUrl.includes(`/${CLOUDINARY_FOLDER}/`)
    ) {
      await deleteFromCloudinary(project.coverImageUrl);
    }

    const updated = await dbStore.updateProject(req.params.id, req.body);
    if (updated) {
      await dbStore.createActivity(req.params.id, caller.id, caller.name, "project_updated", `Updated project settings / details`);
    }
    res.json(updated);
  });

  app.delete("/api/projects/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    if (!canManageProjectSettings(caller, project)) {
      res.status(403).json({ error: "You don't have permission to delete this project." });
      return;
    }

    await dbStore.deleteProject(req.params.id);
    await dbStore.createActivity(req.params.id, caller.id, caller.name, "project_trashed", `Moved project "${project.name}" to Trash box`);
    res.json({ success: true, message: "Project and tasks sheets moved to Trash box (will be deleted permanently in 15 days)." });
  });

  // Mentions autocomplete
  app.get("/api/projects/:id/mentionable", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const q = (req.query.q || "").toString().toLowerCase();
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    if (!isMemberOrManager(caller, project)) {
      res.status(403).json({ error: "You don't have access to this project." });
      return;
    }

    const allUsers = (await dbStore.getUsers()).filter(u => u.status === UserStatus.APPROVED);
    const projectUsers = allUsers.filter(u => project.members.includes(u.id));
    const teams = await dbStore.getTeams();

    const filteredUsers = projectUsers.filter(u =>
      u.name.toLowerCase().includes(q) || u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );

    const filteredTeams = teams.filter(t => t.name.toLowerCase().includes(q));

    res.json({
      users: filteredUsers.map(u => ({ id: u.id, name: u.name, username: u.username, email: u.email })),
      teams: filteredTeams.map(t => ({ id: t.id, name: t.name, description: t.description })),
    });
  });

  // CSV Hour Tracking Export
  app.get("/api/projects/:id/hours/export", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }

    if (!canManageProjectSettings(caller, project)) {
      res.status(403).json({ error: "You don't have permission to export this project's hours." });
      return;
    }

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
  });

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

  app.get("/api/tasks", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { projectId } = req.query;
    if (projectId) {
      const project = await dbStore.getProjectById(String(projectId));
      if (!project) return res.status(404).json({ error: "Project not found." });
      if (!isMemberOrManager(caller, project)) return res.status(403).json({ error: "You don't have access to this project." });
    }

    const tasks = await dbStore.getTasks(projectId ? String(projectId) : undefined);
    const projectIds = [...new Set(tasks.map(t => t.projectId))];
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
  });

  app.get("/api/tasks/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const task = await dbStore.getTaskById(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Task not found." });
      return;
    }
    const proj = await dbStore.getProjectById(task.projectId);
    if (!proj || !isMemberOrManager(caller, proj)) {
      res.status(403).json({ error: "You don't have access to this task." });
      return;
    }
    res.json({ ...task, projectName: proj.name });
  });

  app.post("/api/tasks", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { projectId, title, richTextDesc, status, priority, category, dueDate, estimatedHours, assignees, dependencies } = req.body;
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
          cleanDependencies.push({ id: "dep_" + crypto.randomBytes(6).toString("hex"), taskId: dep.taskId, note });
        } else if (dep.userId) {
          const u = await dbStore.getUserById(dep.userId);
          if (u) cleanDependencies.push({ id: "dep_" + crypto.randomBytes(6).toString("hex"), userId: u.id, note });
        } else if (dep.teamId) {
          const t = await dbStore.getTeamById(dep.teamId);
          if (t) cleanDependencies.push({ id: "dep_" + crypto.randomBytes(6).toString("hex"), teamId: t.id, note });
        }
      }
    }

    const allUsers = await dbStore.getUsers();
    await ensureAssigneesAreMembers(project, cleanAssignees, allUsers);

    const task = await dbStore.createTask({
      projectId,
      title,
      richTextDesc: richTextDesc || "",
      status: status || "To Do",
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
        await dbStore.createNotification(
          asn.userId,
          "assignment",
          `You have been assigned to task: "${task.title}" in project "${project.name}"`,
          project.id
        );
        const memberUser = allUsers.find(u => u.id === asn.userId);
        if (memberUser && memberUser.email) {
          emailJobs.push(
            deliverFormattedNotification({
              recipientName: memberUser.name,
              recipientEmail: memberUser.email,
              subject: `New Task Assignment: ${task.title}`,
              heading: `You Have Been Assigned a Task`,
              message: `Hello, you have been assigned to the task "${task.title}" under project "${project.name}".`,
              actionLabel: "View Assignment Boards",
              actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
              metaDetails: [
                { label: "Task Work", value: task.title },
                { label: "Work Category", value: task.category },
                { label: "Specified Due Date", value: task.dueDate },
                { label: "Target Workspace Duration", value: `${task.estimatedHours} Hours` },
              ],
            }).then(() => { }).catch((e) => console.error("[EMAIL] task-assignment notification failed:", e))
          );
        }
      } else if (asn.teamId) {
        const teamMembers = allUsers.filter(u => u.teamId === asn.teamId);
        for (const u of teamMembers) {
          await dbStore.createNotification(
            u.id,
            "assignment",
            `Your team has been assigned task: "${task.title}" in "${project.name}"`,
            project.id
          );
          if (u.email) {
            emailJobs.push(
              deliverFormattedNotification({
                recipientName: u.name,
                recipientEmail: u.email,
                subject: `Team Task Assigned: ${task.title}`,
                heading: `Assigned Squad Task Alert`,
                message: `Your professional squad has been assigned task item "${task.title}" under project board "${project.name}".`,
                actionLabel: "Inspect Board Details",
                actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
                metaDetails: [
                  { label: "Task Header", value: task.title },
                  { label: "Squad Allocation", value: "Assigned Squad" },
                  { label: "Due Date", value: task.dueDate },
                ],
              }).then(() => { }).catch((e) => console.error("[EMAIL] team-task notification failed:", e))
            );
          }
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
  });

  app.put("/api/tasks/:id", authenticateUser, async (req, res) => {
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

    if (req.body.status === "Done") {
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

    const patch = { ...req.body };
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
        await dbStore.updateProject(task.projectId, { recentAssignees: merged } as any);
        const allUsersForMembership = await dbStore.getUsers();
        await ensureAssigneesAreMembers(project, patch.assignees, allUsersForMembership);
      }
    }

    const originalStatus = task.status;
    const updated = await dbStore.updateTask(req.params.id, patch);

    if (updated) {
      if (originalStatus !== updated.status) {
        await dbStore.createActivity(updated.projectId, caller.id, caller.name, "task_moved", `Moved task "${updated.title}" from "${originalStatus}" to "${updated.status}"`);

        // ─── Notify assignees on every status change (not just → Done) ──────
        for (const asn of updated.assignees) {
          if (asn.userId && asn.userId !== caller.id) {
            await dbStore.createNotification(
              asn.userId,
              "status_change",
              `Task "${updated.title}" moved from "${originalStatus}" to "${updated.status}"`,
              updated.projectId
            );
          } else if (asn.teamId) {
            const teamMembers = await dbStore.getUsers();
            for (const tu of teamMembers.filter(u => u.teamId === asn.teamId && u.id !== caller.id)) {
              await dbStore.createNotification(
                tu.id,
                "status_change",
                `Task "${updated.title}" (your team) moved from "${originalStatus}" to "${updated.status}"`,
                updated.projectId
              );
            }
          }
        }
      } else {
        await dbStore.createActivity(updated.projectId, caller.id, caller.name, "task_updated", `Updated task "${updated.title}"`);
      }
    }

    if (updated && originalStatus !== "Done" && updated.status === "Done") {
      const owner = project ? await dbStore.getUserById(project.ownerId) : null;

      if (owner) {
        await dbStore.createNotification(
          owner.id,
          "status_change",
          `Task "${updated.title}" has been completed/marked as Done!`,
          project?.id
        );
        if (owner.email) {
          try {
            await deliverFormattedNotification({
              recipientName: owner.name,
              recipientEmail: owner.email,
              subject: `Task Finished Checklist: ${updated.title}`,
              heading: `Task Completed Successfully`,
              message: `Good news! Your project task listed under "${updated.title}" in project board "${project?.name}" has been completed/marked as Done.`,
              actionLabel: "Access Workspace Board",
              actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
              metaDetails: [
                { label: "Completed Task name", value: updated.title },
                { label: "Source Project Board", value: project?.name || "Unknown project" },
                { label: "Delivery Date", value: new Date().toLocaleDateString() },
              ],
            });
          } catch (e) {
            console.error("[EMAIL] task-completed (owner) notification failed:", e);
          }
        }
      }

      for (const asn of updated.assignees) {
        if (asn.userId && asn.userId !== (owner ? owner.id : "")) {
          const assignee = await dbStore.getUserById(asn.userId);
          if (assignee && assignee.email) {
            try {
              await deliverFormattedNotification({
                recipientName: assignee.name,
                recipientEmail: assignee.email,
                subject: `Completed Task Broadcast: ${updated.title}`,
                heading: `Assigned Task Accomplished`,
                message: `Your assigned task item "${updated.title}" has been successfully archived as Completed.`,
                actionLabel: "Revisit Project Dashboard",
                actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
                metaDetails: [
                  { label: "Closed task name", value: updated.title },
                  { label: "Parent Board", value: project?.name || "Unknown project" },
                ],
              });
            } catch (e) {
              console.error("[EMAIL] task-completed (assignee) notification failed:", e);
            }
          }
        }
      }
    }

    res.json(updated);
  });

  app.delete("/api/tasks/:id", authenticateUser, async (req, res) => {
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
  });

  app.post("/api/tasks/:id/log-hours", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { hours, note, startTime, endTime } = req.body;
    if (!hours || Number(hours) <= 0) {
      res.status(400).json({ error: "Valid hours log is required." });
      return;
    }

    const task = await dbStore.getTaskById(req.params.id);
    if (!task) {
      res.status(404).json({ error: "Task not found" });
      return;
    }

    const log = await dbStore.addTaskLog(req.params.id, {
      userId: caller.id,
      hours: Number(hours),
      note: note || "",
      startTime,
      endTime,
    });

    res.status(201).json({ success: true, log });
  });

  // ─── Comments ─────
  app.get("/api/comments", authenticateUser, async (req, res) => {
    const { taskId } = req.query;
    if (!taskId) {
      res.status(400).json({ error: "TaskId is required." });
      return;
    }
    const comments = await dbStore.getComments(String(taskId));
    res.json(comments);
  });

  app.post("/api/comments", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { taskId, content, images } = req.body;
    const safeImages = Array.isArray(images) ? images.filter((u: any) => typeof u === "string" && u) : [];
    if (!taskId || (!content?.trim() && safeImages.length === 0)) {
      res.status(400).json({ error: "TaskId and either comment text or at least one image are required." });
      return;
    }
    const comment = await dbStore.createComment(taskId, caller.id, content || "", safeImages);

    const taskObj = await dbStore.getTaskById(taskId);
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
          await dbStore.createNotification(
            mUser.id,
            "mention",
            `${caller.name} mentioned you in a comment on task "${taskObj.title}"`,
            taskObj.projectId
          );
          if (mUser.email) {
            try {
              await deliverFormattedNotification({
                recipientName: mUser.name,
                recipientEmail: mUser.email,
                subject: `You were mentioned in "${taskObj.title}"`,
                heading: `New Mention`,
                message: `${caller.name} mentioned you in a comment: "${strippedContent}..."`,
                actionLabel: "View Task",
                actionUrl: `${process.env.APP_URL || "http://localhost:3000"}`,
                metaDetails: [
                  { label: "Task", value: taskObj.title },
                  { label: "Mentioned By", value: caller.name },
                ],
              });
            } catch (e) {
              console.error("[EMAIL] mention notification failed:", e);
            }
          }
        }
      }
    }

    res.status(201).json(comment);
  });

  app.put("/api/comments/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { content, images, resolved } = req.body;

    const existing = await dbStore.getCommentById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Comment not found." });
      return;
    }

    const isResolvedOnlyUpdate = content === undefined && images === undefined && typeof resolved === "boolean";
    if (isResolvedOnlyUpdate) {
      const updated = await dbStore.updateComment(req.params.id, existing.content, undefined, resolved);
      res.json(updated);
      return;
    }

    const safeImages = Array.isArray(images) ? images.filter((u: any) => typeof u === "string" && u) : undefined;
    if ((!content || !content.trim()) && (!safeImages || safeImages.length === 0)) {
      res.status(400).json({ error: "Comment text or at least one image is required." });
      return;
    }
    if (existing.userId !== caller.id && !isAdminRole(caller.role)) {
      res.status(403).json({ error: "You can only edit your own comments." });
      return;
    }

    const updated = await dbStore.updateComment(req.params.id, content || "", safeImages, typeof resolved === "boolean" ? resolved : undefined);
    res.json(updated);
  });

  app.put("/api/comments/:id/resolved", authenticateUser, async (req, res) => {
    const { resolved } = req.body;
    if (typeof resolved !== "boolean") {
      res.status(400).json({ error: "A boolean 'resolved' value is required." });
      return;
    }
    const existing = await dbStore.getCommentById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: "Comment not found." });
      return;
    }
    const updated = await dbStore.updateComment(req.params.id, existing.content, undefined, resolved);
    res.json(updated);
  });

  app.delete("/api/comments/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const existing = await dbStore.getCommentById(req.params.id);
    if (!existing) return res.status(404).json({ error: "Comment not found." });
    if (existing.userId !== caller.id && !isAdminRole(caller.role)) {
      return res.status(403).json({ error: "You can only delete your own comments." });
    }
    await dbStore.deleteComment(req.params.id);
    res.json({ success: true });
  });

  // ─── Teams ─────
  app.get("/api/teams", authenticateUser, async (req, res) => {
    const teamsList = await dbStore.getTeams();
    const allUsers = await dbStore.getUsers();
    const resolvedTeams = teamsList.map(t => ({
      ...t,
      membersCount: allUsers.filter(u => u.teamId === t.id).length,
    }));
    res.json(resolvedTeams);
  });

  app.post("/api/teams", authenticateUser, async (req, res) => {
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

    const team = await dbStore.createTeam(name, description || "", leadId);
    res.status(201).json(team);
  });

  app.put("/api/teams/:id", authenticateUser, async (req, res) => {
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
    const updated = await dbStore.updateTeam(req.params.id, {
      ...(name ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(leadId ? { leadId } : {}),
    });

    res.json(updated);
  });

  app.delete("/api/teams/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Access Denied. Only workspace administrators or project managers can disband teams." });
      return;
    }
    await dbStore.deleteTeam(req.params.id);
    res.json({ success: true });
  });

  // ─── Invitations ──────
  app.get("/api/invitations", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can view invitations." });
      return;
    }
    const invitations = await dbStore.getInvitations();
    res.json(invitations);
  });

  app.post("/api/invitations", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can create invitations." });
      return;
    }
    const { email, role, teamId, teamName, usedLimit, plan } = req.body;
    if (!role || !Object.values(Role).includes(role)) {
      res.status(400).json({ error: "A valid role is required." });
      return;
    }

    const safeUsedLimit =
      typeof usedLimit === "number" && Number.isFinite(usedLimit) && usedLimit >= 0
        ? Math.floor(usedLimit)
        : 1;

    const id = "inv_" + crypto.randomBytes(9).toString("hex");
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const invitation = await dbStore.createInvitation({
      id,
      createdBy: caller.id,
      creatorName: caller.name,
      email: email || undefined,
      role,
      teamId: teamId || undefined,
      teamName: teamName || undefined,
      usedLimit: safeUsedLimit,
      plan: plan || "Free",
      expiresAt,
    } as any);

    res.status(201).json(invitation);
  });

  app.get("/api/invitations/validate/:token", inviteValidateLimiter, async (req, res) => {
    const invite = await dbStore.getInvitationById(req.params.token);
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
      },
    });
  });

  app.post("/api/invitations/:id/revoke", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    if (!isManagerRole(caller.role)) {
      res.status(403).json({ error: "Only Admins or Project Managers can revoke invitations." });
      return;
    }
    const ok = await dbStore.revokeInvitation(req.params.id);
    if (!ok) {
      res.status(404).json({ error: "Invitation not found." });
      return;
    }
    res.json({ success: true });
  });

  // ─── Workspace-level recent assignees (used by New Project member picker) ────
  app.get("/api/workspace/recent-assignees", authenticateUser, async (req, res) => {
    const list = await dbStore.getWorkspaceRecentAssignees();
    res.json({ recentAssignees: list });
  });

  // ─── Notifications ────
  app.get("/api/notifications", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { page, limit, skip } = getPagination(req.query);
    const allNotifs = await dbStore.getNotifications(caller.id);
    const paginated = allNotifs.slice(skip, skip + limit);
    res.json({
      data: paginated,
      pagination: { page, limit, total: allNotifs.length, totalPages: Math.ceil(allNotifs.length / limit) }
    });
  });

  app.post("/api/notifications/read-all", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    await dbStore.markAllNotificationsAsRead(caller.id);
    res.json({ success: true });
  });

  app.put("/api/notifications/:id/read", authenticateUser, async (req, res) => {
    await dbStore.markNotificationAsRead(req.params.id);
    res.json({ success: true });
  });

  // ─── Cloudinary File Upload ─────
  app.post("/api/cloudinary/upload", authenticateUser, async (req, res) => {
    const { base64Data, filename, kind } = req.body;
    if (!base64Data || !filename) {
      res.status(400).json({ error: "base64Data and filename parameters are mandatory." });
      return;
    }

    const validation = validateUpload(base64Data, filename, kind);
    if (!validation.ok) {
      res.status(400).json({ error: validation.error });
      return;
    }

    try {
      const result = await uploadToCloudinary(base64Data, filename, CLOUDINARY_FOLDER);
      res.status(201).json({ url: result.url, simulated: result.simulated });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed uploading file image." });
    }
  });

  app.post("/api/cloudinary/sign", authenticateUser, async (req, res) => {
    const sig = generateUploadSignature(CLOUDINARY_FOLDER);
    if (!sig) {
      res.status(503).json({ error: "Cloudinary is not configured on this server." });
      return;
    }
    res.json({ ...sig, folder: CLOUDINARY_FOLDER });
  });

  app.post("/api/cloudinary/delete", authenticateUser, async (req, res) => {
    const { url } = req.body;
    if (!url) {
      res.status(400).json({ error: "url is mandatory to clean up." });
      return;
    }
    if (!url.includes(`/${CLOUDINARY_FOLDER}/`)) {
      res.status(400).json({ error: "URL is not a managed ProjectFlow asset." });
      return;
    }

    try {
      const ok = await deleteFromCloudinary(url);
      res.status(200).json({ success: ok });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Cloudinary delete execution error." });
    }
  });

  // ─── File Attachments ─────
  app.post("/api/files/confirm", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { projectId, name, url, category } = req.body;
    if (!projectId || !name || !url) {
      res.status(400).json({ error: "Project, file name, and file link are required." });
      return;
    }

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
      id: "file_" + crypto.randomBytes(8).toString("hex"),
      name,
      url,
      category: category || "Specification",
      uploadedAt: new Date().toISOString(),
    };

    project.files.push(fileItem);
    await dbStore.updateProject(projectId, { files: project.files });

    await dbStore.createActivity(projectId, caller.id, caller.name, "file_uploaded", `Uploaded & registered document "${name}" under "${category || "Specification"}"`);

    res.status(201).json(fileItem);
  });

  // ─── Activities ────
  app.get("/api/projects/:id/activities", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const project = await dbStore.getProjectById(req.params.id);
    if (!project) {
      res.status(404).json({ error: "Project not found." });
      return;
    }
    if (!isMemberOrManager(caller, project)) {
      res.status(403).json({ error: "You don't have access to this project." });
      return;
    }
    try {
      const activities = await dbStore.getActivities(req.params.id);
      res.json(activities);
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch activities." });
    }
  });

  app.delete("/api/files/:fileId", authenticateUser, async (req, res) => {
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

    if (fileItem.url?.includes(`/${CLOUDINARY_FOLDER}/`)) {
      try {
        await deleteFromCloudinary(fileItem.url);
      } catch (e) {
        console.error("[CLOUDINARY] file delete failed:", e);
      }
    }

    const remainingFiles = project.files.filter((f) => f.id !== req.params.fileId);
    await dbStore.updateProject(String(projectId), { files: remainingFiles });

    await dbStore.createActivity(
      String(projectId),
      caller.id,
      caller.name,
      "file_uploaded",
      `Removed document "${fileItem.name}"`
    );

    res.json({ success: true, message: "File removed." });
  });

  // ─── Trash ────
  app.get("/api/trash", authenticateUser, async (req, res) => {
    try {
      const projects = await dbStore.getTrashedProjects();
      const tasks = await dbStore.getTrashedTasks();
      res.json({ projects, tasks });
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to fetch trash bin details." });
    }
  });

  app.post("/api/trash/restore/:type/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { type, id } = req.params;
    try {
      if (type === "project") {
        const project = await dbStore.getProjectById(id);
        if (project && !canManageProjectSettings(caller, project)) {
          res.status(403).json({ error: "You don't have permission to restore this project." });
          return;
        }
        await dbStore.restoreProject(id);
        if (project) {
          await dbStore.createActivity(id, caller.id, caller.name, "project_restored", `Restored project "${project.name}" from Trash box`);
        }
        res.json({ success: true, message: "Project and assigned task cards restored successfully." });
      } else if (type === "task") {
        const task = await dbStore.getTaskById(id);
        if (task) {
          const project = await dbStore.getProjectById(task.projectId);
          if (project && !canManageTasks(caller, project)) {
            res.status(403).json({ error: "You don't have permission to restore this task." });
            return;
          }
        }
        await dbStore.restoreTask(id);
        if (task) {
          await dbStore.createActivity(task.projectId, caller.id, caller.name, "task_restored", `Restored task "${task.title}" from Trash box`);
        }
        res.json({ success: true, message: "Task card restored successfully." });
      } else {
        res.status(400).json({ error: "Invalid entity type. Must be project or task." });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to restore target entity." });
    }
  });

  app.delete("/api/trash/delete/:type/:id", authenticateUser, async (req, res) => {
    const caller = (req as any).user;
    const { type, id } = req.params;
    try {
      if (type === "project") {
        const project = await dbStore.getProjectById(id);
        if (project && !canManageProjectSettings(caller, project)) {
          res.status(403).json({ error: "You don't have permission to permanently delete this project." });
          return;
        }
        if (project) {
          if (project.coverImageUrl?.includes(`/${CLOUDINARY_FOLDER}/`)) {
            await deleteFromCloudinary(project.coverImageUrl).catch(e => console.error("Cloudinary cover deletion error:", e));
          }
          if (project.files && project.files.length > 0) {
            for (const file of project.files) {
              if (file.url?.includes(`/${CLOUDINARY_FOLDER}/`)) {
                await deleteFromCloudinary(file.url).catch(e => console.error("Cloudinary file deletion error:", e));
              }
            }
          }
        }
        await dbStore.deleteProjectPermanent(id);
        res.json({ success: true, message: "Project and linked Cloudinary documents permanently deleted." });
      } else if (type === "task") {
        const task = await dbStore.getTaskById(id);
        if (task) {
          const project = await dbStore.getProjectById(task.projectId);
          if (project && !canManageTasks(caller, project)) {
            res.status(403).json({ error: "You don't have permission to permanently delete this task." });
            return;
          }
        }
        await dbStore.deleteTaskPermanent(id);
        res.json({ success: true, message: "Task card and logged comments deleted permanently." });
      } else {
        res.status(400).json({ error: "Invalid entity type. Must be project or task." });
      }
    } catch (err: any) {
      res.status(500).json({ error: err.message || "Failed to permanently purge element." });
    }
  });

  // ─── AI Proxy ────
  app.post("/api/ai/generate", authenticateUser, aiLimiter, async (req, res) => {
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
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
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
      res.status(500).json({ error: err.message || "AI generation failed." });
    }
  });

  // ─── Static / Vite ───────────────────────────────────────────────────────────
  if (process.env.NODE_ENV !== "production" && !process.env.VERCEL) {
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

  return { app, PORT };
}

// ─── Exported accessor for serverless entrypoints (e.g. api/index.ts) ────────
let cachedAppPromise: Promise<express.Express> | null = null;

export async function getApp(): Promise<express.Express> {
  if (!cachedAppPromise) {
    cachedAppPromise = buildApp().then(({ app }) => app);
  }
  return cachedAppPromise;
}

// ─── Local / traditional-server entrypoint ────────────────────────────────────
if (!process.env.VERCEL) {
  buildApp()
    .then(({ app, PORT }) => {
      app.listen(PORT, "0.0.0.0", () => {
        console.log(`ProjectFlow full-stack server running on http://localhost:${PORT}`);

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