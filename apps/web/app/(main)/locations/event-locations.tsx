"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { albumDate, eventSection, newestAlbumFirst, type Album } from "@/components/kx/album-card";
import { ScrollLoad } from "@/components/kx/scroll-load";
import { KxEmpty, KxErrorBanner, KxSkeletonRows } from "@/components/kx/states";
import { OptimizedPhoto } from "@/components/optimized-photo";
import { ChevronRightIcon, CloseIcon, PinIcon } from "@/components/kx/icons";
import { useLightbox } from "@/components/photo-lightbox";
import { BACKEND, fmt } from "@/lib/constants";
import { replaceFilterParams } from "@/lib/filter-url";
import { LocationMap, type MapPlace, type MapProvider } from "./location-map";

const PAGE_SIZE = 12;
const eventDateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" });

function details(album: Album) {
  const date = albumDate(album);
  return [date && eventDateFormat.format(new Date(date)), album.concert?.venue].filter(Boolean).join(" · ");
}

function albumLink(album: Album) {
  return `/albums/${album.id}`;
}

function selectEvent(event: string | null) {
  replaceFilterParams({ event });
}

export function EventLocations({ mapProvider, active, from, to }: {
  mapProvider: MapProvider | null;
  active: string | null;
  from: string;
  to: string;
}) {
  const [visible, setVisible] = useState(PAGE_SIZE);
  const { openLightbox } = useLightbox();
  const query = useQuery({
    queryKey: ["kx-albums", "event-locations"],
    queryFn: async ({ signal }): Promise<{ albums: Album[] }> => {
      const response = await fetch(`${BACKEND}/albums?include_locations=true`, { signal });
      if (!response.ok) throw new Error("Event locations could not be loaded.");
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const events = useMemo(() => (query.data?.albums ?? []).filter(album => {
    if (!eventSection(album)) return false;
    const date = albumDate(album)?.slice(0, 10) ?? "";
    return (!from || date >= from) && (!to || (date && date <= to));
  }).sort(newestAlbumFirst), [query.data, from, to]);

  const { pins, eventsByPin, pinByEvent } = useMemo(() => {
    const pins: MapPlace[] = [];
    const eventsByPin = new Map<string, Album[]>();
    const pinByEvent = new Map<string, string>();
    for (const album of events) {
      const location = album.location;
      if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) continue;
      // Photos at the same venue can vary slightly in their recorded coordinates.
      const id = `${location.latitude.toFixed(3)}:${location.longitude.toFixed(3)}`;
      const existing = eventsByPin.get(id);
      if (existing) existing.push(album);
      else {
        eventsByPin.set(id, [album]);
        pins.push({ id, name: album.name, lat: location.latitude, lng: location.longitude });
      }
      pinByEvent.set(album.id, id);
    }
    for (const pin of pins) {
      const stack = eventsByPin.get(pin.id ?? "");
      if (stack && stack.length > 1) {
        pin.name = `${stack.length} events at this location`;
        pin.stacked = stack.length;
      }
    }
    return { pins, eventsByPin, pinByEvent };
  }, [events]);

  const selected = events.find(event => event.id === active);
  const photoId = selected?.location?.photo_id ?? selected?.cover_photo_id;
  const mediaKind = selected?.location?.media_kind ?? selected?.cover_media_kind ?? "photo";
  const showMap = mapProvider !== null && pins.length > 0;

  if (query.error) return <KxErrorBanner detail={query.error.message} onRetry={() => void query.refetch()} />;
  if (query.isPending) return <KxSkeletonRows count={6} height={64} />;
  if (!events.length) return <KxEmpty title={from || to ? "No events match these dates." : "No event albums yet."}
    body={from || to ? "Choose another date range to see more events." : "Wedding, concert, and photography session albums appear here."} />;

  return (
    <>
      {!mapProvider && <p className="kx-lede"><Link href="/docs/getting-started/installation#enable-the-locations-map">Enable the Locations map</Link> to see event pins.</p>}
      {mapProvider && !pins.length && <p className="kx-lede">Event pins appear when an album has a photo or video with GPS data.</p>}
      <div className={showMap ? "kx-locations has-map" : "kx-locations"}>
        {showMap && (
          <section className="kx-mappane" aria-label="Map of event locations">
            <LocationMap
              provider={mapProvider}
              locations={pins}
              selectedLocation={active ? pinByEvent.get(active) ?? null : null}
              onSelect={id => {
                const pinned = eventsByPin.get(id);
                if (pinned?.length && !pinned.some(album => album.id === active)) selectEvent(pinned[0].id);
              }}
              renderPopup={id => (
                <div className="kx-event-map-popup">
                  {eventsByPin.get(id)?.map(album => (
                    <div key={album.id} className="kx-event-map-option">
                      <button type="button" onClick={() => selectEvent(album.id)} aria-pressed={album.id === active}>
                        <strong>{album.name}</strong>
                        <span>{details(album)}</span>
                      </button>
                      <Link href={albumLink(album)} aria-label={`Open album: ${album.name}`}>Open album</Link>
                    </div>
                  ))}
                </div>
              )}
            />
          </section>
        )}
        <aside className="kx-location-rail" aria-label="Browse event locations">
          {selected && (
            <section className="kx-location-selection" aria-label="Selected event">
              {photoId && <button type="button" className="kx-location-selection-cover"
                aria-label={`Open ${mediaKind} from ${selected.name}`}
                onClick={() => openLightbox(photoId, [{
                  photo_id: photoId, thumb_url: "", photo_title: selected.name, media_kind: mediaKind,
                }])}>
                <OptimizedPhoto photoId={photoId} video={mediaKind === "video"} />
              </button>}
              <div className="kx-location-selection-body">
                <h2>{selected.name}</h2>
                {details(selected) && <p>{details(selected)}</p>}
                <Link className="kx-location-action" href={albumLink(selected)}>
                  Open album <ChevronRightIcon size={15} />
                </Link>
              </div>
              <button type="button" className="kx-location-clear" aria-label="Clear event selection"
                onClick={() => selectEvent(null)}><CloseIcon size={16} /></button>
            </section>
          )}
          <div className="kx-places-list">
            <h2 className="kx-location-list-heading">Event albums</h2>
            {events.slice(0, visible).map(album => (
              <button key={album.id} type="button" className={`kx-placerow${active === album.id ? " is-active" : ""}`}
                aria-pressed={active === album.id} onClick={() => selectEvent(active === album.id ? null : album.id)}>
                <span className="kx-place-cover" aria-hidden="true">
                  {album.cover_photo_id
                    ? <OptimizedPhoto photoId={album.cover_photo_id} video={album.cover_media_kind === "video"} />
                    : <PinIcon size={18} />}
                </span>
                <span className="kx-placerow-body">
                  <strong>{album.name}</strong>
                  {details(album) && <small>{details(album)}</small>}
                </span>
                <span className="kx-place-count">{fmt.format(album.photo_count)}</span>
                <ChevronRightIcon size={15} className="kx-place-chevron" />
              </button>
            ))}
            {visible < events.length && <ScrollLoad onReach={() => setVisible(count => count + PAGE_SIZE)} />}
          </div>
        </aside>
      </div>
    </>
  );
}
