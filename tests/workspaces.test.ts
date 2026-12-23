import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

type Person = { id: string; cookie: string };
let app: Awaited<ReturnType<typeof startApp>>;
let owner: Person, dev: Person, tenant: Person;
/** Workspace B is in another organization. "tenant" is its super admin and has nothing to do with the main workspace. */
let b: string, orgB: string;
let project: any, task: any, comment: any, team: any, invite: any, file: any;
const MAIN = "ws_main";
const as = (who: Person, workspaceId = "") => (method: string, url: string, body?: unknown) => app.call(method, url, body, who.cookie, workspaceId);
const join = async (who: Person, workspaceId: string, role: string) => {
  const link = (await as(owner, workspaceId)("POST", "/api/invitations", { role, usedLimit: 1 })).body.id;
  return as(who)("POST", `/api/invitations/${link}/accept`, {});
};

before(async () => {
  app = await startApp();
  owner = await app.person("root"); dev = await app.person("dev", "DEVELOPER");
  const made = await as(owner)("POST", "/api/organizations", { name: "Client" });
  assert.equal(made.status, 201); orgB = made.body.organization.id; b = made.body.workspace.id;
  const link = (await as(owner, b)("POST", "/api/invitations", { role: "ADMIN", usedLimit: 1 })).body.id;
  assert.equal((await app.call("POST", "/api/auth/register", { name: "Tenant", username: "tenant", email: "tenant@example.test", password: app.password, inviteToken: link })).status, 201);
  const signedIn = await app.call("POST", "/api/auth/login", { usernameOrEmail: "tenant", password: app.password });
  tenant = { id: signedIn.body.user.id, cookie: signedIn.cookie };
  assert.equal((await as(owner, b)("PUT", `/api/users/${tenant.id}/role`, { role: "SUPER_ADMIN" })).status, 200);

  const main = as(owner, MAIN);
  project = (await main("POST", "/api/projects", { name: "Hidden project", members: [owner.id, dev.id] })).body;
  task = (await main("POST", "/api/tasks", { projectId: project.id, title: "Hidden task", category: "QA", dueDate: "2030-01-01" })).body;
  comment = (await main("POST", "/api/comments", { taskId: task.id, content: "Hidden comment" })).body;
  team = (await main("POST", "/api/teams", { name: "Hidden team", leadId: dev.id })).body;
  invite = (await main("POST", "/api/invitations", { role: "JUNIOR", usedLimit: 1, email: "hidden@example.test" })).body;
  file = (await main("POST", "/api/files/confirm", { projectId: project.id, name: "Hidden file", url: "https://example.test/a.pdf", category: "Docs" })).body;
  assert.ok(project.id && task.id && comment.id && team.id && invite.id && file.id);
}, { timeout: 120_000 });
after(() => app?.stop());

