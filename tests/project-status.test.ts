import { test } from "node:test";
import assert from "node:assert/strict";
import { finishUnknown, projectHealth, projectStage, wasDone } from "../src/lib/project-status.js";
import { localDay } from "../src/lib/format.js";

const day = (offset: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return localDay(d); };
const at = (offset: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + offset); return d.toISOString(); };
const task = (extra = {}) => ({ status: "To Do", dueDate: day(5), statusHistory: [], ...extra }) as any;
const project = (extra = {}) => ({ stage: "Active", ...extra }) as any;

test("a project without a stage gets one from its tasks", () => {
  assert.equal(projectStage({}, []), "Active");
  assert.equal(projectStage({}, [task({ status: "Done" })]), "Completed");
  assert.equal(projectStage({ stage: "On hold" }, [task({ status: "Done" })]), "On hold");
});
test("health says how a project is doing, and why", () => {
  assert.equal(projectHealth(project(), []), null);
  assert.equal(projectHealth(project(), [task()])?.label, "On track");
  assert.deepEqual(projectHealth(project(), [task({ dueDate: day(-1) })]), { label: "At risk", reason: "1 task is overdue" });
  assert.equal(projectHealth(project(), [task({ dueDate: day(0) })])?.label, "On track");
  assert.equal(projectHealth(project({ startDate: day(-9), endDate: day(-1) }), [])?.label, "Overdue");
  assert.match(projectHealth(project({ startDate: day(-8), endDate: day(2) }), [task(), task({ status: "Done" })])!.reason, /^80% .* 50%/);
  assert.equal(projectHealth(project({ startDate: day(-5), endDate: day(5) }), [task(), task({ status: "Done" })])?.label, "On track");
  for (const stage of ["Completed", "On hold"]) assert.equal(projectHealth(project({ stage, endDate: day(-1) }), [task({ dueDate: day(-3) })]), null);
});
test("a task counts as done only on the days it was, whatever its due date", () => {
  const t = task({ status: "Done", dueDate: day(-9), statusHistory: [{ status: "To Do", at: at(-6) }, { status: "Done", at: at(-4) }, { status: "Review", at: at(-2) }, { status: "Done", at: at(0) }] });
  assert.deepEqual([-5, -4, -3, -2, -1, 0].map((n) => wasDone(t, day(n))), [false, true, true, false, false, true]);
});
test("tasks finished before dates were recorded are known as such", () => {
  assert.ok(finishUnknown(task({ status: "Done" }))); assert.ok(!finishUnknown(task()));
});
