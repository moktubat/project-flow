import { useEffect, useState } from "react";
import { Bell, ChevronDown, LogOut, Menu as MenuIcon, MonitorOff, Search } from "lucide-react";
import { useUIStore } from "../../store/ui-store.js";
import { askToConfirm } from "../../store/feedback-store.js";
import { roleLabel } from "../../lib/format.js";
import { Avatar } from "../ui/Avatar.js";
import { IconButton } from "../ui/Button.js";
import { Menu, menuItem } from "../ui/Menu.js";
import { SearchDialog } from "./SearchDialog.js";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher.js";

export function Navbar() {
  const user = useUIStore((s) => s.user);
  const signOut = useUIStore((s) => s.signOut);
  const setSidebarOpen = useUIStore((s) => s.setSidebarOpen);
  const unread = useUIStore((s) => s.notifications.filter((n) => !n.isRead).length);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !document.querySelector('[aria-modal="true"]:not([inert])')) { e.preventDefault(); setSearching(true); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const signOutEverywhere = async (close: () => void) => {
    close();
    if (await askToConfirm({ title: "Sign out everywhere?", body: "This ends your session on every device, including this one.", action: "Sign out everywhere", danger: false })) signOut(true);
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2 border-b border-line bg-surface px-4 sm:px-[30px]">
      <IconButton icon={MenuIcon} label="Open menu" onClick={() => setSidebarOpen(true)} className="-ml-2 lg:hidden" />
      <button type="button" onClick={() => setSearching(true)} aria-keyshortcuts="Control+K" className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-control bg-surface-muted px-3 text-left text-sm text-muted transition-colors hover:bg-line sm:max-w-sm">
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="flex-1 truncate">Search</span>
        <kbd className="hidden font-sans text-xs sm:inline">Ctrl K</kbd>
      </button>

      <div className="ml-auto flex items-center gap-1">
        <WorkspaceSwitcher />
        <a href="#/notifications" aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} title="Notifications" className="relative inline-flex size-9 items-center justify-center rounded-control text-muted transition-colors hover:bg-surface-muted hover:text-ink">
          <Bell className="size-4" aria-hidden="true" />
          {unread > 0 && <span aria-hidden="true" className="absolute top-1.5 right-1.5 size-2 rounded-full bg-primary ring-2 ring-surface" />}
        </a>
        {user && (
          <Menu
            button={(p) => (
              <button type="button" {...p} className="flex h-10 items-center gap-2 rounded-control px-1.5 transition-colors hover:bg-surface-muted">
                <Avatar name={user.name} size="md" />
                <span className="hidden max-w-40 text-left sm:block"><span className="block truncate text-sm leading-tight font-medium">{user.name}</span><span className="block text-xs text-muted">{roleLabel(user.role)}</span></span>
                <span className="sr-only">Your account</span>
                <ChevronDown className="hidden size-4 text-muted sm:block" aria-hidden="true" />
              </button>
            )}
          >
            {(close) => (
              <>
                <div className="mb-2 border-b border-line px-3 pt-1 pb-3"><p className="truncate font-semibold">{user.name}</p><p className="truncate text-xs text-muted">{user.email || `@${user.username}`}</p></div>
                <button type="button" className={menuItem} onClick={() => { close(); signOut(); }}><LogOut className="size-4 text-muted" aria-hidden="true" />Sign out</button>
                <button type="button" className={menuItem} onClick={() => signOutEverywhere(close)}><MonitorOff className="size-4 text-muted" aria-hidden="true" />Sign out everywhere</button>
              </>
            )}
          </Menu>
        )}
      </div>
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </header>
  );
}
