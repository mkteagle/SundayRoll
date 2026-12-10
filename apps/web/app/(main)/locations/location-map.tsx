"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import type { LocationGroup } from "@/types";
import type { MapViewRequest } from "./map-viewport";

export type MapProvider = { kind: "apple"; token: string } | { kind: "carto"; key: string };

export type MapPlace = Pick<LocationGroup, "id" | "name" | "lat" | "lng" | "precision"> &
  Partial<Pick<LocationGroup, "count" | "photos">> & { stacked?: number };

export type MapProps = {
  locations: MapPlace[];
  selectedLocation: string | null;
  onSelect: (id: string) => void;
  renderPopup?: (id: string) => ReactNode;
};

export type MapRendererProps = MapProps & { viewRequest: MapViewRequest | null };

const AppleMap = dynamic(() => import("./apple-map"), { ssr: false });
const CartoMap = dynamic(() => import("./map"), { ssr: false });

export function LocationMap({ provider, ...props }: MapProps & { provider: MapProvider }) {
  const [viewRequest, setViewRequest] = useState<MapViewRequest | null>(null);
  return (
    <>
      {provider.kind === "apple"
        ? <AppleMap token={provider.token} viewRequest={viewRequest} {...props} />
        : <CartoMap provider={provider} viewRequest={viewRequest} {...props} />}
      <div className="kx-map-views" role="group" aria-label="Map view">
        <button type="button" className="kx-button" onClick={() => setViewRequest({ view: "utah" })}>Utah</button>
        <button type="button" className="kx-button" onClick={() => setViewRequest({ view: "all" })}>All pins</button>
      </div>
    </>
  );
}
