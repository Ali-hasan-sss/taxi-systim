import { OrderStatus } from "@prisma/client";
import { haversineMeters, isTeleport, isUsableGps, TRIP_MAX_ACCURACY_METERS } from "../../shared/gps-point";
import { prisma } from "../../shared/prisma";
import { snapTripToRoads } from "../../shared/road-route";
import { pathDistanceMeters } from "./telegram-fare";

/** عتبة أقل لتخزين نقاط أكثر → مطابقة أفضل للطرق */
const MIN_MOVE_METERS = 8;

type CacheEntry = {
  orderId: string | null;
  expiresAt: number;
  lastLat?: number;
  lastLng?: number;
  lastAt?: number;
};

const activeTrips = new Map<string, CacheEntry>();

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
    lastAt: cached?.lastAt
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
    lastAt: previous?.lastAt
  });
}

export async function recordTelegramTripPoint(
  driverId: string,
  lat: number,
  lng: number,
  options?: { orderId?: string; force?: boolean; accuracy?: number | null }
): Promise<void> {
  if (!isUsableGps(lat, lng, options?.accuracy, TRIP_MAX_ACCURACY_METERS)) return;
  const orderId = options?.orderId ?? (await startedTelegramOrderId(driverId));
  if (!orderId) return;
  const now = Date.now();
  const cached = activeTrips.get(driverId);
  if (cached?.lastLat != null && cached.lastLng != null && cached.lastAt != null) {
    const previous = { lat: cached.lastLat, lng: cached.lastLng, at: cached.lastAt };
    if (isTeleport(previous, { lat, lng, at: now })) return;
    if (!options?.force && haversineMeters(cached.lastLat, cached.lastLng, lat, lng) < MIN_MOVE_METERS) return;
  }
  await prisma.driverLocationHistory.create({
    data: { driverId, orderId, lat, lng }
  });
  activeTrips.set(driverId, {
    orderId,
    expiresAt: Date.now() + 60_000,
    lastLat: lat,
    lastLng: lng,
    lastAt: now
  });
}

/** يستبدل أثر السيرفر بمسار الهاتف حتى لا يُختصر الخط عند العودة قرب الانطلاق. */
export async function replaceOrderPathFromDevice(
  driverId: string,
  orderId: string,
  points: Array<{ lat: number; lng: number; at?: number }>
): Promise<void> {
  if (points.length < 2) return;
  const base = Date.now();
  await prisma.driverLocationHistory.deleteMany({ where: { orderId } });
  await prisma.driverLocationHistory.createMany({
    data: points.map((point, index) => ({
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
): Promise<{ meters: number; snappedPoints: Array<{ lat: number; lng: number }> | null }> {
  const devicePoints = (extraPoints ?? []).filter(
    (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)
  );

  let track: Array<{ lat: number; lng: number; at?: number }>;
  if (devicePoints.length >= 2) {
    track = devicePoints.map((point) => ({
      lat: point.lat,
      lng: point.lng,
      at: point.at
    }));
  } else {
    const dbPoints = await prisma.driverLocationHistory.findMany({
      where: { orderId },
      orderBy: [{ recordedAt: "asc" }, { id: "asc" }],
      select: { lat: true, lng: true, recordedAt: true }
    });
    track = dbPoints.map((p) => ({
      lat: p.lat,
      lng: p.lng,
      at: p.recordedAt.getTime()
    }));
    for (const point of devicePoints) {
      track.push({ lat: point.lat, lng: point.lng, at: point.at });
    }
  }

  const haversine = pathDistanceMeters(
    track.map((p, index) => ({
      lat: p.lat,
      lng: p.lng,
      recordedAt: new Date(typeof p.at === "number" && Number.isFinite(p.at) ? p.at : Date.now() + index)
    }))
  );

  const snapped = await snapTripToRoads(track.map((p) => ({ lat: p.lat, lng: p.lng })));
  if (!snapped) {
    // بلا مطابقة موثوقة: المسافة من أثر GPS، والهندسة تُعرض من مسار الجهاز لاحقاً
    return { meters: haversine, snappedPoints: null };
  }
  // مسافة الطرق عند نجاح مطابقة منطقية فقط
  return {
    meters: snapped.distanceMeters,
    // لا نستبدل عرض المسار بهندسة OSRM إن كانت أطول بكثير من أثر الجهاز
    // (التفافات وهمية على الدوارات) — نُبقي المسافة ونترك مسار GPS للعرض
    snappedPoints:
      haversine > 0 && snapped.distanceMeters > haversine * 1.2 ? null : snapped.points
  };
}
