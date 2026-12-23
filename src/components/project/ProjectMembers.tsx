import { useState } from "react";
import { Plus, UserMinus } from "lucide-react";
import { Project } from "../../types/index.js";
import { People } from "../../hooks/usePeople.js";
import { useProject } from "../../hooks/useProject.js";
import { isManager } from "../../lib/permissions.js";
import { notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { InviteForm } from "../people/InviteForm.js";
import { RoleField, TeamField } from "../people/MemberFields.js";
import { Avatar } from "../ui/Avatar.js";
import { Button, IconButton } from "../ui/Button.js";

/** Who works on the project. People without permission to change it see a plain list. */
export function ProjectMembers({ project, people, canManage }: { project: Project; people: People; canManage: boolean }) {
  const { updateProject } = useProject(project.id);
  const self = useUIStore((s) => s.user);
  const [busy, setBusy] = useState<string | null>(null);
  const members = people.users.filter((u) => project.members.includes(u.id));
  const others = people.active.filter((u) => !project.members.includes(u.id));

  const change = async (id: string, next: string[], message: string) => {
    setBusy(id);
    try { await updateProject({ members: next }); notify(message); } catch (e) { notifyError(e); } finally { setBusy(null); }
  };
  const heading = "mb-2 text-base font-semibold";

  return (
    <div className="space-y-8">
      <section>
        <h3 className={heading}>In this project <span className="text-xs font-medium text-muted">{members.length}</span></h3>
        <ul className="space-y-2">
          {members.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-3 rounded-tile bg-surface-muted p-3">
              <Avatar name={u.name} size="md" />
              <div className="min-w-0 flex-1 basis-32"><p aria-hidden="true" className="truncate font-medium">{u.name}</p><p className="truncate text-xs text-muted">@{u.username}{u.id === project.ownerId && " · Owner"}</p></div>
              <div className="flex items-center gap-2"><RoleField user={u} /><TeamField user={u} teams={people.teams} /></div>
              {canManage && <IconButton icon={UserMinus} label={`Remove ${u.name} from the project`} danger isLoading={busy === u.id} onClick={() => change(u.id, project.members.filter((id) => id !== u.id), `${u.name} was removed.`)} />}
            </li>
          ))}
          {members.length === 0 && <li className="text-xs text-muted">No members yet.</li>}
        </ul>
      </section>
      {canManage && (
        <section>
          <h3 className={heading}>Add people</h3>
          <ul className="max-h-64 space-y-2 overflow-y-auto">
            {others.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-tile bg-surface-muted p-3">
                <Avatar name={u.name} size="md" />
                <div className="min-w-0 flex-1"><p aria-hidden="true" className="truncate font-medium">{u.name}</p><p className="truncate text-xs text-muted">@{u.username}</p></div>
                <Button variant="outline" size="sm" aria-label={`Add ${u.name}`} isLoading={busy === u.id} onClick={() => change(u.id, [...project.members, u.id], `${u.name} was added.`)}><Plus className="size-3.5" aria-hidden="true" />Add</Button>
              </li>
            ))}
            {others.length === 0 && <li className="text-xs text-muted">Everyone is already in this project.</li>}
          </ul>
        </section>
      )}
      {isManager(self) && (
        <section>
          <h3 className={heading}>Invite someone new</h3>
          <p className="mb-4 text-xs font-medium text-muted">Send them the link. Once they have an account, add them to the project here.</p>
          <InviteForm teams={people.teams} />
        </section>
      )}
    </div>
  );
}
