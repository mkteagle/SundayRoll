"use client";

import { useMemo } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import type { SearchResult } from "@/types";

interface SearchResponse {
  results: SearchResult[];
  visual_pending?: boolean;
  next_cursor?: string | null;
}

const EMPTY_RESULTS: SearchResult[] = [];
const SEARCH_TIMEOUT_MS = 12_000;
const LEGACY_REQUEST_LIMIT = 200;
const LEGACY_PAGE_PREFIX = "legacy:";

async function fetchSearch(params: string, limit: number, mode: "quick" | "visual", signal: AbortSignal, cursor?: string) {
  const query = new URLSearchParams(params);
  query.set("limit", String(limit));
  query.set("mode", mode);
  if (cursor !== undefined) query.set("cursor", cursor);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, SEARCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${BACKEND}/search?${query}`, { signal: controller.signal });
    if (!response.ok) throw new Error("Search is unavailable", { cause: response.status });
    return (await response.json()) as SearchResponse;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

function retryTemporaryError(failures: number, error: Error) {
  return failures === 0
    && (error instanceof TypeError || error.cause === 502 || error.cause === 503 || error.cause === 504);
}

function useSearchPages(params: string, limit: number, mode: "quick" | "visual", enabled: boolean) {
  return useInfiniteQuery({
    queryKey: ["kx-search-pages", mode, params, limit],
    queryFn: ({ pageParam, signal }) => pageParam.startsWith(LEGACY_PAGE_PREFIX)
      ? fetchSearch(params, Number(pageParam.slice(LEGACY_PAGE_PREFIX.length)), mode, signal)
      : fetchSearch(params, limit, mode, signal, pageParam),
    initialPageParam: "0:0",
    getNextPageParam: (page, _pages, cursor) => {
      if (page.next_cursor !== undefined) return page.next_cursor ?? undefined;
      // NAS installations can upgrade independently of the public frontend.
      // Older APIs ignore cursors and return a prefix of the ranked results.
      const requested = cursor.startsWith(LEGACY_PAGE_PREFIX)
        ? Number(cursor.slice(LEGACY_PAGE_PREFIX.length)) : limit;
      if (page.results.length < requested || requested >= LEGACY_REQUEST_LIMIT) return undefined;
      return LEGACY_PAGE_PREFIX + Math.min(LEGACY_REQUEST_LIMIT, requested + limit);
    },
    enabled,
    staleTime: 60_000,
    retry: retryTemporaryError,
    retryDelay: 300,
  });
}

export function usePagedSearchResults(params: string, limit: number, enabled: boolean) {
  const quick = useSearchPages(params, limit, "quick", enabled);
  const filters = new URLSearchParams(params);
  const canSearchVisually = (filters.get("q")?.trim().length ?? 0) >= 3 && filters.get("media") !== "video";
  const firstPage = quick.data?.pages[0];
  const runVisual = enabled && canSearchVisually && !quick.hasNextPage
    && firstPage !== undefined && firstPage.visual_pending !== false;
  const visual = useSearchPages(params, limit, "visual", runVisual);
  const nextSource = quick.hasNextPage ? quick : visual;
  const visualPages = runVisual ? visual.data : undefined;
  const results = useMemo(() => {
    const byId = new Map<string, SearchResult>();
    for (const page of [...(quick.data?.pages ?? []), ...(visualPages?.pages ?? [])]) {
      for (const row of page.results) {
        if (!byId.has(row.photo_id)) byId.set(row.photo_id, row);
      }
    }
    return Array.from(byId.values());
  }, [quick.data, visualPages]);
  const loading = quick.isFetching || (runVisual && visual.isFetching);
  const visualError = runVisual && visual.isError;
  return {
    results,
    loading,
    error: !loading && (quick.isError || visualError),
    hasNextPage: quick.hasNextPage || (runVisual && visual.hasNextPage),
    fetchNextPage: nextSource.fetchNextPage,
    isFetchingNextPage: quick.isFetchingNextPage || (runVisual && visual.isFetchingNextPage),
    retry: () => Promise.all([
      quick.isError && (quick.isFetchNextPageError ? quick.fetchNextPage() : quick.refetch()),
      visualError && (visual.isFetchNextPageError ? visual.fetchNextPage() : visual.refetch()),
    ]),
  };
}

export function useSearchResults(params: string, limit: number, enabled: boolean, expand: boolean) {
  const filters = new URLSearchParams(params);
  const canSearchVisually = (filters.get("q")?.trim().length ?? 0) >= 3 && filters.get("media") !== "video";
  const quick = useQuery({
    queryKey: ["kx-search", "quick", params, limit],
    queryFn: ({ signal }) => fetchSearch(params, limit, "quick", signal),
    enabled,
    staleTime: 60_000,
    retry: expand && retryTemporaryError,
    retryDelay: 300,
    placeholderData: (previous, query) => query?.queryKey[2] === params ? previous : undefined,
  });
  const direct = quick.data?.results ?? EMPTY_RESULTS;
  // The full search page can show either result set as soon as it arrives.
  // In the popover, avoid running visual search while direct suggestions are available.
  const runVisual = enabled && canSearchVisually && (expand
    ? !quick.data || quick.isPlaceholderData || !!quick.data.visual_pending
    : !!quick.data?.visual_pending && direct.length === 0);
  const visual = useQuery({
    queryKey: ["kx-search", "visual", params, limit],
    queryFn: ({ signal }) => fetchSearch(params, limit, "visual", signal),
    enabled: runVisual,
    staleTime: 60_000,
    retry: expand && retryTemporaryError,
    retryDelay: 300,
    placeholderData: (previous, query) => query?.queryKey[2] === params ? previous : undefined,
  });

  const results = useMemo(() => {
    if (!runVisual || !visual.data) return direct;
    const byId = new Map(direct.map((row) => [row.photo_id, row]));
    for (const row of visual.data.results) {
      if (!byId.has(row.photo_id)) byId.set(row.photo_id, row);
    }
    return Array.from(byId.values()).slice(0, limit);
  }, [direct, visual.data, limit, runVisual]);

  const loading = quick.isFetching || (runVisual && visual.isFetching);
  const visualError = runVisual && visual.isError;

  return {
    results,
    loading,
    error: !loading && (quick.isError || visualError),
    retry: () => Promise.all([
      quick.isError && quick.refetch(),
      visualError && visual.refetch(),
    ]),
  };
}
