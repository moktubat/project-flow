import type express from "express";
import crypto from "node:crypto";
import { CurrentWorkspace, Membership, OrganizationMember, Organization, OrganizationRole, ORGANIZATION_ROLES, Role, UserStatus, WorkspaceChoice } from "../src/types/index.js";
import { Account, dbStore, memberId, memberships, organizationMembers, organizations, workspaces } from "./db.js";
import { RequestError, text } from "./security.js";
import { inWorkspace, MAIN_ORGANIZATION, MAIN_WORKSPACE } from "./tenant.js";

const MAX_WORKSPACES = 100;
const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(9).toString("hex")}`;
const nameOf = (body: any, label: string) => text(body?.name, label, 80, true).trim();

/** The memberships that let someone in, the main workspace first and then the oldest. */
export async function openMemberships(userId: string): Promise<{ all: Membership[]; open: Membership[] }> {
  const all = await memberships.find({ userId });
  const open = all.filter((m) => m.status === UserStatus.APPROVED).sort((a, b) => Number(b.workspaceId === MAIN_WORKSPACE) - Number(a.workspaceId === MAIN_WORKSPACE));
  return { all, open };
}

export async function describeWorkspace(m: Membership): Promise<CurrentWorkspace> {
  const [workspace, organization, own] = await Promise.all([workspaces.get(m.workspaceId), organizations.get(m.organizationId), organizationMembers.get(memberId(m.organizationId, m.userId))]);
  return { id: m.workspaceId, name: workspace?.name ?? "Workspace", organizationId: m.organizationId, organizationName: organization?.name ?? "Organization", organizationRole: own?.role ?? null };
}

interface Tools {
  signedIn: express.RequestHandler;
  handler: (fn: (req: express.Request, res: express.Response) => Promise<any>) => express.RequestHandler;
  audit: (req: express.Request, action: string, about?: { targetId?: string; detail?: string; workspaceId?: string; organizationId?: string }) => Promise<void>;
}

/** Workspaces and organizations. These work on the account, not on the workspace that is open, so each route checks its own access. */
export function workspaceRoutes(app: express.Express, { signedIn, handler, audit }: Tools) {
  const caller = (req: express.Request): Account => (req as any).user;

  /** Answers 404 to people outside the organization, so they cannot tell that it exists. */
  async function openOrganization(req: express.Request, id: unknown, allowed: OrganizationRole[]): Promise<{ organization: Organization; own: OrganizationMember }> {
    const [organization, own] = typeof id === "string" ? await Promise.all([organizations.get(id), organizationMembers.get(memberId(id, caller(req).id))]) : [null, null];
    if (!organization || !own) throw new RequestError(404, "Organization not found.");
    if (!allowed.includes(own.role)) throw new RequestError(403, allowed.length === 1 ? "Only an owner of the organization can do this." : "Only owners and administrators of the organization can do this.");
    return { organization, own };
  }
  /** Loads a workspace for the people who run its organization. */
  async function openWorkspace(req: express.Request) {
    const workspace = await workspaces.get(req.params.id);
    if (!workspace) throw new RequestError(404, "Workspace not found.");
    const { own } = await openOrganization(req, workspace.organizationId, ["OWNER", "ADMIN"]).catch((e) => { throw e.status === 404 ? new RequestError(404, "Workspace not found.") : e; });
    return { workspace, own };
  }

  app.get("/api/workspaces", signedIn, handler(async (req, res) => {
    const { id } = caller(req);
    const [{ open }, own] = await Promise.all([openMemberships(id), organizationMembers.find({ userId: id })]);
    const [unread, places, orgs] = await Promise.all([
      dbStore.countUnread(id, open.map((m) => m.workspaceId)) as Promise<Record<string, number>>,
      Promise.all(open.map((m) => workspaces.get(m.workspaceId))),
      Promise.all([...new Set([...open.map((m) => m.organizationId), ...own.map((o) => o.organizationId)])].map((o) => organizations.get(o))),
    ]);
    res.json({
      workspaces: open.flatMap((m, i): WorkspaceChoice[] => (places[i] ? [{ id: m.workspaceId, name: places[i]!.name, organizationId: m.organizationId, role: m.role, unread: unread[m.workspaceId] ?? 0 }] : [])),
      organizations: orgs.flatMap((o) => (o ? [{ id: o.id, name: o.name, role: own.find((x) => x.organizationId === o.id)?.role ?? null }] : [])),
      canCreateOrganization: own.some((o) => o.organizationId === MAIN_ORGANIZATION && o.role === "OWNER"),
    });
  }));

  async function createWorkspace(req: express.Request, organizationId: string, name: string) {
    const id = newId("ws"), createdAt = new Date().toISOString();
    await workspaces.add(id, { organizationId, name, createdAt });
    await inWorkspace(id, () => dbStore.addMember(caller(req).id, { role: Role.SUPER_ADMIN, status: UserStatus.APPROVED, organizationId }));
    await audit(req, "workspace.created", { workspaceId: id, targetId: id, detail: name });
    return { id, organizationId, name, createdAt };
  }

  app.post("/api/workspaces", signedIn, handler(async (req, res) => {
    const { organization } = await openOrganization(req, req.body.organizationId, ["OWNER", "ADMIN"]);
    const name = nameOf(req.body, "Workspace name");
    if ((await workspaces.find({ organizationId: organization.id })).length >= MAX_WORKSPACES) throw new RequestError(400, `An organization can have ${MAX_WORKSPACES} workspaces.`);
    res.status(201).json(await createWorkspace(req, organization.id, name));
  }));

  app.put("/api/workspaces/:id", signedIn, handler(async (req, res) => {
    const { workspace } = await openWorkspace(req);
    const name = nameOf(req.body, "Workspace name");
    await workspaces.update(byId(workspace.id), { name });
    await audit(req, "workspace.renamed", { workspaceId: workspace.id, targetId: workspace.id, detail: `${workspace.name} to ${name}` });
    res.json({ ...workspace, name });
  }));

  app.delete("/api/workspaces/:id", signedIn, handler(async (req, res) => {
    const { workspace } = await openWorkspace(req);
    if (workspace.id === MAIN_WORKSPACE) throw new RequestError(400, "The main workspace can't be deleted.");
    const [people, projects, { open }] = await Promise.all([memberships.find({ workspaceId: workspace.id }), inWorkspace(workspace.id, () => dbStore.getProjects(true)), openMemberships(caller(req).id)]);
    if (projects.length) throw new RequestError(409, "This workspace still has projects. Delete them first, also from its trash.");
    if (people.some((m) => m.userId !== caller(req).id)) throw new RequestError(409, "This workspace still has other members. Remove them first.");
    if (!open.some((m) => m.workspaceId !== workspace.id)) throw new RequestError(409, "This is your only workspace, so it can't be deleted.");
    await dbStore.deleteWorkspace(workspace.id);
    await audit(req, "workspace.deleted", { organizationId: workspace.organizationId, targetId: workspace.id, detail: workspace.name });
    res.json({ success: true });
  }));

  /** Lets someone from the organization into one more of its workspaces. */
  app.post("/api/workspaces/:id/members", signedIn, handler(async (req, res) => {
    const { workspace, own } = await openWorkspace(req);
    const { userId, role } = req.body;
    if (!Object.values(Role).includes(role)) throw new RequestError(400, "Choose a role.");
    if (role === Role.SUPER_ADMIN && own.role !== "OWNER") throw new RequestError(403, "Only an owner of the organization can make someone a super admin.");
    if (typeof userId !== "string" || !(await organizationMembers.get(memberId(workspace.organizationId, userId)))) throw new RequestError(400, "This person is not in the organization. Invite them first.");
    const added = await inWorkspace(workspace.id, async () => {
      if (!(await dbStore.addMember(userId, { role, status: UserStatus.APPROVED, organizationId: workspace.organizationId }))) return false;
      if (userId !== caller(req).id) await dbStore.createNotification(userId, "approval", `${caller(req).name} added you to the workspace "${workspace.name}".`);
      return true;
    });
    if (!added) throw new RequestError(409, "This person is in that workspace already.");
    await audit(req, "member.added", { workspaceId: workspace.id, targetId: userId, detail: role });
    res.status(201).json({ success: true });
  }));

  // A new organization can invite people of its own, so only the owners of the server's first one may start another.
  app.post("/api/organizations", signedIn, handler(async (req, res) => {
    const main = await organizationMembers.get(memberId(MAIN_ORGANIZATION, caller(req).id));
    if (main?.role !== "OWNER") throw new RequestError(403, "Only an owner of the first organization on this server can create another.");
    const name = nameOf(req.body, "Organization name");
    const id = newId("org"), createdAt = new Date().toISOString();
    await organizations.add(id, { name, createdAt });
    await dbStore.addToOrganization(id, caller(req).id, "OWNER");
    await audit(req, "organization.created", { organizationId: id, targetId: id, detail: name });
    const workspace = await createWorkspace(req, id, "Main workspace");
    res.status(201).json({ organization: { id, name, createdAt }, workspace });
  }));

  app.get("/api/organizations/:id", signedIn, handler(async (req, res) => {
    const { organization } = await openOrganization(req, req.params.id, ["OWNER", "ADMIN"]);
    const organizationId = organization.id;
    const [places, inside, people] = await Promise.all([workspaces.find({ organizationId }), memberships.find({ organizationId }), organizationMembers.find({ organizationId })]);
    const accounts = new Map<string, Account>((await dbStore.getAccounts(people.map((p) => p.userId))).map((a: Account) => [a.id, a]));
    res.json({
      organization,
      workspaces: places.map((w) => ({ id: w.id, name: w.name, members: inside.filter((m) => m.workspaceId === w.id && m.status === UserStatus.APPROVED).length })),
      members: people.flatMap((p) => {
        const a = accounts.get(p.userId);
        return a ? [{ id: a.id, name: a.name, username: a.username, email: a.email, role: p.role, workspaceIds: inside.filter((m) => m.userId === a.id).map((m) => m.workspaceId) }] : [];
      }),
    });
  }));

  app.put("/api/organizations/:id", signedIn, handler(async (req, res) => {
    const { organization } = await openOrganization(req, req.params.id, ["OWNER", "ADMIN"]);
    const name = nameOf(req.body, "Organization name");
    await organizations.update(byId(organization.id), { name });
    await audit(req, "organization.renamed", { organizationId: organization.id, targetId: organization.id, detail: `${organization.name} to ${name}` });
    res.json({ ...organization, name });
  }));

  app.put("/api/organizations/:id/members/:userId", signedIn, handler(async (req, res) => {
    const { organization } = await openOrganization(req, req.params.id, ["OWNER"]);
    const { role } = req.body, { userId } = req.params;
    if (!ORGANIZATION_ROLES.includes(role)) throw new RequestError(400, "Choose a role.");
    if (userId === caller(req).id) throw new RequestError(403, "You can't change your own role. Ask another owner.");
    const target = await organizationMembers.get(memberId(organization.id, userId));
    if (!target) throw new RequestError(404, "This person is not in the organization.");
    const theirs = { organizationId: organization.id, userId };
    await organizationMembers.update(theirs, { role });
    // Two owners may demote each other at the same moment. The organization must keep one.
    if (target.role === "OWNER" && !(await organizationMembers.find({ organizationId: organization.id, role: "OWNER" })).length) {
      await organizationMembers.update(theirs, { role: "OWNER" });
      throw new RequestError(409, "An organization needs at least one owner.");
    }
    await audit(req, "organization.role_changed", { organizationId: organization.id, targetId: userId, detail: `${target.role} to ${role}` });
    res.json({ success: true });
  }));
}

/** MongoDB keeps the id in _id, the local file in id. */
const byId = (id: string) => (process.env.MONGODB_URI ? { _id: id } : { id });
