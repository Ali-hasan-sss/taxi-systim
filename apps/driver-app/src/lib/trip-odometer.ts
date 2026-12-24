import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "telegram-trip-odometer";
/** نقطة مسار جديدة بعد حركة حقيقية، لا اهتزاز GPS. */
const MIN_STEP_METERS = 8;
const MAX_SPEED_MPS = 45;
const MAX_TRIP_METERS = 200_000;
const MAX_PATH_POINTS = 4_000;
/** نصف قطر الوقوف: الاهتزاز داخل هذا النطاق لا يُحسب حركة. */
const STILL_RADIUS_METERS = 32;
const STILL_SPEED_MPS = 1.05;
const MOVING_SPEED_MPS = 1.7;
/** دقة أضعف من هذا لا تُستخدم لبناء مسار الرحلة. */
const TRIP_PATH_MAX_ACCURACY = 70;

export type TripPathPoint = { lat: number; lng: number; at: number };

export type TripFixInput = {
  lat: number;
  lng: number;
  at?: number;
  accuracy?: number | null;
  speed?: number | null;
};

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
  startLat: number | null;
  startLng: number | null;
  moving: boolean;
  pendingLat: number | null;
  pendingLng: number | null;
  pendingAt: number | null;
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

function stillRadius(accuracy?: number | null): number {
  const acc = accuracy != null && Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 12;
  return Math.max(STILL_RADIUS_METERS, Math.min(48, acc * 1.15));
}

function minMoveMeters(accuracy?: number | null): number {
  const acc = accuracy != null && Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 12;
  return Math.max(MIN_STEP_METERS, Math.min(22, acc * 0.55));
}

function reportedSpeed(speed?: number | null): number | null {
  return speed != null && Number.isFinite(speed) && speed >= 0 ? speed : null;
}

function isStoppedSpeed(speed?: number | null): boolean {
  const value = reportedSpeed(speed);
  return value != null && value < STILL_SPEED_MPS;
}

function isMovingSpeed(speed?: number | null): boolean {
  const value = reportedSpeed(speed);
  return value != null && value >= MOVING_SPEED_MPS;
}

function normalizeState(parsed: OdometerState): OdometerState {
  const points = Array.isArray(parsed.points)
    ? parsed.points.filter(
        (point) =>
          point &&
          Number.isFinite(point.lat) &&
          Number.isFinite(point.lng) &&
          Number.isFinite(point.at)
      )
    : [];
  const startLat = Number.isFinite(parsed.startLat) ? parsed.startLat : (points[0]?.lat ?? parsed.lastLat);
  const startLng = Number.isFinite(parsed.startLng) ? parsed.startLng : (points[0]?.lng ?? parsed.lastLng);
  return {
    ...parsed,
    startLat: startLat ?? null,
    startLng: startLng ?? null,
    moving: parsed.moving === true || parsed.meters >= MIN_STEP_METERS,
    pendingLat: Number.isFinite(parsed.pendingLat) ? parsed.pendingLat : null,
    pendingLng: Number.isFinite(parsed.pendingLng) ? parsed.pendingLng : null,
    pendingAt: Number.isFinite(parsed.pendingAt) ? parsed.pendingAt : null,
    points
  };
}

