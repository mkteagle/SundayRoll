"use client";

import { useEffect, useRef, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { BACKEND, fmt } from "@/lib/constants";
import { SearchIcon } from "@/components/kx/icons";
import { KxEmpty, KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { UgreenPhotoGallery } from "@/components/ugreen-categories";

interface Person {
  album_id: string;
  display_name: string | null;
  photo_count: number;
  cover_photo_id: string | null;
  cover_media_kind: "photo" | "video" | null;
}

interface PeoplePage {
  albums: Person[];
  next_offset: number | null;
}

export function UgreenPeople() {
  const router = useRouter();
  const page = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const [album, setAlbum] = useState<Person | null>(null);
  const [nameState, setNameState] = useState<"named" | "unnamed">("named");
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => setQuery(input.trim()), 200);
    return () => clearTimeout(timer);
  }, [input]);

  const { data, isPending, isError, isFetching, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ["ugreen-people", nameState, query],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }): Promise<PeoplePage> => {
      const params = new URLSearchParams({ name_state: nameState, offset: String(pageParam) });
      if (nameState === "named" && query) params.set("q", query);
      const response = await fetch(`${BACKEND}/ugreen/people?${params}`, { signal });
      if (!response.ok) throw new Error("People could not be loaded.");
      return response.json();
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

  return <main className="kx-page kx-people-page" ref={page}>
    <div className="kx-pagehead">
      <h1 className="kx-title">{album ? album.display_name || "Unnamed person" : "People"}</h1>
      {!album && <div className="kx-pagehead-pills">
        <label className="kx-people-search">
          <SearchIcon size={20} />
          <input aria-label="Find a person" placeholder="Find a person" maxLength={120} value={input}
            onChange={event => { setInput(event.target.value); setNameState("named"); }} />
        </label>
        <button className="kx-button" onClick={() => router.push("/people?source=kindred")}>Kindred groups</button>
      </div>}
    </div>
    {album ? <>
      <div className="kx-chiprow">
        <button className="kx-chip" onClick={() => setAlbum(null)}>Back to people</button>
        <span className="kx-cardmeta">{fmt.format(album.photo_count)} photos</span>
      </div>
      <UgreenPhotoGallery key={album.album_id} endpoint={`/people/${album.album_id}/photos`} />
    </> : <>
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
