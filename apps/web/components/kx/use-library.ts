"use client";

import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import type { Stats, SyncLog } from "@/types";

export interface LibraryCounts {
  total_files: number;
  photos: number;
  videos: number;
  live_photos?: number;
  on_nas: number;
  on_flickr: number;
  indexed_photos: number;
  pending_index: number;
}

/** Catalog totals — the numbers beside the sidebar rows and the header pills. */
export function useLibraryCounts() {
  return useQuery<LibraryCounts>({
    queryKey: ["library-counts"],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${BACKEND}/library/counts`, { signal });
      if (!response.ok) throw new Error("Library counts could not be loaded.");
      return response.json();
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}

/** Visible totals for the Library and Junk views. Storage still uses the full catalog. */
export function useLibraryMediaCounts(view: "library" | "junk", enabled: boolean) {
  return useQuery<Pick<LibraryCounts, "total_files" | "photos" | "videos" | "live_photos">>({
    queryKey: ["library-counts", view],
    enabled,
    queryFn: async ({ signal }) => {
      const response = await fetch(`${BACKEND}/library/counts?view=${view}`, { signal });
      if (!response.ok) throw new Error("Library counts could not be loaded.");
      return response.json();
    },
    staleTime: 60_000,
  });
}

/** Cluster group counts per category (people / pets / vehicles). */
export function useStats() {
  return useQuery<Stats>({
    queryKey: ["stats"],
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/stats`);
      if (!response.ok) throw new Error("Stats could not be loaded.");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });
}

export function useShareCount() {
  return useQuery<number>({
    queryKey: ["share-count"],
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/shares`);
      if (!response.ok) throw new Error("Shares could not be loaded.");
      const data: { shares?: unknown[] } = await response.json();
      return data.shares?.length ?? 0;
    },
    staleTime: 5 * 60 * 1000,
  });
}

/** Most recent sync run — feeds the sidebar's sync card. */
export function useLatestSync() {
  return useQuery<SyncLog | null>({
    queryKey: ["latest-sync"],
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/syncs`);
      if (!response.ok) throw new Error("Sync history could not be loaded.");
      const rows: SyncLog[] = await response.json();
      return rows[0] ?? null;
    },
    staleTime: 60 * 1000,
  });
}

/** "3 minutes ago" / "yesterday" — the sync card's timestamp. */
export function relativeTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const then = new Date(iso.includes("Z") || iso.includes("+") ? iso : `${iso}Z`).getTime();
  if (Number.isNaN(then)) return null;
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** One long-running job, as /pipelines reports it. */
export interface Pipeline {
  stale?: boolean;
  complete?: boolean;
  excluded?: number;
  failed?: number;
  skipped?: number;
  workers?: number | null;
  in_flight?: number | null;
  key: string;
  label: string;
  detail: string;
  done: number;
  total: number | null;
  percent: number | null;
  remaining: number | null;
  running: boolean;
  rate_per_minute: number | null;
  eta: string;
  measured_at: string | null;
  phase?: string | null;
  stage?: string | null;
}

/**
 * The real state of the long-running jobs.
 *
 * The sidebar and the banner used to read /jobs/active, which is an in-memory
 * dict inside the API process -- while every job that actually runs for days
 * lives in another container and cannot write to it. It answered "idle"
 * always, so nothing ever appeared. This reads the database and disk instead.
 */
export function usePipelines(pollMs = 15000) {
  return useQuery<{ pipelines: Pipeline[] }>({
    queryKey: ["pipelines"],
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/pipelines`);
      if (!response.ok) throw new Error("Progress could not be read.");
      return response.json();
    },
    refetchInterval: pollMs,
  });
}

export interface StorageStatus {
  name: string;
  household_name: string;
  configured: boolean;
  available: boolean;
  total_bytes: number | null;
  used_bytes: number | null;
  free_bytes: number | null;
  detail?: string;
}

export function useStorageStatus(refetchInterval: number | false = 60_000) {
  return useQuery<StorageStatus>({
    queryKey: ["storage-status"],
    queryFn: async ({ signal }) => {
      const response = await fetch(`${BACKEND}/storage/status`, { signal });
      if (!response.ok) throw new Error("Storage status is unavailable.");
      return response.json();
    },
    staleTime: 60_000,
    refetchInterval,
    retry: 1,
  });
}