async function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as OdometerState;
    if (parsed && typeof parsed.orderId === "string" && Number.isFinite(parsed.meters)) {
      memory = normalizeState(parsed);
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

function emptyState(orderId: string, fix: TripFixInput | null | undefined, now: number): OdometerState {
  const hasFix = Boolean(fix && Number.isFinite(fix.lat) && Number.isFinite(fix.lng));
  return {
    orderId,
    meters: 0,
    lastLat: hasFix ? fix!.lat : null,
    lastLng: hasFix ? fix!.lng : null,
    lastAt: now,
    startLat: hasFix ? fix!.lat : null,
    startLng: hasFix ? fix!.lng : null,
    moving: false,
    pendingLat: null,
    pendingLng: null,
    pendingAt: null,
    points: hasFix ? [{ lat: fix!.lat, lng: fix!.lng, at: now }] : []
  };
}

function appendPoint(state: OdometerState, lat: number, lng: number, at: number, addMeters: number): OdometerState {
  const points = [...state.points, { lat, lng, at }];
  return {
    ...state,
    meters: Math.min(MAX_TRIP_METERS, state.meters + Math.max(0, addMeters)),
    lastLat: lat,
    lastLng: lng,
    lastAt: at,
    pendingLat: null,
    pendingLng: null,
    pendingAt: null,
    points: points.length > MAX_PATH_POINTS ? thinPath(points) : points
  };
}

/** يبدأ عدّاد المسار من نقطة استلام الزبون. لا يُصفَّر إذا انقطعت الشبكة. */
export function beginTripOdometer(orderId: string, fix?: TripFixInput | null) {
  return enqueue(async () => {
    await ensureLoaded();
    const now = fix?.at && Number.isFinite(fix.at) ? fix.at : Date.now();
    memory = emptyState(orderId, fix ?? null, now);
    await persist();
    emitSnapshot();
  });
}

/**
 * يضيف قطعة المسار من آخر نقطة GPS صالحة.
 * الوقوف واهتزاز الإشارة لا يزيدان المسافة ولا يرسمان خطاً وهمياً.
 */
export function noteTripMovement(
  orderId: string,
  lat: number,
  lng: number,
  at = Date.now(),
  extras?: { accuracy?: number | null; speed?: number | null }
) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve();
  return enqueue(async () => {
    await ensureLoaded();
    const accuracy = extras?.accuracy;
    if (accuracy != null && Number.isFinite(accuracy) && accuracy > TRIP_PATH_MAX_ACCURACY) return;

    if (!memory || memory.orderId !== orderId) {
      memory = emptyState(orderId, { lat, lng, at, accuracy, speed: extras?.speed }, at);
      await persist();
      emitSnapshot();
      return;
    }
    if (!Array.isArray(memory.points)) memory = { ...memory, points: [] };
    if (memory.lastLat == null || memory.lastLng == null || memory.startLat == null || memory.startLng == null) {
      memory = {
        ...emptyState(orderId, { lat, lng, at }, at),
        meters: memory.meters,
        points: memory.points.length > 0 ? memory.points : [{ lat, lng, at }]
      };
      await persist();
      emitSnapshot();
      return;
    }

    const speed = extras?.speed;
    const fromStart = haversineMeters(memory.startLat, memory.startLng, lat, lng);
    const fromLast = haversineMeters(memory.lastLat, memory.lastLng, lat, lng);
    const seconds = Math.max(0, (at - memory.lastAt) / 1000);
    if (seconds >= 2 && fromLast / seconds > MAX_SPEED_MPS) return;

    if (!memory.moving) {
      const radius = stillRadius(accuracy);
      if (isStoppedSpeed(speed) || fromStart <= radius) {
        memory = { ...memory, pendingLat: null, pendingLng: null, pendingAt: null, lastAt: at };
        await persist();
        return;
      }
      // نقطة واحدة خارج نطاق الوقوف قد تكون قفزة GPS؛ ننتظر تأكيداً ثانياً أو سرعة واضحة.
      if (!isMovingSpeed(speed)) {
        if (memory.pendingLat == null || memory.pendingLng == null) {
          memory = { ...memory, pendingLat: lat, pendingLng: lng, pendingAt: at };
          await persist();
          return;
        }
        const pendingDrift = haversineMeters(memory.pendingLat, memory.pendingLng, lat, lng);
        if (pendingDrift > radius) {
          memory = { ...memory, pendingLat: lat, pendingLng: lng, pendingAt: at };
          await persist();
          return;
        }
      }
      memory = appendPoint({ ...memory, moving: true }, lat, lng, at, fromStart);
      await persist();
      emitSnapshot();
      return;
    }

    if (isStoppedSpeed(speed) && fromLast < stillRadius(accuracy)) {
      memory = { ...memory, lastAt: at };
      await persist();
      return;
    }

    if (fromLast < minMoveMeters(accuracy)) return;
    memory = appendPoint(memory, lat, lng, at, fromLast);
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
