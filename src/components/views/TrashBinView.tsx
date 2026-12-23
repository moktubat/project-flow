import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckSquare, FolderKanban, RotateCcw, Trash2 } from "lucide-react";
import { usePageTitle } from "../../hooks/usePageTitle.js";
import { apiFetch, apiSend } from "../../lib/api.js";
import { formatDay } from "../../lib/format.js";
import { askToConfirm, notify, notifyError } from "../../store/feedback-store.js";
import { Project, Task } from "../../types/index.js";
import { Alert } from "../ui/Alert.js";
import { Badge } from "../ui/Badge.js";
import { Button } from "../ui/Button.js";
import { IconChip, PageHeader } from "../ui/Card.js";
import { EmptyState } from "../ui/EmptyState.js";
import { SkeletonRows } from "../ui/Spinner.js";
import { Tabs } from "../ui/Tabs.js";

interface Item { type: "project" | "task"; id: string; name: string; note: string; deletedAt?: string }
const DAYS_KEPT = 15;
const daysLeft = (deletedAt?: string) => (deletedAt ? Math.max(0, DAYS_KEPT - Math.floor((Date.now() - Date.parse(deletedAt)) / 86_400_000)) : DAYS_KEPT);

export default function TrashBinView() {
  usePageTitle("Trash", "Restore deleted projects and tasks.");
  const queryClient = useQueryClient();
  const { data: items = [], isLoading, error, refetch } = useQuery<Item[]>({
    queryKey: ["trash"],
    staleTime: 0,
    queryFn: async () => {
      const res = await apiFetch("/api/trash");
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "The trash could not be loaded.");
      return [
        ...(json.projects ?? []).map((p: Project) => ({ type: "project", id: p.id, name: p.name, note: "Project", deletedAt: p.deletedAt })),
        ...(json.tasks ?? []).map((t: Task) => ({ type: "task", id: t.id, name: t.title, note: t.projectName ? `Task in ${t.projectName}` : "Task", deletedAt: t.deletedAt })),
      ];
    },
  });
  const [tab, setTab] = useState<"all" | "project" | "task">("all");
  const [busy, setBusy] = useState<string | null>(null);
  const shown = items.filter((i) => tab === "all" || i.type === tab);

  const run = async (item: Item, action: () => Promise<unknown>, message: string) => {
    setBusy(item.id);
    try { await action(); await Promise.all([refetch(), queryClient.invalidateQueries({ queryKey: ["projects"] }), queryClient.invalidateQueries({ queryKey: ["tasks"] })]); notify(message); } catch (e) { notifyError(e); } finally { setBusy(null); }
  };
  const restore = (i: Item) => run(i, () => apiSend(`/api/trash/restore/${i.type}/${i.id}`, "POST"), `"${i.name}" was restored.`);
  const purge = async (i: Item) => {
    const body = i.type === "project" ? `"${i.name}", its tasks, comments and files will be deleted for good.` : `"${i.name}" and its comments will be deleted for good.`;
    if (await askToConfirm({ title: "Delete forever?", body: `${body} This can't be undone.`, action: "Delete forever" })) await run(i, () => apiSend(`/api/trash/delete/${i.type}/${i.id}`, "DELETE"), `"${i.name}" was deleted.`);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Trash" note={`Items are deleted for good after ${DAYS_KEPT} days`} />
      <Tabs label="Show" value={tab} onChange={setTab} tabs={[{ value: "all", label: "All", count: items.length }, { value: "project", label: "Projects", count: items.filter((i) => i.type === "project").length }, { value: "task", label: "Tasks", count: items.filter((i) => i.type === "task").length }]} />
      {isLoading ? <SkeletonRows rows={4} /> : error ? <Alert message={error.message} /> : (
        <div className="overflow-hidden rounded-card bg-surface">
          {shown.length === 0 ? <EmptyState icon={Trash2} title="Nothing here" subtitle="Projects and tasks you delete appear here first." /> : (
            <ul className="divide-y divide-line">
              {shown.map((i) => {
                const left = daysLeft(i.deletedAt);
                return (
                  <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <IconChip icon={i.type === "project" ? FolderKanban : CheckSquare} />
                    <div className="min-w-0 flex-1 basis-48"><p className="truncate font-medium">{i.name}</p><p className="truncate text-xs text-muted">{i.note}{i.deletedAt && ` · Deleted ${formatDay(i.deletedAt)}`}</p></div>
                    <Badge tone={left <= 3 ? "danger" : "neutral"}>{left} {left === 1 ? "day" : "days"} left</Badge>
                    <span className="flex gap-2"><Button variant="outline" size="sm" disabled={busy !== null} isLoading={busy === i.id} aria-label={`Restore ${i.name}`} onClick={() => restore(i)}><RotateCcw className="size-3.5" aria-hidden="true" />Restore</Button><Button variant="ghost" size="sm" className="!text-danger-700 hover:bg-danger-100" disabled={busy !== null} aria-label={`Delete ${i.name} forever`} onClick={() => purge(i)}>Delete forever</Button></span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
