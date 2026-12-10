"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import type { LocationGroup } from "@/types";

export type MapProvider = { kind: "apple"; token: string } | { kind: "carto"; key: string };

export type MapPlace = Pick<LocationGroup, "id" | "name" | "lat" | "lng" | "precision"> &
  Partial<Pick<LocationGroup, "count" | "photos">> & { stacked?: number };

export type MapProps = {
  locations: MapPlace[];
  selectedLocation: string | null;
  onSelect: (id: string) => void;
  renderPopup?: (id: string) => ReactNode;
};

const AppleMap = dynamic(() => import("./apple-map"), { ssr: false });
const CartoMap = dynamic(() => import("./map"), { ssr: false });

export function LocationMap({ provider, ...props }: MapProps & { provider: MapProvider }) {
  return provider.kind === "apple"
    ? <AppleMap token={provider.token} {...props} />
    : <CartoMap provider={provider} {...props} />;
}
