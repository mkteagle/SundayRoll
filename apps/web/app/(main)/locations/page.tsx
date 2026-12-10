import { LocationsBrowser } from "./locations-browser";

export const dynamic = "force-dynamic";

export default function LocationsPage() {
  return <LocationsBrowser cartoKey={process.env.CARTO_BASEMAPS_KEY?.trim() || null} />;
}
