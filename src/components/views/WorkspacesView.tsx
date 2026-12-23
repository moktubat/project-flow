import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, Pencil, Plus, Trash2, UserPlus, Users } from "lucide-react";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { useWorkspaces } from "../../hooks/useWorkspaces.js";
import { apiSend } from "../../lib/api.js";
import { roleLabel } from "../../lib/format.js";
import { useApiQuery } from "../../lib/query-hooks.js";
import { openWorkspace } from "../../lib/workspace.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { ORGANIZATION_ROLES, OrganizationRole, Role } from "../../types/index.js";
import { Alert } from "../ui/Alert.js";
import { Avatar } from "../ui/Avatar.js";
import { Badge } from "../ui/Badge.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Field } from "../ui/Field.js";
import { Input } from "../ui/Input.js";
import { Select } from "../ui/Select.js";
import { FormActions, SlidePanel } from "../ui/SlidePanel.js";
import { SkeletonRows } from "../ui/Spinner.js";

interface Member { id: string; name: string; username: string; email: string; role: OrganizationRole; workspaceIds: string[] }
interface Details { organization: { id: string; name: string }; workspaces: { id: string; name: string; members: number }[]; members: Member[] }
type Panel = { kind: "organization" } | { kind: "workspace" | "rename-organization"; organization: { id: string; name: string } } | { kind: "rename"; workspace: { id: string; name: string } } | { kind: "add"; workspace: { id: string; name: string }; people: Member[]; own: OrganizationRole };

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

export function WorkspacesView() {
  usePageTitle("Workspaces", "The workspaces and organizations you belong to in ProjectFlow.");
  const { data, isLoading, error } = useWorkspaces();
  const queryClient = useQueryClient();
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ["workspaces"] }), queryClient.invalidateQueries({ queryKey: ["organization"] })]);
  /** Saves, reloads the lists and closes the panel. Errors go back to the form. */
  const save = async (url: string, method: "POST" | "PUT", body: unknown, message: string) => {
    await apiSend(url, method, body);
    await refresh();
    close();
    notify(message);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Workspaces" note="Each workspace has its own projects, teams, members and files">
        {data?.canCreateOrganization && <Button onClick={() => setPanel({ kind: "organization" })}><Plus className="size-4" aria-hidden="true" />New organization</Button>}
      </PageHeader>
      {isLoading ? <SkeletonRows rows={4} /> : error ? <Alert message={error.message} /> : data?.organizations.map((o) => {
        const mine = data.workspaces.filter((w) => w.organizationId === o.id);
        return o.role === "OWNER" || o.role === "ADMIN"
          ? <ManagedOrganization key={o.id} organization={o} own={o.role} mine={mine} onPanel={setPanel} onChanged={refresh} />
          : <Card key={o.id} icon={Building2} title={o.name} flush>{mine.length === 0 && <EmptyState icon={Building2} title="No workspaces" subtitle="You are not in any workspace of this organization. Ask an administrator to add you." />}<ul className="divide-y divide-line">{mine.map((w) => <Row key={w.id} id={w.id} name={w.name} note={roleLabel(w.role)} isMember />)}</ul></Card>;
      })}

      <SlidePanel isOpen={!!panel} onClose={close} size="md" title={panel ? { organization: "New organization", workspace: "New workspace", "rename-organization": "Rename organization", rename: "Rename workspace", add: "Add a person" }[panel.kind] : ""} description={panel?.kind === "workspace" ? panel.organization.name : panel?.kind === "add" ? panel.workspace.name : undefined}>
        {panel?.kind === "organization" && <NameForm action="Create organization" hint="It starts with one empty workspace. Its members can't see your other organizations." onCancel={close} onSave={(name) => save("/api/organizations", "POST", { name }, "Organization created.")} />}
        {panel?.kind === "workspace" && <NameForm action="Create workspace" hint="Only you are in it at first." onCancel={close} onSave={(name) => save("/api/workspaces", "POST", { name, organizationId: panel.organization.id }, "Workspace created.")} />}
        {panel?.kind === "rename-organization" && <NameForm value={panel.organization.name} action="Save name" onCancel={close} onSave={(name) => save(`/api/organizations/${panel.organization.id}`, "PUT", { name }, "Organization renamed.")} />}
        {panel?.kind === "rename" && <NameForm value={panel.workspace.name} action="Save name" onCancel={close} onSave={async (name) => {
          await save(`/api/workspaces/${panel.workspace.id}`, "PUT", { name }, "Workspace renamed.");
          useUIStore.setState((s) => (s.workspace?.id === panel.workspace.id ? { workspace: { ...s.workspace, name } } : {}));
        }} />}
        {panel?.kind === "add" && <AddForm people={panel.people} own={panel.own} onCancel={close} onSave={(userId, role) => save(`/api/workspaces/${panel.workspace.id}/members`, "POST", { userId, role }, "Person added.")} />}
      </SlidePanel>
    </div>
  );
}

function Row({ id, name, note, isMember, children }: { id: string; name: string; note: string; isMember: boolean; children?: React.ReactNode }) {
  const current = useUIStore((s) => s.workspace?.id) === id;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3">
      <div className="min-w-0 flex-1 basis-40"><p className="truncate font-medium">{name}</p><p className="text-xs text-muted">{note}</p></div>
      <div className="flex items-center gap-1">
        {children}
        {current ? <Badge tone="success">Open now</Badge> : isMember && <Button variant="outline" size="sm" aria-label={`Open ${name}`} onClick={() => openWorkspace(id)}>Open</Button>}
      </div>
    </li>
  );
}

