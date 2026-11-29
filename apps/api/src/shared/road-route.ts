/**
 * مطابقة مسار الرحلة لشبكة الطرق عبر OSRM (مجاني).
 * يحوّل نقاط GPS المتناثرة/الخطوط المستقيمة إلى مسار يتبع الشوارع.
 *
 * ROUTE_OSRM_URL — اختياري؛ الافتراضي الخادم العام. ضع "off" للتعطيل.
 */

export type RoadLatLng = { lat: number; lng: number };

export type RoadSnapResult = {
  points: RoadLatLng[];
  distanceMeters: number;
};

const PUBLIC_OSRM_URL = "https://router.project-osrm.org";
const REQUEST_TIMEOUT_MS = 10_000;
/** حد إحداثيات طلب واحد لـ OSRM */
const MAX_WAYPOINTS = 80;

function osrmBaseUrl(): string | null {
  const configured = process.env.ROUTE_OSRM_URL?.trim();
  if (configured === "off") return null;
  if (configured) return configured.replace(/\/$/, "");
  return PUBLIC_OSRM_URL;
}

function isFiniteCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function dedupeNear(points: RoadLatLng[], minMeters = 8): RoadLatLng[] {
  const out: RoadLatLng[] = [];
  for (const point of points) {
    if (!isFiniteCoord(point.lat, point.lng)) continue;
    const prev = out[out.length - 1];
    if (!prev) {
      out.push(point);
      continue;
    }
    if (approxMeters(prev.lat, prev.lng, point.lat, point.lng) < minMeters) continue;
    out.push(point);
  }
  return out;
}

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earth = 6_371_000;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** يقلّل النقاط مع الإبقاء على البداية والنهاية ونقاط موزّعة. */
export function decimateRoadPoints(points: RoadLatLng[], maxPoints = MAX_WAYPOINTS): RoadLatLng[] {
  const clean = dedupeNear(points);
  if (clean.length <= maxPoints) return clean;
  const out: RoadLatLng[] = [clean[0]!];
  const step = (clean.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i += 1) {
    const index = Math.round(i * step);
    const point = clean[index]!;
    const prev = out[out.length - 1]!;
    if (point.lat !== prev.lat || point.lng !== prev.lng) out.push(point);
  }
  const last = clean[clean.length - 1]!;
  const prev = out[out.length - 1]!;
  if (last.lat !== prev.lat || last.lng !== prev.lng) out.push(last);
  return out;
}

function parseGeoJsonCoordinates(raw: unknown): RoadLatLng[] {
  if (!Array.isArray(raw)) return [];
  const points: RoadLatLng[] = [];
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length < 2) continue;
    const lng = Number(pair[0]);
    const lat = Number(pair[1]);
    if (!isFiniteCoord(lat, lng)) continue;
    const prev = points[points.length - 1];
    if (prev && Math.abs(prev.lat - lat) < 1e-7 && Math.abs(prev.lng - lng) < 1e-7) continue;
    points.push({ lat, lng });
  }
  return points;
}

async function fetchOsrmJson(url: string): Promise<unknown | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) return null;
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

/** مطابقة أثر GPS لشبكة الطرق (أفضل للمسارات الكثيفة). */
async function osrmMatch(points: RoadLatLng[], baseUrl: string): Promise<RoadSnapResult | null> {
  const sample = decimateRoadPoints(points, MAX_WAYPOINTS);
  if (sample.length < 2) return null;
  const coords = sample.map((p) => `${p.lng},${p.lat}`).join(";");
  const radiuses = sample.map(() => "35").join(";");
  const url =
    `${baseUrl}/match/v1/driving/${coords}` +
    `?overview=full&geometries=geojson&tidy=true&radiuses=${radiuses}`;
  const body = await fetchOsrmJson(url);
  if (!body || typeof body !== "object") return null;
  const record = body as {
    code?: string;
    matchings?: Array<{ distance?: number; geometry?: { coordinates?: unknown } }>;
  };
  if (record.code !== "Ok" || !Array.isArray(record.matchings) || record.matchings.length === 0) {
    return null;
  }
  const geometry: RoadLatLng[] = [];
  let distanceMeters = 0;
  for (const matching of record.matchings) {
    const d = Number(matching.distance);
    if (Number.isFinite(d) && d > 0) distanceMeters += d;
    for (const point of parseGeoJsonCoordinates(matching.geometry?.coordinates)) {
      const prev = geometry[geometry.length - 1];
      if (prev && Math.abs(prev.lat - point.lat) < 1e-7 && Math.abs(prev.lng - point.lng) < 1e-7) continue;
      geometry.push(point);
    }
  }
  if (geometry.length < 2 || !(distanceMeters > 0)) return null;
  return { points: geometry, distanceMeters: Math.round(distanceMeters) };
}

