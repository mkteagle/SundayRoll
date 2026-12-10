"use client";

import Link from "next/link";
import { useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import { useUser } from "@/lib/use-user";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { ChevronLeftIcon } from "@/components/kx/icons";
import { thumbUrl } from "@/components/kx/photos";
import { KxEmpty, KxErrorBanner, KxSkeletonGrid } from "@/components/kx/states";

type StoryRange = { start_date: string; end_date: string };
type Story = { display_name: string | null; birth_date: string | null } & {
  start_date: string | null;
  end_date: string | null;
};
type StoryPhoto = Omit<LightboxPhoto, "thumb_url" | "flickr_url"> & { flickr_url?: string | null };
type PhotoPage = { photos: StoryPhoto[]; next_cursor: string | null };

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "long", calendar: "gregory", timeZone: "UTC" });
const storyKey = (personId: string) => ["birth-story", personId] as const;
const photosKey = (personId: string) => ["birth-story-photos", personId] as const;
const storyEndpoint = (personId: string) => `${BACKEND}/ugreen/people/${personId}/birth-story`;

function displayDate(isoDate: string) {
  return dateFormat.format(new Date(isoDate + "T00:00:00Z"));
}

function nearbyMonth(isoDate: string, offset: number) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1 + offset, 1);
  if (date.getUTCFullYear() < 1) return "0001-01-01";
  if (date.getUTCFullYear() > 9999) return "9999-12-31";
  const endOfMonth = new Date(date);
  endOfMonth.setUTCMonth(date.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, endOfMonth.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

async function request<T>(url: string, options: RequestInit, message: string): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    const error: { detail?: unknown } = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : message);
  }
  return response.json();
}

function StoryPhotos({ personId, range, finding, isAdmin }: {
  personId: string; range: StoryRange; finding: boolean; isAdmin: boolean;
}) {
  const { openLightbox } = useLightbox();
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState("");
  const picking = finding || removing;
  const query = useInfiniteQuery({
    queryKey: finding ? [...photosKey(personId), range] : photosKey(personId),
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
      }
      const endpoint = finding ? `${BACKEND}/library/photos` : `${storyEndpoint(personId)}/photos`;
      return request<PhotoPage>(`${endpoint}?${params}`, { signal }, "Photos could not be loaded.");
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
  });
  const update = useMutation({
    mutationFn: (photoIds: string[]) => request<{ changed: number }>(`${storyEndpoint(personId)}/photos`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photo_ids: photoIds, action: finding ? "add" : "remove" }),
    }, "The story could not be updated."),
    onSuccess: ({ changed }) => {
      setSelected(new Set());
      setNotice(changed ? `${fmt.format(changed)} ${changed === 1 ? "photo" : "photos"} ${finding ? "added" : "removed"}.`
        : finding ? "Those photos are already in the story." : "Those photos have already been removed.");
      if (!finding) setRemoving(false);
      void queryClient.invalidateQueries({ queryKey: photosKey(personId), exact: true });
    },
  });
  const photos = query.data?.pages.flatMap(page => page.photos.map(photo => ({
    ...photo,
    flickr_url: photo.flickr_url ?? undefined,
    thumb_url: photo.thumbnail_url ?? thumbUrl({ photo_id: photo.photo_id, media_kind: photo.media_kind ?? "photo" }),
  }))) ?? [];

  return <>
    <div className="kx-birth-story-tools">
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
          {update.isPending ? "Saving…" : finding ? "Add to story" : "Remove from story"}
        </button>
      </>}
    </div>
    {notice && <p className="kx-cardmeta" role="status">{notice}</p>}
    {update.error && <KxErrorBanner detail={update.error.message} onRetry={() => update.mutate([...selected])} />}
    {query.isPending && <KxSkeletonGrid count={12} tile={150} />}
    {query.isError && <KxErrorBanner detail={query.error.message}
      onRetry={() => void (query.isFetchNextPageError ? query.fetchNextPage() : query.refetch())} />}
    {!query.isPending && !query.isError && !photos.length && <KxEmpty
      title={finding ? "No photos in this range" : "No photos in the story yet"}
      body={finding ? "Change the date range to look for more photos." : isAdmin ? "Open Find photos to add to the story." : "Your household can add photos to this story."} />}
    <div className="kx-daygrid kx-birth-story-grid">
      {photos.map(photo => {
        const captured = /^\d{4}-\d{2}-\d{2}/.exec(photo.date_taken ?? "")?.[0];
        const dateLabel = captured ? displayDate(captured) : "";
        return (
        <button key={photo.photo_id} type="button"
          className={`kx-tile${selected.has(photo.photo_id) ? " kx-birth-photo-selected" : ""}`}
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
          {selected.has(photo.photo_id) && <span className="kx-birth-photo-check" aria-hidden="true">✓</span>}
          {captured && <time className="kx-birth-photo-date" dateTime={captured}>{dateLabel}</time>}
        </button>
        );
      })}
    </div>
    {query.hasNextPage && !query.isFetchNextPageError && <button type="button" className="kx-button kx-birth-story-more"
      disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? "Loading…" : "Load more photos"}
    </button>}
  </>;
}

