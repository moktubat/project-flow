import { AsyncLocalStorage } from "node:async_hooks";
import type { Schema } from "mongoose";

/** Everything saved before workspaces existed belongs here. */
export const MAIN_WORKSPACE = "ws_main";
export const MAIN_ORGANIZATION = "org_main";

const scope = new AsyncLocalStorage<{ workspaceId: string | null }>();

/** Runs something for one workspace. Every read and write of workspace data inside it is limited to that workspace. */
export function inWorkspace<T>(workspaceId: string, run: () => T): T {
  if (typeof workspaceId !== "string" || !workspaceId) throw new Error("A workspace is required.");
  return scope.run({ workspaceId }, run);
}
/** For the server's own work only, such as emptying the trash. Never call it with something a caller asked for. */
export const acrossWorkspaces = <T>(run: () => T): T => scope.run({ workspaceId: null }, run);

/** The workspace to limit to, or null inside acrossWorkspaces. Fails when neither was chosen, so a forgotten check shows an error and not someone's data. */
export function workspaceLimit(): string | null {
  const current = scope.getStore();
  if (!current) throw new Error("Workspace data was used without choosing a workspace.");
  return current.workspaceId;
}
export const hasWorkspaceScope = () => !!scope.getStore();
export const currentWorkspace = (): string | undefined => scope.getStore()?.workspaceId ?? undefined;
export function requiredWorkspace(): string {
  const id = workspaceLimit();
  if (id === null) throw new Error("This needs one workspace.");
  return id;
}

/** Mongoose plugin: limits every query to the current workspace and stamps every new record with it. */
export function workspaceOnly(schema: Schema<any>) {
  schema.add({ workspaceId: { type: String, index: true } });
  const s = schema as any;
  s.pre(["find", "findOne", "findOneAndUpdate", "findOneAndDelete", "findOneAndReplace", "updateOne", "updateMany", "replaceOne", "deleteOne", "deleteMany", "countDocuments", "distinct"], function (this: any) {
    const id = workspaceLimit();
    if (id === null) return;
    const change = this.getUpdate?.();
    if (change && (change.workspaceId !== undefined || change.$set?.workspaceId !== undefined)) throw new Error("A record can't be moved to another workspace.");
    this.setQuery({ ...this.getQuery(), workspaceId: id });
  });
  s.pre("save", function (this: any) { this.set("workspaceId", requiredWorkspace()); });
  s.pre("aggregate", function (this: any) { const id = workspaceLimit(); if (id !== null) this.pipeline().unshift({ $match: { workspaceId: id } }); });
  // These skip the checks above, so they are not allowed.
  for (const op of ["insertMany", "bulkWrite", "estimatedDocumentCount"]) s.pre(op, () => { throw new Error(`${op} is not allowed on workspace data.`); });
}
