import { LocationsBrowser } from "./locations-browser";

export const dynamic = "force-dynamic";

export default function LocationsPage() {
  const cartoKey = process.env.CARTO_BASEMAPS_KEY?.trim();
  if (process.env.LOCATIONS_MAP_PROVIDER === "osm") {
    return <LocationsBrowser mapProvider={{ kind: "osm" }} />;
  }
  return <LocationsBrowser mapProvider={cartoKey ? { kind: "carto", key: cartoKey } : null} />;
}
