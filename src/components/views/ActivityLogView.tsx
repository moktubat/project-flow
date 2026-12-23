import React, { useEffect, useState } from "react";
import { History, ShieldCheck } from "lucide-react";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { formatDateTime } from "../../lib/date.js";
import { useApiQuery } from "../../lib/query-hooks.js";
import { Activity } from "../../types/index.js";
import { Alert } from "../ui/Alert.js";
import { Card, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Pagination } from "../ui/Pagination.js";
import { SkeletonRows } from "../ui/Spinner.js";
import { Tabs } from "../ui/Tabs.js";

interface Event { at: string; action: string; actorId?: string; actorName?: string; targetId?: string; targetName?: string; detail?: string }
const EVENTS: Record<string, string> = {
  "login.succeeded": "Signed in", "login.failed": "Failed sign-in", "login.blocked": "Sign-in blocked after too many tries", "sessions.ended": "Signed out everywhere",
  "password.reset_requested": "Asked for a password reset", "password.reset": "Reset the password", "password.reset_refused": "Password reset refused",
  "setup.super_admin_created": "Created the first super admin", "setup.refused": "Server setup refused", "user.registered": "Registered",
  "user.status_changed": "Changed a member's status", "user.role_changed": "Changed a member's role", "user.deleted": "Deleted an account", "member.removed": "Removed a member", "member.added": "Added a member", "member.joined": "Joined with an invitation",
  "invitation.created": "Created an invitation", "invitation.revoked": "Revoked an invitation", "invitation.refused": "Invitation refused",
  "team.created": "Created a team", "team.updated": "Changed a team", "team.deleted": "Disbanded a team", "project.deleted_forever": "Deleted a project for good", "task.deleted_forever": "Deleted a task for good",
  "workspace.created": "Created a workspace", "workspace.renamed": "Renamed a workspace", "workspace.deleted": "Deleted a workspace",
  "organization.created": "Created an organization", "organization.renamed": "Renamed the organization", "organization.role_changed": "Changed an organization role",
};
/** "ADMIN to JUNIOR" becomes "Admin to Junior". Names are left as they are. */
const readable = (detail = "") => detail.replace(/\b[A-Z]{3,}(?:_[A-Z]+)*\b/g, (w) => w.charAt(0) + w.slice(1).toLowerCase().replace(/_/g, " "));
const ROLE_EVENTS = /^(user|member|invitation|organization\.role)/;

export function ActivityLogView() {
  usePageTitle("Activity log", "Who changed what in this ProjectFlow workspace.");
  const [tab, setTab] = useState<"work" | "security">("work");
  return (
    <div className="space-y-6">
      <PageHeader title="Activity log" note="Who changed what in this workspace, and when" />
      <Tabs label="Show" value={tab} onChange={setTab} tabs={[{ value: "work", label: "Work" }, { value: "security", label: "Security and members" }]} />
      {tab === "work" ? <Work /> : <Security />}
    </div>
  );
}

function List({ icon, title, note, query, empty, children }: { icon: React.ElementType; title: string; note?: string; query: { isLoading: boolean; error: Error | null }; empty: string | null; children: React.ReactNode }) {
  return (
    <Card icon={icon} title={title} note={note} flush>
      {query.isLoading ? <div className="p-5"><SkeletonRows rows={6} /></div> : query.error ? <div className="p-5"><Alert message={query.error.message} /></div> : empty ? <EmptyState icon={icon} title="Nothing here yet" subtitle={empty} /> : <ol className="divide-y divide-line">{children}</ol>}
    </Card>
  );
}
const Entry = ({ who, what, about, at }: { who: string; what: string; about?: string; at: string }) => (
  <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3">
    <div className="min-w-0 flex-1 basis-60"><p className="break-words"><span className="font-medium">{who}</span> {what}</p>{about && <p className="text-xs break-words text-muted">{about}</p>}</div>
    <time dateTime={at} className="text-xs font-medium text-muted">{formatDateTime(at)}</time>
  </li>
);

function Work() {
  const [page, setPage] = useState(1);
  const query = useApiQuery<{ data: (Activity & { projectName?: string })[]; pagination: { totalPages: number } }>(["activity-log", page], `/api/workspace/activity?limit=25&page=${page}`, { fallbackError: "The activity could not be loaded." });
  // Kept while the next page loads, so the buttons stay where they are.
  const [totalPages, setTotalPages] = useState(1);
  const total = query.data?.pagination.totalPages;
  useEffect(() => { if (total !== undefined) setTotalPages(total); }, [total]);
  return (
    <>
      <List icon={History} title="Projects and tasks" query={query} empty={query.data?.data.length ? null : "Changes to projects, tasks and comments appear here."}>
        {query.data?.data.map((a) => <Entry key={a.id} who={a.userName} what={a.details} about={a.projectName ?? "Deleted project"} at={a.createdAt} />)}
      </List>
      <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
    </>
  );
}

function Security() {
  const query = useApiQuery<Event[]>(["security-log"], "/api/audit-logs?limit=200", { select: (d) => d.data, fallbackError: "The security log could not be loaded." });
  return (
    <List icon={ShieldCheck} title="Security and members" note="The latest 200 events. Kept for 180 days." query={query} empty={query.data?.length ? null : "Sign-ins, role changes and deletions appear here."}>
      {query.data?.map((e, i) => (
        <Entry key={i} at={e.at} who={e.actorName ?? (e.actorId ? "Former member" : e.targetName ?? "Someone")} what={`· ${EVENTS[e.action] ?? e.action}`}
          about={[e.targetId !== e.actorId && e.actorId ? e.targetName : undefined, e.action === "login.blocked" ? undefined : ROLE_EVENTS.test(e.action) ? readable(e.detail) : e.detail].filter(Boolean).join(" · ")} />
      ))}
    </List>
  );
}
