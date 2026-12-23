const KEY = "projectflow_workspace";

/** The workspace this tab shows. A new tab starts with the one that was opened last. */
let current: string | null = null;
try { current = sessionStorage.getItem(KEY) ?? localStorage.getItem(KEY); } catch { /* storage is blocked: the server picks the workspace */ }

export const currentWorkspaceId = () => current;
export function rememberWorkspace(id: string | null) {
  current = id;
  try {
    for (const store of [sessionStorage, localStorage]) if (id) store.setItem(KEY, id); else store.removeItem(KEY);
  } catch { /* kept for this page only */ }
}

/** Opens another workspace. The page is loaded again, so nothing of the previous one stays on screen or in memory. */
export function openWorkspace(id: string | null, path = "dashboard") {
  rememberWorkspace(id);
  window.location.hash = `#/${path}`;
  window.location.reload();
}

/** The token of an invitation link, such as #/register?inviteToken=… */
export const invitationInAddress = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("inviteToken") ?? "";
