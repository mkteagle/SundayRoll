"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { dateParam, replaceFilterParams } from "@/lib/filter-url";
import { useInfiniteQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import type { LocationGroup, LocationsResponse } from "@/types";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { KxEmpty, KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { tileSpan } from "@/components/kx/photos";
import { ScrollLoad } from "@/components/kx/scroll-load";
import type { MapProvider } from "./map";
import { EventLocations } from "./event-locations";

// Leaflet touches window on import, so it stays out of the server render.
const LocationMap = dynamic(() => import("./map"), { ssr: false });

export function LocationsBrowser({ mapProvider }: { mapProvider: MapProvider | null }) {
  const filters = useSearchParams();
  const place = filters.get("place");
  const event = filters.get("event");
  const showPlaces = filters.get("view") === "places" || Boolean(place);
  const from = dateParam(filters.get("date_from"));
  const to = dateParam(filters.get("date_to"));

  return (
    <main className="kx-page">
      <h1 className="kx-title">Locations</h1>
      <div className="kx-chiprow" role="group" aria-label="Locations view">
        <button className={`kx-chip${!showPlaces ? " is-active" : ""}`} aria-pressed={!showPlaces}
          onClick={() => replaceFilterParams({ view: null, place: null })}>Events</button>
        <button className={`kx-chip${showPlaces ? " is-active" : ""}`} aria-pressed={showPlaces}
          onClick={() => replaceFilterParams({ view: "places", event: null })}>Photo locations</button>
      </div>
      <div className="kx-date-filter" role="group" aria-label="Location dates">
        <label>From<input className="kx-input" type="date" value={from} max={to || undefined}
          onChange={e => replaceFilterParams({ date_from: e.target.value, event: null })} /></label>
        <label>To<input className="kx-input" type="date" value={to} min={from || undefined}
          onChange={e => replaceFilterParams({ date_to: e.target.value, event: null })} /></label>
        {(from || to) && <button className="kx-button"
          onClick={() => replaceFilterParams({ date_from: null, date_to: null })}>Show all dates</button>}
      </div>
      {showPlaces
        ? <PhotoLocations mapProvider={mapProvider} active={place} from={from} to={to} />
        : <EventLocations key={`${from}:${to}`} mapProvider={mapProvider} active={event} from={from} to={to} />}
    </main>
  );
}

function PhotoLocations({ mapProvider, active, from, to }: {
  mapProvider: MapProvider | null;
  active: string | null;
  from: string;
  to: string;
}) {
  const { openLightbox } = useLightbox();
  const setActive = (place: string | null) => replaceFilterParams({ place });
  const [hovered, setHovered] = useState<string | null>(null);

  async function queryLocations(page: number, signal: AbortSignal, selection?: string): Promise<LocationsResponse> {
    const params = new URLSearchParams({ limit: selection ? "48" : "24", offset: String(page) });
    if (selection) params.set("place", selection);
    if (from) params.set("date_from", from);
    if (to) params.set("date_to", to);
    const response = await fetch(`${BACKEND}/locations?${params}`, { signal });
    if (!response.ok) throw new Error("Your places could not be loaded.");
    return response.json();
  }

  const { data, error, isPending, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } =
    useInfiniteQuery({
      queryKey: ["kx-locations", from, to],
      queryFn: ({ pageParam, signal }) => queryLocations(pageParam, signal),
      initialPageParam: 0,
      getNextPageParam: page => page.next_offset ?? undefined,
      staleTime: 5 * 60 * 1000,
    });

  const places = useMemo<LocationGroup[]>(() => data?.pages.flatMap(page => page.locations) ?? [], [data]);
  const selectedArea = useInfiniteQuery({
    queryKey: ["kx-location-photos", active, from, to],
    queryFn: ({ pageParam, signal }) => queryLocations(pageParam, signal, active ?? undefined),
    initialPageParam: 0,
    getNextPageParam: page => page.next_offset ?? undefined,
    enabled: active !== null && (active.startsWith("gps:") || (Boolean(data) && !places.some(place => place.name === active))),
    staleTime: 5 * 60 * 1000,
  });

  const current = active
    ? selectedArea.data?.pages[0]?.locations[0] ?? places.find(place => (place.id ?? place.name) === active)
    : undefined;
  const currentPhotos = useMemo(() => {
    if (selectedArea.data) return selectedArea.data.pages.flatMap(page => page.locations.flatMap(place => place.photos));
    return current?.id ? [] : current?.photos ?? [];
  }, [current, selectedArea.data]);
  const mapped = useMemo(() => {
    if (!mapProvider) return [];
    const visible = places.filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lng));
    if (current && Number.isFinite(current.lat) && Number.isFinite(current.lng) &&
        !visible.some(place => (place.id ?? place.name) === active)) return [...visible, current];
    return visible;
  }, [active, mapProvider, current, places]);
  const showMap = mapProvider !== null && mapped.length > 0;

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      currentPhotos.map((photo) => ({
        photo_id: photo.photo_id,
        thumb_url: photo.thumb_url,
        flickr_url: photo.flickr_url,
        photo_title: photo.photo_title,
        media_kind: photo.media_kind,
        duration_seconds: photo.duration_seconds,
        date_taken: photo.date_taken,
      })),
    [currentPhotos],
  );

  return (
    <>
      {error && <KxErrorBanner detail={(error as Error).message} onRetry={() => void refetch()} />}
      {!error && isPending && <KxSkeletonRows count={6} height={64} />}
      {!error && !isPending && places.length === 0 && (
        <KxEmpty
          title={from || to ? "No locations match these dates." : "Nothing here yet."}
          body="Locations come from the GPS data saved with your photos and videos."
        />
      )}

      {places.length > 0 && (
        <div className={showMap ? "kx-locations has-map" : "kx-locations"}>
          {showMap && (
            <section className="kx-mappane" aria-label="Map of photo locations">
              <LocationMap
                key={`${from}:${to}`}
                provider={mapProvider}
                locations={mapped}
                selectedLocation={hovered ?? active}
                onSelect={setActive}
              />
            </section>
          )}

          <div className="kx-card kx-places-list">
            <div className="kx-cardhead">
              <h2>{data?.pages[0]?.grouping === "gps" ? "GPS areas" : "Places"}</h2>
            </div>
            {places.map(place => {
              const key = place.id ?? place.name;
              const cover = place.photos[0];
              return (
                <button
                  key={key}
                  className={`kx-placerow${active === key ? " is-active" : ""}`}
                  onMouseEnter={() => setHovered(key)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(key)}
                  onBlur={() => setHovered(null)}
                  onClick={() => setActive(active === key ? null : key)}
                  aria-pressed={active === key}
                >
                  {cover && <OptimizedPhoto photoId={cover.photo_id} />}
                  <span className="kx-placerow-body"><strong>{place.name}</strong></span>
                  <span className="kx-cardmeta tail">{fmt.format(place.count)}</span>
                </button>
              );
            })}
            {hasNextPage && !isFetchingNextPage && <ScrollLoad onReach={() => void fetchNextPage()} />}
          </div>
        </div>
      )}

      {active && selectedArea.isFetching && !currentPhotos.length && <p role="status">Opening photos…</p>}
      {active && selectedArea.error && <KxErrorBanner detail={selectedArea.error.message} onRetry={() => void selectedArea.refetch()} />}
      {active && selectedArea.isSuccess && !current && <KxEmpty
        title="No photos match this location."
        body="Choose another area or clear the date filter."
      />}

      {current && (
        <>
          <div className="kx-chiprow" style={{ marginTop: 30 }}>
            <span className="kx-field-label" style={{ width: "auto", alignSelf: "center" }}>
              {current.name}
            </span>
            <span className="kx-cardmeta" style={{ alignSelf: "center" }}>
              {fmt.format(current.count)} {current.count === 1 ? "item" : "items"}
            </span>
            <button className="kx-chip" style={{ marginLeft: "auto" }} onClick={() => setActive(null)}>
              Clear
            </button>
          </div>
          <div className="kx-daygrid">
            {currentPhotos.map((photo, index) => (
              <button
                key={photo.photo_id}
                className={`kx-tile ${tileSpan(index)}`.trim()}
                aria-label={photo.photo_title || "Open photo"}
                onClick={() => openLightbox(photo.photo_id, lightboxPhotos)}
              >
                <OptimizedPhoto photoId={photo.photo_id} video={photo.media_kind === "video"} />
              </button>
            ))}
          </div>
          {selectedArea.hasNextPage && !selectedArea.isFetchingNextPage &&
            <ScrollLoad onReach={() => void selectedArea.fetchNextPage()} />}
        </>
      )}
    </>
  );
}
