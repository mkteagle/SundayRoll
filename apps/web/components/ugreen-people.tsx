"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { BACKEND, fmt } from "@/lib/constants";
import { useUser } from "@/lib/use-user";
import { ChevronLeftIcon, SearchIcon } from "@/components/kx/icons";
import { KxEmpty, KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";
import { fetchUgreenPeople, useSidebarPeople, type UgreenPerson } from "@/components/kx/use-people";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { UgreenPhotoGallery, ugreenPhotoGalleryKey, type UgreenPhotoPage } from "@/components/ugreen-categories";
import { BirthStory } from "@/components/birth-story";

type Birthday = { month: number; day: number; year?: number | null };
type PersonProfile = { display_name: string | null; birthday: Birthday | null; has_birth_story?: boolean };

const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", calendar: "gregory", timeZone: "UTC" });
const birthdayFormat = new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", calendar: "gregory", timeZone: "UTC" });
const fullBirthdayFormat = new Intl.DateTimeFormat(undefined, {
  month: "long", day: "numeric", year: "numeric", calendar: "gregory", timeZone: "UTC",
});

function birthdayDate(year: number, month: number, day: number) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date;
}

function PersonBirthday({ albumId, birthday, isAdmin }: { albumId: string; birthday: Birthday | null; isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [month, setMonth] = useState(0);
  const [day, setDay] = useState(0);
  const [yearText, setYearText] = useState("");
  const year = yearText ? Number(yearText) : null;
  const validYear = year === null || (/^\d{1,4}$/.test(yearText) && year >= 1);
  const daysInMonth = month ? birthdayDate(validYear ? year ?? 2000 : 2000, month + 1, 0).getUTCDate() : 31;
  const canSave = month > 0 && day > 0 && day <= daysInMonth && validYear;
  const update = useMutation({
    mutationFn: async (nextBirthday: Birthday | null): Promise<PersonProfile> => {
      const response = await fetch(`${BACKEND}/ugreen/people/${albumId}/birthday`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ birthday: nextBirthday }),
      });
      if (!response.ok) throw new Error("The birthday could not be saved. Try again.");
      return response.json();
    },
    onSuccess: (profile) => {
      queryClient.setQueryData(["ugreen-person-profile", albumId], profile);
      setEditing(false);
    },
  });

  if (editing && isAdmin) return (
    <form onSubmit={event => {
      event.preventDefault();
      if (canSave) update.mutate({ month, day, year });
    }}>
      <fieldset className="kx-people-birthday-editor" disabled={update.isPending}>
        <legend>Birthday</legend>
        <label>Month
          <select value={month} onChange={event => setMonth(Number(event.target.value))}>
            <option value={0}>Choose month</option>
            {Array.from({ length: 12 }, (_, index) =>
              <option key={index} value={index + 1}>{monthFormat.format(Date.UTC(2000, index, 1))}</option>)}
          </select>
        </label>
        <label>Day
          <select value={day <= daysInMonth ? day : 0} onChange={event => setDay(Number(event.target.value))}>
            <option value={0}>Choose day</option>
            {Array.from({ length: daysInMonth }, (_, index) =>
              <option key={index} value={index + 1}>{index + 1}</option>)}
          </select>
        </label>
        <label>Year (optional)
          <input className="kx-people-birth-year" type="text" inputMode="numeric" pattern="[0-9]{1,4}"
            maxLength={4} value={yearText} onChange={event => setYearText(event.target.value)} />
        </label>
        <button className="kx-button" type="submit" disabled={!canSave}>
          {update.isPending ? "Saving…" : "Save birthday"}
        </button>
        {birthday && <button className="kx-chip" type="button" onClick={() => update.mutate(null)}>Clear birthday</button>}
        <button className="kx-chip" type="button" onClick={() => setEditing(false)}>Cancel</button>
      </fieldset>
      {update.error && <p className="kx-cardmeta" role="alert">{update.error.message}</p>}
    </form>
  );

  return <div className="kx-people-birthday">
    {birthday && <span>Birthday: {(birthday.year ? fullBirthdayFormat : birthdayFormat)
      .format(birthdayDate(birthday.year ?? 2000, birthday.month, birthday.day))}</span>}
    {isAdmin && <button className="kx-chip" type="button" onClick={() => {
      update.reset();
      setMonth(birthday?.month ?? 0);
      setDay(birthday?.day ?? 0);
      setYearText(birthday?.year?.toString() ?? "");
      setEditing(true);
    }}>{birthday ? "Edit birthday" : "Add birthday"}</button>}
  </div>;
}

