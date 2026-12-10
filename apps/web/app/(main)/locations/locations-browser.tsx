"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { dateParam, replaceFilterParams } from "@/lib/filter-url";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import type { LocationGroup, LocationsResponse } from "@/types";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { KxEmpty, KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { tileSpan } from "@/components/kx/photos";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { ChevronDownIcon, ChevronRightIcon, CloseIcon, PinIcon } from "@/components/kx/icons";
import { LocationMap, type MapProvider } from "./location-map";
import { EventLocations } from "./event-locations";

export function LocationsBrowser({ mapProvider }: { mapProvider: MapProvider | null }) {
  const filters = useSearchParams();
  const place = filters.get("place");
  const event = filters.get("event");
  const showPlaces = filters.get("view") !== "events" && !event;
  const from = dateParam(filters.get("date_from"));
  const to = dateParam(filters.get("date_to"));
  const updateDates = (dates: { date_from?: string | null; date_to?: string | null }) =>
    replaceFilterParams({ ...dates, view: showPlaces ? null : "events", event: null, place: null });

  return (
    <main className="kx-page kx-location-page">
      <h1 className="kx-title">Locations</h1>
      <div className="kx-location-toolbar">
        <div className="kx-location-tabs" role="group" aria-label="Locations view">
          <button className={`kx-chip${showPlaces ? " is-active" : ""}`} aria-pressed={showPlaces}
            onClick={() => replaceFilterParams({ view: null, event: null })}>Photos</button>
          <button className={`kx-chip${!showPlaces ? " is-active" : ""}`} aria-pressed={!showPlaces}
            onClick={() => replaceFilterParams({ view: "events", place: null })}>Events</button>
        </div>
        <details className="kx-location-dates">
          <summary className="kx-button">
            {from || to ? "Dates filtered" : "All dates"} <ChevronDownIcon size={16} />
          </summary>
          <div className="kx-location-date-fields" role="group" aria-label="Location dates">
            <label>From<input className="kx-input" type="date" value={from} max={to || undefined}
              onChange={e => updateDates({ date_from: e.target.value })} /></label>
            <label>To<input className="kx-input" type="date" value={to} min={from || undefined}
              onChange={e => updateDates({ date_to: e.target.value })} /></label>
            {(from || to) && <button className="kx-button"
              onClick={() => updateDates({ date_from: null, date_to: null })}>Clear dates</button>}
          </div>
        </details>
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
  function setDates(params: URLSearchParams) {
    if (from) params.set("date_from", from);
    if (to) params.set("date_to", to);
  }

  const index = useQuery({
    queryKey: ["kx-location-pin-index", from, to],
    queryFn: async ({ signal }): Promise<{ pins: LocationGroup[] }> => {
      const params = new URLSearchParams({ map_pins: "true" });
      setDates(params);
      const response = await fetch(`${BACKEND}/locations?${params}`, { signal });
      if (!response.ok) throw new Error("The map pins could not be loaded.");
      const data = await response.json();
      if (!Array.isArray(data.pins)) throw new Error("The full location map is unavailable.");
      return data;
    },
    enabled: mapProvider !== null,
    staleTime: 5 * 60 * 1000,
  });

  async function queryLocations(page: number, signal: AbortSignal, selection?: string): Promise<LocationsResponse> {
    const params = new URLSearchParams({ limit: selection ? "48" : "24", offset: String(page) });
    if (selection) params.set("place", selection);
    if (!selection || selection.startsWith("gps:") || selection.startsWith("country:")) params.set("gps_only", "true");
    setDates(params);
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
  const approxPlaces = data?.pages[0]?.approximate_locations ?? [];
  const selectedArea = useInfiniteQuery({
    queryKey: ["kx-location-photos", active, from, to],
    queryFn: ({ pageParam, signal }) => queryLocations(pageParam, signal, active ?? undefined),
    initialPageParam: 0,
    getNextPageParam: page => page.next_offset ?? undefined,
    enabled: active !== null && (active.startsWith("gps:") || active.startsWith("country:") || (Boolean(data) && !places.some(place => place.name === active))),
    staleTime: 5 * 60 * 1000,
  });

  const pinsById = useMemo(() => new Map(index.data?.pins.map(pin => [pin.id ?? pin.name, pin])), [index.data]);
  const current = active
    ? selectedArea.data?.pages[0]?.locations[0] ??
      [...approxPlaces, ...places].find(place => (place.id ?? place.name) === active) ??
      pinsById.get(active)
    : undefined;
  const currentPhotos = useMemo(() => {
    if (selectedArea.data) return selectedArea.data.pages.flatMap(page => page.locations.flatMap(place => place.photos));
    return current?.id ? [] : current?.photos ?? [];
  }, [current, selectedArea.data]);
  const mapped = index.data?.pins ?? [];
  const showMap = mapProvider !== null && mapped.length > 0;
  const showMapPane = showMap || Boolean(mapProvider && index.isPending);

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
  const gpsTitle = data?.pages[0]?.grouping === "gps" ? "GPS areas" : "Places";
  const preview = currentPhotos[0] ?? current?.photos[0];

  function placeRow(place: LocationGroup) {
    const key = place.id ?? place.name;
    const cover = place.photos[0];
    return (
      <button key={key} type="button" className={`kx-placerow${active === key ? " is-active" : ""}`}
        onClick={() => setActive(active === key ? null : key)} aria-pressed={active === key}>
        <span className="kx-place-cover" aria-hidden="true">
          {cover ? <OptimizedPhoto photoId={cover.photo_id} video={cover.media_kind === "video"} /> : <PinIcon size={18} />}
        </span>
        <span className="kx-placerow-body"><strong>{place.name}</strong></span>
        <span className="kx-place-count">{fmt.format(place.count)}</span>
        <ChevronRightIcon size={15} className="kx-place-chevron" />
      </button>
    );
  }

  return (
    <>
      {error && <KxErrorBanner detail={(error as Error).message} onRetry={() => void refetch()} />}
      {!error && isPending && !showMapPane && <KxSkeletonRows count={6} height={64} />}
      {!error && !isPending && places.length === 0 && approxPlaces.length === 0 && (
        <KxEmpty
          title={from || to ? "No locations match these dates." : "Nothing here yet."}
          body="Locations come from the GPS data saved with your photos and videos."
        />
      )}

      {index.error && <KxErrorBanner detail={index.error.message} onRetry={() => void index.refetch()} />}
      {(places.length > 0 || approxPlaces.length > 0 || showMapPane) && (
        <div className={showMapPane ? "kx-locations has-map" : "kx-locations"}>
          {showMapPane && (
            <section className="kx-mappane" aria-label="Map of photo locations">
              {showMap ? <LocationMap
                key={`${from}:${to}`}
                provider={mapProvider}
                locations={mapped}
                selectedLocation={active}
                onSelect={setActive}
                renderPopup={id => {
                  const pin = pinsById.get(id);
                  if (!pin) return null;
                  return (
                    <div className="kx-event-map-option">
                      <strong>{pin.name}</strong>
                      <span>{fmt.format(pin.count)} {pin.count === 1 ? "item" : "items"}
                        {pin.precision === "country" ? " · Approximate location" : ""}</span>
                      <a className="kx-location-action" href="#location-photos">View photos</a>
                    </div>
                  );
                }}
              /> : <p className="kx-map-status" role="status">Loading map pins…</p>}
            </section>
          )}

          <aside className="kx-location-rail" aria-label="Browse locations">
            {current && <section className="kx-location-selection" aria-label="Selected location">
              {preview && <button type="button" className="kx-location-selection-cover"
                aria-label={preview.photo_title || "Open photo"}
                onClick={() => openLightbox(preview.photo_id, lightboxPhotos.length ? lightboxPhotos : [preview])}>
                <OptimizedPhoto photoId={preview.photo_id} video={preview.media_kind === "video"} />
              </button>}
              <div className="kx-location-selection-body">
                <h2>{current.name}</h2>
                {current.precision === "country" && <p>Approximate location</p>}
                <a className="kx-location-action" href="#location-photos">View photos <ChevronRightIcon size={15} /></a>
              </div>
              <button type="button" className="kx-location-clear" aria-label="Clear location selection"
                onClick={() => setActive(null)}><CloseIcon size={16} /></button>
            </section>}
            <div className="kx-places-list">
              {approxPlaces.length > 0 && <section aria-label="Approximate locations">
                <h2 className="kx-location-list-heading">Approximate locations</h2>
                {approxPlaces.map(placeRow)}
              </section>}
              {places.length > 0 && <section aria-label={gpsTitle}>
                <details className="kx-gps-areas" open={approxPlaces.length === 0}>
                  <summary className="kx-location-list-heading">{gpsTitle}<ChevronDownIcon size={16} /></summary>
                  {places.map(placeRow)}
                  {hasNextPage && !isFetchingNextPage && <ScrollLoad onReach={() => void fetchNextPage()} />}
                </details>
              </section>}
              {isPending && <KxSkeletonRows count={4} height={52} />}
            </div>
          </aside>
        </div>
      )}

      {active && selectedArea.isFetching && !currentPhotos.length && <p role="status">Opening photos…</p>}
      {active && selectedArea.error && <KxErrorBanner detail={selectedArea.error.message} onRetry={() => void selectedArea.refetch()} />}
      {active && selectedArea.isSuccess && !current && <KxEmpty
        title="No photos match this location."
        body="Choose another area or clear the date filter."
      />}

      {current && (
        <section id="location-photos" className="kx-location-gallery" aria-label={`Photos in ${current.name}`}>
          <div className="kx-location-gallery-heading">
            <h2>{current.name}</h2>
            <span>
              {fmt.format(current.count)} {current.count === 1 ? "item" : "items"}
              {current.precision === "country" ? " · Approximate location" : ""}
            </span>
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
        </section>
      )}
    </>
  );
}
