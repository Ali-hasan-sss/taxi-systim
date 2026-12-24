import { OrderStatus } from "@prisma/client";
import { haversineMeters, isTeleport, isUsableGps, TRIP_MAX_ACCURACY_METERS } from "../../shared/gps-point";
import { prisma } from "../../shared/prisma";
import { snapTripToRoads } from "../../shared/road-route";
import { pathDistanceMeters, pathSpanMeters } from "./telegram-fare";

/** عتبة أقل لتخزين نقاط أكثر → مطابقة أفضل للطرق */
const MIN_MOVE_METERS = 8;
const STILL_RADIUS_METERS = 32;
const STILL_SPEED_MPS = 1.05;
const MOVING_SPEED_MPS = 1.7;
const TRIP_PATH_MAX_ACCURACY = 70;

type CacheEntry = {
  orderId: string | null;
  expiresAt: number;
  lastLat?: number;
  lastLng?: number;
  lastAt?: number;
  startLat?: number;
  startLng?: number;
  moving?: boolean;
  pendingLat?: number;
  pendingLng?: number;
};

const activeTrips = new Map<string, CacheEntry>();

export type TripTrackPoint = { lat: number; lng: number; at?: number };

function stillRadius(accuracy?: number | null): number {
  const acc = accuracy != null && Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 12;
  return Math.max(STILL_RADIUS_METERS, Math.min(48, acc * 1.15));
}

function reportedSpeed(speed?: number | null): number | null {
  return speed != null && Number.isFinite(speed) && speed >= 0 ? speed : null;
}

async function startedTelegramOrderId(driverId: string): Promise<string | null> {
  const cached = activeTrips.get(driverId);
  if (cached && cached.expiresAt > Date.now()) return cached.orderId;
  const order = await prisma.order.findFirst({
    where: { driverId, status: OrderStatus.STARTED },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true }
  });
  const entry: CacheEntry = {
    orderId: order?.id ?? null,
    expiresAt: Date.now() + 20_000,
    lastLat: cached?.lastLat,
    lastLng: cached?.lastLng,
    lastAt: cached?.lastAt,
    startLat: cached?.startLat,
    startLng: cached?.startLng,
    moving: cached?.moving,
    pendingLat: cached?.pendingLat,
    pendingLng: cached?.pendingLng
  };
  activeTrips.set(driverId, entry);
  return entry.orderId;
}

export function rememberTelegramTrip(driverId: string, orderId: string | null) {
  if (!orderId) {
    activeTrips.delete(driverId);
    return;
  }
  const previous = activeTrips.get(driverId);
  activeTrips.set(driverId, {
    orderId,
    expiresAt: Date.now() + 60_000,
    lastLat: previous?.lastLat,
    lastLng: previous?.lastLng,
    lastAt: previous?.lastAt,
    startLat: previous?.startLat,
    startLng: previous?.startLng,
    moving: previous?.moving,
    pendingLat: previous?.pendingLat,
    pendingLng: previous?.pendingLng
  });
}

async function ensureTripOrigin(driverId: string, orderId: string, lat: number, lng: number): Promise<CacheEntry> {
  const cached = activeTrips.get(driverId);
  if (cached?.orderId === orderId && cached.startLat != null && cached.startLng != null) {
    return cached;
  }
  const first = await prisma.driverLocationHistory.findFirst({
    where: { orderId },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    select: { lat: true, lng: true, recordedAt: true }
  });
  const last = await prisma.driverLocationHistory.findFirst({
    where: { orderId },
    orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
    select: { lat: true, lng: true, recordedAt: true }
  });
  const startLat = first?.lat ?? lat;
  const startLng = first?.lng ?? lng;
  const moving =
    first != null && last != null
      ? haversineMeters(startLat, startLng, last.lat, last.lng) >= STILL_RADIUS_METERS
      : false;
  const entry: CacheEntry = {
    orderId,
    expiresAt: Date.now() + 60_000,
    startLat,
    startLng,
    lastLat: last?.lat ?? startLat,
    lastLng: last?.lng ?? startLng,
    lastAt: last?.recordedAt.getTime() ?? Date.now(),
    moving
  };
  activeTrips.set(driverId, entry);
  return entry;
}

