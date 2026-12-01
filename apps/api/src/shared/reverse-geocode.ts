type NominatimReverse = {
  name?: string;
  display_name?: string;
  address?: Record<string, string | undefined>;
  lat?: string;
  lon?: string;
};

function cleanPart(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  if (text.length < 2) return null;
  if (/^[\d\s\-/]+$/.test(text)) return null;
  return text;
}

function joinUnique(parts: Array<string | null | undefined>): string | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const text = cleanPart(part);
    if (!text) continue;
    const key = text.toLocaleLowerCase("ar");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  if (out.length === 0) return null;
  return out.join("، ").slice(0, 180);
}

export function sanitizePlaceName(value: string | null | undefined): string | null {
  return joinUnique([value]);
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    street?: string;
    city?: string;
    district?: string;
    locality?: string;
    osm_key?: string;
    osm_value?: string;
    type?: string;
  };
};

const LANDMARK_KEY_SET = new Set([
  "amenity",
  "shop",
  "tourism",
  "leisure",
  "office",
  "healthcare",
  "historic",
  "public_transport",
  "building",
  "craft",
  "railway"
]);

function photonPlace(properties: PhotonFeature["properties"], includeArea: boolean): string | null {
  if (!properties) return null;
  const name = sanitizePlaceName(properties.name);
  const street = sanitizePlaceName(properties.street);
  const area = sanitizePlaceName(properties.locality || properties.district || properties.city);
  if (name) return joinUnique([name, includeArea ? area : null]);
  return joinUnique([street, includeArea ? area : null]);
}

type NearbyHit = { name: string; meters: number; source: string };

async function nearestFromPhoton(lat: number, lng: number): Promise<NearbyHit | null> {
  const url =
    `https://photon.komoot.io/reverse?lon=${encodeURIComponent(String(lng))}` +
    `&lat=${encodeURIComponent(String(lat))}&limit=40&lang=ar`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "TaxiBro/1.0 (telegram-pickup-landmark)"
    },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { features?: PhotonFeature[] };
  const hits: NearbyHit[] = [];
  for (const feature of data.features ?? []) {
    const key = feature.properties?.osm_key;
    const name = sanitizePlaceName(feature.properties?.name);
    if (!name) continue;
    const coords = feature.geometry?.coordinates;
    const plat = coords?.[1];
    const plng = coords?.[0];
    const meters =
      Number.isFinite(plat) && Number.isFinite(plng)
        ? haversineMeters(lat, lng, plat!, plng!)
        : Number.POSITIVE_INFINITY;
    if (key && LANDMARK_KEY_SET.has(key)) {
      hits.push({
        name: photonPlace(feature.properties, meters > 120) || name,
        meters,
        source: "photon"
      });
    }
  }
  hits.sort((a, b) => a.meters - b.meters);
  return hits[0] ?? null;
}

/** بحث Overpass حول النقطة بنطاقات متزايدة — أدق لأقرب محل/معلم مسمّى */
async function nearestFromOverpass(lat: number, lng: number): Promise<NearbyHit | null> {
  const radii = [80, 150, 300, 500, 800];
  const endpoints = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter"
  ];

  for (const radius of radii) {
    const query = `
[out:json][timeout:25];
(
  node(around:${radius},${lat},${lng})["name"]["amenity"];
  node(around:${radius},${lat},${lng})["name"]["shop"];
  node(around:${radius},${lat},${lng})["name"]["tourism"];
  node(around:${radius},${lat},${lng})["name"]["leisure"];
  node(around:${radius},${lat},${lng})["name"]["healthcare"];
  node(around:${radius},${lat},${lng})["name"]["office"];
  node(around:${radius},${lat},${lng})["name"]["historic"];
  node(around:${radius},${lat},${lng})["name"]["public_transport"];
  node(around:${radius},${lat},${lng})["name"]["building"];
  node(around:${radius},${lat},${lng})["name:ar"];
  way(around:${radius},${lat},${lng})["name"]["amenity"];
  way(around:${radius},${lat},${lng})["name"]["shop"];
  way(around:${radius},${lat},${lng})["name"]["tourism"];
  way(around:${radius},${lat},${lng})["name"]["building"];
);
out center tags;
`.trim();

    for (const endpoint of endpoints) {
      try {
        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            Accept: "application/json",
            "User-Agent": "TaxiBro/1.0 (telegram-pickup-landmark)"
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(20000)
        });
        if (!res.ok) continue;
        const body = (await res.json()) as {
          elements?: Array<{
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string>;
          }>;
        };
        const hits: NearbyHit[] = [];
        for (const el of body.elements ?? []) {
          const tags = el.tags ?? {};
          const name = sanitizePlaceName(tags["name:ar"] || tags.name || tags["name:en"]);
          if (!name) continue;
          const plat = el.lat ?? el.center?.lat;
          const plng = el.lon ?? el.center?.lon;
          if (!Number.isFinite(plat) || !Number.isFinite(plng)) continue;
          const meters = haversineMeters(lat, lng, plat!, plng!);
          hits.push({ name, meters, source: "overpass" });
        }
        if (hits.length === 0) break; // جرّب نصف قطر أكبر
        hits.sort((a, b) => a.meters - b.meters);
        const best = hits[0];
        // اقبل إذا ضمن النطاق الحالي (ما نروح لبعيد إذا لقينا قريب)
        if (best && best.meters <= radius * 1.15) return best;
      } catch {
        /* جرّب مرآة تانية */
      }
    }
  }
  return null;
}