function PeopleAlbum({ album, onBack }: { album: UgreenPerson | { album_id: string; display_name: null; photo_count: null }; onBack: () => void }) {
  const { isAdmin } = useUser();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<"browse" | "correct" | "removed">("browse");
  const [count, setCount] = useState(album.photo_count);
  const [lastRemoved, setLastRemoved] = useState<string | null>(null);
  const endpoint = `/people/${album.album_id}/photos`;
  const removedEndpoint = `${endpoint}?removed=true`;
  const viewingRemoved = isAdmin && mode === "removed";
  const profile = useQuery({
    queryKey: ["ugreen-person-profile", album.album_id],
    queryFn: async ({ signal }): Promise<PersonProfile> => {
      const response = await fetch(`${BACKEND}/ugreen/people/${album.album_id}`, { signal });
      if (!response.ok) throw new Error("Person details could not be loaded.");
      return response.json();
    },
  });
  const displayName = profile.data ? profile.data.display_name : album.display_name;
  const canOpenStory = profile.data?.has_birth_story || (isAdmin && Boolean(displayName?.trim() && profile.data?.birthday?.year));
  const correction = useMutation({
    mutationFn: async ({ photoId, remove }: { photoId: string; remove: boolean }): Promise<{ changed: boolean }> => {
      const response = await fetch(`${BACKEND}/ugreen${endpoint}/${photoId}/mismatch`, {
        method: remove ? "PUT" : "DELETE",
      });
      if (!response.ok) throw new Error("The correction could not be saved.");
      return response.json();
    },
    onSuccess: async ({ changed }, { photoId, remove }) => {
      const from = ugreenPhotoGalleryKey(remove ? endpoint : removedEndpoint);
      const to = ugreenPhotoGalleryKey(remove ? removedEndpoint : endpoint);
      await queryClient.cancelQueries({ queryKey: from, exact: true });
      queryClient.setQueryData<InfiniteData<UgreenPhotoPage>>(from, data => data && ({
        ...data,
        pages: data.pages.map(page => ({ ...page, photos: page.photos.filter(photo => photo.photo_id !== photoId) })),
      }));
      if (changed) setCount(current => current === null ? null : Math.max(0, current + (remove ? -1 : 1)));
      setLastRemoved(remove ? photoId : null);
      void queryClient.invalidateQueries({ queryKey: to, exact: true });
      void queryClient.invalidateQueries({ queryKey: ["ugreen-people"] });
      void queryClient.invalidateQueries({ queryKey: ["avatar-library", album.album_id], exact: true });
      void queryClient.invalidateQueries({
        queryKey: ["ugreen-photo-gallery"],
        predicate: ({ queryKey }) => typeof queryKey[1] === "string" && queryKey[1].startsWith("/together?"),
      });
    },
  });

  return <>
    <header className="kx-people-album-header">
      <button className="kx-people-album-back" type="button" onClick={onBack}>
        <ChevronLeftIcon size={16} />
        Back to people
      </button>
      <div className="kx-people-album-heading">
        <div className="kx-pagehead-copy">
          <h1 className="kx-title">{displayName || (profile.isPending && album.photo_count === null ? "Person" : "Unnamed person")}</h1>
          {count !== null && <p className="kx-people-album-count">{fmt.format(count)} {count === 1 ? "photo" : "photos"}</p>}
        </div>
        {(isAdmin || canOpenStory || displayName?.trim()) && <div className="kx-people-album-actions" role="group" aria-label="Person actions">
          {displayName?.trim() && <Link className="kx-chip" href={`/albums/events?category=birthdays&person=${album.album_id}`}>
            Birthday events
          </Link>}
          {canOpenStory && <Link className="kx-chip" href={`/people?person=${album.album_id}&view=birth-story`}>
            {profile.data?.has_birth_story ? "Birth story" : "Start birth story"}
          </Link>}
          {isAdmin && <>
            <button className={`kx-chip${mode === "correct" ? " is-active" : ""}`} aria-pressed={mode === "correct"}
              onClick={() => setMode(mode === "correct" ? "browse" : "correct")}>Correct matches</button>
            <button className={`kx-chip${viewingRemoved ? " is-active" : ""}`} aria-pressed={viewingRemoved}
              onClick={() => setMode(viewingRemoved ? "browse" : "removed")}>Removed photos</button>
          </>}
        </div>}
      </div>
      {profile.data && displayName?.trim() && (isAdmin || profile.data.birthday) && (
        <PersonBirthday albumId={album.album_id} birthday={profile.data.birthday} isAdmin={isAdmin} />
      )}
      {profile.isError && <KxErrorBanner detail={profile.error.message} onRetry={() => void profile.refetch()} />}
    </header>
    {lastRemoved && !viewingRemoved && <div className="kx-chiprow" role="status">
      <span>Photo removed from this album.</span>
      <button className="kx-chip" disabled={correction.isPending}
        onClick={() => correction.mutate({ photoId: lastRemoved, remove: false })}>Undo</button>
    </div>}
    {correction.error && <KxErrorBanner detail={correction.error.message}
      onRetry={() => correction.variables && correction.mutate(correction.variables)} />}
    <UgreenPhotoGallery endpoint={viewingRemoved ? removedEndpoint : endpoint}
      photoAction={isAdmin && mode !== "browse" ? photo => (
        <button className="kx-chip kx-ugreen-correction-action" disabled={correction.isPending}
          aria-label={`${viewingRemoved ? "Restore" : "Mark wrong person"} – ${photo.photo_title || "photo"}`}
          onClick={() => correction.mutate({ photoId: photo.photo_id, remove: !viewingRemoved })}>
          {viewingRemoved ? "Restore" : "Wrong person"}
        </button>
      ) : undefined} />
  </>;
}

