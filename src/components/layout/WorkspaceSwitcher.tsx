import { Building2, Check, ChevronDown, Settings2 } from "lucide-react";
import { useWorkspaces } from "../../hooks/useWorkspaces.js";
import { openWorkspace } from "../../lib/workspace.js";
import { useUIStore } from "../../store/ui-store.js";
import { Menu, menuItem } from "../ui/Menu.js";

/** Shows the open workspace, and the others to change to. On phones, the Workspaces page does this. */
export function WorkspaceSwitcher() {
  const current = useUIStore((s) => s.workspace);
  const navigate = useUIStore((s) => s.navigate);
  const { data, isLoading, error } = useWorkspaces();
  if (!current) return null;
  const others = data?.workspaces ?? [];
  const waiting = others.some((w) => w.id !== current.id && w.unread > 0);
  const severalOrganizations = (data?.organizations.length ?? 0) > 1;
  return (
    <div className="hidden md:block">
      <Menu
        button={(p) => (
          <button type="button" {...p} className="flex h-9 items-center gap-2 rounded-control px-2 text-sm font-medium transition-colors hover:bg-surface-muted">
            <span className="relative"><Building2 className="size-4 text-muted" aria-hidden="true" />{waiting && <span aria-hidden="true" className="absolute -top-1 -right-1 size-2 rounded-full bg-primary ring-2 ring-surface" />}</span>
            <span className="max-w-40 truncate"><span className="sr-only">Workspace: </span>{current.name}</span>
            {waiting && <span className="sr-only">Unread notifications in another workspace</span>}
            <ChevronDown className="size-4 text-muted" aria-hidden="true" />
          </button>
        )}
      >
        {(close) => (
          <>
            {!data && (isLoading ? <p role="status" className="px-3 py-2 text-sm text-muted">Loading your workspaces…</p> : error && <p role="alert" className="px-3 py-2 text-sm text-muted">{error.message}</p>)}
            <ul className="max-h-72 overflow-y-auto">
              {others.map((w) => (
                <li key={w.id}>
                  <button type="button" aria-current={w.id === current.id || undefined} className={`${menuItem} h-auto! min-h-10 py-1.5 focus-visible:-outline-offset-2`} onClick={() => { close(); if (w.id !== current.id) openWorkspace(w.id); }}>
                    <span className="min-w-0 flex-1"><span className="block truncate">{w.name}</span>{severalOrganizations && <span className="block truncate text-xs text-muted">{data?.organizations.find((o) => o.id === w.organizationId)?.name}</span>}</span>
                    {w.id === current.id ? <Check className="size-4 text-primary-700" aria-hidden="true" /> : w.unread > 0 && <span className="text-xs text-muted">{w.unread} unread</span>}
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-2 border-t border-line pt-2"><button type="button" className={menuItem} onClick={() => { close(); navigate("workspaces"); }}><Settings2 className="size-4 text-muted" aria-hidden="true" />All workspaces</button></div>
          </>
        )}
      </Menu>
    </div>
  );
}