async function nearestFromNominatim(lat: number, lng: number): Promise<NearbyHit | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}` +
    `&lon=${encodeURIComponent(String(lng))}&zoom=19&addressdetails=1&namedetails=1&accept-language=ar`;
  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "Accept-Language": "ar",
      "User-Agent": "TaxiBro/1.0 (telegram-pickup-landmark)"
    },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) return null;
  const data = (await res.json()) as NominatimReverse;
  const address = data.address ?? {};
  const name = joinUnique([
    data.name,
    address.amenity,
    address.shop,
    address.tourism,
    address.leisure,
    address.building,
    address.road
  ]);
  if (!name) return null;
  const plat = Number(data.lat);
  const plng = Number(data.lon);
  const meters =
    Number.isFinite(plat) && Number.isFinite(plng) ? haversineMeters(lat, lng, plat, plng) : 40;
  return { name, meters, source: "nominatim" };
}

/** أقرب معلم مسمى لنقطة الزبون. لا يعيد إحداثيات. */
export async function nearestLandmarkName(lat: number, lng: number): Promise<string | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const candidates: NearbyHit[] = [];

  try {
    const overpass = await nearestFromOverpass(lat, lng);
    if (overpass) candidates.push(overpass);
  } catch {
    /* ignore */
  }

  try {
    const photon = await nearestFromPhoton(lat, lng);
    if (photon) candidates.push(photon);
  } catch {
    /* ignore */
  }

  try {
    const nominatim = await nearestFromNominatim(lat, lng);
    if (nominatim) candidates.push(nominatim);
  } catch {
    /* ignore */
  }

  if (candidates.length === 0) {
    return reverseGeocodePlace(lat, lng);
  }

  candidates.sort((a, b) => a.meters - b.meters);
  const best = candidates[0];
  // إذا أقرب نتيجة أبعد من 1 كم غالبًا ما في معلم قريب — رجّع عنوان عام
  if (best.meters > 1000) {
    const fallback = await reverseGeocodePlace(lat, lng);
    return fallback || best.name;
  }
  // أضف الحي/الشارع إذا المسافة واضحة شوي
  if (best.meters <= 250) return best.name;
  const area = await reverseGeocodePlace(lat, lng);
  if (area && !area.includes(best.name)) return joinUnique([best.name, area]) || best.name;
  return best.name;
}

/** اسم المكان أو أقرب معلم من إحداثيات الخريطة. يفشل بصمت إن تعذر الاستنتاج. */
export async function reverseGeocodePlace(lat: number, lng: number): Promise<string | null> {
  const url =
    `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}` +
    `&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1&accept-language=ar`;
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        "Accept-Language": "ar",
        "User-Agent": "TaxiBro/1.0 (driver-arrival-notice)"
      },
      signal: AbortSignal.timeout(4000)
    });
    if (!res.ok) return null;
    const data = (await res.json()) as NominatimReverse;
    const address = data.address ?? {};
    return joinUnique([
      data.name,
      address.amenity,
      address.shop,
      address.tourism,
      address.leisure,
      address.building,
      address.road,
      address.neighbourhood,
      address.suburb,
      address.quarter,
      address.city || address.town || address.village
    ]);
  } catch {
    return null;
  }
}
