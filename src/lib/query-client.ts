import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
    defaultOptions: {
        queries: {
            // Pages show what they already have, and refresh it each time they are opened.
            staleTime: 1_000,
            refetchOnWindowFocus: false,
            retry: 1,
        },
    },
});