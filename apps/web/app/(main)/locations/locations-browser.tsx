"use client";

import { OptimizedPhoto } from "@/components/optimized-photo";

import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { replaceFilterParams } from "@/lib/filter-url";
import { useQuery } from "@tanstack/react-query";
import { BACKEND, fmt } from "@/lib/constants";
import type { LocationGroup, LocationsResponse } from "@/types";
import { useLightbox, type LightboxPhoto } from "@/components/photo-lightbox";
import { KxEmpty, KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { tileSpan } from "@/components/kx/photos";
import { photoThumb } from "@/lib/photo-url";

// Leaflet touches window on import, so it stays out of the server render.
const LocationMap = dynamic(() => import("./map"), { ssr: false });

export function LocationsBrowser({ cartoKey }: { cartoKey: string | null }) {
  const { openLightbox } = useLightbox();
  const active = useSearchParams().get("place");
  const setActive = (place: string | null) => replaceFilterParams({ place });
  const [hovered, setHovered] = useState<string | null>(null);

  const { data, error, isPending, refetch } = useQuery<LocationsResponse>({
    queryKey: ["kx-locations"],
    queryFn: async () => {
      const response = await fetch(`${BACKEND}/locations`);
      if (!response.ok) throw new Error("Your places could not be loaded.");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const places = useMemo<LocationGroup[]>(
    () => (data?.locations ?? []).slice().sort((a, b) => b.count - a.count),
    [data],
  );

  const mapped = useMemo(
    () => cartoKey ? places.filter((place) => Number.isFinite(place.lat) && Number.isFinite(place.lng)) : [],
    [cartoKey, places],
  );
  const showMap = cartoKey !== null && mapped.length > 0;

  const current = active ? places.find((place) => place.name === active) ?? null : null;

  const lightboxPhotos = useMemo<LightboxPhoto[]>(
    () =>
      (current?.photos ?? []).map((photo) => ({
        photo_id: photo.photo_id,
        thumb_url: photo.thumb_url,
        flickr_url: photo.flickr_url,
        photo_title: photo.photo_title,
      })),
    [current],
  );

  return (
    <main className="kx-page">
      <h1 className="kx-title">Locations</h1>

      {error && <KxErrorBanner detail={(error as Error).message} onRetry={() => void refetch()} />}
      {!error && isPending && <KxSkeletonRows count={6} height={64} />}
      {!error && !isPending && places.length === 0 && (
        <KxEmpty
          title="Nothing here yet."
          body="Places come from the GPS a camera writes into each photo. Once the library carries that, they appear here."
        />
      )}

      {places.length > 0 && (
        <div className={showMap ? "kx-locations has-map" : "kx-locations"}>
          {showMap && (
            <section className="kx-mappane" aria-label="Map of photo locations">
              <LocationMap
                cartoKey={cartoKey}
                locations={mapped}
                selectedLocation={hovered ?? active}
                onSelect={setActive}
              />
            </section>
          )}

          <div className="kx-card">
            <div className="kx-cardhead">
              <h2>Places</h2>
              <span className="kx-mono">{fmt.format(places.length)}</span>
            </div>
            {places.map((place) => (
              <button
                key={place.name}
                className={`kx-placerow ${active === place.name ? "is-active" : ""}`.trim()}
                onMouseEnter={() => setHovered(place.name)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(place.name)}
                onBlur={() => setHovered(null)}
                onClick={() => setActive(active === place.name ? null : place.name)}
                aria-pressed={active === place.name}
              >
                {place.photos[0]?.thumb_url && (
                  <img src={photoThumb(place.photos[0])} alt="" loading="lazy" />
                )}
                <span className="kx-placerow-body">
                  <strong>{place.name}</strong>
                  <span className="kx-cardmeta">
                    {Number.isFinite(place.lat) && Number.isFinite(place.lng)
                      ? `${place.lat.toFixed(2)}, ${place.lng.toFixed(2)}`
                      : "No coordinates"}
                  </span>
                </span>
                <span className="kx-cardmeta tail">{fmt.format(place.count)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {current && (
        <>
          <div className="kx-chiprow" style={{ marginTop: 30 }}>
            <span className="kx-field-label" style={{ width: "auto", alignSelf: "center" }}>
              {current.name}
            </span>
            <span className="kx-cardmeta" style={{ alignSelf: "center" }}>
              {fmt.format(current.count)} {current.count === 1 ? "photo" : "photos"}
            </span>
            <button className="kx-chip" style={{ marginLeft: "auto" }} onClick={() => setActive(null)}>
              Clear
            </button>
          </div>
          <div className="kx-daygrid">
            {current.photos.map((photo, index) => (
              <button
                key={photo.photo_id}
                className={`kx-tile ${tileSpan(index)}`.trim()}
                aria-label={photo.photo_title || "Open photo"}
                onClick={() => openLightbox(photo.photo_id, lightboxPhotos)}
              >
                <OptimizedPhoto photoId={photo.photo_id} />
              </button>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
