"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BACKEND } from "@/lib/constants";
import { useUser } from "@/lib/use-user";
import { ChevronLeftIcon } from "@/components/kx/icons";
import { KxEmpty, KxErrorBanner, KxSkeletonGrid } from "@/components/kx/states";

import { CollectionPhotos, displayDate, requestCollection, type PhotoRange } from "@/components/kx/collection-photos";
type Story = { display_name: string | null; birth_date: string | null } & {
  start_date: string | null;
  end_date: string | null;
};
const storyKey = (personId: string) => ["birth-story", personId] as const;
const photosKey = (personId: string) => ["birth-story-photos", personId] as const;
const storyEndpoint = (personId: string) => `${BACKEND}/ugreen/people/${personId}/birth-story`;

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

function StoryContent({ personId, story, isAdmin }: { personId: string; story: Story; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const range = story.start_date && story.end_date ? { start_date: story.start_date, end_date: story.end_date } : null;
  const [editing, setEditing] = useState(!range);
  const [finding, setFinding] = useState(false);
  const [startDate, setStartDate] = useState(() => range?.start_date ?? (story.birth_date ? nearbyMonth(story.birth_date, -9) : ""));
  const [endDate, setEndDate] = useState(() => range?.end_date ?? (story.birth_date ? nearbyMonth(story.birth_date, 1) : ""));
  const saveRange = useMutation({
    mutationFn: (next: PhotoRange) => requestCollection<PhotoRange>(storyEndpoint(personId), {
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
      {isAdmin && <div className="kx-chiprow kx-collection-tools" role="group" aria-label="Birth story view">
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
      <CollectionPhotos key={finding ? `${range.start_date}–${range.end_date}` : "story"}
        endpoint={`${storyEndpoint(personId)}/photos`} queryKey={photosKey(personId)} range={range}
        finding={finding && isAdmin} isAdmin={isAdmin} collection="story" />
    </>}
  </>;
}

export function BirthStory({ personId }: { personId: string }) {
  const { isAdmin } = useUser();
  const query = useQuery({
    queryKey: storyKey(personId),
    queryFn: ({ signal }) => requestCollection<Story>(storyEndpoint(personId), { signal }, "The birth story could not be loaded."),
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
