import React, { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, UserMinus, Users } from "lucide-react";
import { usePeople, People } from "../../hooks/usePeople.js";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { apiSend } from "../../lib/api.js";
import { isManager } from "../../lib/permissions.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { Team } from "../../types/index.js";
import { Alert } from "../ui/Alert.js";
import { Avatar, AvatarGroup } from "../ui/Avatar.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Field, Textarea } from "../ui/Field.js";
import { Input } from "../ui/Input.js";
import { Select } from "../ui/Select.js";
import { FormActions, SlidePanel } from "../ui/SlidePanel.js";
import { Skeleton } from "../ui/Spinner.js";

export function TeamsView() {
  usePageTitle("Teams", "Manage your workspace teams and assign members to squads in ProjectFlow.");
  const people = usePeople();
  const { users, teams, isLoading, error, refresh } = people;
  const canManage = isManager(useUIStore((s) => s.user));
  /** "new", or the id of the team being edited. */
  const [open, setOpen] = useState<string | null>(null);
  const editing = teams.find((t) => t.id === open);
  const close = () => setOpen(null);

  const disband = async (team: Team) => {
    if (!(await askToConfirm({ title: "Disband this team?", body: `The people in "${team.name}" keep their accounts but will have no team.`, action: "Disband team" }))) return;
    try { await apiSend(`/api/teams/${team.id}`, "DELETE"); await refresh(); notify("Team disbanded."); } catch (e) { notifyError(e); }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Teams" note="Groups of people you can assign work to together">
        {canManage && <Button onClick={() => setOpen("new")}><Plus className="size-4" aria-hidden="true" />New team</Button>}
      </PageHeader>
      {isLoading ? (
        <div role="status" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"><span className="sr-only">Loading teams</span>{[1, 2, 3].map((n) => <Skeleton key={n} className="h-48 rounded-card" />)}</div>
      ) : error ? <Alert message={error} /> : teams.length === 0 ? (
        <Card><EmptyState icon={Users} title="No teams yet" subtitle={canManage ? "Create a team to assign work to several people at once." : "Teams appear here once a manager creates them."} /></Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {teams.map((t) => {
            const members = users.filter((u) => u.teamId === t.id);
            return (
              <Card key={t.id} icon={Users} title={t.name} note={canManage && <span className="-mr-2 flex"><IconButton icon={Pencil} label={`Edit ${t.name}`} onClick={() => setOpen(t.id)} /><IconButton icon={Trash2} label={`Disband ${t.name}`} danger onClick={() => disband(t)} /></span>}>
                <p className="mb-4 line-clamp-3 min-h-10 text-muted">{t.description || "No description"}</p>
                <div className="flex items-end justify-between gap-3">
                  <div className="min-w-0"><p className="text-xs font-medium text-muted">Lead</p><p className="truncate font-medium">{users.find((u) => u.id === t.leadId)?.name ?? "No lead"}</p></div>
                  <div><p className="mb-1 text-right text-xs font-medium text-muted">{members.length} {members.length === 1 ? "member" : "members"}</p><AvatarGroup people={members} empty="" /></div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <SlidePanel isOpen={open === "new"} onClose={close} title="New team" size="md">
        {open === "new" && <TeamForm people={people} onDone={close} onCancel={close} />}
      </SlidePanel>
      <SlidePanel isOpen={!!editing} onClose={close} title="Edit team" description={editing?.name} size="lg">
        {editing && <div className="space-y-8"><TeamForm key={editing.id} team={editing} people={people} onDone={() => {}} onCancel={close} /><TeamMembers team={editing} people={people} /></div>}
      </SlidePanel>
    </div>
  );
}

function TeamForm({ team, people, onDone, onCancel }: { team?: Team; people: People; onDone: () => void; onCancel: () => void }) {
  const [name, setName] = useState(team?.name ?? "");
  const [description, setDescription] = useState(team?.description ?? "");
  const [leadId, setLeadId] = useState(team?.leadId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !leadId) { setError("Give the team a name and a lead."); return; }
    setBusy(true); setError(null);
    try {
      await apiSend(team ? `/api/teams/${team.id}` : "/api/teams", team ? "PUT" : "POST", { name: name.trim(), description, leadId });
      await people.refresh();
      notify(team ? "Team updated." : "Team created.");
      onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Alert message={error} />
      <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Frontend" required />
      <Field label="Description" optional><Textarea value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="Lead"><Select value={leadId} onChange={(e) => setLeadId(e.target.value)}><option value="">Choose a person</option>{people.active.map((u) => <option key={u.id} value={u.id}>{u.name} (@{u.username})</option>)}</Select></Field>
      <FormActions><Button type="button" variant="outline" onClick={onCancel}>{team ? "Close" : "Cancel"}</Button><Button type="submit" isLoading={busy}>{team ? "Save changes" : "Create team"}</Button></FormActions>
    </form>
  );
}

function TeamMembers({ team, people }: { team: Team; people: People }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const members = people.users.filter((u) => u.teamId === team.id);
  const others = people.active.filter((u) => u.teamId !== team.id);
  const move = async (userId: string, teamId: string) => {
    setBusy(userId);
    try { await apiSend(`/api/users/${userId}/details`, "PUT", { teamId }); await Promise.all([people.refresh(), queryClient.invalidateQueries({ queryKey: ["members"] })]); setAdding(""); } catch (e) { notifyError(e); } finally { setBusy(null); }
  };
  return (
    <section>
      <h3 className="mb-2 text-base font-semibold">Members <span className="text-xs font-medium text-muted">{members.length}</span></h3>
      <ul className="space-y-2">
        {members.map((u) => (
          <li key={u.id} className="flex items-center gap-3 rounded-tile bg-surface-muted p-3">
            <Avatar name={u.name} size="md" />
            <div className="min-w-0 flex-1"><p aria-hidden="true" className="truncate font-medium">{u.name}</p><p className="truncate text-xs text-muted">@{u.username}{u.id === team.leadId && " · Lead"}</p></div>
            <IconButton icon={UserMinus} label={`Remove ${u.name} from the team`} danger isLoading={busy === u.id} onClick={() => move(u.id, "none")} />
          </li>
        ))}
        {members.length === 0 && <li className="text-xs text-muted">No members yet.</li>}
      </ul>
      <div className="mt-4 flex items-end gap-2">
        <Field label="Add a person" hint={others.some((u) => u.teamId) ? "Someone from another team moves to this one." : undefined}><Select value={adding} onChange={(e) => setAdding(e.target.value)}><option value="">Choose a person</option>{others.map((u) => <option key={u.id} value={u.id}>{u.name} (@{u.username})</option>)}</Select></Field>
        <Button variant="secondary" size="lg" className={others.some((u) => u.teamId) ? "mb-5" : undefined} disabled={!adding} isLoading={!!adding && busy === adding} onClick={() => move(adding, team.id)}>Add</Button>
      </div>
    </section>
  );
}