export function UgreenPeople() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPerson = searchParams.get("person");
  const showingBirthStory = searchParams.get("view") === "birth-story";
  const personId = requestedPerson && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestedPerson)
    ? requestedPerson : null;
  const shortcuts = useSidebarPeople(Boolean(personId) && !showingBirthStory);
  const linkedPerson = personId && (shortcuts.data?.albums.find(person => person.album_id === personId)
    ?? { album_id: personId, display_name: null, photo_count: null });
  const page = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [album, setAlbum] = useState<UgreenPerson | null>(null);
  const [nameState, setNameState] = useState<"named" | "unnamed">("named");
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 200);
    return () => clearTimeout(timer);
  }, [input]);

  const { data, isPending, isError, isFetching, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ["ugreen-people", nameState, query],
    enabled: !personId,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ name_state: nameState, offset: String(pageParam) });
      if (nameState === "named" && query) params.set("q", query);
      return fetchUgreenPeople(params, signal);
    },
    getNextPageParam: page => page.next_offset ?? undefined,
    staleTime: 60_000,
  });
  const people = data?.pages.flatMap(group => group.albums) ?? [];

  useEffect(() => {
    const target = end.current;
    if (!target || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void fetchNextPage({ cancelRefetch: false });
    }, { root: target.closest(".kx-content"), rootMargin: "0px 0px 500px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [album, fetchNextPage, hasNextPage, isError, isFetching]);

  const selectedAlbum = linkedPerson || album;
  if (personId && showingBirthStory) return <BirthStory key={personId} personId={personId} />;
  return <main className="kx-page kx-people-page" ref={page}>
    {personId && shortcuts.isPending ? <KxSkeletonCards count={8} minWidth={116} height={148} />
      : selectedAlbum ? <PeopleAlbum key={selectedAlbum.album_id} album={selectedAlbum} onBack={() => {
        setAlbum(null);
        if (personId) router.replace("/people");
      }} /> : <>
      <div className="kx-pagehead">
        <h1 className="kx-title">People</h1>
        <div className="kx-pagehead-pills">
          <label className="kx-people-search">
            <SearchIcon size={20} />
            <input aria-label="Find a person" placeholder="Find a person" maxLength={120} value={input}
              onChange={event => { setInput(event.target.value); setNameState("named"); }} />
          </label>
        </div>
      </div>
      <div className="kx-chiprow kx-people-tabs" role="group" aria-label="People by name">
        <button className={`kx-chip${nameState === "named" ? " is-active" : ""}`} aria-pressed={nameState === "named"}
          onClick={() => setNameState("named")}>Named</button>
        <button className={`kx-chip${nameState === "unnamed" ? " is-active" : ""}`} aria-pressed={nameState === "unnamed"}
          onClick={() => { setNameState("unnamed"); setInput(""); setQuery(""); }}>Unnamed</button>
      </div>
      {isPending && <KxSkeletonCards count={8} minWidth={116} height={148} />}
      {isError && <KxErrorBanner detail="People could not be loaded." onRetry={() => void (isFetchNextPageError ? fetchNextPage() : refetch())} />}
      {!isPending && !isError && people.length === 0 && <KxEmpty
        title={query ? "No matching people" : "No people to show"}
        body={query ? "Try another name." : "People appear here after UGREEN’s albums are synced."} />}
      <div className="kx-peoplegrid">
        {people.map(person => (
          <button key={person.album_id} className="kx-personcard" onClick={() => {
            setAlbum(person);
            page.current?.closest(".kx-content")?.scrollTo({ top: 0 });
          }}>
            {person.cover_photo_id ? <OptimizedPhoto photoId={person.cover_photo_id} video={person.cover_media_kind === "video"} />
              : <span className="kx-personcard-fallback" aria-hidden="true">?</span>}
            <span className="kx-personcard-name">{person.display_name || "Unnamed person"}</span>
            <span className="kx-personcard-count">{fmt.format(person.photo_count)} photos</span>
          </button>
        ))}
      </div>
      {hasNextPage && <div ref={end} aria-hidden="true" style={{ height: 1 }} />}
    </>}
  </main>;
}
