import { distanceTripFare } from "@taxi/config";
import { haversineMeters } from "../../shared/gps-point";

const JITTER_METERS = 12;
const MAX_SPEED_MPS = 45;

export function telegramTripFare(distanceMeters: number, baseFare: number, per100m: number): number {
  return distanceTripFare(distanceMeters, baseFare, per100m);
}

export function pathDistanceMeters(
  points: Array<{ lat: number; lng: number; recordedAt: Date }>
): number {
  if (points.length < 2) return 0;
  let total = 0;
  let anchor = points[0]!;
  for (let index = 1; index < points.length; index += 1) {
    const current = points[index]!;
    const meters = haversineMeters(anchor.lat, anchor.lng, current.lat, current.lng);
    if (meters < JITTER_METERS) continue;
    const seconds = Math.max(0, (current.recordedAt.getTime() - anchor.recordedAt.getTime()) / 1000);
    if (seconds >= 2 && meters / seconds > MAX_SPEED_MPS) continue;
    total += meters;
    anchor = current;
  }
  if (total === 0 && points.length >= 2) {
    const last = points[points.length - 1]!;
    const straight = haversineMeters(points[0]!.lat, points[0]!.lng, last.lat, last.lng);
    if (straight >= JITTER_METERS) return Math.round(straight);
  }
  return Math.round(total);
}
