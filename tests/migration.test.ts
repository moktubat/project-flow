import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { startApp } from "./helpers.js";

const PASSWORD = "a long test password";
const at = "2026-06-10T00:00:00.000Z";
// The oldest accounts have this kind of hash. Signing in replaces it.
const passwordHash = crypto.createHash("sha256").update(PASSWORD).digest("hex");
const account = (id: string, role: string, status = "APPROVED", teamId?: string) => ({ id, name: id, username: id, email: `${id}@example.test`, role, status, ...(teamId ? { teamId } : {}), passwordHash, createdAt: at });
const users = [account("boss", "SUPER_ADMIN"), account("dev", "DEVELOPER", "APPROVED", "team1"), account("waiting", "JUNIOR", "PENDING"), account("blocked", "ADMIN", "INACTIVE")];
const old = {
  projects: [{ id: "p1", name: "Old project", priority: "Low", ownerId: "boss", members: ["boss", "dev"], tags: [], files: [] }],
  tasks: [{ id: "t1", projectId: "p1", title: "Old task", status: "To Do", priority: "Low", category: "QA", dueDate: "2030-01-01", assignees: [{ userId: "dev" }], timeLogs: [] }],
  teams: [{ id: "team1", name: "Old team", description: "", leadId: "dev", membersCount: 1 }],
  comments: [{ id: "c1", taskId: "t1", userId: "dev", userName: "dev", userRole: "DEVELOPER", content: "Old comment", createdAt: at }],
  notifications: [{ id: "n1", userId: "dev", type: "assignment", message: "Old message", isRead: false, createdAt: at }],
  activities: [{ id: "a1", projectId: "p1", userId: "dev", userName: "dev", action: "task_created", details: "Old activity", createdAt: at }],
};
const mongoRows = (rows: any[]) => rows.map(({ id, ...r }) => ({ _id: id, ...r }));

for (const kind of ["MongoDB", "the local file"] as const) {
  test(`data from before workspaces keeps working, in ${kind}`, { timeout: 120_000 }, async () => {
    const app = await startApp(kind === "MongoDB"
      ? { seed: async (db) => {
        await db.collection("users").insertMany(mongoRows(users) as any);
        for (const [name, rows] of Object.entries(old)) await db.collection(name).insertMany(mongoRows(rows) as any);
        await db.collection("workspacemetas").insertOne({ _id: "singleton" as any, recentAssignees: ["dev"] } as any);
      } }
      : { local: { ...old, users, invitations: [], sessions: [], workspaceRecentAssignees: ["dev"] } });
    try {
      const login = async (who: string) => app.call("POST", "/api/auth/login", { usernameOrEmail: who, password: PASSWORD });
      const [boss, dev, waiting, blocked] = [await login("boss"), await login("dev"), await login("waiting"), await login("blocked")];
      assert.deepEqual([boss, dev, waiting, blocked].map((r) => r.status), [200, 200, 403, 403]);
      assert.equal(boss.body.user.role, "SUPER_ADMIN"); assert.equal(boss.body.workspace.organizationRole, "OWNER");
      assert.equal(dev.body.user.role, "DEVELOPER"); assert.equal(dev.body.user.teamId, "team1"); assert.equal(dev.body.workspace.organizationRole, "MEMBER");
      const get = async (url: string, who = boss) => JSON.stringify((await app.call("GET", url, undefined, who.cookie)).body);
      for (const [url, words] of [["/api/projects", "Old project"], ["/api/tasks", "Old task"], ["/api/teams", "Old team"], ["/api/comments?taskId=t1", "Old comment"], ["/api/workspace/activity", "Old activity"], ["/api/workspace/recent-assignees", "dev"], ["/api/users", "waiting"]]) assert.ok((await get(url)).includes(words), url);
      assert.ok((await get("/api/notifications", dev)).includes("Old message"));
      // Two workspaces side by side, also in the local file.
      const ws = (await app.call("POST", "/api/workspaces", { organizationId: "org_main", name: "Second" }, boss.cookie)).body.id;
      assert.equal((await app.call("POST", "/api/projects", { name: "New project" }, boss.cookie, ws)).status, 201);
      assert.ok(!(await get("/api/projects")).includes("New project"));
      const second = JSON.stringify((await app.call("GET", "/api/projects", undefined, boss.cookie, ws)).body);
      assert.ok(second.includes("New project") && !second.includes("Old project"));
      assert.equal((await app.call("PUT", "/api/users/waiting/status", { status: "APPROVED" }, boss.cookie)).status, 200);
      assert.equal((await login("waiting")).status, 200);
      if (kind === "MongoDB") for (const [name, rows] of Object.entries(old)) assert.equal(await app.db.collection(name).countDocuments({ workspaceId: "ws_main", _id: rows[0].id as any }), 1, name);
    } finally { await app.stop(); }
  });
}
test("starting again gives nobody their access back", { timeout: 120_000 }, async () => {
  const app = await startApp({ seed: async (db) => {
    await db.collection("users").insertMany([{ ...mongoRows([account("removed", "SUPER_ADMIN")])[0], workspacesReady: true }, ...mongoRows([account("boss", "SUPER_ADMIN")])] as any);
    await db.collection("memberships").insertOne({ _id: "ws_other:removed" as any, workspaceId: "ws_other", organizationId: "org_other", userId: "removed", role: "JUNIOR", status: "APPROVED", createdAt: at } as any);
  } });
  try {
    assert.equal(await app.db.collection("memberships").countDocuments({ _id: "ws_main:removed" as any }), 0);
    assert.equal(await app.db.collection("memberships").countDocuments({ _id: "ws_main:boss" as any }), 1);
  } finally { await app.stop(); }
});
