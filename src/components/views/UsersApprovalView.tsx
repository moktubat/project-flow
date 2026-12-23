import { useState } from "react";
import { Copy, Link, Trash2, UserCheck, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { usePeople } from "../../hooks/usePeople.js";
import { apiSend, fetchAll } from "../../lib/api.js";
import { cx } from "../../lib/cx.js";
import { formatDateTime } from "../../lib/date.js";
import { formatDay, roleLabel } from "../../lib/format.js";
import { isAdmin } from "../../lib/permissions.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { canManageUser, Invitation, User, UserStatus } from "../../types/index.js";
import { copyInviteLink, InviteForm } from "../people/InviteForm.js";
import { RoleField, TeamField } from "../people/MemberFields.js";
import { Alert } from "../ui/Alert.js";
import { Avatar } from "../ui/Avatar.js";
import { Badge, StatusBadge } from "../ui/Badge.js";
import { Button, IconButton } from "../ui/Button.js";
import { Card, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Pagination } from "../ui/Pagination.js";
import { SkeletonRows } from "../ui/Spinner.js";
import { Tabs } from "../ui/Tabs.js";

const PER_PAGE = 25;
const COLUMNS = "lg:grid lg:grid-cols-[minmax(0,1fr)_5.5rem_9rem_9rem_14rem] lg:items-center lg:gap-4";

export function UsersApprovalView() {
  usePageTitle("Members", "Manage the people in your ProjectFlow workspace.");
  const { users, teams, isLoading, error, refresh } = usePeople();
  const invitations = useQuery({ queryKey: ["invitations"], queryFn: () => fetchAll<Invitation>("/api/invitations") });
  const [tab, setTab] = useState<"members" | "invitations">("members");
  const [page, setPage] = useState(1);

  // People waiting for an answer come first.
  const sorted = [...users].sort((a, b) => Number(b.status === UserStatus.PENDING) - Number(a.status === UserStatus.PENDING) || a.name.localeCompare(b.name));
  const totalPages = Math.ceil(sorted.length / PER_PAGE);
  const current = Math.min(page, Math.max(1, totalPages));

  return (
    <div className="space-y-6">
      <PageHeader title="Members" note="Who can sign in, and what they may do" />
      <Tabs label="Show" value={tab} onChange={setTab} tabs={[{ value: "members", label: "Members", count: users.length }, { value: "invitations", label: "Invitations", count: invitations.data?.length ?? 0 }]} />

      {tab === "members" && (isLoading ? <SkeletonRows rows={6} /> : error ? <Alert message={error} /> : (
        <>
          <div className="overflow-hidden rounded-card bg-surface">
            <div aria-hidden="true" className={cx("hidden border-b border-line px-5 py-3 text-xs font-medium text-muted", COLUMNS)}><span>Person</span><span>Status</span><span>Role</span><span>Team</span><span /></div>
            <ul className="divide-y divide-line">
              {sorted.slice((current - 1) * PER_PAGE, current * PER_PAGE).map((u) => (
                <li key={u.id} className={cx("space-y-3 px-5 py-3 lg:space-y-0", COLUMNS)}>
                  <div className="flex min-w-0 items-center gap-3"><Avatar name={u.name} size="md" /><div className="min-w-0"><p aria-hidden="true" className="truncate font-medium">{u.name}</p><p className="truncate text-xs text-muted" title={u.email}>@{u.username} · {u.email}</p></div></div>
                  <div><StatusBadge status={u.status} /></div>
                  <div className="flex items-center gap-2 lg:contents"><div className="min-w-0 flex-1"><RoleField user={u} /></div><div className="min-w-0 flex-1"><TeamField user={u} teams={teams} /></div></div>
                  <MemberActions user={u} onChanged={refresh} />
                </li>
              ))}
            </ul>
          </div>
          <Pagination page={current} totalPages={totalPages} onPageChange={setPage} />
        </>
      ))}

      {tab === "invitations" && (
        <div className="grid items-start gap-4 lg:grid-cols-5">
          <Card icon={Link} title="Invite someone" note="Links work for 7 days" className="lg:col-span-2"><InviteForm teams={teams} onCreated={() => invitations.refetch()} /></Card>
          <Card icon={UserCheck} title="Invitations" className="lg:col-span-3" flush>
            {invitations.isLoading ? <div className="p-5"><SkeletonRows rows={3} /></div> : invitations.error ? <div className="p-5"><Alert message={invitations.error.message} /></div> : !invitations.data?.length ? <EmptyState icon={Link} title="No invitations yet" subtitle="Links you create appear here." /> : (
              <ul className="divide-y divide-line">{invitations.data.map((i) => <InvitationRow key={i.id} invitation={i} onChanged={() => invitations.refetch()} />)}</ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

function MemberActions({ user, onChanged }: { user: User; onChanged: () => Promise<unknown> }) {
  const self = useUIStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  if (!self || self.id === user.id) return <p className="text-xs font-medium text-muted lg:text-right">You</p>;
  if (!canManageUser(self.role, user.role)) return <span />;

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try { await action(); await onChanged(); notify(message); } catch (e) { notifyError(e); } finally { setBusy(false); }
  };
  const setStatus = (status: UserStatus, message: string) => run(() => apiSend(`/api/users/${user.id}/status`, "PUT", { status }), message);
  const deactivate = async () => { if (await askToConfirm({ title: `Deactivate ${user.name}?`, body: "They can't open this workspace until someone activates them again. Their work stays.", action: "Deactivate" })) await setStatus(UserStatus.INACTIVE, `${user.name} was deactivated.`); };
  const deny = async () => { if (await askToConfirm({ title: `Deny ${user.name}?`, body: "They won't be able to sign in. You can still approve them later.", action: "Deny" })) await setStatus(UserStatus.REJECTED, `${user.name} was denied.`); };
  const remove = async () => { if (await askToConfirm({ title: `Remove ${user.name}?`, body: "They lose access to this workspace. If they are in no other workspace, their account is deleted for good. To keep it, deactivate them instead.", action: "Remove" })) await run(() => apiSend(`/api/users/${user.id}`, "DELETE"), `${user.name} was removed.`); };

  return (
    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
      {user.status === UserStatus.APPROVED
        ? <Button variant="outline" size="sm" disabled={busy} onClick={deactivate}>Deactivate</Button>
        : <Button variant="secondary" size="sm" disabled={busy} onClick={() => setStatus(UserStatus.APPROVED, `${user.name} can now sign in.`)}>{user.status === UserStatus.INACTIVE ? "Activate" : "Approve"}</Button>}
      {user.status === UserStatus.PENDING && <Button variant="outline" size="sm" disabled={busy} onClick={deny}>Deny</Button>}
      {isAdmin(self) && <IconButton icon={Trash2} label={`Remove ${user.name}`} danger disabled={busy} onClick={remove} />}
    </div>
  );
}

function InvitationRow({ invitation: i, onChanged }: { invitation: Invitation; onChanged: () => Promise<unknown> }) {
  const over = i.status !== "active" || new Date(i.expiresAt) < new Date();
  const revoke = async () => {
    if (!(await askToConfirm({ title: "Revoke this invitation?", body: "The link stops working at once. People who already joined keep their accounts.", action: "Revoke" }))) return;
    try { await apiSend(`/api/invitations/${i.id}/revoke`, "POST"); await onChanged(); notify("Invitation revoked."); } catch (e) { notifyError(e); }
  };
  return (
    <li className="flex items-center gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2"><span className="font-medium">{roleLabel(i.role)}{i.teamName && ` in ${i.teamName}`}</span><Badge tone={over ? "neutral" : "success"}>{i.status === "used_up" ? "Used" : over ? "Ended" : "Active"}</Badge></p>
        <p className="mt-0.5 text-xs break-words text-muted" title={formatDateTime(i.expiresAt)}>{i.email && `${i.email} · `}Used {i.usedCount} of {i.usedLimit || "unlimited"} · {over ? "Ended" : "Until"} {formatDay(i.expiresAt)}</p>
      </div>
      {!over && <span className="flex"><IconButton icon={Copy} label="Copy link" onClick={() => copyInviteLink(i.id)} /><IconButton icon={X} label="Revoke invitation" danger onClick={revoke} /></span>}
    </li>
  );
}
