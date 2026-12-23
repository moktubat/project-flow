import { useUIStore } from "../store/ui-store.js";
import { currentWorkspaceId, openWorkspace } from "./workspace.js";

let intercepting = false;
let loggingOut = false;

function handleAuthFailure(url: string): void {
    if (!useUIStore.getState().user) return;
    if (loggingOut) return;

    loggingOut = true;
    try {
        useUIStore.getState().logout();
    } catch {
        // Store may not be hydrated yet in edge cases during init
    }

    setTimeout(() => {
        loggingOut = false;
    }, 2000);
}

function isApiUrl(input: RequestInfo | URL): boolean {
    const url =
        typeof input === "string"
            ? input
            : input instanceof URL
                ? input.href
                : input.url;
    return url.startsWith("/api/") || url.includes("/api/");
}

const originalFetch = window.fetch;

function interceptedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
): Promise<Response> {
    // Every request says which workspace this tab shows. The server checks that the person may open it.
    const workspaceId = currentWorkspaceId();
    if (workspaceId && typeof input === "string" && input.startsWith("/api/")) {
        const headers = new Headers(init?.headers);
        headers.set("X-Workspace-Id", workspaceId);
        init = { ...init, headers };
    }
    return originalFetch(input, init).then(async (res) => {
        if (res.status === 403 && isApiUrl(input) && workspaceId) {
            const { code } = await res.clone().json().catch(() => ({}));
            // The person was removed from this workspace, or it was deleted. Start again in another one.
            if (code === "WORKSPACE_UNAVAILABLE") { openWorkspace(null); return new Promise<Response>(() => {}); }
        }
        if (res.status === 401 && isApiUrl(input)) {
            handleAuthFailure(typeof input === "string" ? input : String(input));
        }
        return res;
    });
}

export function installFetchInterceptor(): void {
    if (intercepting) return;
    intercepting = true;
    window.fetch = interceptedFetch;
}