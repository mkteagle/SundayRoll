"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";
import { photoImageUrl } from "@/lib/image-delivery";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BACKEND, fmt } from "@/lib/constants";
import type { SearchResult } from "@/types";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { useSearchResults } from "@/lib/use-search-results";
import { SearchIcon } from "./icons";
import { useKxSearch } from "./search-state";
import { SearchPopoverFrame, SearchSuggestions } from "./search-popover-frame";
import { ClearSearchButton } from "./clear-search-button";
import { useKxUi } from "./ui-state";

const SUGGESTIONS = [
  "marshmallows by the fire",
  "birthday party",
  "the van at night",
  "mountains",
];

const RECENT_KEY = "kindred-recent-searches";
const RECENT_LIMIT = 4;

export function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function rememberSearch(query: string) {
  const trimmed = query.trim();
  if (trimmed.length < 2) return;
  try {
    const next = [trimmed, ...readRecent().filter((item) => item !== trimmed)].slice(0, RECENT_LIMIT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

/** Videos have no Flickr thumbnail; their poster frame comes off the NAS. */
function thumbFor(result: SearchResult & { media_kind?: string }): string {
  return result.media_kind === "video"
    ? `${BACKEND}/photos/${result.photo_id}/local?variant=thumb`
    : photoImageUrl(result.photo_id, 320);
}

export function KxSearchPopover({ library = false }: { library?: boolean }) {
  const router = useRouter();
  const { searchOpen: open, setSearchOpen } = useKxUi();
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const { openLightbox } = useLightbox();
  const { query, debouncedQuery: debounced, setQuery, commitQuery } = useKxSearch();
  const [recent, setRecent] = useState<string[]>([]);

  useLayoutEffect(() => {
    if (open && bodyRef.current) bodyRef.current.scrollTop = scrollTop.current;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setRecent(readRecent());
  }, [open]);

  const trimmed = query.trim();
  const live = trimmed.length >= 2;
  const settling = trimmed !== debounced;
  const params = new URLSearchParams({ q: debounced }).toString();
  const { results, loading, error, retry } = useSearchResults(params, 12, open && live && !settling, false);

  /** One pill per matched person, with how many of the results are theirs. */
  const people = useMemo(() => {
    const byName = new Map<string, { name: string; count: number; clusterId?: string; albumId?: string | null; category: string }>();
    for (const result of results) {
      if (result.match_type !== "person" || !result.match_name) continue;
      const existing = byName.get(result.match_name);
      if (existing) existing.count += 1;
      else
        byName.set(result.match_name, {
          name: result.match_name,
          count: 1,
          clusterId: result.match_cluster_id,
          albumId: result.match_person_album_id,
          category: result.match_category || "people",
        });
    }
    return Array.from(byName.values());
  }, [results]);

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      results.map((result) => ({
        photo_id: result.photo_id,
        thumb_url: thumbFor(result),
        photo_title: result.photo_title,
        flickr_url: result.flickr_url,
        media_kind: result.media_kind,
        date_taken: result.date_taken,
        duration_seconds: result.duration_seconds,
      })),
    [results],
  );

  const resetScroll = () => {
    scrollTop.current = 0;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  };

  const selectSuggestion = (suggestion: string) => {
    resetScroll();
    commitQuery(suggestion);
    inputRef.current?.focus({ preventScroll: true });
  };

  const close = () => setSearchOpen(false);
  const goToResults = () => {
    commitQuery(query);
    rememberSearch(trimmed);
    close();
    router.push(`/search?${new URLSearchParams({ q: trimmed })}`);
  };

  return (
    <SearchPopoverFrame
      open={open}
      onOpenChange={setSearchOpen}
      className={library ? "kx-search-anchor-library" : "kx-search-anchor-topbar"}
      triggerClassName={`${library ? "kx-library-search" : "kx-searchtrigger"}${trimmed ? " has-query" : ""}`}
      triggerLabel={library ? "Search your library" : "Search photos"}
      opensOverTrigger
      trigger={<>
        <SearchIcon size={library ? 20 : 17} />
        <span>{trimmed || (library ? "Search your library" : "Search people, places, moments…")}</span>
        <kbd className="kx-kbd" aria-hidden="true">⌘K</kbd>
      </>}
    >
      <div className="kx-search-popover-head">
        <SearchIcon size={20} />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => {
            resetScroll();
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && live) goToResults();
          }}
          placeholder="Search people, places, or things…"
          aria-label="Search your library"
        />
        {query && <ClearSearchButton onClear={() => selectSuggestion("")} />}
      </div>

      <div className="kx-search-popover-body" ref={bodyRef} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}>
        {!live && <SearchSuggestions
          suggestions={SUGGESTIONS.filter((suggestion) => !recent.includes(suggestion))}
          recent={recent}
          onSelect={selectSuggestion}
        />}

        {live && (settling || loading) && <p className="kx-status" role="status">Searching…</p>}

        {live && !settling && error && (
          <p className="kx-status" role="alert">Search is unavailable. <button className="kx-chip" onClick={() => void retry()}>Retry</button></p>
        )}

        {live && !settling && !loading && !error && results.length === 0 && (
          <p className="kx-status" role="status">Nothing found for &ldquo;{debounced}&rdquo;.</p>
        )}

        {live && !settling && results.length > 0 && (
          <>
            {people.length > 0 && (
              <div className="kx-suggestgroup-row">
                {people.map((person) => (
                  <Link
                    key={person.name}
                    href={person.albumId ? `/people?person=${person.albumId}`
                      : person.clusterId ? `/${person.category}/${person.clusterId}` : "/people"}
                    prefetch={false}
                    className="kx-personpill"
                    onClick={close}
                  >
                    <span className="kx-avatar sm">{person.name.charAt(0).toUpperCase()}</span>
                    {person.name}
                    <span className="kx-mono">{fmt.format(person.count)}</span>
                  </Link>
                ))}
              </div>
            )}

            <div className="kx-thumbgrid">
              {results.map((result) => (
                <button
                  key={result.photo_id}
                  onClick={() => {
                    rememberSearch(debounced);
                    close();
                    openLightbox(result.photo_id, lightboxPhotos);
                  }}
                  aria-label={result.photo_title || "Open photo"}
                >
                  <OptimizedPhoto photoId={result.photo_id} video={result.media_kind === "video"} />
                </button>
              ))}
            </div>

            <button className="kx-seeall" onClick={goToResults}>
              See all results &rarr;
            </button>
          </>
        )}
      </div>
    </SearchPopoverFrame>
  );
}
