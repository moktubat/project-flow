export function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
    return fetch(url, { ...init, credentials: "include" });
}

/** Sends JSON and returns the answer. Throws the server's own message when it refuses. */
export async function apiSend<T = any>(url: string, method: "POST" | "PUT" | "DELETE", body?: unknown): Promise<T> {
    const res = await apiFetch(url, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || "That did not work. Please try again.");
    return data;
}

/** Reads every page of a list. The server sends at most 100 rows at a time. */
export async function fetchAll<T>(url: string, fallbackError = "The list could not be loaded."): Promise<T[]> {
    const read = async (page: number) => {
        const res = await apiFetch(`${url}${url.includes("?") ? "&" : "?"}limit=100&page=${page}`);
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || fallbackError);
        return json;
    };
    const first = await read(1);
    if (Array.isArray(first)) return first;
    const rest = await Promise.all(Array.from({ length: Math.max(0, (first.pagination?.totalPages ?? 1) - 1) }, (_, i) => read(i + 2)));
    return [first, ...rest].flatMap((r) => r.data);
}
