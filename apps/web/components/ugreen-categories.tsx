"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { KxEmpty, KxErrorBanner, KxSkeletonCards, KxSkeletonGrid } from "@/components/kx/states";
import { thumbUrl } from "@/components/kx/photos";
import { BACKEND, fmt } from "@/lib/constants";

interface Category {
  source_label: string;
  name: string;
  photo_count: number;
  cover_photo_id: string;
}

interface CategoryPhoto {
  photo_id: string;
  photo_title: string;
  media_kind: "photo" | "video";
  duration_seconds: number | null;
  flickr_url: string | null;
}

export interface UgreenPhotoPage {
  photos: CategoryPhoto[];
  next_cursor: string | null;
  count?: number;
}

async function loadCategories<T>(path: string, signal: AbortSignal, error: string): Promise<T> {
  const response = await fetch(`${BACKEND}/ugreen/categories${path}`, { signal });
  if (!response.ok) throw new Error(error);
  return response.json();
}

const CATEGORY_TITLES = {
  animals: "Animals",
  objects: "Objects",
  scenes: "Landmarks",
};

export function UgreenCategories({ group }: { group: keyof typeof CATEGORY_TITLES }) {
  const title = CATEGORY_TITLES[group];
  const section = useRef<HTMLElement>(null);
  const [active, setActive] = useState<Category | null>(null);
  const [alphabetical, setAlphabetical] = useState(false);
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["ugreen-categories", group],
    queryFn: ({ signal }) => loadCategories<{ categories: Category[] }>(`?group=${group}`, signal, "Categories could not be loaded."),
    staleTime: 60_000,
  });
  const sorted = useMemo(() => {
    const categories = data?.categories ?? [];
    return alphabetical ? [...categories].sort((a, b) => a.name.localeCompare(b.name)) : categories;
  }, [alphabetical, data]);

  return <main className="kx-page" ref={section}>
    <h1 className="kx-title">{active?.name ?? title}</h1>
    {active ? (
      <>
        <div className="kx-chiprow">
          <button className="kx-chip" onClick={() => setActive(null)}>Back to {title.toLowerCase()}</button>
          <span className="kx-cardmeta">{fmt.format(active.photo_count)} {active.photo_count === 1 ? "photo" : "photos"}</span>
        </div>
        <UgreenPhotoGallery endpoint={`/categories/photos?${new URLSearchParams({ label: active.source_label })}`} />
      </>
    ) : (
      <>
        {sorted.length > 0 && <div className="kx-chiprow" role="group" aria-label="Sort categories">
          <button className={`kx-chip${alphabetical ? "" : " is-active"}`} aria-pressed={!alphabetical} onClick={() => setAlphabetical(false)}>Most photos</button>
          <button className={`kx-chip${alphabetical ? " is-active" : ""}`} aria-pressed={alphabetical} onClick={() => setAlphabetical(true)}>A–Z</button>
        </div>}
        {isError && <KxErrorBanner detail="Categories could not be loaded." onRetry={() => void refetch()} />}
        {isPending && <KxSkeletonCards count={8} minWidth={180} height={170} />}
        {!isPending && !isError && sorted.length === 0 && <KxEmpty title="No categories yet" body="Categories appear here after UGREEN labels are synced." />}
        <div className="kx-objectgrid">
          {sorted.map(category => (
            <button key={category.source_label} className="kx-card-lift kx-objectcard" onClick={() => {
              setActive(category);
              section.current?.closest(".kx-content")?.scrollTo({ top: 0 });
            }}>
              <OptimizedPhoto photoId={category.cover_photo_id} />
              <span className="kx-objectcard-body">
                <strong>{category.name}</strong>
                <span className="kx-cardmeta">{fmt.format(category.photo_count)}</span>
              </span>
            </button>
          ))}
        </div>
      </>
    )}
  </main>;
}

export function ugreenPhotoGalleryKey(endpoint: string) {
  return ["ugreen-photo-gallery", endpoint] as const;
}

export function UgreenPhotoGallery({ endpoint, photoAction }: {
  endpoint: string;
  photoAction?: (photo: LightboxPhoto) => ReactNode;
}) {
  const { openLightbox } = useLightbox();
  const resultsEnd = useRef<HTMLDivElement>(null);
  const { data, isPending, isFetching, isError, isFetchNextPageError, hasNextPage, fetchNextPage, refetch } = useInfiniteQuery({
    queryKey: ugreenPhotoGalleryKey(endpoint),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const suffix = pageParam ? `${endpoint.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(pageParam)}` : "";
      const response = await fetch(`${BACKEND}/ugreen${endpoint}${suffix}`, { signal });
      if (!response.ok) throw new Error("Photos could not be loaded.");
      return response.json() as Promise<UgreenPhotoPage>;
    },
    getNextPageParam: page => page.next_cursor ?? undefined,
    staleTime: 60_000,
  });
  const photos = useMemo<LightboxPhoto[]>(() => data?.pages.flatMap(page => page.photos.map(photo => ({
    ...photo,
    flickr_url: photo.flickr_url ?? undefined,
    thumb_url: thumbUrl(photo),
  }))) ?? [], [data]);

  useEffect(() => {
    const target = resultsEnd.current;
    if (!target || !hasNextPage || isFetching || isError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void fetchNextPage({ cancelRefetch: false });
    }, { root: target.closest(".kx-content"), rootMargin: "0px 0px 500px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isError, isFetching]);

  const count = data?.pages[0]?.count;
  return <>
    {count !== undefined && <p className="kx-cardmeta" role="status">
      {fmt.format(count)} {count === 1 ? "photo" : "photos"}
    </p>}
    {isPending && <KxSkeletonGrid count={12} tile={150} />}
    <div className="kx-daygrid" style={{ ["--tile" as string]: "150px" }}>
      {photos.map(photo => {
        const tile = <button key={photo.photo_id} className="kx-tile" aria-label={photo.photo_title || "Open photo"}
          onClick={() => openLightbox(photo.photo_id, photos)}>
          <OptimizedPhoto photoId={photo.photo_id} video={photo.media_kind === "video"} />
        </button>;
        return photoAction ? <div key={photo.photo_id} className="kx-ugreen-correction-tile">
          {tile}
          {photoAction(photo)}
        </div> : tile;
      })}
    </div>
    {isError && <KxErrorBanner detail="Photos could not be loaded." onRetry={() => void (isFetchNextPageError ? fetchNextPage() : refetch())} />}
    {!isPending && !isError && photos.length === 0 && <p className="kx-cardmeta">No photos to show.</p>}
    {hasNextPage && <div ref={resultsEnd} aria-hidden="true" style={{ height: 1 }} />}
  </>;
}