export async function recordTelegramTripPoint(
  driverId: string,
  lat: number,
  lng: number,
  options?: { orderId?: string; force?: boolean; accuracy?: number | null; speed?: number | null }
): Promise<void> {
  if (!isUsableGps(lat, lng, options?.accuracy, TRIP_MAX_ACCURACY_METERS)) return;
  if (
    options?.accuracy != null &&
    Number.isFinite(options.accuracy) &&
    options.accuracy > TRIP_PATH_MAX_ACCURACY &&
    !options.force
  ) {
    return;
  }
  const orderId = options?.orderId ?? (await startedTelegramOrderId(driverId));
  if (!orderId) return;
  const now = Date.now();
  const cached = await ensureTripOrigin(driverId, orderId, lat, lng);

  if (cached.lastLat != null && cached.lastLng != null && cached.lastAt != null) {
    const previous = { lat: cached.lastLat, lng: cached.lastLng, at: cached.lastAt };
    if (isTeleport(previous, { lat, lng, at: now })) return;
  }

  const startLat = cached.startLat ?? lat;
  const startLng = cached.startLng ?? lng;
  const fromStart = haversineMeters(startLat, startLng, lat, lng);
  const fromLast =
    cached.lastLat != null && cached.lastLng != null
      ? haversineMeters(cached.lastLat, cached.lastLng, lat, lng)
      : 0;
  const speed = reportedSpeed(options?.speed);
  const radius = stillRadius(options?.accuracy);

  if (!options?.force && !cached.moving) {
    if ((speed != null && speed < STILL_SPEED_MPS) || fromStart <= radius) {
      activeTrips.set(driverId, {
        ...cached,
        orderId,
        expiresAt: Date.now() + 60_000,
        pendingLat: undefined,
        pendingLng: undefined
      });
      return;
    }
    if (speed == null || speed < MOVING_SPEED_MPS) {
      if (cached.pendingLat == null || cached.pendingLng == null) {
        activeTrips.set(driverId, {
          ...cached,
          orderId,
          expiresAt: Date.now() + 60_000,
          pendingLat: lat,
          pendingLng: lng
        });
        return;
      }
      if (haversineMeters(cached.pendingLat, cached.pendingLng, lat, lng) > radius) {
        activeTrips.set(driverId, {
          ...cached,
          orderId,
          expiresAt: Date.now() + 60_000,
          pendingLat: lat,
          pendingLng: lng
        });
        return;
      }
    }
  } else if (!options?.force && speed != null && speed < STILL_SPEED_MPS && fromLast < radius) {
    return;
  } else if (!options?.force && fromLast < MIN_MOVE_METERS) {
    return;
  }

  await prisma.driverLocationHistory.create({
    data: { driverId, orderId, lat, lng }
  });
  activeTrips.set(driverId, {
    orderId,
    expiresAt: Date.now() + 60_000,
    lastLat: lat,
    lastLng: lng,
    lastAt: now,
    startLat,
    startLng,
    moving: cached.moving || fromStart >= STILL_RADIUS_METERS || Boolean(options?.force && cached.moving),
    pendingLat: undefined,
    pendingLng: undefined
  });
}

function asTrack(
  points: Array<{ lat: number; lng: number; at?: number; recordedAt?: Date }>
): TripTrackPoint[] {
  return points
    .filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng))
    .map((point) => ({
      lat: point.lat,
      lng: point.lng,
      at: point.at ?? point.recordedAt?.getTime()
    }));
}

function isSparseTrack(points: TripTrackPoint[]): boolean {
  const span = pathSpanMeters(points);
  if (span < 80) return points.length < 2;
  return points.length < Math.max(4, Math.floor(span / 120));
}

/** يختار الأثر الأكمل: مسار الجهاز إن كان كثيفاً، وإلا أثر السيرفر إن كان أغنى. */
export function pickTripTrack(devicePoints: TripTrackPoint[], serverPoints: TripTrackPoint[]): TripTrackPoint[] {
  const device = asTrack(devicePoints);
  const server = asTrack(serverPoints);
  if (device.length >= 2 && server.length >= 2) {
    if (isSparseTrack(device) && (!isSparseTrack(server) || server.length > device.length + 2)) {
      return server;
    }
    return device;
  }
  if (device.length >= 2) return device;
  if (server.length >= 1) return server;
  return device;
}

