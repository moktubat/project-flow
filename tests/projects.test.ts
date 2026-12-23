import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let owner: { id: string; cookie: string }, member: typeof owner, outsider: typeof owner;
let project: any;
const newTask = async (extra = {}) => (await app.call("POST", "/api/tasks", { projectId: project.id, title: "Task", category: "QA", dueDate: "2030-01-01", ...extra }, owner.cookie)).body;
const move = (id: string, status: string, who = owner) => app.call("PUT", `/api/tasks/${id}`, { status }, who.cookie);

before(async () => {
  app = await startApp();
  owner = await app.person("root"); member = await app.person("member", "DEVELOPER"); outsider = await app.person("outsider", "DEVELOPER");
  project = (await app.call("POST", "/api/projects", { name: "Launch", members: [owner.id, member.id] }, owner.cookie)).body;
}, { timeout: 120_000 });
after(() => app?.stop());

test("finishing a task records when and by whom, and reopening clears it", async () => {
  const task = await newTask();
  assert.ok(task.createdAt); assert.equal(task.completedAt, undefined);
  const started = Date.now();
  const done = (await move(task.id, "Done", member)).body;
  assert.ok(Date.parse(done.completedAt) >= started - 1000 && Date.parse(done.completedAt) <= Date.now() + 1000);
  assert.deepEqual(done.statusHistory.map((c: any) => [c.status, c.userId]), [["To Do", owner.id], ["Done", member.id]]);
  const again = (await move(task.id, "Review")).body;
  assert.equal(again.completedAt, undefined); assert.equal(again.statusHistory.length, 3);
});
test("other edits, and saving the same status, leave the finish date alone", async () => {
  const task = await newTask();
  const done = (await move(task.id, "Done")).body;
  const renamed = (await app.call("PUT", `/api/tasks/${task.id}`, { title: "Renamed", status: "Done" }, owner.cookie)).body;
  assert.equal(renamed.completedAt, done.completedAt); assert.equal(renamed.statusHistory.length, 2);
});
test("a task created as Done is finished from the start", async () => {
  const task = await newTask({ status: "Done" });
  assert.equal(task.completedAt, task.createdAt); assert.equal(task.statusHistory.length, 1);
});
test("finish dates and history cannot be sent by the caller", async () => {
  const fake = { completedAt: "2001-01-01", createdAt: "2001-01-01", statusHistory: [{ status: "Done", at: "2001-01-01" }] };
  const task = await newTask(fake);
  const saved = (await app.call("PUT", `/api/tasks/${task.id}`, { title: "x", ...fake }, owner.cookie)).body;
  assert.ok(!JSON.stringify([task, saved]).includes("2001-01-01"));
});
test("moves made at the same moment are recorded once", async () => {
  const task = await newTask();
  const answers = await Promise.all(Array.from({ length: 6 }, () => move(task.id, "Done")));
  assert.ok(answers.every((a) => a.status === 200 || a.status === 409), answers.map((a) => a.status).join());
  const saved: any = await app.db.collection("tasks").findOne({ _id: task.id });
  assert.equal(saved.statusHistory.length, 2);
});
test("a task saved before finish dates existed still opens and moves", async () => {
  await app.db.collection("tasks").insertOne({ _id: "tsk_old" as any, workspaceId: "ws_main", projectId: project.id, title: "Old", status: "Done", priority: "Low", category: "QA", dueDate: "2025-01-01", assignees: [], timeLogs: [] } as any);
  assert.equal((await app.call("GET", "/api/tasks/tsk_old", undefined, owner.cookie)).body.completedAt, undefined);
  assert.equal((await move("tsk_old", "To Do")).status, 200);
  assert.ok((await move("tsk_old", "Done")).body.completedAt);
});
test("a project moves through its stages, with the completion date and activity", async () => {
  assert.equal(project.stage, "Planning");
  const put = (body: unknown, who = owner) => app.call("PUT", `/api/projects/${project.id}`, body, who.cookie);
  const done = (await put({ stage: "Completed" })).body;
  assert.equal(done.stage, "Completed"); assert.ok(done.completedAt);
  assert.equal((await put({ stage: "Completed" })).body.completedAt, done.completedAt);
  assert.ok(!(await put({ stage: "Active", completedAt: "2001-01-01" })).body.completedAt);
  const log = (await app.call("GET", `/api/projects/${project.id}/activities`, undefined, owner.cookie)).body;
  assert.ok(log.some((a: any) => a.action === "project_stage" && a.details.includes(`from "Planning" to "Completed"`)));
  assert.equal((await put({ stage: "Archived" })).status, 400);
  assert.equal((await put({ stage: "Active" }, member)).status, 403);
  assert.equal((await put({ stage: "Active" }, outsider)).status, 403);
});
test("a project saved before stages existed can be given one", async () => {
  await app.db.collection("projects").insertOne({ _id: "proj_old" as any, workspaceId: "ws_main", name: "Old", priority: "Low", ownerId: owner.id, members: [], tags: [], files: [] } as any);
  assert.equal((await app.call("GET", "/api/projects/proj_old", undefined, owner.cookie)).body.stage, undefined);
  assert.equal((await app.call("PUT", "/api/projects/proj_old", { stage: "On hold" }, owner.cookie)).body.stage, "On hold");
});
test("a project cannot end before it starts", async () => {
  assert.equal((await app.call("PUT", `/api/projects/${project.id}`, { startDate: "2030-02-01", endDate: "2030-01-01" }, owner.cookie)).status, 400);
});
