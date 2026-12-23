import React, { useRef } from "react";
import { Bell, Building2, CheckSquare, FolderKanban, History, LayoutDashboard, Trash2, UserCheck, Users, X } from "lucide-react";
import { useUIStore } from "../../store/ui-store.js";
import { useFocusTrap } from "../../hooks/useFocusTrap.js";
import { cx } from "../../lib/cx.js";
import { isAdmin } from "../../lib/permissions.js";
import { IconButton } from "../ui/Button.js";
import { Logo } from "./Logo.js";

interface Item { path: string; label: string; icon: React.ElementType; count?: number }

export function Sidebar() {
  const user = useUIStore((s) => s.user);
  const unread = useUIStore((s) => s.notifications.filter((n) => !n.isRead).length);
  const isOpen = useUIStore((s) => s.sidebarOpen);
  const setOpen = useUIStore((s) => s.setSidebarOpen);
  const drawer = useRef<HTMLDivElement>(null);
  useFocusTrap(drawer, isOpen, () => setOpen(false));

  // The same people the server lets manage accounts.
  const canManagePeople = !!user && ["SUPER_ADMIN", "ADMIN", "PROJECT_MANAGER"].includes(user.role);
  const groups: { label: string; items: Item[] }[] = [
    { label: "Work", items: [
      { path: "dashboard", label: "Dashboard", icon: LayoutDashboard },
      { path: "projects", label: "Projects", icon: FolderKanban },
      { path: "tasks", label: "Tasks", icon: CheckSquare },
      { path: "notifications", label: "Notifications", icon: Bell, count: unread },
    ] },
    { label: "Workspace", items: [
      { path: "teams", label: "Teams", icon: Users },
      ...(canManagePeople ? [{ path: "users", label: "Members", icon: UserCheck }] : []),
      ...(isAdmin(user) ? [{ path: "activity", label: "Activity log", icon: History }] : []),
      { path: "trash", label: "Trash", icon: Trash2 },
      { path: "workspaces", label: "Workspaces", icon: Building2 },
    ] },
  ];

  return (
    <>
      <aside className="hidden w-[250px] shrink-0 flex-col border-r border-line bg-surface lg:flex">
        <div className="flex h-16 items-center px-5"><Logo /></div>
        <Navigation groups={groups} />
      </aside>

      {/* The same menu as a drawer on small screens. */}
      <div aria-hidden="true" onClick={() => setOpen(false)} className={cx("fixed inset-0 z-40 bg-ink/40 transition-opacity duration-200 lg:hidden", isOpen ? "opacity-100" : "pointer-events-none opacity-0")} />
      <div ref={drawer} role="dialog" aria-modal="true" aria-label="Menu" inert={!isOpen} className={cx("fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col bg-surface transition-[translate,visibility] duration-200 ease-out lg:hidden", isOpen ? "visible translate-x-0 shadow-float" : "invisible -translate-x-full")}>
        <div className="flex h-16 items-center justify-between pr-3 pl-5"><Logo /><IconButton icon={X} label="Close menu" onClick={() => setOpen(false)} /></div>
        <Navigation groups={groups} onNavigate={() => setOpen(false)} />
      </div>
    </>
  );
}

function Navigation({ groups, onNavigate }: { groups: { label: string; items: Item[] }[]; onNavigate?: () => void }) {
  const current = useUIStore((s) => s.currentPath).split("/")[0];
  return (
    <nav aria-label="Main" className="flex-1 space-y-6 overflow-y-auto px-3 py-2">
      {groups.map((g) => (
        <div key={g.label}>
          <p className="mb-1 px-3 text-xs font-medium text-muted">{g.label}</p>
          <ul className="space-y-0.5">
            {g.items.map(({ path, label, icon: Icon, count }) => {
              const active = current === path;
              return (
                <li key={path}>
                  <a href={`#/${path}`} onClick={onNavigate} aria-current={active ? "page" : undefined} className={cx("flex h-10 items-center gap-3 rounded-control px-3 text-sm font-medium transition-colors duration-150", active ? "bg-primary-100 text-primary-800" : "text-ink hover:bg-surface-muted")}>
                    <Icon className={cx("size-4 shrink-0", active ? "text-primary-700" : "text-muted")} aria-hidden="true" />
                    <span className="flex-1">{label}</span>
                    {!!count && <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary-700 px-1.5 text-xs font-semibold text-white">{count > 99 ? "99+" : count}<span className="sr-only"> unread</span></span>}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}
