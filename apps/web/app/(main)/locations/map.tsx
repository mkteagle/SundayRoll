"use client";

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { MapContainer, TileLayer, Marker, Popup, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { LocationGroup } from "@/types";
import { fmt } from "@/lib/constants";
import { useTheme } from "@/components/kx/theme";
import { photoThumb } from "@/lib/photo-url";

/**
 * Tiles follow the chrome. A near-black page with a bright street map on it
 * reads as two applications; the dark basemap is the one the design asks for.
 */
const OSM_TILES = {
  url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
};
const TILES = {
  dark: {
    url: "https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attribution/">CARTO</a>',
  },
  light: {
    url: "https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attribution/">CARTO</a>',
  },
} as const;

const ACCENT = "#bc711f";
const GOLD = "#f6cb51";

export type MapProvider = { kind: "carto"; key: string } | { kind: "osm" };

export type MapPlace = Pick<LocationGroup, "id" | "name" | "lat" | "lng"> &
  Partial<Pick<LocationGroup, "count" | "photos">> & { stacked?: number };

function pin(active: boolean, stacked?: number): L.DivIcon {
  const size = active || stacked ? 29 : 23;
  return L.divIcon({
    className: `kx-mappin${active ? " is-active" : ""}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    html: `<span style="background:${active ? GOLD : ACCENT};">${stacked ?? ""}</span>`,
  });
}

function FitBounds({ locations }: { locations: MapPlace[] }) {
  const map = useMap();
  const fitted = useRef(false);

  useEffect(() => {
    if (fitted.current || locations.length === 0) return;
    const bounds = L.latLngBounds(locations.map((l) => [l.lat, l.lng] as [number, number]));
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12 });
    fitted.current = true;
  }, [locations, map]);

  return null;
}

function FlyToSelected({
  locations,
  selectedLocation,
}: {
  locations: MapPlace[];
  selectedLocation: string | null;
}) {
  const map = useMap();
  const location = locations.find((place) => (place.id ?? place.name) === selectedLocation);
  const latitude = location?.lat;
  const longitude = location?.lng;

  useEffect(() => {
    if (latitude === undefined || longitude === undefined) return;
    map.flyTo([latitude, longitude], Math.max(map.getZoom(), 13), { duration: 0.55 });
  }, [selectedLocation, latitude, longitude, map]);

  return null;
}

export default function LocationMap({
  provider,
  locations,
  selectedLocation,
  onSelect,
  renderPopup,
}: {
  provider: MapProvider;
  locations: MapPlace[];
  selectedLocation: string | null;
  onSelect: (name: string) => void;
  renderPopup?: (id: string) => ReactNode;
}) {
  const { theme } = useTheme();
  const tiles = provider.kind === "osm" ? OSM_TILES : TILES[theme] ?? TILES.dark;
  const tilesURL = provider.kind === "osm" ? tiles.url : `${tiles.url}?key=${encodeURIComponent(provider.key)}`;

  const center = useMemo<[number, number]>(
    () => [
      locations.reduce((sum, l) => sum + l.lat, 0) / Math.max(locations.length, 1),
      locations.reduce((sum, l) => sum + l.lng, 0) / Math.max(locations.length, 1),
    ],
    [locations],
  );

  if (locations.length === 0) return null;

  return (
    <MapContainer
      center={center}
      zoom={4}
      // The pane owns the height; the map fills whatever it is given.
      style={{ height: "100%", width: "100%" }}
      scrollWheelZoom
    >
      <TileLayer key={tilesURL} attribution={tiles.attribution} url={tilesURL} />
      <FitBounds locations={locations} />
      <FlyToSelected locations={locations} selectedLocation={selectedLocation} />
      {locations.map((location) => (
        <Marker
          key={location.id ?? location.name}
          title={location.name}
          alt={location.name}
          position={[location.lat, location.lng]}
          icon={pin(selectedLocation === (location.id ?? location.name), location.stacked)}
          eventHandlers={{ click: () => onSelect(location.id ?? location.name) }}
        >
          <Popup>
            {renderPopup ? renderPopup(location.id ?? location.name) : <div style={{ fontFamily: "inherit", minWidth: 140 }}>
              <strong style={{ fontSize: 14 }}>{location.name}</strong>
              <div style={{ color: "#666", fontSize: 12, marginTop: 2 }}>
                {fmt.format(location.count ?? 0)} {location.count === 1 ? "item" : "items"}
              </div>
              {location.photos?.[0] && (
                <img
                  src={photoThumb(location.photos[0])}
                  alt=""
                  style={{ width: "100%", borderRadius: 6, marginTop: 8 }}
                />
              )}
            </div>}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
