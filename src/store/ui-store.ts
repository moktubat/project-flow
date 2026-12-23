import { create } from "zustand";
import { CurrentWorkspace, User, Notification } from "../types/index.js";
import { queryClient } from "../lib/query-client.js";
import { rememberWorkspace } from "../lib/workspace.js";
import { notify } from "./feedback-store.js";

interface UIState {
  /** The person signed in, with the role they have in the open workspace. */
  user: User | null;
  workspace: CurrentWorkspace | null;
  currentPath: string;
  notifications: Notification[];
  sidebarOpen: boolean;

  setSession: (user: User | null, workspace?: CurrentWorkspace | null) => void;
  /** Clears this browser only. Used when the server says the session is over. */
  logout: () => void;
  /** Ends the session on the server, then clears this browser. */
  signOut: (everywhere?: boolean) => Promise<void>;
  setPath: (path: string) => void;
  navigate: (path: string) => void;
  setNotifications: (notifs: Notification[]) => void;
  setSidebarOpen: (open: boolean) => void;
}

export function getPathFromHash(): string {
  const hash = window.location.hash || "#/dashboard";
  const path = hash.replace(/^#\//, "").split("?")[0];
  return path || "dashboard";
}

export const useUIStore = create<UIState>((set) => ({
  user: (() => {
    try {
      const saved = localStorage.getItem("projectflow_user");
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  })(),

  workspace: null,
  currentPath: getPathFromHash(),
  notifications: [],
  sidebarOpen: false,

  setSession: (user, workspace = null) => {
    if (user) {
      // Keep only what the pages show. Older versions of the server sent the password hash too.
      const { id, name, username, email, role, status, teamId, createdAt } = user;
      user = { id, name, username, email, role, status, teamId, createdAt };
      localStorage.setItem("projectflow_user", JSON.stringify(user));
      if (workspace) rememberWorkspace(workspace.id);
    } else {
      localStorage.removeItem("projectflow_user");
    }
    set({ user, workspace });
  },

  logout: () => {
    localStorage.removeItem("projectflow_user");
    // The next person on this browser must not see what was loaded for this one.
    queryClient.clear();
    rememberWorkspace(null);
    set({ user: null, workspace: null, currentPath: "login", notifications: [], sidebarOpen: false });
    window.location.hash = "#/login";
  },

  signOut: async (everywhere = false) => {
    try {
      const res = await fetch(everywhere ? "/api/auth/logout-all" : "/api/auth/logout", { method: "POST", credentials: "include" });
      if (!res.ok && res.status !== 401) throw new Error();
    } catch {
      notify("You are still signed in, because the server could not be reached. Please try again.", "error");
      return;
    }
    useUIStore.getState().logout();
  },

  setPath: (path) => set({ currentPath: path }),
  navigate: (path) => {
    window.location.hash = `#/${path}`;
    set({ currentPath: path });
  },
  setNotifications: (notifications) => set({ notifications }),
  setSidebarOpen: (sidebarOpen) => set({ sidebarOpen })
}));

window.addEventListener("hashchange", () => {
  const path = getPathFromHash();
  useUIStore.getState().setPath(path);
});