function StoryContent({ personId, story, isAdmin }: { personId: string; story: Story; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const range = story.start_date && story.end_date ? { start_date: story.start_date, end_date: story.end_date } : null;
  const [editing, setEditing] = useState(!range);
  const [finding, setFinding] = useState(false);
  const [startDate, setStartDate] = useState(() => range?.start_date ?? (story.birth_date ? nearbyMonth(story.birth_date, -9) : ""));
  const [endDate, setEndDate] = useState(() => range?.end_date ?? (story.birth_date ? nearbyMonth(story.birth_date, 1) : ""));
  const saveRange = useMutation({
    mutationFn: (next: StoryRange) => request<StoryRange>(storyEndpoint(personId), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    }, "The story dates could not be saved."),
    onSuccess: saved => {
      queryClient.setQueryData<Story>(storyKey(personId), current => ({ ...(current ?? story), ...saved }));
      void queryClient.invalidateQueries({ queryKey: ["ugreen-person-profile", personId] });
      setEditing(false);
      setFinding(true);
    },
  });

  if (!range && !story.birth_date) return <KxEmpty title="Add a birth year to start a story"
    body="The birth date sets the suggested range for finding photos." />;

  return <>
    {story.birth_date && <p className="kx-cardmeta">Born {displayDate(story.birth_date)}</p>}
    {editing && isAdmin && (
      <form onSubmit={event => {
        event.preventDefault();
        if (startDate && endDate && startDate <= endDate) saveRange.mutate({ start_date: startDate, end_date: endDate });
      }}>
        <fieldset className="kx-birth-story-range" disabled={saveRange.isPending}>
          <legend>Dates to look for photos</legend>
          <label>From <input className="kx-input" type="date" value={startDate} max={endDate || undefined} required
            onChange={event => setStartDate(event.target.value)} /></label>
          <label>To <input className="kx-input" type="date" value={endDate} min={startDate || undefined} required
            onChange={event => setEndDate(event.target.value)} /></label>
          <button type="submit" className="kx-button" disabled={!startDate || !endDate || startDate > endDate}>
            {saveRange.isPending ? "Saving…" : range ? "Save and find photos" : "Start story"}
          </button>
          {range && <button type="button" className="kx-chip" onClick={() => setEditing(false)}>Cancel</button>}
        </fieldset>
      </form>
    )}
    {saveRange.error && editing && <p className="kx-cardmeta" role="alert">{saveRange.error.message}</p>}
    {range && <>
      {isAdmin && <div className="kx-chiprow kx-birth-story-tools" role="group" aria-label="Birth story view">
        <button type="button" className={`kx-chip${!finding ? " is-active" : ""}`} aria-pressed={!finding}
          onClick={() => setFinding(false)}>Story</button>
        <button type="button" className={`kx-chip${finding ? " is-active" : ""}`} aria-pressed={finding}
          onClick={() => setFinding(true)}>Find photos</button>
        {!editing && <button type="button" className="kx-chip" onClick={() => {
          saveRange.reset();
          setStartDate(range.start_date);
          setEndDate(range.end_date);
          setEditing(true);
        }}>Edit date range</button>}
      </div>}
      {finding && <p className="kx-cardmeta">Showing photos from {displayDate(range.start_date)} to {displayDate(range.end_date)}.</p>}
      <StoryPhotos key={finding ? `${range.start_date}–${range.end_date}` : "story"}
        personId={personId} range={range} finding={finding && isAdmin} isAdmin={isAdmin} />
    </>}
  </>;
}

export function BirthStory({ personId }: { personId: string }) {
  const { isAdmin } = useUser();
  const query = useQuery({
    queryKey: storyKey(personId),
    queryFn: ({ signal }) => request<Story>(storyEndpoint(personId), { signal }, "The birth story could not be loaded."),
  });
  return <main className="kx-page kx-people-page">
    <header className="kx-people-album-header">
      <Link className="kx-people-album-back" href={`/people?person=${personId}`}>
        <ChevronLeftIcon size={16} /> Back to person
      </Link>
      <h1 className="kx-title">{query.data?.display_name ? `${query.data.display_name}’s birth story` : "Birth story"}</h1>
    </header>
    {query.isPending && <KxSkeletonGrid count={6} tile={150} />}
    {query.isError && <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />}
    {query.data && <StoryContent personId={personId} story={query.data} isAdmin={isAdmin} />}
  </main>;
}
