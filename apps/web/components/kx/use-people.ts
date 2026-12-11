"use client";

import { useQuery } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { thumbUrl } from "./photos";

/** A named cluster, as the people facets want it. */
export interface NamedPerson {
  id: string;
  label: string;
  category: string;
  avatar: string | null;
}

/**
 * `/clusters/named` returns rows keyed `id`, but several call sites were
 * written against `cluster_id`. Normalising here means one shape reaches the
 * search facet, the video people picker and the together bar.
 */
interface NamedClusterRow {
  id?: string;
  cluster_id?: string;
  label?: string | null;
  category?: string;
  avatar?: string | null;
}

/**
 * Everyone with a name, for the facets that offer people as chips. Cheap,
 * cached for the session, and unrelated to whatever query is running.
 */
export function useNamedPeople(category = "people", enabled = true) {
  return useQuery<NamedPerson[]>({
    queryKey: ["kx-named-people", category],
    enabled,
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/clusters/named?category=${category}`);
      if (!response.ok) return [];
      const data: { clusters?: NamedClusterRow[] } | NamedClusterRow[] = await response.json();
      const rows = Array.isArray(data) ? data : (data.clusters ?? []);
      return rows
        .map((row) => ({
          id: String(row.id ?? row.cluster_id ?? ""),
          label: row.label ?? "",
          category: row.category ?? category,
          avatar: row.avatar ?? null,
        }))
        .filter((person) => person.id && person.label);
    },
    staleTime: 5 * 60 * 1000,
  });
}

export interface UgreenPerson {
  album_id: string;
  display_name: string | null;
  photo_count: number;
  cover_photo_id: string | null;
  cover_media_kind: "photo" | "video" | null;
  thumbnail_url?: string;
}

export interface UgreenPeoplePage {
  albums: UgreenPerson[];
  next_offset: number | null;
}

export async function fetchUgreenPeople(params: URLSearchParams, signal: AbortSignal): Promise<UgreenPeoplePage> {
  const response = await fetch(`${BACKEND}/ugreen/people?${params}`, { signal });
  if (!response.ok) throw new Error("People could not be loaded.");
  return response.json();
}

export function useSidebarPeople(enabled: boolean) {
  return useQuery({
    queryKey: ["ugreen-people", "sidebar"],
    enabled,
    queryFn: ({ signal }) => fetchUgreenPeople(new URLSearchParams({ name_state: "named", limit: "4", signed_thumbnails: "true" }), signal),
    staleTime: 60_000,
  });
}

export function useUgreenNamedPeople(enabled: boolean) {
  return useQuery<NamedPerson[]>({
    queryKey: ["ugreen-people", "picker"],
    enabled,
    queryFn: async ({ signal }) => {
      const people: NamedPerson[] = [];
      let offset: number | null = 0;
      while (offset !== null) {
        const page = await fetchUgreenPeople(new URLSearchParams({
          name_state: "named", limit: "96", offset: String(offset),
        }), signal);
        for (const album of page.albums) {
          if (!album.display_name) continue;
          people.push({
            id: album.album_id,
            label: album.display_name,
            category: "people",
            avatar: album.cover_photo_id ? thumbUrl({
              photo_id: album.cover_photo_id,
              media_kind: album.cover_media_kind ?? "photo",
            }) : null,
          });
        }
        offset = page.next_offset;
      }
      return people;
    },
    staleTime: 60_000,
  });
}
