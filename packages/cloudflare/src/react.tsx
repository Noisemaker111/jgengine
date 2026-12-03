/** @jsxImportSource @jgengine/core/ui/jsx */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "@jgengine/core/ui/jsx";

import type { BackendClient } from "./client";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "./functions";
import type { PaginationResult } from "./database";

const BackendContext = createContext<BackendClient | null>(null);

/** Hooks below read their backend from here: `<BackendProvider client={client}>`. */
export function BackendProvider({ client, children }: { client: BackendClient; children?: ReactNode }) {
  return <BackendContext.Provider value={client}>{children}</BackendContext.Provider>;
}

export function useBackend(): BackendClient {
  const client = useContext(BackendContext);
  if (!client) throw new Error("No backend: wrap the app in <BackendProvider client={...}>");
  return client;
}

/** A live query result: `undefined` while loading, then every new result. Pass `"skip"` for no subscription. */
export function useQuery<R extends FunctionReference<"query">>(reference: R, args: FunctionArgs<R> | "skip"): FunctionReturnType<R> | undefined {
  const client = useBackend();
  const argsKey = args === "skip" ? null : JSON.stringify(args ?? {});
  const name = getFunctionName(reference);
  const watch = useMemo(() => (argsKey === null ? null : client.watchQuery(reference, JSON.parse(argsKey) as FunctionArgs<R>)), [client, name, argsKey]);
  const subscribe = useCallback((onChange: () => void) => (watch ? watch.onUpdate(onChange) : () => {}), [watch]);
  return useSyncExternalStore(subscribe, () => watch?.localQueryResult());
}

export function useMutation<R extends FunctionReference<"mutation">>(reference: R): (args: FunctionArgs<R>) => Promise<FunctionReturnType<R>> {
  const client = useBackend();
  const name = getFunctionName(reference);
  return useCallback((args: FunctionArgs<R>) => client.mutation(reference, args), [client, name]);
}

export function useAction<R extends FunctionReference<"action">>(reference: R): (args: FunctionArgs<R>) => Promise<FunctionReturnType<R>> {
  const client = useBackend();
  const name = getFunctionName(reference);
  return useCallback((args: FunctionArgs<R>) => client.action(reference, args), [client, name]);
}

export type PaginationStatus = "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted";

type PageItem<R> = FunctionReturnType<R> extends PaginationResult<infer T> ? T : never;
type ArgsWithoutPagination<R> = Omit<FunctionArgs<R>, "paginationOpts">;

/**
 * A growing, live list from a paginated query: one subscription covering every item loaded so far,
 * so new and changed rows appear in place. `loadMore(n)` widens it.
 */
export function usePaginatedQuery<R extends FunctionReference<"query">>(
  reference: R,
  args: ArgsWithoutPagination<R> | "skip",
  options: { initialNumItems: number },
): { results: PageItem<R>[]; status: PaginationStatus; isLoading: boolean; loadMore: (numItems: number) => void } {
  const [numItems, setNumItems] = useState(options.initialNumItems);
  const argsKey = args === "skip" ? null : JSON.stringify(args ?? {});
  const lastResults = useRef<PageItem<R>[]>([]);
  useEffect(() => setNumItems(options.initialNumItems), [argsKey, options.initialNumItems]);
  const page = useQuery(
    reference,
    (argsKey === null ? "skip" : { ...(JSON.parse(argsKey) as object), paginationOpts: { numItems, cursor: null } }) as FunctionArgs<R> | "skip",
  ) as PaginationResult<PageItem<R>> | undefined;
  if (page) lastResults.current = page.page;
  const loading = page === undefined;
  const status: PaginationStatus = argsKey === null || (loading && lastResults.current.length === 0) ? "LoadingFirstPage" : loading ? "LoadingMore" : page.isDone ? "Exhausted" : "CanLoadMore";
  const loadMore = useCallback((more: number) => setNumItems((current) => current + more), []);
  return { results: lastResults.current, status, isLoading: loading, loadMore };
}

/** Whether this connection has an identity yet: `isLoading` until the server answers the last token. */
export function useBackendAuth(): { isLoading: boolean; isAuthenticated: boolean } {
  const client = useBackend();
  const subscribe = useCallback((onChange: () => void) => client.onAuthChange(onChange), [client]);
  const key = useSyncExternalStore(subscribe, () => {
    const status = client.authStatus();
    return `${status.isLoading}|${status.subject ?? ""}`;
  });
  const [isLoading, subject] = key.split("|");
  return { isLoading: isLoading === "true", isAuthenticated: subject !== "" };
}
