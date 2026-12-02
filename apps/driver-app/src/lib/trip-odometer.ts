import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "telegram-trip-odometer";
/** نقطة مسار جديدة تقريبًا كل 5 أمتار لرسم أدق وأقرب لما سلكه السائق. */
const MIN_STEP_METERS = 5;
const MAX_SPEED_MPS = 45;
const MAX_TRIP_METERS = 200_000;
const MAX_PATH_POINTS = 4_000;

export type TripPathPoint = { lat: number; lng: number; at: number };

export type TripOdometerSnapshot = {
  orderId: string;
  meters: number;
  points: TripPathPoint[];
};

type OdometerState = {
  orderId: string;
  meters: number;
  lastLat: number | null;
  lastLng: number | null;
  lastAt: number;
  points: TripPathPoint[];
};

type TripOdometerListener = (snapshot: TripOdometerSnapshot | null) => void;

let memory: OdometerState | null = null;
let loaded = false;
let chain: Promise<void> = Promise.resolve();
const listeners = new Set<TripOdometerListener>();

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earth = 6_371_000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(a)));
}

function emitSnapshot() {
  const snapshot: TripOdometerSnapshot | null = memory
    ? {
        orderId: memory.orderId,
        meters: Math.round(memory.meters),
        points: memory.points.map((point) => ({ ...point }))
      }
    : null;
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      /* ignore listener errors */
    }
  }
}

async function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as OdometerState;
    if (parsed && typeof parsed.orderId === "string" && Number.isFinite(parsed.meters)) {
      memory = {
        ...parsed,
        points: Array.isArray(parsed.points)
          ? parsed.points.filter(
              (point) =>
                point &&
                Number.isFinite(point.lat) &&
                Number.isFinite(point.lng) &&
                Number.isFinite(point.at)
            )
          : []
      };
    }
  } catch {
    memory = null;
  }
}

function enqueue(task: () => Promise<void>) {
  chain = chain.then(task).catch(() => undefined);
  return chain;
}

async function persist() {
  if (!memory) {
    await AsyncStorage.removeItem(STORAGE_KEY);
    return;
  }
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
}

/** يبدأ عدّاد المسار من نقطة استلام الزبون. لا يُصفَّر إذا انقطعت الشبكة. */
export function beginTripOdometer(orderId: string, fix?: { lat: number; lng: number } | null) {
  return enqueue(async () => {
    await ensureLoaded();
    const now = Date.now();
    memory = {
      orderId,
      meters: 0,
      lastLat: fix?.lat ?? null,
      lastLng: fix?.lng ?? null,
      lastAt: now,
      points: fix ? [{ lat: fix.lat, lng: fix.lng, at: now }] : []
    };
    await persist();
    emitSnapshot();
  });
}

/**
 * يضيف قطعة المسار من آخر نقطة GPS صالحة.
 * يعمل بلا شبكة، والقيم تبقى محفوظة حتى تعود.
 */
export function noteTripMovement(orderId: string, lat: number, lng: number, at = Date.now()) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve();
  return enqueue(async () => {
    await ensureLoaded();
    if (!memory || memory.orderId !== orderId) {
      memory = { orderId, meters: 0, lastLat: lat, lastLng: lng, lastAt: at, points: [{ lat, lng, at }] };
      await persist();
      emitSnapshot();
      return;
    }
    if (!Array.isArray(memory.points)) memory = { ...memory, points: [] };
    if (memory.lastLat == null || memory.lastLng == null) {
      memory = { ...memory, lastLat: lat, lastLng: lng, lastAt: at, points: [...memory.points, { lat, lng, at }] };
      await persist();
      emitSnapshot();
      return;
    }
    const meters = haversineMeters(memory.lastLat, memory.lastLng, lat, lng);
    const seconds = Math.max(0, (at - memory.lastAt) / 1000);
    if (meters < MIN_STEP_METERS) return;
    if (seconds >= 2 && meters / seconds > MAX_SPEED_MPS) return;
    const points = [...memory.points, { lat, lng, at }];
    memory = {
      orderId,
      meters: Math.min(MAX_TRIP_METERS, memory.meters + meters),
      lastLat: lat,
      lastLng: lng,
      lastAt: at,
      points: points.length > MAX_PATH_POINTS ? thinPath(points) : points
    };
    await persist();
    emitSnapshot();
  });
}

function thinPath(points: TripPathPoint[]): TripPathPoint[] {
  const kept = points.filter((_, index) => index === 0 || index === points.length - 1 || index % 2 === 0);
  return kept.length > MAX_PATH_POINTS ? thinPath(kept) : kept;
}

export function readTripMeters(orderId: string): Promise<number> {
  return enqueue(async () => {
    await ensureLoaded();
  }).then(() => (memory?.orderId === orderId ? Math.round(memory.meters) : 0));
}

export function readTripPath(orderId: string): Promise<TripPathPoint[]> {
  return enqueue(async () => {
    await ensureLoaded();
  }).then(() => (memory?.orderId === orderId ? memory.points.map((point) => ({ ...point })) : []));
}

export function clearTripOdometer(orderId: string) {
  return enqueue(async () => {
    await ensureLoaded();
    if (memory?.orderId !== orderId) return;
    memory = null;
    await persist();
    emitSnapshot();
  });
}

/** اشتراك فوري بتحديثات العداد (لكيلومتراج الرحلة الحي). */
export function subscribeTripOdometer(listener: TripOdometerListener): () => void {
  listeners.add(listener);
  void enqueue(async () => {
    await ensureLoaded();
    emitSnapshot();
  });
  return () => {
    listeners.delete(listener);
  };
}
