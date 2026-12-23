// Security regression tests. They start the real server against a throwaway MongoDB held in memory.
// Every setting is given here, so nothing is read from .env and no real database or service is touched.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

const root = process.env.APP_DIR ?? path.resolve(import.meta.dirname, "..");
const PASSWORD = "correct-horse-1";
let mongo: MongoMemoryServer, client: mongoose.mongo.MongoClient, db: mongoose.mongo.Db, server: ChildProcess, base = "", log = "";
const sha = (v: string) => crypto.createHash("sha256").update(v).digest("hex");

const freePort = () => new Promise<number>((done) => {
  const s = net.createServer().listen(0, () => { const { port } = s.address() as net.AddressInfo; s.close(() => done(port)); });
});

async function start(extra: Record<string, string> = {}) {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["--import", "tsx", "server.ts"], {
    cwd: root, stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      NODE_ENV: "production", PORT: String(port), APP_URL: url, ALLOWED_ORIGINS: url, SETUP_TOKEN: "test-setup-token", TRUST_PROXY: "1",
      MONGODB_URI: mongo.getUri("projectflow_test"), VERCEL: "",
      CLOUDINARY_URL: "", CLOUDINARY_CLOUD_NAME: "", CLOUDINARY_API_KEY: "", CLOUDINARY_API_SECRET: "",
      RESEND_API_KEY: "", RESEND_FROM_EMAIL: "", GEMINI_API_KEY: "", ...extra,
    },
  });
  child.stdout!.on("data", (d) => (log += d)); child.stderr!.on("data", (d) => (log += d));
  for (let i = 0; i < 260; i++) {
    try { await fetch(`${url}/api/auth/session`); return { child, url }; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  child.kill();
  throw new Error(`The server did not start:\n${log.slice(-2000)}`);
}

let withoutDatabase: ReturnType<typeof start>;
let visitor = 0;
/** Each call comes from a new address unless one is given, so the limits per address do not mix up the tests. */
async function call(method: string, url: string, body?: unknown, who?: { cookie: string } | null, headers: Record<string, string> = {}, at = base) {
  const n = ++visitor;
  const res = await fetch(at + url, {
    method, signal: AbortSignal.timeout(20_000),
    headers: { "content-type": "application/json", "x-forwarded-for": `10.1.${n >> 8}.${n & 255}`, ...(who ? { cookie: who.cookie } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const raw = await res.text();
  let json: any = null;
  try { json = JSON.parse(raw); } catch { /* not JSON */ }
  return { status: res.status, body: json, raw, headers: res.headers, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
const login = (usernameOrEmail: unknown, password: unknown = PASSWORD, headers = {}) => call("POST", "/api/auth/login", { usernameOrEmail, password }, null, headers);

type Person = { id: string; cookie: string; username: string };
let root1: Person, admin: Person, admin2: Person, pm: Person, pm2: Person, member: Person, outsider: Person;
let project: any, task: any, comment: any, otherProject: any;

async function person(username: string, role: string): Promise<Person> {
  const r = await call("POST", "/api/auth/register", { name: username, username, email: `${username}@example.test`, password: PASSWORD });
  assert.equal(r.status, 201, r.raw);
  const { _id: id } = (await db.collection("users").findOne({ username })) as any;
  assert.equal((await call("PUT", `/api/users/${id}/status`, { status: "APPROVED" }, root1)).status, 200);
  if (role !== "JUNIOR") assert.equal((await call("PUT", `/api/users/${id}/role`, { role }, root1)).status, 200);
  const l = await login(username);
  assert.equal(l.status, 200, l.raw);
  return { id: String(id), cookie: l.cookie, username };
}
const membership = async (id: string) => (await db.collection("memberships").findOne({ _id: `ws_main:${id}` as any })) as any;
const roleOf = async (p: Person) => (await membership(p.id))?.role;
async function giveResetToken(p: Person, expiresInMs: number) {
  const token = crypto.randomBytes(32).toString("hex");
  await db.collection("users").updateOne({ _id: p.id as any }, { $set: { resetToken: sha(token), resetTokenExpiry: new Date(Date.now() + expiresInMs).toISOString() } });
  return token;
}

before(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  client = await mongoose.mongo.MongoClient.connect(mongo.getUri());
  db = client.db("projectflow_test");
  ({ child: server, url: base } = await start());

  // Takes 10 seconds to give up on the database, so it is started now and used by the last test.
  withoutDatabase = start({ MONGODB_URI: "mongodb://127.0.0.1:1/none" });
  withoutDatabase.catch(() => {});

  const first = { name: "Root", username: "root", email: "root@example.test", password: PASSWORD };
  assert.equal((await call("POST", "/api/auth/register", first)).status, 403, "setup without a token must fail");
  assert.equal((await call("POST", "/api/auth/register", { ...first, setupToken: "wrong" })).status, 403);
  assert.equal((await call("POST", "/api/auth/register", { ...first, setupToken: "test-setup-token" })).status, 201);
  const l = await login("root");
  root1 = { id: l.body.user.id, cookie: l.cookie, username: "root" };
  admin = await person("admin", "ADMIN"); admin2 = await person("admin2", "ADMIN");
  pm = await person("manager", "PROJECT_MANAGER"); pm2 = await person("manager2", "PROJECT_MANAGER");
  member = await person("member", "DEVELOPER"); outsider = await person("outsider", "DEVELOPER");

  project = (await call("POST", "/api/projects", { name: "Secret project", members: [root1.id, member.id] }, root1)).body;
  otherProject = (await call("POST", "/api/projects", { name: "Other project", members: [outsider.id] }, root1)).body;
  task = (await call("POST", "/api/tasks", { projectId: project.id, title: "Secret task", category: "QA", dueDate: "2030-01-01", assignees: [{ userId: member.id }] }, root1)).body;
  comment = (await call("POST", "/api/comments", { taskId: task.id, content: "confidential" }, root1)).body;
  assert.ok(project.id && otherProject.id && task.id && comment.id, "test data was not created");
}, { timeout: 120_000 });
after(async () => { server?.kill(); await client?.close(); await mongo?.stop(); });

// ─── Registration ─────────────────────────────────────────────────────────────
test("public registration never gives a role, a team or approval", async () => {
  const tries = [{ role: "SUPER_ADMIN" }, { isInvitation: true, role: "SUPER_ADMIN", teamId: "t1" }, { isInvitation: true, role: "ADMIN" }, { status: "APPROVED", role: "ADMIN" }, { setupToken: "test-setup-token" }];
  for (const [i, extra] of tries.entries()) {
    const username = `sneaky${i}`;
    await call("POST", "/api/auth/register", { name: "Sneaky", username, email: `${username}@example.test`, password: PASSWORD, ...extra });
    const saved: any = await db.collection("users").findOne({ username });
    const place = await membership(saved._id);
    assert.equal(place.role, "JUNIOR"); assert.equal(place.status, "PENDING"); assert.ok(!place.teamId); assert.equal(saved.role, undefined);
    assert.equal(await db.collection("organizationmembers").countDocuments({ userId: saved._id }), 0);
    assert.equal((await login(username)).status, 403);
  }
});
test("registration refuses values that are not plain text", async () => {
  const ok = { name: "A", username: "typed", email: "typed@example.test", password: PASSWORD };
  for (const bad of [{ username: { $ne: null } }, { email: { $gt: "" } }, { name: { a: 1 } }, { password: { length: 10 } }, { email: "no-at-sign" }, { username: "a b" }, { password: "short" }, { password: "x".repeat(73) }])
    assert.equal((await call("POST", "/api/auth/register", { ...ok, ...bad })).status, 400, JSON.stringify(bad));
});

// ─── Invitations ──────────────────────────────────────────────────────────────
test("nobody can invite above their own level", async () => {
  assert.equal((await call("POST", "/api/invitations", { role: "SUPER_ADMIN", usedLimit: 1 }, root1)).status, 403);
  assert.equal((await call("POST", "/api/invitations", { role: "ADMIN", usedLimit: 1 }, admin)).status, 403);
  assert.equal((await call("POST", "/api/invitations", { role: "PROJECT_MANAGER", usedLimit: 1 }, pm)).status, 403);
  assert.equal((await call("POST", "/api/invitations", { role: "JUNIOR", usedLimit: 1 }, member)).status, 403);
});
test("a manager cannot read or revoke an administrator's invitation link", async () => {
  const inv = (await call("POST", "/api/invitations", { role: "ADMIN", usedLimit: 1 }, root1)).body;
  assert.ok(!(await call("GET", "/api/invitations", undefined, pm)).raw.includes(inv.id));
  assert.equal((await call("POST", `/api/invitations/${inv.id}/revoke`, {}, pm)).status, 404);
});
test("an invitation works for its address only, and once even when used at the same moment", async () => {
  const bound = (await call("POST", "/api/invitations", { role: "DEVELOPER", usedLimit: 1, email: "invited@example.test" }, admin)).body;
  assert.equal((await call("POST", "/api/auth/register", { name: "X", username: "thief", email: "thief@example.test", password: PASSWORD, inviteToken: bound.id })).status, 403);
  const inv = (await call("POST", "/api/invitations", { role: "DEVELOPER", usedLimit: 1 }, admin)).body;
  const all = await Promise.all([1, 2, 3, 4].map((n) => call("POST", "/api/auth/register", { name: "R", username: `racer${n}`, email: `racer${n}@example.test`, password: PASSWORD, inviteToken: inv.id, role: "ADMIN" })));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 400, 400, 400]);
  const joined = await db.collection("users").find({ username: /^racer/ }).toArray();
  assert.deepEqual(await Promise.all(joined.map(async (u: any) => (await membership(u._id)).role)), ["DEVELOPER"]);
});

// ─── Sign-in and sessions ─────────────────────────────────────────────────────
test("sign-in matches names exactly and refuses anything but text", async () => {
  for (const name of ["r.*", "roo.", ".*", "^root$", { $ne: null }, ["root"]]) assert.equal((await login(name)).status, 400, JSON.stringify(name));
  assert.equal((await login("root", { $ne: null })).status, 400);
  assert.equal((await login("ROOT@example.test")).status, 200);
  await db.collection("users").updateOne({ _id: outsider.id as any }, { $set: { username: " outsider " } });
  assert.equal((await login("outsider")).status, 200, "accounts saved with stray spaces keep working");
  await db.collection("users").updateOne({ _id: outsider.id as any }, { $set: { username: "outsider" } });
});
test("no answer contains a password hash or token", async () => {
  await giveResetToken(member, 60_000);
  const answers = [await login("member"), await call("GET", "/api/auth/session", undefined, member), await call("GET", "/api/users", undefined, root1),
    await call("PUT", `/api/users/${member.id}/status`, { status: "APPROVED" }, admin), await call("PUT", `/api/users/${member.id}/role`, { role: "DEVELOPER" }, admin),
    await call("PUT", `/api/users/${member.id}/details`, { teamId: "none" }, admin)];
  for (const a of answers) { assert.equal(a.status, 200, a.raw); assert.doesNotMatch(a.raw, /passwordHash|resetToken|\$2[aby]\$/); }
});
test("the session cookie is protected and only its hash is stored", async () => {
  const l = await login("member");
  assert.match(l.headers.get("set-cookie")!, /HttpOnly/i); assert.match(l.headers.get("set-cookie")!, /Secure/i); assert.match(l.headers.get("set-cookie")!, /SameSite=Strict/i);
  const token = l.cookie.split("=")[1];
  assert.equal(await db.collection("sessions").countDocuments({ _id: token as any }), 0);
  assert.equal(await db.collection("sessions").countDocuments({ _id: sha(token) as any }), 1);
  assert.equal((await call("GET", "/api/auth/session", undefined, { cookie: `session_token=${sha(token)}` })).status, 401);
});
test("signing out ends the session on the server", async () => {
  const l = await login("member");
  assert.equal((await call("POST", "/api/auth/logout", {}, l)).status, 200);
  assert.equal((await call("GET", "/api/auth/session", undefined, l)).status, 401);
});
test("guessing one account's password is stopped, also from many addresses", async () => {
  const victim = await person("victim", "JUNIOR");
  const ip = { "x-forwarded-for": "10.99.0.1" };
  for (let i = 0; i < 9; i++) await login("victim", "wrong-password", { "x-forwarded-for": "10.99.0.1" });
  await login("victim", "wrong-password", ip);
  assert.equal((await login("victim", PASSWORD, ip)).status, 429);
  assert.equal((await login("victim")).status, 200, "the owner can still sign in from elsewhere");
  await db.collection("loginfailures").updateOne({ _id: sha("victim") as any }, { $set: { count: 50, expiresAt: new Date(Date.now() + 60_000) } }, { upsert: true });
  assert.equal((await login("victim")).status, 429);
  await db.collection("loginfailures").deleteMany({});
});

// ─── Password reset ───────────────────────────────────────────────────────────
test("a reset token cannot be replaced by a database instruction", async () => {
  await giveResetToken(admin2, 60_000);
  for (const token of [{ $ne: null }, { $gt: "" }, { $regex: ".*" }, ["x"], "", null, true]) assert.equal((await call("POST", "/api/auth/reset-password", { token, newPassword: "taken-over-1" })).status, 400);
  assert.equal((await login("admin2", "taken-over-1")).status, 400);
  assert.equal((await login("admin2")).status, 200);
});
test("a reset token works once, ends all sessions, and is stored only as a hash", async () => {
  const p = await person("forgetful", "JUNIOR");
  await call("POST", "/api/auth/forgot-password", { email: "forgetful@example.test" });
  const saved: any = await db.collection("users").findOne({ username: "forgetful" });
  assert.match(saved.resetToken, /^[a-f0-9]{64}$/);
  assert.ok(Date.parse(saved.resetTokenExpiry) <= Date.now() + 3_600_000);
  assert.equal((await call("POST", "/api/auth/reset-password", { token: saved.resetToken, newPassword: "from-the-database-1" })).status, 400, "the stored value must be useless");
  const token = await giveResetToken(p, 60_000);
  const both = await Promise.all(["new-password-1", "new-password-2"].map((newPassword) => call("POST", "/api/auth/reset-password", { token, newPassword })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await call("POST", "/api/auth/reset-password", { token, newPassword: "again-again-1" })).status, 400);
  assert.equal((await call("GET", "/api/auth/session", undefined, p)).status, 401);
  assert.equal((await login("forgetful")).status, 400, "the old password must stop working");
  assert.equal((await login("forgetful", both[0].status === 200 ? "new-password-1" : "new-password-2")).status, 200);
});
test("an expired reset token is refused", async () => {
  const token = await giveResetToken(member, -1000);
  assert.equal((await call("POST", "/api/auth/reset-password", { token, newPassword: "too-late-1234" })).status, 400);
  assert.equal((await login("member")).status, 200);
});
test("asking for a reset does not reveal whether an account exists", async () => {
  const time = async (email: string) => { const t = Date.now(); const r = await call("POST", "/api/auth/forgot-password", { email }); return { ms: Date.now() - t, status: r.status, raw: r.raw }; };
  const [yes, no] = await Promise.all([time("admin@example.test"), time("nobody@example.test")]);
  assert.equal(yes.status, 200); assert.equal(yes.raw, no.raw); assert.ok(Math.abs(yes.ms - no.ms) < 500, `${yes.ms} ms and ${no.ms} ms`);
});

// ─── Roles ────────────────────────────────────────────────────────────────────
test("nobody can raise their own role", async () => {
  for (const p of [member, pm, admin, root1]) {
    const role = await roleOf(p);
    for (const [url, body] of [[`/api/users/${p.id}/role`, { role: "SUPER_ADMIN" }], [`/api/users/${p.id}/details`, { role: "SUPER_ADMIN" }], [`/api/users/${p.id}/role`, { role: "ADMIN" }], [`/api/users/${p.id}/details`, { role: "ADMIN" }]] as const) await call("PUT", url, body, p);
    assert.equal(await roleOf(p), role, p.username);
  }
});
test("nobody can hand out or touch a role at or above their own", async () => {
  const refused: [Person, string, string, unknown][] = [
    [admin, "PUT", `/api/users/${member.id}/role`, { role: "SUPER_ADMIN" }], [admin, "PUT", `/api/users/${member.id}/role`, { role: "ADMIN" }],
    [admin, "PUT", `/api/users/${root1.id}/role`, { role: "JUNIOR" }], [admin, "PUT", `/api/users/${root1.id}/status`, { status: "INACTIVE" }],
    [admin, "DELETE", `/api/users/${root1.id}`, undefined], [admin, "DELETE", `/api/users/${admin2.id}`, undefined],
    [pm, "PUT", `/api/users/${member.id}/details`, { role: "ADMIN" }], [pm, "PUT", `/api/users/${member.id}/details`, { role: "PROJECT_MANAGER" }],
    [pm, "PUT", `/api/users/${admin.id}/status`, { status: "INACTIVE" }], [pm, "PUT", `/api/users/${pm2.id}/status`, { status: "INACTIVE" }],
    [pm, "DELETE", `/api/users/${member.id}`, undefined], [member, "DELETE", `/api/users/${outsider.id}`, undefined],
    [member, "PUT", `/api/users/${outsider.id}/status`, { status: "INACTIVE" }], [member, "PUT", `/api/users/${member.id}/details`, { teamId: "none" }],
    [root1, "DELETE", `/api/users/${root1.id}`, undefined], [root1, "PUT", `/api/users/${root1.id}/status`, { status: "INACTIVE" }],
  ];
  for (const [who, method, url, body] of refused) { const r = await call(method, url, body, who); assert.ok([400, 403].includes(r.status), `${who.username} ${method} ${url} gave ${r.status}`); }
  assert.deepEqual(await Promise.all([root1, admin, admin2, pm, pm2, member, outsider].map(roleOf)), ["SUPER_ADMIN", "ADMIN", "ADMIN", "PROJECT_MANAGER", "PROJECT_MANAGER", "DEVELOPER", "DEVELOPER"]);
});
test("allowed role changes still work, and deactivating someone signs them out", async () => {
  const p = await person("changing", "JUNIOR");
  assert.equal((await call("PUT", `/api/users/${p.id}/role`, { role: "PROJECT_MANAGER" }, admin)).status, 200);
  assert.equal((await call("PUT", `/api/users/${p.id}/role`, { role: "SUPER_ADMIN" }, root1)).status, 200);
  assert.equal((await call("PUT", `/api/users/${p.id}/role`, { role: "DEVELOPER" }, root1)).status, 200);
  assert.equal((await call("PUT", `/api/users/${p.id}/status`, { status: "INACTIVE" }, pm)).status, 200);
  assert.ok([401, 403].includes((await call("GET", "/api/projects", undefined, p)).status));
  assert.equal(await db.collection("sessions").countDocuments({ userId: p.id }), 0);
});
test("the security log is for administrators and records what happened", async () => {
  assert.equal((await call("GET", "/api/audit-logs", undefined, pm)).status, 403);
  const r = await call("GET", "/api/audit-logs?limit=500", undefined, admin);
  assert.equal(r.status, 200);
  const actions = new Set(r.body.data.map((e: any) => e.action));
  for (const a of ["login.failed", "login.succeeded", "user.role_changed", "user.status_changed", "password.reset"]) assert.ok(actions.has(a), a);
  assert.ok(!r.raw.includes(PASSWORD));
});

// ─── Access to other people's work ────────────────────────────────────────────
test("every API address needs a sign-in, except the public ones", async () => {
  const urls: [string, string][] = [["GET", "/api/users"], ["GET", "/api/projects"], ["POST", "/api/projects"], ["GET", `/api/projects/${project.id}`], ["PUT", `/api/projects/${project.id}`], ["DELETE", `/api/projects/${project.id}`],
    ["GET", `/api/projects/${project.id}/activities`], ["GET", `/api/projects/${project.id}/mentionable`], ["GET", `/api/projects/${project.id}/hours/export`], ["GET", "/api/tasks"], ["POST", "/api/tasks"], ["GET", `/api/tasks/${task.id}`], ["PUT", `/api/tasks/${task.id}`],
    ["DELETE", `/api/tasks/${task.id}`], ["POST", `/api/tasks/${task.id}/log-hours`], ["GET", `/api/comments?taskId=${task.id}`], ["POST", "/api/comments"], ["PUT", `/api/comments/${comment.id}`], ["DELETE", `/api/comments/${comment.id}`],
    ["GET", "/api/teams"], ["POST", "/api/teams"], ["GET", "/api/invitations"], ["POST", "/api/invitations"], ["GET", "/api/notifications"], ["POST", "/api/notifications/read-all"], ["GET", "/api/workspace/recent-assignees"], ["POST", "/api/cloudinary/upload"],
    ["POST", "/api/cloudinary/sign"], ["POST", "/api/cloudinary/delete"], ["GET", "/api/trash"], ["POST", "/api/ai/generate"], ["GET", "/api/audit-logs"], ["POST", "/api/auth/logout-all"]];
  for (const [m, u] of urls) assert.equal((await call(m, u, m === "GET" ? undefined : {})).status, 401, `${m} ${u}`);
});
test("people outside a project cannot see or change anything in it", async () => {
  const tries: [string, string, unknown?][] = [["GET", `/api/projects/${project.id}`], ["PUT", `/api/projects/${project.id}`, { name: "Mine" }], ["DELETE", `/api/projects/${project.id}`], ["GET", `/api/projects/${project.id}/activities`],
    ["GET", `/api/projects/${project.id}/mentionable`], ["GET", `/api/projects/${project.id}/hours/export`], ["GET", `/api/tasks/${task.id}`], ["PUT", `/api/tasks/${task.id}`, { title: "Mine" }], ["DELETE", `/api/tasks/${task.id}`],
    ["POST", `/api/tasks/${task.id}/log-hours`, { hours: 5 }], ["GET", `/api/comments?taskId=${task.id}`], ["POST", "/api/comments", { taskId: task.id, content: "hi" }], ["PUT", `/api/comments/${comment.id}`, { resolved: true }], ["PUT", `/api/comments/${comment.id}`, { content: "changed" }],
    ["DELETE", `/api/comments/${comment.id}`], ["POST", "/api/tasks", { projectId: project.id, title: "x", category: "QA", dueDate: "2030-01-01" }], ["POST", "/api/files/confirm", { projectId: project.id, name: "a", url: "https://example.test/a.pdf", category: "Docs" }]];
  for (const [m, u, b] of tries) { const r = await call(m, u, b, outsider); assert.equal(r.status, 403, `${m} ${u} gave ${r.status} ${r.raw.slice(0, 120)}`); }
  for (const u of ["/api/projects", "/api/tasks", `/api/tasks?projectId=${project.id}`]) assert.ok(!(await call("GET", u, undefined, outsider)).raw.includes("Secret"), u);
  assert.equal((await call("GET", `/api/tasks/${task.id}`, undefined, member)).status, 200, "members keep their access");
  assert.equal((await call("GET", `/api/comments?taskId=${task.id}`, undefined, member)).body.length, 1);
});
test("protected fields cannot be slipped into an update", async () => {
  const before: any = await db.collection("projects").findOne({ _id: project.id });
  assert.equal((await call("PUT", `/api/projects/${project.id}`, { name: "Secret project", ownerId: outsider.id, deleted: true, files: [{ id: "x", url: "javascript:alert(1)" }], _id: "other" }, root1)).status, 200);
  const p: any = await db.collection("projects").findOne({ _id: project.id });
  assert.equal(p.ownerId, before.ownerId); assert.ok(!p.deleted); assert.equal(p.files?.length ?? 0, 0);
  assert.equal((await call("PUT", `/api/tasks/${task.id}`, { status: "Review", projectId: otherProject.id, timeLogs: [{ hours: 999 }], deleted: true }, member)).status, 200);
  const t: any = await db.collection("tasks").findOne({ _id: task.id });
  assert.equal(t.status, "Review"); assert.equal(t.projectId, project.id); assert.ok(!t.deleted); assert.equal(t.timeLogs?.length ?? 0, 0);
});
test("logged hours must be sensible", async () => {
  for (const hours of [-1, 0, "abc", 1e9, { $gt: 1 }]) assert.equal((await call("POST", `/api/tasks/${task.id}/log-hours`, { hours }, member)).status, 400, String(hours));
  assert.ok((await call("POST", `/api/tasks/${task.id}/log-hours`, { hours: 1.5, note: "work" }, member)).status < 300);
});
test("a notification can be marked read only by its owner", async () => {
  await db.collection("notifications").insertOne({ _id: "n-test" as any, workspaceId: "ws_main", userId: member.id, title: "t", message: "m", read: false, createdAt: new Date().toISOString() } as any);
  assert.equal((await call("PUT", "/api/notifications/n-test/read", {}, outsider)).status, 404);
  assert.equal((await call("PUT", "/api/notifications/n-test/read", {}, member)).status, 200);
});
test("the trash shows and changes only what the person may reach", async () => {
  const p = (await call("POST", "/api/projects", { name: "Trashed secret", members: [member.id] }, root1)).body;
  assert.equal((await call("DELETE", `/api/projects/${p.id}`, undefined, root1)).status, 200);
  assert.ok(!(await call("GET", "/api/trash", undefined, outsider)).raw.includes("Trashed secret"));
  assert.ok((await call("GET", "/api/trash", undefined, member)).raw.includes("Trashed secret"));
  for (const who of [outsider, member]) {
    assert.equal((await call("DELETE", `/api/trash/delete/project/${p.id}`, undefined, who)).status, 403);
    assert.equal((await call("POST", `/api/trash/restore/project/${p.id}`, {}, who)).status, 403);
  }
  assert.equal((await call("DELETE", `/api/trash/delete/project/${project.id}`, undefined, root1)).status, 404, "a live project must not be deletable through the trash");
  assert.equal((await call("POST", `/api/trash/restore/project/${p.id}`, {}, root1)).status, 200);
});
test("email addresses are shown to managers only", async () => {
  assert.ok(!(await call("GET", "/api/users", undefined, member)).raw.includes("@example.test"));
  assert.ok((await call("GET", "/api/users", undefined, pm)).raw.includes("@example.test"));
  assert.ok(!(await call("GET", `/api/projects/${project.id}/mentionable`, undefined, member)).raw.includes("@example.test"));
});

// ─── Files and links ──────────────────────────────────────────────────────────
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64").toString("base64");
test("uploads must be real files of an allowed kind", async () => {
  const bad = [["a.png", "https://example.test/a.png"], ["a.png", "C:/Windows/win.ini"], ["a.png", "file:///etc/passwd"], ["a.png", png], ["a.html", `data:text/html;base64,${png}`], ["a.svg", `data:image/svg+xml;base64,${png}`],
    ["a.png", `data:image/png;base64,${Buffer.from("<script>alert(1)</script>").toString("base64")}`], ["a.pdf", `data:application/pdf;base64,${png}`], ["a.png", { $ne: 1 }]] as const;
  for (const [filename, base64Data] of bad) assert.equal((await call("POST", "/api/cloudinary/upload", { filename, base64Data }, member)).status, 400, `${filename} ${String(base64Data).slice(0, 40)}`);
  const good = await call("POST", "/api/cloudinary/upload", { filename: "a.png", base64Data: `data:image/png;base64,${png}` }, member);
  assert.equal(good.status, 503, "a good file passes the checks and stops only because storage is not set up in tests");
});
test("stored files can be deleted by managers only", async () => {
  assert.equal((await call("POST", "/api/cloudinary/delete", { url: "https://res.cloudinary.com/x/image/upload/v1/projectflow_workspace/a.png" }, member)).status, 403);
});
test("links that could run code are refused", async () => {
  for (const url of ["javascript:alert(1)", "data:text/html,<script>1</script>", "JaVaScRiPt:alert(1)", " javascript:alert(1)"]) {
    assert.equal((await call("POST", "/api/files/confirm", { projectId: project.id, name: "a", url, category: "Docs" }, root1)).status, 400, url);
    assert.equal((await call("PUT", `/api/projects/${project.id}`, { coverImageUrl: url }, root1)).status, 400, url);
    assert.equal((await call("PUT", `/api/tasks/${task.id}`, { images: [url] }, member)).status, 400, url);
  }
});

// ─── The server itself ────────────────────────────────────────────────────────
test("database instructions are refused anywhere in a request", async () => {
  assert.equal((await call("PUT", `/api/projects/${project.id}`, { $set: { ownerId: "x" } }, root1)).status, 400);
  assert.equal((await call("PUT", `/api/tasks/${task.id}`, { assignees: [{ userId: { $ne: 1 } }] }, member)).status, 400);
  assert.equal((await call("GET", "/api/comments?taskId[$ne]=1", undefined, member)).status, 400);
});
test("changes sent from another website are refused", async () => {
  const evil = { origin: "https://evil.test" };
  assert.equal((await call("POST", "/api/projects", { name: "forged" }, root1, evil)).status, 403);
  assert.equal((await call("GET", "/api/projects", undefined, root1, evil)).headers.get("access-control-allow-origin"), null);
  assert.equal((await call("POST", "/api/notifications/read-all", {}, member, { origin: base })).status, 200);
});
test("answers carry the protective headers and keep internals private", async () => {
  const r = await call("GET", "/api/auth/session");
  assert.match(r.headers.get("content-security-policy") ?? "", /script-src 'self';.*frame-ancestors 'none'/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff"); assert.ok(r.headers.get("strict-transport-security")); assert.equal(r.headers.get("x-powered-by"), null); assert.equal(r.headers.get("cache-control"), "no-store");
  const broken = await call("POST", "/api/auth/login", "{not json");
  assert.equal(broken.status, 400); assert.doesNotMatch(broken.raw, /SyntaxError|node_modules|at JSON/);
});
test("a made-up address does not get around the limits when there is no proxy", async () => {
  const { child, url } = await start({ TRUST_PROXY: "0" });
  try {
    const got = [];
    for (let i = 0; i < 14; i++) got.push((await call("POST", "/api/auth/reset-password", { token: "x", newPassword: "whatever-123" }, null, { "x-forwarded-for": `172.16.0.${i}` }, url)).status);
    assert.ok(got.includes(429), got.join(" "));
  } finally { child.kill(); }
});
test("while the database is down, requests are refused instead of using a local file", async () => {
  const { child, url } = await withoutDatabase;
  try {
    for (const address of ["/api/auth/register", "/API/auth/register"]) assert.equal((await call("POST", address, { name: "A", username: "local", email: "local@example.test", password: PASSWORD, setupToken: "test-setup-token" }, null, {}, url)).status, 503);
  } finally { child.kill(); }
});
test("the server log holds no secrets", () => {
  assert.ok(!log.includes(PASSWORD)); assert.ok(!log.includes("test-setup-token")); assert.doesNotMatch(log, /mongodb:\/\/|\$2[aby]\$/);
});