export function cleanTripTrack(points: TripTrackPoint[]): TripTrackPoint[] {
  const track = asTrack(points);
  if (track.length === 0) return [];
  if (pathSpanMeters(track) < 40) return [track[0]!];
  const start = track[0]!;
  const cleaned: TripTrackPoint[] = [start];
  let moving = false;
  for (let index = 1; index < track.length; index += 1) {
    const current = track[index]!;
    const fromStart = haversineMeters(start.lat, start.lng, current.lat, current.lng);
    if (!moving) {
      if (fromStart < STILL_RADIUS_METERS) continue;
      moving = true;
      cleaned.push(current);
      continue;
    }
    const prev = cleaned[cleaned.length - 1]!;
    if (haversineMeters(prev.lat, prev.lng, current.lat, current.lng) < MIN_MOVE_METERS) continue;
    cleaned.push(current);
  }
  const last = track[track.length - 1]!;
  const tail = cleaned[cleaned.length - 1]!;
  if (tail.lat !== last.lat || tail.lng !== last.lng) cleaned.push(last);
  return cleaned;
}

export async function finalizeOrderTripPath(
  driverId: string,
  orderId: string,
  devicePoints?: Array<{ lat: number; lng: number; at?: number }>
): Promise<TripTrackPoint[]> {
  const dbPoints = await prisma.driverLocationHistory.findMany({
    where: { orderId },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    select: { lat: true, lng: true, recordedAt: true }
  });
  const track = cleanTripTrack(pickTripTrack(devicePoints ?? [], asTrack(dbPoints)));
  if (track.length >= 1) {
    await replaceOrderPathFromDevice(driverId, orderId, track);
  }
  return track;
}

/** يستبدل أثر السيرفر بمسار الهاتف حتى لا يُختصر الخط عند العودة قرب الانطلاق. */
export async function replaceOrderPathFromDevice(
  driverId: string,
  orderId: string,
  points: Array<{ lat: number; lng: number; at?: number }>
): Promise<void> {
  const cleaned = cleanTripTrack(points);
  if (cleaned.length < 1) return;
  const base = Date.now();
  await prisma.driverLocationHistory.deleteMany({ where: { orderId } });
  await prisma.driverLocationHistory.createMany({
    data: cleaned.map((point, index) => ({
      driverId,
      orderId,
      lat: point.lat,
      lng: point.lng,
      recordedAt: new Date((Number.isFinite(point.at) ? point.at! : base) + index)
    }))
  });
}

export async function measureTelegramTripMeters(orderId: string): Promise<number> {
  const points = await prisma.driverLocationHistory.findMany({
    where: { orderId },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    select: { lat: true, lng: true, recordedAt: true }
  });
  return pathDistanceMeters(points);
}

/**
 * مسافة الطريق عبر OSRM + هندسة مطابقة للشوارع (إن توفرت).
 * عند فشل الشبكة يُرجع مسافة الهافرساين فقط بدون هندسة مطابقة.
 *
 * مهم: عند توفر مسار الجهاز عند الإكمال نستخدمه وحده — دمج تاريخ السيرفر
 * مع pathPoints يضاعف المسافة بعد انقطاع الشبكة / تصغير التطبيق.
 */
export async function measureAndSnapTripPath(
  orderId: string,
  extraPoints?: Array<{ lat: number; lng: number; at?: number }>
): Promise<{ meters: number; snappedPoints: Array<{ lat: number; lng: number }> | null; track: TripTrackPoint[] }> {
  const devicePoints = asTrack(extraPoints ?? []);
  const dbPoints = await prisma.driverLocationHistory.findMany({
    where: { orderId },
    orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
    select: { lat: true, lng: true, recordedAt: true }
  });
  const track = cleanTripTrack(pickTripTrack(devicePoints, asTrack(dbPoints)));

  const haversine = pathDistanceMeters(
    track.map((p, index) => ({
      lat: p.lat,
      lng: p.lng,
      recordedAt: new Date(typeof p.at === "number" && Number.isFinite(p.at) ? p.at : Date.now() + index)
    }))
  );

  if (haversine <= 0 || track.length < 2) {
    return { meters: 0, snappedPoints: null, track };
  }

  const snapped = await snapTripToRoads(track.map((p) => ({ lat: p.lat, lng: p.lng })));
  if (!snapped) {
    return { meters: haversine, snappedPoints: null, track };
  }
  return {
    meters: snapped.distanceMeters,
    snappedPoints:
      haversine > 0 && snapped.distanceMeters > haversine * 1.2 ? null : snapped.points,
    track
  };
}
