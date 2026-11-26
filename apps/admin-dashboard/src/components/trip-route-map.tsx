"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import type { AdminOrderRoutePoint } from "../lib/api";

const DEFAULT_CENTER: [number, number] = [34.8894, 35.8866];

export default function TripRouteMap({ points }: { points: AdminOrderRoutePoint[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || points.length === 0) return;

    const safeContainer = container as HTMLDivElement & { _leaflet_id?: number };
    if (safeContainer._leaflet_id) {
      delete safeContainer._leaflet_id;
      safeContainer.innerHTML = "";
    }

    const first = points[0]!;
    const map = L.map(container, {
      center: [first.lat, first.lng],
      zoom: 14,
      zoomControl: false
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);
    L.control.zoom({ position: "topleft" }).addTo(map);

    const latLngs = points.map((point) => [point.lat, point.lng] as [number, number]);
    const line = L.polyline(latLngs, { color: "#1d4ed8", weight: 4, opacity: 0.9 }).addTo(map);
    L.circleMarker(latLngs[0]!, {
      radius: 8,
      color: "#047857",
      fillColor: "#10b981",
      fillOpacity: 1,
      weight: 2
    })
      .bindTooltip("بداية الرحلة", { direction: "top" })
      .addTo(map);
    const last = latLngs[latLngs.length - 1]!;
    if (latLngs.length > 1) {
      L.circleMarker(last, {
        radius: 8,
        color: "#b91c1c",
        fillColor: "#ef4444",
        fillOpacity: 1,
        weight: 2
      })
        .bindTooltip("نهاية الرحلة", { direction: "top" })
        .addTo(map);
    }
    if (latLngs.length === 1) {
      map.setView(latLngs[0]!, 16);
    } else {
      map.fitBounds(line.getBounds(), { padding: [28, 28] });
    }

    const resize = window.setTimeout(() => map.invalidateSize(), 200);
    return () => {
      window.clearTimeout(resize);
      map.remove();
      safeContainer.innerHTML = "";
      delete safeContainer._leaflet_id;
    };
  }, [points]);

  return <div ref={containerRef} className="trip-route-map" />;
}
