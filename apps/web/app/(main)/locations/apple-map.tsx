"use client";

import { useEffect, useRef, useState } from "react";
import { load } from "@apple/mapkit-loader";
import type { Map as MapKitMap, MapAnnotationSelectionEvent, MapKit, MarkerAnnotation } from "apple-mapkit";
import { useTheme } from "@/components/kx/theme";
import type { MapRendererProps } from "./location-map";
import { mostlyInUtah, UTAH_BOUNDS, type MapViewRequest } from "./map-viewport";

const PIN_COLOR = "#bc711f";
const COUNTRY_PIN_COLOR = "#594732";
const ACTIVE_PIN_COLOR = "#f6cb51";

export default function AppleMap({ token, locations, selectedLocation, onSelect, renderPopup, viewRequest }: MapRendererProps & { token: string }) {
  const container = useRef<HTMLDivElement>(null);
  const select = useRef(onSelect);
  const fitted = useRef(false);
  const appliedView = useRef<MapViewRequest | null>(null);
  const annotations = useRef<{ id: string; marker: MarkerAnnotation }[]>([]);
  const [runtime, setRuntime] = useState<{ kit: MapKit; map: MapKitMap }>();
  const [popup, setPopup] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const { theme } = useTheme();

  useEffect(() => { select.current = onSelect; }, [onSelect]);

  useEffect(() => {
    let disposed = false;
    let map: MapKitMap | undefined;
    function chosePin(event: Event) {
      if (!("annotation" in event)) return;
      const annotation = (event as MapAnnotationSelectionEvent).annotation;
      const members = annotation.memberAnnotations;
      if (members?.length) {
        setPopup(null);
        map?.showItems(members, { animate: false });
        return;
      }
      const id = annotations.current.find(item => item.marker === annotation)?.id;
      if (id) {
        select.current(id);
        setPopup(id);
      }
    }
    setFailed(false);
    setRuntime(undefined);
    annotations.current = [];
    fitted.current = false;
    appliedView.current = null;
    void load({ token, version: "6", libraries: ["map", "annotations"] }).then(kit => {
      if (disposed || !container.current) return;
      map = new kit.Map(container.current, { showsZoomControl: true });
      map.annotationForCluster = cluster => {
        const grouped = cluster as MarkerAnnotation;
        grouped.titleVisibility = kit.FeatureVisibility.Hidden;
        grouped.subtitleVisibility = kit.FeatureVisibility.Hidden;
        grouped.color = PIN_COLOR;
        grouped.calloutEnabled = false;
        return grouped;
      };
      map.addEventListener("select", chosePin);
      setRuntime({ kit, map });
    }).catch(() => { if (!disposed) setFailed(true); });

    return () => {
      disposed = true;
      if (map) {
        map.removeEventListener("select", chosePin);
        map.destroy();
      }
    };
  }, [token]);

  useEffect(() => {
    if (!runtime) return;
    runtime.map.colorScheme = theme === "dark" ? "dark" : "light";
  }, [runtime, theme]);

  useEffect(() => {
    if (!runtime) return;
    const { kit, map } = runtime;
    annotations.current = locations.map(place => ({
      id: place.id ?? place.name,
      marker: new kit.MarkerAnnotation(
        { latitude: place.lat, longitude: place.lng },
        {
          title: place.precision === "country" ? `${place.name} (approximate)` : place.name,
          color: place.precision === "country" ? COUNTRY_PIN_COLOR : PIN_COLOR,
          clusteringIdentifier: place.precision === "country" ? undefined : "locations",
          titleVisibility: kit.FeatureVisibility.Hidden,
          subtitleVisibility: kit.FeatureVisibility.Hidden,
          glyphText: place.stacked ? String(place.stacked) : place.precision === "country" ? "≈" : undefined,
          calloutEnabled: false,
        },
      ),
    }));
    map.annotations = annotations.current.map(item => item.marker);
  }, [locations, runtime]);

  useEffect(() => {
    if (!runtime || locations.length === 0 || (fitted.current && viewRequest === appliedView.current)) return;
    const { kit, map } = runtime;
    fitted.current = true;
    appliedView.current = viewRequest;
    if (viewRequest) {
      map.selectedAnnotation = null;
      setPopup(null);
    }

    const view = viewRequest?.view ?? (mostlyInUtah(locations) ? "utah" : "all");
    if (view === "utah") {
      const { south, west, north, east } = UTAH_BOUNDS;
      map.region = {
        center: { latitude: (south + north) / 2, longitude: (west + east) / 2 },
        span: { latitudeDelta: north - south + 0.8, longitudeDelta: east - west + 0.8 },
      };
    } else if (locations.length === 1) {
      map.region = { center: annotations.current[0].marker.coordinate, span: { latitudeDelta: 0.06, longitudeDelta: 0.06 } };
    } else {
      map.showItems(annotations.current.map(item => item.marker), { animate: false, padding: new kit.Padding(42, 32, 32, 32) });
    }
  }, [locations, runtime, viewRequest]);

  useEffect(() => {
    if (!runtime) return;
    for (const [index, { id, marker }] of annotations.current.entries()) {
      const active = id === selectedLocation;
      const approximate = locations[index]?.precision === "country";
      marker.color = active ? ACTIVE_PIN_COLOR : approximate ? COUNTRY_PIN_COLOR : PIN_COLOR;
      if (active) {
        const { span } = runtime.map.region;
        const latitudeDelta = approximate ? 8 : Math.min(span.latitudeDelta, 0.18);
        const longitudeDelta = approximate ? 10 : Math.min(span.longitudeDelta, 0.24);
        runtime.map.setRegionAnimated({ center: marker.coordinate, span: { latitudeDelta, longitudeDelta } });
      }
    }
  }, [runtime, selectedLocation, locations]);

  const preview = popup && popup === selectedLocation ? renderPopup?.(popup) : null;

  return (
    <>
      <div className="kx-apple-map" ref={container} />
      {!runtime && <p className="kx-map-status" role="status">{failed ? "Apple Maps is unavailable." : "Loading Apple Maps…"}</p>}
      {preview && (
        <div className="kx-apple-map-popup">
          <button className="kx-apple-map-close" type="button" aria-label="Close map preview"
            onClick={() => {
              if (runtime) runtime.map.selectedAnnotation = null;
              setPopup(null);
            }}>×</button>
          {preview}
        </div>
      )}
    </>
  );
}
