import type { MapPlace } from "./location-map";

export type MapViewRequest = { view: "utah" | "all" };

export const UTAH_BOUNDS = {
  south: 37,
  west: -114.06,
  north: 42,
  east: -109.04,
};

export function mostlyInUtah(locations: MapPlace[]) {
  let utah = 0;
  let total = 0;
  for (const { lat, lng, count, stacked, precision } of locations) {
    const items = count ?? stacked ?? 1;
    total += items;
    if (precision !== "country" && lat >= UTAH_BOUNDS.south && lat <= UTAH_BOUNDS.north &&
        lng >= UTAH_BOUNDS.west && lng <= UTAH_BOUNDS.east) utah += items;
  }
  return utah > total / 2;
}
