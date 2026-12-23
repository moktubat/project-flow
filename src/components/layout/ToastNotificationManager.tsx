import { useEffect, useState, useRef } from "react";
import { useUIStore } from "../../store/ui-store.js";
import { Notification } from "../../types/index.js";
import { Bell, X } from "lucide-react";
import { Button, IconButton } from "../ui/Button.js";
import { IconChip } from "../ui/Card.js";
import { apiFetch } from "@/src/lib/api.js";

export function ToastNotificationManager() {
  const notifications = useUIStore((s) => s.notifications);
  const navigate = useUIStore((s) => s.navigate);
  const setNotifications = useUIStore((s) => s.setNotifications);

  const [activeToast, setActiveToast] = useState<Notification | null>(null);
  const notifiedIds = useRef<Set<string>>(new Set());
  const initialized = useRef(false);

  useEffect(() => {
    if (!initialized.current && notifications.length > 0) {
      notifications.forEach((n) => { if (!n.isRead) notifiedIds.current.add(n.id); });
      initialized.current = true;
    }
  }, [notifications]);

  useEffect(() => {
    if (!initialized.current) return;
    const newOne = notifications.filter((n) => !n.isRead).find((n) => !notifiedIds.current.has(n.id));
    if (!newOne) return;
    notifiedIds.current.add(newOne.id);
    setActiveToast(newOne);
    const t = setTimeout(() => setActiveToast(null), 5000);
    return () => clearTimeout(t);
  }, [notifications]);

  const handleClick = async () => {
    if (!activeToast) return;
    const { id, relatedProjectId } = activeToast;
    setActiveToast(null);
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: "PUT" });
      const res = await apiFetch("/api/notifications");
      if (res.ok) {
        const json = await res.json();
        setNotifications(json.data ?? json);
      }
    } catch { }
    navigate(relatedProjectId ? `projects/${relatedProjectId}` : "notifications");
  };

  if (!activeToast) return null;

  return (
    <div role="status" className="fixed inset-x-4 bottom-4 z-[60] animate-rise rounded-card bg-surface p-4 shadow-float sm:left-auto sm:w-80">
      <div className="flex items-center gap-2">
        <IconChip icon={Bell} />
        <p className="flex-1 text-sm font-semibold">New notification</p>
        <IconButton icon={X} label="Dismiss" onClick={() => setActiveToast(null)} className="-my-2 -mr-2" />
      </div>
      <p className="mt-2 line-clamp-3 text-sm">{activeToast.message}</p>
      <Button variant="outline" size="sm" onClick={handleClick} className="mt-3">{activeToast.relatedProjectId ? "Open project" : "View"}</Button>
    </div>
  );
}