/**
 * مسار عبر نقاط المرور على الطرق — مناسب عندما تكون النقاط قليلة
 * (خط مستقيم ظاهر بين البداية والنهاية).
 */
async function osrmRouteThrough(points: RoadLatLng[], baseUrl: string): Promise<RoadSnapResult | null> {
  const sample = decimateRoadPoints(points, Math.min(25, MAX_WAYPOINTS));
  if (sample.length < 2) return null;

  // للمسارات الطويلة جدًا: نقطع إلى مقاطع متتالية ثم ندمج
  const chunkSize = 20;
  const geometry: RoadLatLng[] = [];
  let distanceMeters = 0;

  for (let start = 0; start < sample.length - 1; start += chunkSize - 1) {
    const chunk = sample.slice(start, Math.min(sample.length, start + chunkSize));
    if (chunk.length < 2) break;
    const coords = chunk.map((p) => `${p.lng},${p.lat}`).join(";");
    const url =
      `${baseUrl}/route/v1/driving/${coords}` +
      `?overview=full&geometries=geojson&continue_straight=false`;
    const body = await fetchOsrmJson(url);
    if (!body || typeof body !== "object") return null;
    const record = body as {
      code?: string;
      routes?: Array<{ distance?: number; geometry?: { coordinates?: unknown } }>;
    };
    if (record.code !== "Ok" || !record.routes?.[0]) return null;
    const route = record.routes[0]!;
    const d = Number(route.distance);
    if (!Number.isFinite(d) || d < 0) return null;
    distanceMeters += d;
    for (const point of parseGeoJsonCoordinates(route.geometry?.coordinates)) {
      const prev = geometry[geometry.length - 1];
      if (prev && Math.abs(prev.lat - point.lat) < 1e-7 && Math.abs(prev.lng - point.lng) < 1e-7) continue;
      geometry.push(point);
    }
  }

  if (geometry.length < 2 || !(distanceMeters > 0)) return null;
  return { points: geometry, distanceMeters: Math.round(distanceMeters) };
}

function pathHaversineMeters(points: RoadLatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    total += approxMeters(a.lat, a.lng, b.lat, b.lng);
  }
  return Math.round(total);
}

/**
 * يرفض نتائج OSRM التي تضخّم المسافة بوضوح (التفافات/دوران وهمي بسبب اهتزاز GPS
 * على طرق مزدوجة أو دوارات).
 */
function isPlausibleRoadSnap(snapped: RoadSnapResult, gpsMeters: number): boolean {
  if (!(snapped.distanceMeters > 0) || snapped.points.length < 2) return false;
  if (!(gpsMeters > 0)) return true;
  // على الطرق الحقيقية OSRM أطول قليلاً من خط GPS؛ > ~35% غالباً التفاف مصطنع
  if (gpsMeters >= 150 && snapped.distanceMeters > gpsMeters * 1.35) return false;
  if (gpsMeters >= 150 && snapped.distanceMeters - gpsMeters > 2_500) return false;
  return true;
}

/**
 * يُرجع مسارًا مطابقًا للطرق ومسافة الطريق بالمتر، أو null إن تعذّر الاتصال/المطابقة.
 */
export async function snapTripToRoads(points: RoadLatLng[]): Promise<RoadSnapResult | null> {
  const baseUrl = osrmBaseUrl();
  if (!baseUrl) return null;
  const clean = dedupeNear(points);
  if (clean.length < 2) return null;

  const gpsMeters = pathHaversineMeters(clean);

  // نقطتان أو أثر متناثر جداً: التوجيه عبر الطرق
  if (clean.length <= 4) {
    const routed = await osrmRouteThrough(clean, baseUrl);
    if (routed && isPlausibleRoadSnap(routed, gpsMeters)) return routed;
    const matched = await osrmMatch(clean, baseUrl);
    if (matched && isPlausibleRoadSnap(matched, gpsMeters)) return matched;
    return null;
  }

  // أثر أغنى: المطابقة فقط — routeThrough عبر نقاط GPS يسبب غالباً ذهاباً لدوار ثم عودة
  const matched = await osrmMatch(clean, baseUrl);
  if (matched && isPlausibleRoadSnap(matched, gpsMeters)) return matched;

  // احتياط مقيّد: التوجيه فقط إن بقي منطقياً مقابل مسافة GPS
  const routed = await osrmRouteThrough(clean, baseUrl);
  if (routed && isPlausibleRoadSnap(routed, gpsMeters)) return routed;
  return null;
}
