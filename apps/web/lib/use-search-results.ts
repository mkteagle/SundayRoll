"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import type { SearchResult } from "@/types";

interface SearchResponse {
  results: SearchResult[];
  visual_pending?: boolean;
}

const EMPTY_RESULTS: SearchResult[] = [];
const SEARCH_TIMEOUT_MS = 12_000;

async function fetchSearch(params: string, limit: number, mode: "quick" | "visual", signal: AbortSignal) {
  const query = new URLSearchParams(params);
  query.set("limit", String(limit));
  query.set("mode", mode);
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

export function useSearchResults(params: string, limit: number, enabled: boolean, expand: boolean) {
  const filters = new URLSearchParams(params);
  const canSearchVisually = (filters.get("q")?.trim().length ?? 0) >= 3 && filters.get("media") !== "video";
  const retryTemporaryError = (failures: number, error: Error) => expand && failures === 0
    && (error instanceof TypeError || error.cause === 502 || error.cause === 503 || error.cause === 504);
  const quick = useQuery({
    queryKey: ["kx-search", "quick", params, limit],
    queryFn: ({ signal }) => fetchSearch(params, limit, "quick", signal),
    enabled,
    staleTime: 60_000,
    retry: retryTemporaryError,
    retryDelay: 300,
    placeholderData: (previous, query) => query?.queryKey[2] === params ? previous : undefined,
  });
  const direct = quick.data?.results ?? EMPTY_RESULTS;
  // The full search page can show either result set as soon as it arrives.
  // In the overlay, avoid running visual search while direct suggestions are available.
  const runVisual = enabled && canSearchVisually && (expand
    ? !quick.data || quick.isPlaceholderData || !!quick.data.visual_pending
    : !!quick.data?.visual_pending && direct.length === 0);
  const visual = useQuery({
    queryKey: ["kx-search", "visual", params, limit],
    queryFn: ({ signal }) => fetchSearch(params, limit, "visual", signal),
    enabled: runVisual,
    staleTime: 60_000,
    retry: retryTemporaryError,
    retryDelay: 300,
    placeholderData: (previous, query) => query?.queryKey[2] === params ? previous : undefined,
  });

  const results = useMemo(() => {
    if (!visual.data) return direct;
    const byId = new Map(direct.map((row) => [row.photo_id, row]));
    for (const row of visual.data.results) {
      if (!byId.has(row.photo_id)) byId.set(row.photo_id, row);
    }
    return Array.from(byId.values()).slice(0, limit);
  }, [direct, visual.data, limit]);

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