function ManagedOrganization({ organization, own, mine, onPanel, onChanged }: { organization: { id: string; name: string }; own: OrganizationRole; mine: { id: string; role: Role }[]; onPanel: (p: Panel) => void; onChanged: () => Promise<unknown> }) {
  const self = useUIStore((s) => s.user);
  const { data, isLoading, error } = useApiQuery<Details>(["organization", organization.id], `/api/organizations/${organization.id}`, { fallbackError: "The organization could not be loaded." });
  const [saving, setSaving] = useState<string | null>(null);

  const remove = async (w: { id: string; name: string }) => {
    if (!(await askToConfirm({ title: `Delete ${w.name}?`, body: "Its teams, invitations and activity are deleted for good. A workspace with projects or other members can't be deleted.", action: "Delete workspace" }))) return;
    try {
      await apiSend(`/api/workspaces/${w.id}`, "DELETE");
      if (useUIStore.getState().workspace?.id === w.id) { openWorkspace(null, "workspaces"); return; }
      await onChanged(); notify("Workspace deleted.");
    } catch (e) { notifyError(e); }
  };
  const changeRole = async (m: Member, role: OrganizationRole) => {
    setSaving(m.id);
    try { await apiSend(`/api/organizations/${organization.id}/members/${m.id}`, "PUT", { role }); notify(`${m.name} was updated.`); } catch (e) { notifyError(e); }
    await onChanged(); setSaving(null);
  };

  return (
    <section aria-label={organization.name} className="space-y-4">
      <Card icon={Building2} title={organization.name} note={<><IconButton icon={Pencil} label={`Rename ${organization.name}`} onClick={() => onPanel({ kind: "rename-organization", organization })} /><Button variant="ghost" size="sm" onClick={() => onPanel({ kind: "workspace", organization })}><Plus className="size-3.5" aria-hidden="true" />New workspace</Button></>} flush>
        {isLoading ? <div className="p-5"><SkeletonRows rows={2} /></div> : error ? <div className="p-5"><Alert message={error.message} /></div> : (
          <ul className="divide-y divide-line">
            {data!.workspaces.length === 0 && <li><EmptyState icon={Building2} title="No workspaces" subtitle="Create a workspace to start a project in this organization." /></li>}
            {data!.workspaces.map((w) => {
              const role = mine.find((m) => m.id === w.id)?.role;
              const outside = data!.members.filter((m) => !m.workspaceIds.includes(w.id));
              return (
                <Row key={w.id} id={w.id} name={w.name} note={`${count(w.members, "member")} · ${role ? `You are ${roleLabel(role).toLowerCase()}` : "You are not a member"}`} isMember={!!role}>
                  {outside.length > 0 && <IconButton icon={UserPlus} label={`Add a person to ${w.name}`} onClick={() => onPanel({ kind: "add", workspace: w, people: outside, own })} />}
                  <IconButton icon={Pencil} label={`Rename ${w.name}`} onClick={() => onPanel({ kind: "rename", workspace: w })} />
                  {w.id !== "ws_main" && <IconButton icon={Trash2} label={`Delete ${w.name}`} danger onClick={() => remove(w)} />}
                </Row>
              );
            })}
          </ul>
        )}
      </Card>
      {data && (
        <Card icon={Users} title="People in the organization" note="Owners and admins manage its workspaces" flush>
          <ul className="divide-y divide-line">
            {data.members.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <Avatar name={m.name} size="md" />
                <div className="min-w-0 flex-1 basis-40"><p aria-hidden="true" className="truncate font-medium">{m.name}</p><p className="truncate text-xs text-muted">{m.email} · {count(m.workspaceIds.length, "workspace")}</p></div>
                {own === "OWNER" && m.id !== self?.id
                  ? <Select compact className="w-32" aria-label={`Organization role of ${m.name}`} value={m.role} disabled={saving === m.id} onChange={(e) => changeRole(m, e.target.value as OrganizationRole)}>{ORGANIZATION_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select>
                  : <span className="text-xs font-medium text-muted">{roleLabel(m.role)}{m.id === self?.id && " (you)"}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  );
}

function useSubmit(action: () => Promise<unknown>, check: () => string | null) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = check();
    if (problem) { setError(problem); return; }
    setBusy(true); setError(null);
    try { await action(); } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return { busy, error, submit };
}

function NameForm({ value = "", action, hint, onSave, onCancel }: { value?: string; action: string; hint?: string; onSave: (name: string) => Promise<unknown>; onCancel: () => void }) {
  const [name, setName] = useState(value);
  const { busy, error, submit } = useSubmit(() => onSave(name.trim()), () => (name.trim() ? null : "Enter a name."));
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Alert message={error} />
      <Input label="Name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} hint={hint} required />
      <FormActions><Button type="button" variant="outline" onClick={onCancel}>Cancel</Button><Button type="submit" isLoading={busy}>{action}</Button></FormActions>
    </form>
  );
}

function AddForm({ people, own, onSave, onCancel }: { people: Member[]; own: OrganizationRole; onSave: (userId: string, role: Role) => Promise<unknown>; onCancel: () => void }) {
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<Role>(Role.JUNIOR);
  const { busy, error, submit } = useSubmit(() => onSave(userId, role), () => (userId ? null : "Choose a person."));
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Alert message={error} />
      <Field label="Person" hint="People in this organization. To bring in someone else, invite them from the Members page."><Select value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Choose a person</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name} (@{p.username})</option>)}</Select></Field>
      <Field label="Role in this workspace"><Select value={role} onChange={(e) => setRole(e.target.value as Role)}>{Object.values(Role).filter((r) => r !== Role.SUPER_ADMIN || own === "OWNER").map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select></Field>
      <FormActions><Button type="button" variant="outline" onClick={onCancel}>Cancel</Button><Button type="submit" isLoading={busy}>Add person</Button></FormActions>
    </form>
  );
}
