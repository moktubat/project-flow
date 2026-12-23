import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { canGrantRole, canManageUser, Role, Team, User } from "../../types/index.js";
import { apiSend } from "../../lib/api.js";
import { roleLabel } from "../../lib/format.js";
import { isManager } from "../../lib/permissions.js";
import { notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { Select } from "../ui/Select.js";

/** Saves a change to a person's role or team, then reloads the lists that show it. */
function useSaveMember(user: User, onSaved?: () => void) {
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState(false);
  const save = async (change: { role?: Role; teamId?: string }) => {
    setSaving(true);
    try {
      await apiSend(`/api/users/${user.id}/details`, "PUT", change);
      notify(`${user.name} was updated.`);
    } catch (e) { notifyError(e); }
    await Promise.all([queryClient.invalidateQueries({ queryKey: ["users"] }), queryClient.invalidateQueries({ queryKey: ["teams"] })]);
    onSaved?.();
    setSaving(false);
  };
  return { save, saving };
}

/** A person's role: a drop-down for people who may change it, text for everyone else. */
export function RoleField({ user, onSaved }: { user: User; onSaved?: () => void }) {
  const self = useUIStore((s) => s.user);
  const { save, saving } = useSaveMember(user, onSaved);
  if (!self || self.id === user.id || !isManager(self) || !canManageUser(self.role, user.role)) return <span className="text-xs font-medium text-muted">{roleLabel(user.role)}</span>;
  return (
    <Select compact aria-label={`Role of ${user.name}`} value={user.role} disabled={saving} onChange={(e) => save({ role: e.target.value as Role })}>
      {Object.values(Role).filter((r) => canGrantRole(self.role, r)).map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
    </Select>
  );
}

export function TeamField({ user, teams, onSaved }: { user: User; teams: Team[]; onSaved?: () => void }) {
  const self = useUIStore((s) => s.user);
  const { save, saving } = useSaveMember(user, onSaved);
  if (!isManager(self)) return <span className="text-xs font-medium text-muted">{teams.find((t) => t.id === user.teamId)?.name ?? "No team"}</span>;
  return (
    <Select compact aria-label={`Team of ${user.name}`} value={user.teamId ?? "none"} disabled={saving} onChange={(e) => save({ teamId: e.target.value })}>
      <option value="none">No team</option>
      {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </Select>
  );
}
