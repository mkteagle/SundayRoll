import { LocationsBrowser } from "./locations-browser";

export const dynamic = "force-dynamic";

export default function LocationsPage() {
  const cartoKey = process.env.CARTO_BASEMAPS_KEY?.trim();
  const appleToken = process.env.APPLE_MAPKIT_TOKEN?.trim();
  if (appleToken) {
    return <LocationsBrowser mapProvider={{ kind: "apple", token: appleToken }} />;
  }
  return <LocationsBrowser mapProvider={cartoKey ? { kind: "carto", key: cartoKey } : null} />;
}
