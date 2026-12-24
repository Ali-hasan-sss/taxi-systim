import { distanceTripFare } from "@taxi/config";
import { haversineMeters } from "../../shared/gps-point";

const JITTER_METERS = 12;
const STILL_RADIUS_METERS = 40;
const MAX_SPEED_MPS = 45;

export function telegramTripFare(distanceMeters: number, baseFare: number, per100m: number): number {
  return distanceTripFare(distanceMeters, baseFare, per100m);
}

export function pathSpanMeters(points: Array<{ lat: number; lng: number }>): number {
  if (points.length < 2) return 0;
  const start = points[0]!;
  let max = 0;
  for (const point of points) {
    max = Math.max(max, haversineMeters(start.lat, start.lng, point.lat, point.lng));
  }
  return Math.round(max);
}

export function pathDistanceMeters(
  points: Array<{ lat: number; lng: number; recordedAt: Date }>
): number {
  if (points.length < 2) return 0;
  // الوقوف بعد الاستلام: كل النقاط داخل نطاق الاهتزاز → المسافة صفر
  if (pathSpanMeters(points) < STILL_RADIUS_METERS) return 0;

  let total = 0;
  let anchor = points[0]!;
  let moving = false;
  for (let index = 1; index < points.length; index += 1) {
    const current = points[index]!;
    const fromStart = haversineMeters(points[0]!.lat, points[0]!.lng, current.lat, current.lng);
    if (!moving) {
      if (fromStart < STILL_RADIUS_METERS) continue;
      moving = true;
      total += fromStart;
      anchor = current;
      continue;
    }
    const meters = haversineMeters(anchor.lat, anchor.lng, current.lat, current.lng);
    if (meters < JITTER_METERS) continue;
    const seconds = Math.max(0, (current.recordedAt.getTime() - anchor.recordedAt.getTime()) / 1000);
    if (seconds >= 2 && meters / seconds > MAX_SPEED_MPS) continue;
    total += meters;
    anchor = current;
  }
  return Math.round(total);
}
