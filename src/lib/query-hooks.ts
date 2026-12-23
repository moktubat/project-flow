import { useMutation, useQuery, UseMutationOptions } from "@tanstack/react-query";

async function parseOrThrow(res: Response, fallbackError: string) {
    const data = await res.json().catch(() => ({} as any));
    if (!res.ok) throw new Error(data?.error || fallbackError);
    return data;
}

export function useApiQuery<T = any>(
    queryKey: readonly unknown[],
    url: string | null | undefined,
    opts: {
        enabled?: boolean;
        fallbackError?: string;
        select?: (raw: any) => T;
        /** Asks again after this many milliseconds, while the page is visible. */
        refetchInterval?: number;
    } = {}
) {
    const { enabled = url != null, fallbackError = "Request failed.", select, refetchInterval } = opts;
    return useQuery<T>({
        queryKey,
        enabled,
        refetchInterval,
        queryFn: async () => {
            const res = await fetch(url as string, { credentials: "include" });
            const data = await parseOrThrow(res, fallbackError);
            return (select ? select(data) : data) as T;
        },
    });
}

interface ApiMutationConfig<TVars> {
    url: string | ((vars: TVars) => string);
    method?: "POST" | "PUT" | "DELETE" | "PATCH";
    body?: (vars: TVars) => unknown;
    fallbackError?: string;
}


export function useApiMutation<TVars = void, TResult = any>(
    config: ApiMutationConfig<TVars>,
    reactQueryOpts?: Omit<UseMutationOptions<TResult, Error, TVars>, "mutationFn">
) {
    const { url, method = "POST", body, fallbackError = "Request failed." } = config;
    return useMutation<TResult, Error, TVars>({
        mutationFn: async (vars: TVars) => {
            const resolvedUrl = typeof url === "function" ? url(vars) : url;
            const hasBody = !!body;
            const res = await fetch(resolvedUrl, {
                method,
                credentials: "include",
                headers: hasBody ? { "Content-Type": "application/json" } : undefined,
                body: hasBody ? JSON.stringify(body!(vars)) : undefined,
            });
            return (await parseOrThrow(res, fallbackError)) as TResult;
        },
        ...reactQueryOpts,
    });
}