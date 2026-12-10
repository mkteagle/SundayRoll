"use client";

import { useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { KxEmpty, KxErrorBanner, KxSkeletonGrid } from "./states";
import { thumbUrl } from "./photos";

export type PhotoRange = { start_date: string; end_date: string };
type CollectionPhoto = Omit<LightboxPhoto, "thumb_url" | "flickr_url"> & { flickr_url?: string | null };
type PhotoPage = { photos: CollectionPhoto[]; next_cursor: string | null };

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long", calendar: "gregory", timeZone: "UTC" });
export function displayDate(isoDate: string) {
  return dateFormat.format(new Date(isoDate + "T00:00:00Z"));
}

export async function requestCollection<T>(url: string, options: RequestInit, message: string): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    const error: { detail?: unknown } = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : message);
  }
  return response.json();
}

export function CollectionPhotos({ endpoint, queryKey, range, finding = false, isAdmin, collection, birthdayTagged = false, onChange }: {
  endpoint: string;
  queryKey: readonly [string, string];
  range: PhotoRange;
  finding?: boolean;
  isAdmin: boolean;
  collection: "story" | "event";
  birthdayTagged?: boolean;
  onChange?: () => void;
}) {
  const { openLightbox } = useLightbox();
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const picking = (finding && isAdmin) || removing;
  const query = useInfiniteQuery({
    queryKey: finding ? [...queryKey, range, birthdayTagged] : queryKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ limit: "48" });
      if (pageParam) params.set("cursor", pageParam);
      if (finding) {
        params.set("date_from", range.start_date);
        params.set("date_to", range.end_date);
        params.set("sort", "oldest");
        params.set("junk", "all");
        params.set("signed_thumbnails", "true");
        if (birthdayTagged) params.set("birthday_tagged", "true");
      }
      const source = finding ? `${BACKEND}/library/photos` : endpoint;
      return requestCollection<PhotoPage>(`${source}?${params}`, { signal }, "Photos could not be loaded.");
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
  });
  const update = useMutation({
    mutationFn: (photoIds: string[]) => requestCollection<{ changed: number }>(endpoint, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photo_ids: photoIds, action: finding ? "add" : "remove" }),
    }, `The ${collection} could not be updated.`),
    onSuccess: ({ changed }) => {
      setSelected(new Set());
      setNotice(changed ? `${fmt.format(changed)} ${changed === 1 ? "photo" : "photos"} ${finding ? "added" : "removed"}.`
        : finding ? `Those photos are already in the ${collection}.` : "Those photos have already been removed.");
      if (!finding) setRemoving(false);
      void queryClient.invalidateQueries({ queryKey, exact: true });
      onChange?.();
    },
  });
  const photos = query.data?.pages.flatMap(page => page.photos.map(photo => ({
    ...photo,
    flickr_url: photo.flickr_url ?? undefined,
    thumb_url: photo.thumbnail_url ?? thumbUrl({ photo_id: photo.photo_id, media_kind: photo.media_kind ?? "photo" }),
  }))) ?? [];

  return <>
    <div className="kx-collection-tools">
      {isAdmin && !finding && photos.length > 0 && <button type="button" className="kx-chip" aria-pressed={removing}
        disabled={update.isPending} onClick={() => {
          update.reset();
          setNotice("");
          setSelected(new Set());
          setRemoving(!removing);
        }}>{removing ? "Cancel selection" : "Select photos to remove"}</button>}
      {picking && <>
        <span className="kx-cardmeta">{fmt.format(selected.size)} selected</span>
        <button type="button" className="kx-button" disabled={!selected.size || update.isPending}
          onClick={() => { setNotice(""); update.mutate([...selected]); }}>
          {update.isPending ? "Saving…" : finding ? `Add to ${collection}` : `Remove from ${collection}`}
        </button>
      </>}
    </div>
    {notice && <p className="kx-cardmeta" role="status">{notice}</p>}
    {update.error && <KxErrorBanner detail={update.error.message} onRetry={() => update.mutate([...selected])} />}
    {query.isPending && <KxSkeletonGrid count={12} tile={150} />}
    {query.isError && <KxErrorBanner detail={query.error.message}
      onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {!query.isPending && !query.isError && !photos.length && <KxEmpty
      title={finding ? birthdayTagged ? "No birthday-tagged photos in this range" : "No photos in this range" : `No photos in the ${collection} yet`}
      body={finding
        ? isAdmin && birthdayTagged ? "Switch to all photos or change the date range." : "Try another date."
        : isAdmin ? `Open Find photos to add to the ${collection}.` : "Photos added by your household will appear here."} />}
    <div className="kx-daygrid kx-collection-grid">
      {photos.map(photo => {
        const captured = /^\d{4}-\d{2}-\d{2}/.exec(photo.date_taken ?? "")?.[0];
        const dateLabel = captured ? displayDate(captured) : "";
        return (
        <button key={photo.photo_id} type="button"
          className={`kx-tile${selected.has(photo.photo_id) ? " kx-collection-photo-selected" : ""}`}
          aria-label={[photo.photo_title || "Photo", dateLabel].filter(Boolean).join(", ")}
          aria-pressed={picking ? selected.has(photo.photo_id) : undefined}
          disabled={picking && update.isPending}
          onClick={() => {
            if (!picking) { openLightbox(photo.photo_id, photos); return; }
            setNotice("");
            setSelected(current => {
              const next = new Set(current);
              if (!next.delete(photo.photo_id) && next.size < 500) next.add(photo.photo_id);
              return next;
            });
          }}>
          <OptimizedPhoto photoId={photo.photo_id} video={photo.media_kind === "video"} thumbnailUrl={photo.thumbnail_url} />
          {selected.has(photo.photo_id) && <span className="kx-collection-photo-check" aria-hidden="true">✓</span>}
          {captured && <time className="kx-collection-photo-date" dateTime={captured}>{dateLabel}</time>}
        </button>
        );
      })}
    </div>
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="kx-button kx-collection-more"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "Load more photos"}
    </button>}
  </>;
}
