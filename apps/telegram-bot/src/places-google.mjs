/**
 * مزامنة أماكن طرطوس من Google Places API (رسمي) + احتياطي OpenStreetMap.
 * النتائج تُحفظ في data/map-places-tartous.json ويستخدمها البوت للتطبيع والـ AI.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.resolve(here, "../data");
export const MAP_PLACES_FILE = path.join(DATA_DIR, "map-places-tartous.json");

/** مراكز بحث تغطي المدينة والريف */
const SEARCH_CENTERS = [
  { name: "طرطوس", lat: 34.889, lng: 35.887, radiusM: 6000 },
  { name: "الغمقة", lat: 34.876, lng: 35.89, radiusM: 3500 },
  { name: "البرانية", lat: 34.9, lng: 35.878, radiusM: 3000 },
  { name: "المينا", lat: 34.895, lng: 35.875, radiusM: 2500 },
  { name: "بانياس", lat: 35.182, lng: 35.94, radiusM: 5000 },
  { name: "صافيتا", lat: 34.821, lng: 36.157, radiusM: 5000 },
  { name: "الدريكيش", lat: 34.896, lng: 36.135, radiusM: 4000 },
  { name: "مشتى الحلو", lat: 34.878, lng: 36.26, radiusM: 4000 },
  { name: "القدموس", lat: 35.101, lng: 36.16, radiusM: 4000 },
  { name: "الحميدية", lat: 34.718, lng: 35.94, radiusM: 4000 }
];

const GOOGLE_TYPES = [
  "restaurant",
  "cafe",
  "bakery",
  "hotel",
  "lodging",
  "mosque",
  "hospital",
  "pharmacy",
  "supermarket",
  "shopping_mall",
  "store",
  "tourist_attraction",
  "park",
  "gas_station",
  "bus_station",
  "university",
  "school",
  "bank"
];

const TYPE_KIND = {
  restaurant: "مطعم",
  cafe: "مقهى",
  bakery: "مخبز",
  hotel: "فندق",
  lodging: "منتجع",
  mosque: "جامع",
  hospital: "مشفى",
  pharmacy: "صيدلية",
  supermarket: "محل",
  shopping_mall: "سوق",
  store: "محل",
  tourist_attraction: "معلم",
  park: "معلم",
  gas_station: "محطة",
  bus_station: "معلم",
  university: "معلم",
  school: "معلم",
  bank: "محل"
};

function googleKey() {
  return (
    process.env.GOOGLE_PLACES_API_KEY?.trim() ||
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    ""
  );
}

function kindFromTypes(types = [], primary) {
  if (primary && TYPE_KIND[primary]) return TYPE_KIND[primary];
  for (const t of types) {
    if (TYPE_KIND[t]) return TYPE_KIND[t];
  }
  return "مكان";
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Nearby Search (New) — دائرة حول نقطة.
 */
async function googleNearby({ lat, lng, radiusM, includedTypes, apiKey }) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchNearby", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType"
    },
    body: JSON.stringify({
      languageCode: "ar",
      regionCode: "SY",
      maxResultCount: 20,
      includedTypes,
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: radiusM
        }
      }
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || `Google Nearby ${res.status}`;
    throw new Error(msg);
  }
  return Array.isArray(body.places) ? body.places : [];
}

/**
 * Text Search (New) — استعلامات عربية/إنجليزية.
 */
async function googleTextSearch({ textQuery, lat, lng, radiusM, apiKey }) {
  const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask":
        "places.id,places.displayName,places.formattedAddress,places.location,places.types,places.primaryType"
    },
    body: JSON.stringify({
      textQuery,
      languageCode: "ar",
      regionCode: "SY",
      maxResultCount: 20,
      locationBias: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: radiusM
        }
      }
    })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || `Google TextSearch ${res.status}`;
    throw new Error(msg);
  }
  return Array.isArray(body.places) ? body.places : [];
}

function mapGooglePlace(p) {
  const name = p?.displayName?.text || p?.displayName?.text || null;
  if (!name || String(name).trim().length < 2) return null;
  const types = Array.isArray(p.types) ? p.types : [];
  return {
    name: String(name).trim().slice(0, 120),
    aliases: [],
    kind: kindFromTypes(types, p.primaryType),
    area: typeof p.formattedAddress === "string" ? p.formattedAddress.split(",")[0]?.trim()?.slice(0, 80) : undefined,
    lat: p.location?.latitude,
    lng: p.location?.longitude,
    placeId: typeof p.id === "string" ? p.id : undefined,
    source: "google",
    hits: 1,
    updatedAt: new Date().toISOString()
  };
}

