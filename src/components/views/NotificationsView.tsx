import { useEffect, useState } from "react";
import { Bell, CheckCheck, FolderKanban, UserCheck } from "lucide-react";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { apiFetch, apiSend } from "../../lib/api.js";
import { cx } from "../../lib/cx.js";
import { formatDateTime } from "../../lib/date.js";
import { notifyError } from "../../store/feedback-store.js";
import { useUIStore } from "../../store/ui-store.js";
import { Notification } from "../../types/index.js";
import { Alert } from "../ui/Alert.js";
import { Button } from "../ui/Button.js";
import { PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { Pagination } from "../ui/Pagination.js";
import { SkeletonRows } from "../ui/Spinner.js";

export function NotificationsView() {
  usePageTitle("Notifications", "What changed in your projects.");
  // The newest page is shared with the badge in the menu. Older pages stay here, so the two don't overwrite each other.
  const latest = useUIStore((s) => s.notifications);
  const setLatest = useUIStore((s) => s.setNotifications);
  const navigate = useUIStore((s) => s.navigate);
  const [older, setOlder] = useState<Notification[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const list = page === 1 ? latest : older;
  const unread = latest.filter((n) => !n.isRead).length;

  const load = async () => {
    try {
      const res = await apiFetch(`/api/notifications?page=${page}`);
      if (!res.ok) throw new Error();
      const json = await res.json();
      (page === 1 ? setLatest : setOlder)(json.data);
      setTotalPages(json.pagination.totalPages);
      setError(null);
    } catch { setError("Your notifications could not be loaded. Please try again."); } finally { setIsLoading(false); }
  };
  useEffect(() => { setIsLoading(true); load(); }, [page]);

  const open = async (n: Notification) => {
    try { if (!n.isRead) { await apiSend(`/api/notifications/${n.id}/read`, "PUT"); await load(); } } catch (e) { notifyError(e); return; }
    if (n.relatedProjectId) navigate(`projects/${n.relatedProjectId}`);
  };
  const readAll = async () => { try { await apiSend("/api/notifications/read-all", "POST"); await load(); } catch (e) { notifyError(e); } };

  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" note={unread ? `${unread} unread` : "You're all caught up"}>
        {unread > 0 && <Button variant="outline" onClick={readAll}><CheckCheck className="size-4" aria-hidden="true" />Mark all as read</Button>}
      </PageHeader>
      <Alert message={error} />
      {isLoading && list.length === 0 ? <SkeletonRows rows={5} /> : (
        <div className="overflow-hidden rounded-card bg-surface">
          {list.length === 0 ? <EmptyState icon={Bell} title="No notifications" subtitle="Assignments, mentions and approvals appear here." /> : (
            <ul className="divide-y divide-line">
              {list.map((n) => {
                const Icon = n.type === "approval" ? UserCheck : FolderKanban;
                return (
                  <li key={n.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-5 py-4 sm:flex-nowrap">
                    <span className={cx("inline-flex size-8 shrink-0 items-center justify-center rounded-control", n.isRead ? "bg-surface-muted text-muted" : "bg-primary-100 text-primary-700")}><Icon className="size-4" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1 basis-3/4 sm:basis-0"><p className={cx("break-words", !n.isRead && "font-medium")}>{!n.isRead && <span className="sr-only">Unread: </span>}{n.message}</p><p className="mt-0.5 text-xs font-medium text-muted">{formatDateTime(n.createdAt)}</p></div>
                    {(n.relatedProjectId || !n.isRead) && <Button variant="ghost" size="sm" className="max-sm:ml-8" onClick={() => open(n)}>{n.relatedProjectId ? "Open project" : "Mark as read"}</Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
      <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
    </div>
  );
}