test("a super admin of another workspace sees nothing of this one", async () => {
  for (const url of ["/api/projects", "/api/tasks", "/api/teams", "/api/users", "/api/invitations", "/api/trash", "/api/notifications", "/api/audit-logs?limit=500", "/api/workspace/activity", "/api/workspace/recent-assignees", "/api/workspaces"]) {
    const r = await as(tenant)("GET", url);
    assert.equal(r.status, 200, url);
    const raw = JSON.stringify(r.body);
    for (const secret of ["Hidden", project.id, task.id, team.id, invite.id, dev.id, MAIN]) assert.ok(!raw.includes(secret), `${url} shows ${secret}`);
  }
});
test("a super admin of another workspace cannot read or change anything by its id", async () => {
  await as(owner, MAIN)("POST", "/api/projects", { name: "Trash me" }).then((r) => as(owner, MAIN)("DELETE", `/api/projects/${r.body.id}`));
  const trashed = (await as(owner, MAIN)("GET", "/api/trash")).body.projects[0].id;
  const count = () => Promise.all(["projects", "tasks", "comments", "teams", "invitations", "memberships"].map(async (c) => JSON.stringify(await app.db.collection(c).find({ workspaceId: MAIN }).sort({ _id: 1 }).toArray())));
  const before = await count();
  const tries: [string, string, unknown?][] = [
    ["GET", `/api/projects/${project.id}`], ["PUT", `/api/projects/${project.id}`, { name: "x" }], ["DELETE", `/api/projects/${project.id}`], ["GET", `/api/projects/${project.id}/activities`], ["GET", `/api/projects/${project.id}/mentionable`], ["GET", `/api/projects/${project.id}/hours/export`],
    ["GET", `/api/tasks?projectId=${project.id}`], ["GET", `/api/tasks/${task.id}`], ["PUT", `/api/tasks/${task.id}`, { title: "x" }], ["DELETE", `/api/tasks/${task.id}`], ["POST", `/api/tasks/${task.id}/log-hours`, { hours: 1 }], ["POST", "/api/tasks", { projectId: project.id, title: "x", category: "QA", dueDate: "2030-01-01" }],
    ["GET", `/api/comments?taskId=${task.id}`], ["POST", "/api/comments", { taskId: task.id, content: "x" }], ["PUT", `/api/comments/${comment.id}`, { content: "x" }], ["DELETE", `/api/comments/${comment.id}`],
    ["PUT", `/api/teams/${team.id}`, { name: "x" }], ["DELETE", `/api/teams/${team.id}`], ["POST", `/api/invitations/${invite.id}/revoke`, {}],
    ["PUT", `/api/users/${dev.id}/status`, { status: "INACTIVE" }], ["PUT", `/api/users/${dev.id}/details`, { role: "JUNIOR" }], ["PUT", `/api/users/${dev.id}/role`, { role: "JUNIOR" }], ["DELETE", `/api/users/${dev.id}`],
    ["POST", "/api/files/confirm", { projectId: project.id, name: "a", url: "https://example.test/b.pdf", category: "Docs" }], ["DELETE", `/api/files/${file.id}?projectId=${project.id}`],
    ["POST", `/api/trash/restore/project/${trashed}`, {}], ["DELETE", `/api/trash/delete/project/${trashed}`],
    ["GET", "/api/organizations/org_main"], ["PUT", "/api/organizations/org_main", { name: "x" }], ["PUT", `/api/organizations/org_main/members/${dev.id}`, { role: "MEMBER" }], ["PUT", `/api/workspaces/${MAIN}`, { name: "x" }], ["DELETE", `/api/workspaces/${MAIN}`], ["POST", `/api/workspaces/${MAIN}/members`, { userId: tenant.id, role: "ADMIN" }], ["POST", "/api/workspaces", { organizationId: "org_main", name: "x" }],
  ];
  for (const [m, u, body] of tries) { const r = await as(tenant)(m, u, body); assert.equal(r.status, 404, `${m} ${u} gave ${r.status} ${JSON.stringify(r.body)}`); }
  assert.deepEqual(await count(), before);
});
test("people and teams of another workspace cannot be pulled into work", async () => {
  const mine = as(tenant);
  assert.equal((await mine("POST", "/api/projects", { name: "Mine", members: [dev.id] })).status, 400);
  assert.equal((await mine("POST", "/api/teams", { name: "Mine", leadId: dev.id })).status, 400);
  assert.equal((await mine("POST", "/api/invitations", { role: "JUNIOR", teamId: team.id })).status, 400);
  const p = (await mine("POST", "/api/projects", { name: "Mine" })).body;
  const t = (await mine("POST", "/api/tasks", { projectId: p.id, title: "T", category: "QA", dueDate: "2030-01-01", assignees: [{ userId: dev.id }, { teamId: team.id }], dependencies: [{ taskId: task.id }] })).body;
  assert.equal(t.assignees.length, 0); assert.equal(t.dependencies.length, 0);
  await mine("POST", "/api/comments", { taskId: t.id, content: "@dev hello" });
  assert.equal(await app.db.collection("notifications").countDocuments({ userId: dev.id, workspaceId: b }), 0);
});
test("asking for a workspace you are not in is refused, and records cannot be moved", async () => {
  for (const id of [b, "ws_none", "*", '{"$ne":1}']) { const r = await as(dev, id)("GET", "/api/projects"); assert.equal(r.status, 403, id); assert.equal(r.body.code, "WORKSPACE_UNAVAILABLE"); }
  await as(owner, MAIN)("PUT", `/api/projects/${project.id}`, { name: "Hidden project", workspaceId: b });
  assert.equal(((await app.db.collection("projects").findOne({ _id: project.id })) as any).workspaceId, MAIN);
  assert.equal((await as(owner, b)("GET", `/api/projects/${project.id}`)).status, 404, "being in both workspaces does not mix them");
});
test("a role counts only in its own workspace", async () => {
  assert.equal((await join(dev, b, "JUNIOR")).status, 200);
  assert.equal((await as(tenant)("PUT", `/api/users/${dev.id}/role`, { role: "ADMIN" })).status, 200);
  assert.equal((await as(dev, b)("GET", "/api/auth/session")).body.user.role, "ADMIN");
  assert.equal((await as(dev, MAIN)("GET", "/api/auth/session")).body.user.role, "DEVELOPER");
  assert.equal((await as(dev, b)("GET", "/api/audit-logs")).status, 200);
  assert.equal((await as(dev, MAIN)("GET", "/api/audit-logs")).status, 403);
  assert.equal((await as(dev, MAIN)("GET", "/api/workspace/activity")).status, 403);
});
test("deactivating or removing someone in one workspace leaves the other alone", async () => {
  assert.equal((await as(tenant)("PUT", `/api/users/${dev.id}/status`, { status: "INACTIVE" })).status, 200);
  assert.equal((await as(dev, b)("GET", "/api/projects")).status, 403);
  assert.equal((await as(dev, MAIN)("GET", "/api/projects")).status, 200, "still signed in to the main workspace");
  assert.equal((await join(dev, b, "JUNIOR")).status, 409, "an invitation does not undo a deactivation");
  assert.equal((await as(tenant)("DELETE", `/api/users/${dev.id}`)).status, 200);
  assert.equal((await as(dev, MAIN)("GET", "/api/projects")).status, 200);
  assert.equal(await app.db.collection("users").countDocuments({ _id: dev.id as any }), 1);
});
test("removing someone from their last workspace deletes the account and its sessions", async () => {
  const gone = await app.person("gone");
  assert.equal((await as(owner)("DELETE", `/api/users/${gone.id}`)).status, 200);
  assert.equal(await app.db.collection("users").countDocuments({ _id: gone.id as any }), 0);
  assert.equal(await app.db.collection("organizationmembers").countDocuments({ userId: gone.id }), 0);
  assert.equal((await as(gone)("GET", "/api/projects")).status, 401);
});
test("an invitation link lets an existing account join once, and only the right one", async () => {
  const link = async (extra = {}) => (await as(tenant)("POST", "/api/invitations", { role: "DEVELOPER", usedLimit: 1, ...extra })).body.id;
  const bound = await link({ email: "someone@example.test" });
  assert.equal((await as(dev)("POST", `/api/invitations/${bound}/accept`, {})).status, 403);
  const id = await link();
  assert.equal((await app.call("GET", `/api/invitations/validate/${id}`)).body.invite.workspaceName, "Main workspace");
  assert.equal((await as(tenant)("POST", `/api/invitations/${id}/accept`, {})).status, 409, "a member does not use up the link");
  const answers = await Promise.all([1, 2, 3].map(() => as(dev)("POST", `/api/invitations/${id}/accept`, {})));
  assert.equal(answers.filter((r) => r.status === 200).length, 1);
  assert.equal(await app.db.collection("memberships").countDocuments({ userId: dev.id, workspaceId: b }), 1);
  assert.equal((await app.call("POST", `/api/invitations/${id}/accept`, {})).status, 401);
});
test("organization roles are checked, and nobody can raise their own", async () => {
  assert.equal((await as(dev)("POST", "/api/organizations", { name: "Mine" })).status, 403);
  assert.equal((await as(tenant)("POST", "/api/organizations", { name: "Mine" })).status, 403);
  assert.equal((await as(dev)("POST", "/api/workspaces", { organizationId: "org_main", name: "Mine" })).status, 403);
  assert.equal((await as(dev)("GET", "/api/organizations/org_main")).status, 403);
  const role = (who: Person, id: string, value: string, org = "org_main") => as(who)("PUT", `/api/organizations/${org}/members/${id}`, { role: value });
  assert.equal((await role(dev, dev.id, "OWNER")).status, 403);
  assert.equal((await role(owner, owner.id, "MEMBER")).status, 403);
  assert.equal((await role(owner, dev.id, "KING")).status, 400);
  assert.equal((await role(owner, dev.id, "ADMIN")).status, 200);
  assert.equal((await role(dev, owner.id, "MEMBER")).status, 403, "an administrator cannot demote an owner");
  assert.equal((await as(dev)("POST", `/api/workspaces/${MAIN}/members`, { userId: dev.id, role: "SUPER_ADMIN" })).status, 403);
  assert.equal((await as(owner)("DELETE", `/api/users/${dev.id}`)).status, 409, "someone who runs the organization is not removed by accident");
  assert.equal((await role(owner, dev.id, "OWNER")).status, 200);
  const both = await Promise.all([role(owner, dev.id, "MEMBER"), role(dev, owner.id, "MEMBER")]);
  assert.ok(await app.db.collection("organizationmembers").countDocuments({ organizationId: "org_main", role: "OWNER" }) >= 1, both.map((r) => r.status).join());
  await app.db.collection("organizationmembers").updateOne({ _id: `org_main:${owner.id}` as any }, { $set: { role: "OWNER" } });
  await app.db.collection("organizationmembers").updateOne({ _id: `org_main:${dev.id}` as any }, { $set: { role: "MEMBER" } });
});
test("a workspace can be created, renamed, shared and deleted once it is empty", async () => {
  const ws = (await as(owner)("POST", "/api/workspaces", { organizationId: "org_main", name: "Design" })).body;
  assert.equal((await as(dev, ws.id)("GET", "/api/projects")).status, 403);
  assert.equal((await as(owner)("POST", `/api/workspaces/${ws.id}/members`, { userId: tenant.id, role: "JUNIOR" })).status, 400, "people from outside the organization need an invitation");
  assert.equal((await as(owner)("POST", `/api/workspaces/${ws.id}/members`, { userId: dev.id, role: "TEAM_LEAD" })).status, 201);
  assert.equal((await as(owner)("POST", `/api/workspaces/${ws.id}/members`, { userId: dev.id, role: "ADMIN" })).status, 409);
  const choice = (await as(dev)("GET", "/api/workspaces")).body.workspaces.find((w: any) => w.id === ws.id);
  assert.deepEqual([choice.role, choice.unread], ["TEAM_LEAD", 1]);
  assert.equal((await as(owner)("PUT", `/api/workspaces/${ws.id}`, { name: "Studio" })).body.name, "Studio");
  const p = (await as(owner, ws.id)("POST", "/api/projects", { name: "P" })).body;
  const remove = () => as(owner)("DELETE", `/api/workspaces/${ws.id}`);
  assert.equal((await remove()).status, 409);
  await as(owner, ws.id)("DELETE", `/api/projects/${p.id}`); assert.equal((await remove()).status, 409, "its trash counts too");
  await as(owner, ws.id)("DELETE", `/api/trash/delete/project/${p.id}`); assert.equal((await remove()).status, 409, "other members count");
  await as(owner, ws.id)("DELETE", `/api/users/${dev.id}`); assert.equal((await remove()).status, 200);
  assert.equal((await as(owner)("DELETE", `/api/workspaces/${MAIN}`)).status, 400);
  for (const c of ["memberships", "notifications", "activities", "teams"]) assert.equal(await app.db.collection(c).countDocuments({ workspaceId: ws.id }), 0, c);
  assert.ok((await as(owner, MAIN)("GET", "/api/projects")).body.length > 0, "the other workspace keeps its projects");
});
test("the main workspace does not learn who signs in to another organization", async () => {
  await app.call("POST", "/api/auth/login", { usernameOrEmail: "tenant", password: "wrong password here" });
  const log = JSON.stringify((await as(owner, MAIN)("GET", "/api/audit-logs?limit=500")).body);
  assert.ok(!log.includes(tenant.id) && !log.includes("Tenant"));
  assert.ok(log.includes(dev.id), "its own members are still shown");
});
test("the activity log shows who changed and deleted what, teams included", async () => {
  const t = (await as(owner, MAIN)("POST", "/api/teams", { name: "Short lived", leadId: dev.id })).body;
  await as(owner, MAIN)("DELETE", `/api/teams/${t.id}`);
  const log = (await as(owner, MAIN)("GET", "/api/audit-logs")).body.data;
  assert.ok(log.some((e: any) => e.action === "team.deleted" && e.detail === "Short lived" && e.actorName === "root"));
  assert.ok(log.some((e: any) => e.action === "workspace.deleted" && e.detail === "Studio"));
  const activity = (await as(owner, MAIN)("GET", "/api/workspace/activity?limit=2")).body;
  assert.equal(activity.data.length, 2); assert.ok(activity.pagination.total > 2);
  assert.equal((await as(owner, MAIN)("DELETE", "/api/teams/nothing")).status, 404);
});