/**
 * مزامنة من Google Places حول طرطوس.
 */
export async function syncFromGooglePlaces({ onProgress } = {}) {
  const apiKey = googleKey();
  if (!apiKey) {
    throw new Error(
      "مطلوب مفتاح Google Places: ضع GOOGLE_PLACES_API_KEY أو GOOGLE_MAPS_API_KEY في .env (Places API New مفعّل)"
    );
  }

  /** @type {Map<string, object>} */
  const byKey = new Map();
  const add = (row) => {
    if (!row?.name) return;
    const key = row.placeId || row.name.trim().toLowerCase();
    if (!byKey.has(key)) byKey.set(key, row);
  };

  const typeBatches = [];
  for (let i = 0; i < GOOGLE_TYPES.length; i += 3) {
    typeBatches.push(GOOGLE_TYPES.slice(i, i + 3));
  }

  for (const center of SEARCH_CENTERS) {
    for (const includedTypes of typeBatches) {
      onProgress?.(`Google Nearby ${center.name} [${includedTypes.join(",")}]`);
      try {
        const places = await googleNearby({
          lat: center.lat,
          lng: center.lng,
          radiusM: center.radiusM,
          includedTypes,
          apiKey
        });
        for (const p of places) add(mapGooglePlace(p));
      } catch (error) {
        onProgress?.(`تخطي Nearby ${center.name}: ${error instanceof Error ? error.message : error}`);
      }
      await sleep(250);
    }

    const queries = [
      `مطاعم ${center.name}`,
      `فنادق ${center.name}`,
      `مقاهي ${center.name}`,
      `صيدليات ${center.name}`,
      `مساجد ${center.name}`,
      `landmarks ${center.name} Tartous`
    ];
    for (const textQuery of queries) {
      onProgress?.(`Google Text «${textQuery}»`);
      try {
        const places = await googleTextSearch({
          textQuery,
          lat: center.lat,
          lng: center.lng,
          radiusM: center.radiusM,
          apiKey
        });
        for (const p of places) add(mapGooglePlace(p));
      } catch (error) {
        onProgress?.(`تخطي Text: ${error instanceof Error ? error.message : error}`);
      }
      await sleep(250);
    }
  }

  return [...byKey.values()];
}

/**
 * احتياطي مجاني: OpenStreetMap Overpass لطرطوس.
 */
export async function syncFromOpenStreetMap({ onProgress } = {}) {
  onProgress?.("OpenStreetMap Overpass…");
  const query = `
[out:json][timeout:90];
(
  node["amenity"~"restaurant|cafe|fast_food|pharmacy|hospital|clinic|place_of_worship|fuel|bank|school|university|bus_station"](34.70,35.80,35.25,36.35);
  node["tourism"~"hotel|guest_house|attraction|museum|viewpoint"](34.70,35.80,35.25,36.35);
  node["shop"~"supermarket|mall|convenience|bakery"](34.70,35.80,35.25,36.35);
  way["amenity"~"restaurant|cafe|hospital|place_of_worship"](34.70,35.80,35.25,36.35);
  way["tourism"~"hotel|attraction"](34.70,35.80,35.25,36.35);
);
out center tags;
`.trim();

  const endpoints = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://overpass.openstreetmap.ru/cgi/interpreter"
  ];

  let data = null;
  let lastError = null;
  for (const url of endpoints) {
    try {
      onProgress?.(`Overpass عبر ${url.split("/")[2]}…`);
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          Accept: "application/json"
        },
        body: `data=${encodeURIComponent(query)}`
      });
      if (!res.ok) {
        lastError = new Error(`Overpass ${res.status}`);
        await sleep(1500);
        continue;
      }
      const body = await res.json().catch(() => null);
      if (!body?.elements) {
        lastError = new Error("Overpass empty");
        continue;
      }
      data = body;
      break;
    } catch (error) {
      lastError = error;
      await sleep(1000);
    }
  }
  if (!data) throw lastError || new Error("Overpass failed");

  const amenityKind = {
    restaurant: "مطعم",
    cafe: "مقهى",
    fast_food: "مطعم",
    pharmacy: "صيدلية",
    hospital: "مشفى",
    clinic: "مشفى",
    place_of_worship: "جامع",
    fuel: "محطة",
    bank: "محل",
    school: "معلم",
    university: "معلم",
    bus_station: "معلم"
  };
  const tourismKind = {
    hotel: "فندق",
    guest_house: "فندق",
    attraction: "معلم",
    museum: "معلم",
    viewpoint: "معلم"
  };
  const shopKind = {
    supermarket: "محل",
    mall: "سوق",
    convenience: "محل",
    bakery: "مخبز"
  };

  const places = [];
  for (const el of data.elements || []) {
    const tags = el.tags || {};
    const name = tags.name || tags["name:ar"] || tags["name:en"];
    if (!name || String(name).trim().length < 2) continue;
    const kind =
      amenityKind[tags.amenity] ||
      tourismKind[tags.tourism] ||
      shopKind[tags.shop] ||
      "مكان";
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lng;
    places.push({
      name: String(name).trim().slice(0, 120),
      aliases: tags["name:en"] && tags["name:en"] !== name ? [String(tags["name:en"]).slice(0, 80)] : [],
      kind,
      area: tags["addr:suburb"] || tags["addr:city"] || undefined,
      lat,
      lng,
      placeId: el.type && el.id ? `osm:${el.type}/${el.id}` : undefined,
      source: "osm",
      hits: 1,
      updatedAt: new Date().toISOString()
    });
  }
  return places;
}

