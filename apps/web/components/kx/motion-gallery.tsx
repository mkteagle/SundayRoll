"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useInfiniteQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { PlayIcon } from "@/components/kx/icons";
import { useLibraryCounts } from "@/components/kx/use-library";
import { KxPeoplePicker } from "@/components/kx/people-picker";
import { useNamedPeople } from "@/components/kx/use-people";
import { formatDuration, thumbUrl, type LibraryPhoto } from "@/components/kx/photos";
import { KxEmpty, KxEmptyResults, KxErrorBanner, KxSkeletonCards } from "@/components/kx/states";

type Page = { photos: LibraryPhoto[]; next_cursor: string | null };

type Span = "all" | "year" | "long";

const SPANS: { id: Span; label: string }[] = [
  { id: "all", label: "All" },
  { id: "year", label: "This year" },
  { id: "long", label: "Over a minute" },
];

/** Videos over a minute, in seconds. */
const LONG_VIDEO = 60;

const DATE_BADGE = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short" });

function badgeDate(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T"));
  return Number.isNaN(date.getTime()) ? "" : DATE_BADGE.format(date).toUpperCase();
}

/** The first card runs 2×2 and every seventh runs wide, as in the design. */
function cardSpan(index: number): "" | "wide" | "big" {
  if (index === 0) return "big";
  if (index % 7 === 6) return "wide";
  return "";
}

export function MotionGallery({ live = false }: { live?: boolean }) {
  const media = live ? "live_photo" : "video";
  const title = live ? "Live Photos" : "Videos";
  const [span, setSpan] = useState<Span>("all");
  const [people, setPeople] = useState<Set<string>>(() => new Set());
  const sentinel = useRef<HTMLDivElement>(null);
  const { openLightbox } = useLightbox();
  const { data: counts } = useLibraryCounts();
  const { data: namedPeople } = useNamedPeople();

  const facets = useMemo(() => {
    const params = new URLSearchParams({ media, sort: "newest", limit: "48" });
    if (span === "year") params.set("date_from", `${new Date().getFullYear()}-01-01`);
    if (span === "long") params.set("min_duration", String(LONG_VIDEO));
    for (const id of [...people].sort()) params.append("person_cluster_id", id);
    return params;
  }, [media, people, span]);

  const catalog = useInfiniteQuery<Page>({
    queryKey: ["videos-grid", facets.toString()],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const cursor = pageParam ? `&cursor=${encodeURIComponent(pageParam as string)}` : "";
      const response = await fetch(`${BACKEND}/library/photos?${facets}${cursor}`, { signal });
      if (!response.ok) throw new Error(`${title} could not be loaded.`);
      return response.json();
    },
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });

  const videos = useMemo(
    () =>
      Array.from(
        new Map((catalog.data?.pages.flatMap((p) => p.photos) ?? []).map((v) => [v.photo_id, v])).values(),
      ),
    [catalog.data],
  );

  const loading = catalog.isPending;
  const failure = catalog.error;

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      videos.map((video) => ({
        photo_id: video.photo_id,
        thumb_url: thumbUrl({ photo_id: video.photo_id, media_kind: "video" }),
        photo_title: video.photo_title,
        date_taken: video.date_taken,
        media_kind: "video" as const,
        duration_seconds: video.duration_seconds,
        flickr_url: video.flickr_url,
      })),
    [videos],
  );

  // Destructured because the query object is a new reference every render,
  // and depending on it would rebuild the observer each time.
  const { hasNextPage, isFetchingNextPage, fetchNextPage, error: catalogError } = catalog;

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !hasNextPage || isFetchingNextPage || catalogError) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) void fetchNextPage();
      },
      { rootMargin: "600px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, catalogError, videos.length, facets]);

  const clearFilters = () => {
    setSpan("all");
    setPeople(new Set());
  };

  const total = (live ? counts?.live_photos : counts?.videos) ?? 0;

  return (
    <main className="kx-page">
      <h1 className="kx-title">{title}</h1>
      <p className="kx-lede">
        {total > 0 ? `${fmt.format(total)} ${live ? "Live Photos" : "videos"}, newest first.` : "Newest first."}
        {live && " Play the motion captured with each photo."}
      </p>
      <Link className="kx-category-back" href={live ? "/videos" : "/live-photos"}>
        {live ? "← Videos" : "Browse Live Photos →"}
      </Link>

      <div className="kx-chiprow" role="group" aria-label={`Filter ${title}`}>
        {SPANS.filter((option) => !live || option.id !== "long").map((option) => (
          <button
            key={option.id}
            className={`kx-chip ${span === option.id ? "is-active" : ""}`}
            aria-pressed={span === option.id}
            onClick={() => setSpan(option.id)}
          >
            {option.label}
          </button>
        ))}

        <KxPeoplePicker people={namedPeople ?? []} selected={people} onChange={setPeople} />

      </div>

      {loading && <KxSkeletonCards count={8} minWidth={260} height={190} />}

      {!loading && !failure && videos.length === 0 &&
        (span === "all" && people.size === 0 ? (
          <KxEmpty
            title="Nothing here yet."
            body={live ? "Live Photos with identified motion will appear here." : "Standalone videos will appear here."}
          />
        ) : (
          <KxEmptyResults onClear={clearFilters} />
        ))}

      {videos.length > 0 && (
        <div className="kx-videogrid">
          {videos.map((video, index) => {
            const duration = formatDuration(video.duration_seconds);
            return (
              <button
                key={video.photo_id}
                className={`kx-videocard ${cardSpan(index)}`.trim()}
                onClick={() => openLightbox(video.photo_id, lightboxPhotos)}
                aria-label={`Play ${video.photo_title || (live ? "Live Photo" : "video")}${duration ? `, ${duration}` : ""}`}
              >
                <img
                  src={thumbUrl({ photo_id: video.photo_id, media_kind: "video" })}
                  alt=""
                  loading="lazy"
                />
                <span className="kx-videocard-scrim" />
                <span className="kx-videocard-play">
                  <PlayIcon />
                </span>
                <span className="kx-videocard-date">{badgeDate(video.date_taken)}</span>
                <span className="kx-videocard-foot">
                  <span className="kx-videocard-title">{video.photo_title || "Untitled"}</span>
                  {duration && <span className="kx-videocard-duration">{duration}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {failure && (
        <KxErrorBanner
          detail={failure.message}
          onRetry={() => void (catalog.isFetchNextPageError ? catalog.fetchNextPage() : catalog.refetch())}
        />
      )}

      {catalog.isFetchingNextPage && <KxSkeletonCards count={4} minWidth={260} height={190} />}
      {!catalog.hasNextPage && videos.length > 0 && !failure && (
        <p className="kx-status">That&rsquo;s everything.</p>
      )}
      <div ref={sentinel} aria-hidden="true" style={{ height: 1 }} />
    </main>
  );
}
