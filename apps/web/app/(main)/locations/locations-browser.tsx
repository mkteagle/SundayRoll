"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";

import { useMemo } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { dateParam, replaceFilterParams } from "@/lib/filter-url";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import type { LocationGroup, LocationsResponse } from "@/types";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { KxEmpty, KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { tileSpan } from "@/components/kx/photos";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { LocationMap, type MapProvider } from "./location-map";
import { EventLocations } from "./event-locations";

export function LocationsBrowser({ mapProvider }: { mapProvider: MapProvider | null }) {
  const filters = useSearchParams();
  const place = filters.get("place");
  const event = filters.get("event");
  const showPlaces = filters.get("view") !== "events" && !event;
  const from = dateParam(filters.get("date_from"));
  const to = dateParam(filters.get("date_to"));

  return (
    <main className="kx-page">
      <h1 className="kx-title">Locations</h1>
      <div className="kx-chiprow" role="group" aria-label="Locations view">
        <button className={`kx-chip${showPlaces ? " is-active" : ""}`} aria-pressed={showPlaces}
          onClick={() => replaceFilterParams({ view: null, event: null })}>All photo locations</button>
        <button className={`kx-chip${!showPlaces ? " is-active" : ""}`} aria-pressed={!showPlaces}
          onClick={() => replaceFilterParams({ view: "events", place: null })}>Events</button>
      </div>
      <div className="kx-date-filter" role="group" aria-label="Location dates">
        <label>From<input className="kx-input" type="date" value={from} max={to || undefined}
          onChange={e => replaceFilterParams({ date_from: e.target.value, event: null, place: null })} /></label>
        <label>To<input className="kx-input" type="date" value={to} min={from || undefined}
          onChange={e => replaceFilterParams({ date_to: e.target.value, event: null, place: null })} /></label>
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

  const current = active
    ? selectedArea.data?.pages[0]?.locations[0] ?? [...approxPlaces, ...places].find(place => (place.id ?? place.name) === active)
    : undefined;
  const currentPhotos = useMemo(() => {
    if (selectedArea.data) return selectedArea.data.pages.flatMap(page => page.locations.flatMap(place => place.photos));
    return current?.id ? [] : current?.photos ?? [];
  }, [current, selectedArea.data]);
  const mapped = index.data?.pins ?? [];
  const locationCounts = useMemo(() => {
    let gpsCount = 0;
    let gpsAreas = 0;
    let approximateCount = 0;
    const pins = new Map<string, LocationGroup>();
    for (const pin of index.data?.pins ?? []) {
      pins.set(pin.id ?? pin.name, pin);
      if (pin.precision === "country") approximateCount += pin.count;
      else {
        gpsCount += pin.count;
        gpsAreas += 1;
      }
    }
    return { gpsCount, gpsAreas, approximateCount, pins };
  }, [index.data]);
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
      {!error && !isPending && places.length === 0 && approxPlaces.length === 0 && (
        <KxEmpty
          title={from || to ? "No locations match these dates." : "Nothing here yet."}
          body="Locations come from the GPS data saved with your photos and videos."
        />
      )}

      {index.error && <KxErrorBanner detail={index.error.message} onRetry={() => void index.refetch()} />}
      {showMap && <p className="kx-lede">
        {fmt.format(locationCounts.gpsCount)} geotagged items in {fmt.format(locationCounts.gpsAreas)} GPS areas
        {locationCounts.approximateCount > 0 && ` · ${fmt.format(locationCounts.approximateCount)} items with approximate country tags`}
      </p>}
      {mapProvider && index.isPending && places.length > 0 && <p role="status">Loading map pins…</p>}
      {(places.length > 0 || approxPlaces.length > 0 || showMap) && (
        <div className={showMap ? "kx-locations has-map" : "kx-locations"}>
          {showMap && (
            <section className="kx-mappane" aria-label="Map of photo locations">
              <LocationMap
                key={`${from}:${to}`}
                provider={mapProvider}
                locations={mapped}
                selectedLocation={active}
                onSelect={setActive}
                renderPopup={id => {
                  const pin = locationCounts.pins.get(id);
                  if (!pin) return null;
                  const preview = current?.id === id ? currentPhotos[0] : undefined;
                  return (
                    <div className="kx-event-map-option">
                      <button type="button" onClick={() => setActive(id)}>
                        <strong>{fmt.format(pin.count)} {pin.count === 1 ? "item" : "items"}</strong>
                        <span>{pin.name}{pin.precision === "country" ? " · Approximate location" : ""}</span>
                      </button>
                      {preview && <button className="kx-event-location-photo" type="button"
                        aria-label={preview.photo_title || "Open photo"}
                        onClick={() => openLightbox(preview.photo_id, lightboxPhotos)}>
                        <OptimizedPhoto photoId={preview.photo_id} video={preview.media_kind === "video"} />
                      </button>}
                      {preview && <Link href="#location-photos" scroll>Browse photos</Link>}
                    </div>
                  );
                }}
              />
            </section>
          )}

          <div className="kx-card kx-places-list">
            {[
              { title: "Approximate locations", rows: approxPlaces },
              { title: data?.pages[0]?.grouping === "gps" ? "GPS areas" : "Places", rows: places },
            ].filter(group => group.rows.length > 0).map(group => (
              <section key={group.title} aria-label={group.title}>
                <div className="kx-cardhead"><h2>{group.title}</h2></div>
                {group.rows.map(place => {
                  const key = place.id ?? place.name;
                  const cover = place.photos[0];
                  return (
                    <button
                      key={key}
                      className={`kx-placerow${active === key ? " is-active" : ""}`}
                      onClick={() => setActive(active === key ? null : key)}
                      aria-pressed={active === key}
                    >
                      {cover && <OptimizedPhoto photoId={cover.photo_id} />}
                      <span className="kx-placerow-body"><strong>{place.name}</strong></span>
                      <span className="kx-cardmeta tail">{fmt.format(place.count)}</span>
                    </button>
                  );
                })}
              </section>
            ))}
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
          <div id="location-photos" className="kx-chiprow" style={{ marginTop: 30 }}>
            <span className="kx-field-label" style={{ width: "auto", alignSelf: "center" }}>
              {current.name}
            </span>
            <span className="kx-cardmeta" style={{ alignSelf: "center" }}>
              {fmt.format(current.count)} {current.count === 1 ? "item" : "items"}
              {current.precision === "country" ? " · Approximate location" : ""}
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
