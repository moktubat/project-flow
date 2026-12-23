import React, { useEffect, useState } from "react";
import { Activity } from "../types/index.js";
import { PlusCircle, RefreshCw, CheckSquare, GitCommit, Trash2, MessageSquare, Paperclip, ArrowRight } from "lucide-react";
import { apiFetch } from "../lib/api.js";
import { formatDateTime } from "../lib/date.js";
import { Alert } from "./ui/Alert.js";
import { SkeletonRows } from "./ui/Spinner.js";
import { EmptyState } from "./ui/EmptyState.js";

const ACTION_ICONS: Record<string, React.ElementType> = {
  project_created: PlusCircle, project_updated: RefreshCw, project_stage: ArrowRight, task_created: CheckSquare, task_moved: ArrowRight,
  task_trashed: Trash2, project_trashed: Trash2, comment_added: MessageSquare, file_uploaded: Paperclip,
};

export function ActivityStream({ projectId }: { projectId: string }) {
  const [activities, setActivities] = useState<Activity[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchActivities = async (silent = false) => {
    if (!projectId) return;
    if (!silent) { setIsLoading(true); setError(null); }
    try {
      const res = await apiFetch(`/api/projects/${projectId}/activities`); if (res.ok) setActivities(await res.json());
      else if (!silent) setError("The activity could not be loaded.");
    } catch { if (!silent) setError("The activity could not be loaded."); }
    finally { if (!silent) setIsLoading(false); }
  };

  useEffect(() => {
    fetchActivities();
    const iv = setInterval(() => fetchActivities(true), 12000);
    return () => clearInterval(iv);
  }, [projectId]);

  if (isLoading) return <SkeletonRows rows={3} />;
  if (error) return <Alert message={<>{error} <button type="button" onClick={() => fetchActivities()} className="font-medium underline">Try again</button></>} />;
  if (activities.length === 0) return <EmptyState icon={GitCommit} title="No activity yet" subtitle="Changes to this project appear here." />;
  return (
    <ol className="max-h-96 space-y-4 overflow-y-auto">
      {activities.map((a) => {
        const Icon = ACTION_ICONS[a.action] ?? GitCommit;
        return (
          <li key={a.id} className="flex gap-3">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-surface-muted text-muted"><Icon className="size-4" aria-hidden="true" /></span>
            <div className="min-w-0"><p className="break-words"><span className="font-medium">{a.userName}</span> {a.details}</p><p className="text-xs font-medium text-muted">{formatDateTime(a.createdAt)}</p></div>
          </li>
        );
      })}
    </ol>
  );
}