/**
 * دمج وحفظ ملف الخريطة.
 * @param {'google'|'osm'|'auto'} source
 */
export async function syncMapPlaces(source = "auto", { onProgress } = {}) {
  let places = [];
  let used = source;

  if (source === "google" || (source === "auto" && googleKey())) {
    used = "google";
    places = await syncFromGooglePlaces({ onProgress });
  } else if (source === "osm" || source === "auto") {
    used = "osm";
    places = await syncFromOpenStreetMap({ onProgress });
  } else {
    throw new Error("لا يوجد مصدر مزامنة");
  }

  // إزالة التكرار بالاسم
  const uniq = new Map();
  for (const p of places) {
    const key = String(p.name)
      .trim()
      .replace(/[ًٌٍَُِّْـ]/gu, "")
      .replace(/[إأآٱ]/gu, "ا")
      .replace(/ة/gu, "ه")
      .toLowerCase();
    if (!uniq.has(key)) uniq.set(key, p);
  }
  const list = [...uniq.values()].sort((a, b) => a.name.localeCompare(b.name, "ar"));

  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const payload = {
    syncedAt: new Date().toISOString(),
    source: used,
    count: list.length,
    places: list
  };
  fs.writeFileSync(MAP_PLACES_FILE, JSON.stringify(payload, null, 2), "utf8");
  onProgress?.(`تم حفظ ${list.length} مكان من ${used} → ${MAP_PLACES_FILE}`);
  return payload;
}

/** @type {Array<object> | null} */
let mapCache = null;

export function loadMapPlaces(force = false) {
  if (mapCache && !force) return mapCache;
  try {
    if (!fs.existsSync(MAP_PLACES_FILE)) {
      mapCache = [];
      return mapCache;
    }
    const raw = JSON.parse(fs.readFileSync(MAP_PLACES_FILE, "utf8"));
    mapCache = Array.isArray(raw?.places) ? raw.places : [];
  } catch {
    mapCache = [];
  }
  return mapCache;
}

export function reloadMapPlaces() {
  return loadMapPlaces(true);
}

/**
 * بحث حيّ عند ذكر مكان غير معروف (مع كاش بسيط).
 */
const liveCache = new Map();

export async function liveLookupPlace(query) {
  const q = String(query ?? "").trim();
  if (q.length < 3 || q.length > 80) return null;
  const apiKey = googleKey();
  if (!apiKey) return null;
  const cacheKey = q.toLowerCase();
  if (liveCache.has(cacheKey)) return liveCache.get(cacheKey);

  try {
    const places = await googleTextSearch({
      textQuery: `${q} طرطوس`,
      lat: 34.889,
      lng: 35.887,
      radiusM: 25000,
      apiKey
    });
    const mapped = places.map(mapGooglePlace).filter(Boolean);
    const best = mapped[0] || null;
    liveCache.set(cacheKey, best);
    if (liveCache.size > 200) {
      const first = liveCache.keys().next().value;
      liveCache.delete(first);
    }
    return best;
  } catch {
    liveCache.set(cacheKey, null);
    return null;
  }
}
