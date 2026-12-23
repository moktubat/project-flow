import React, { useState } from "react";
import { Copy } from "lucide-react";
import { canGrantRole, Invitation, Role, Team } from "../../types/index.js";
import { apiSend } from "../../lib/api.js";
import { roleLabel } from "../../lib/format.js";
import { notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { Button } from "../ui/Button.js";
import { Field } from "../ui/Field.js";
import { Input } from "../ui/Input.js";
import { Select } from "../ui/Select.js";

export async function copyInviteLink(id: string) {
  try {
    await navigator.clipboard.writeText(`${location.origin}/#/register?inviteToken=${id}`);
    notify("Invitation link copied.");
  } catch { notifyError("The link could not be copied. Select it and copy it yourself."); }
}

/** Creates a real invitation on the server. The link works for 7 days. */
export function InviteForm({ teams, onCreated }: { teams: Team[]; onCreated?: () => void }) {
  const self = useUIStore((s) => s.user);
  const [role, setRole] = useState<Role>(Role.JUNIOR);
  const [teamId, setTeamId] = useState("");
  const [uses, setUses] = useState(1);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const invitation = await apiSend<Invitation>("/api/invitations", "POST", { role, teamId: teamId || undefined, email: email.trim() || undefined, usedLimit: uses });
      setCreated(invitation.id);
      setEmail("");
      onCreated?.();
    } catch (err) { notifyError(err); } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value as Role)}>{Object.values(Role).filter((r) => self && r !== Role.SUPER_ADMIN && canGrantRole(self.role, r)).map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}</Select></Field>
        <Field label="Team"><Select value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select></Field>
        <Field label="How many people can use it"><Select value={uses} onChange={(e) => setUses(Number(e.target.value))}><option value={1}>1 person</option><option value={5}>5 people</option><option value={10}>10 people</option><option value={0}>No limit</option></Select></Field>
        <Input label="Email" optional type="email" value={email} onChange={(e) => setEmail(e.target.value)} hint="Only this address can use the link." />
      </div>
      <div className="flex justify-end"><Button type="submit" variant="secondary" isLoading={busy}>Create link</Button></div>
      {created && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-tile bg-success-100 p-3 text-success-800">
          <span className="min-w-0 flex-1 basis-60 text-xs break-all">{`${location.origin}/#/register?inviteToken=${created}`}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => copyInviteLink(created)}><Copy className="size-3.5" aria-hidden="true" />Copy link</Button>
        </div>
      )}
    </form>
  );
}
