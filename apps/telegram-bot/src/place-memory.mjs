/**
 * ذاكرة أماكن تتعلم من طلبات الزبائن وتُحفظ محليًا.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeKnownPlace, TARTOUS_PLACES } from "./places-tartous.mjs";
import { loadMapPlaces, liveLookupPlace } from "./places-google.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(here, "../data");
const STORE_FILE = path.join(DATA_DIR, "learned-places.json");
const DEFAULT_DROPOFF = "......";

/** @type {{ places: Array<{ name: string, aliases: string[], hits: number, kind: string, updatedAt: string }> }} */
let cache = { places: [] };
let loaded = false;
let saveTimer = null;

function normKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/[ًٌٍَُِّْـ]/gu, "")
    .replace(/[إأآٱ]/gu, "ا")
    .replace(/ة/gu, "ه")
    .replace(/ى/gu, "ي")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function isBuiltin(name) {
  const key = normKey(String(name ?? "").replace(/\s*\([^)]*\)\s*$/u, ""));
  return TARTOUS_PLACES.some((p) => {
    const keys = [p.name, ...(p.aliases ?? [])].map(normKey);
    return keys.includes(key);
  });
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  try {
    if (!fs.existsSync(STORE_FILE)) {
      cache = { places: [] };
      return;
    }
    const raw = JSON.parse(fs.readFileSync(STORE_FILE, "utf8"));
    cache = {
      places: Array.isArray(raw?.places)
        ? raw.places
            .filter((p) => p && typeof p.name === "string" && p.name.trim().length >= 2)
            .map((p) => ({
              name: String(p.name).trim().slice(0, 120),
              aliases: Array.isArray(p.aliases)
                ? p.aliases.map((a) => String(a).trim()).filter(Boolean).slice(0, 12)
                : [],
              hits: Math.max(1, Number(p.hits) || 1),
              kind: typeof p.kind === "string" ? p.kind : "متعلم",
              updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : new Date().toISOString()
            }))
        : []
    };
  } catch (error) {
    console.error("[place-memory] load failed", error instanceof Error ? error.message : error);
    cache = { places: [] };
  }
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      // أبقِ الأكثر استخدامًا
      cache.places.sort((a, b) => b.hits - a.hits || a.name.localeCompare(b.name, "ar"));
      if (cache.places.length > 400) cache.places = cache.places.slice(0, 400);
      fs.writeFileSync(STORE_FILE, JSON.stringify(cache, null, 2), "utf8");
    } catch (error) {
      console.error("[place-memory] save failed", error instanceof Error ? error.message : error);
    }
  }, 400);
}

function usablePlace(value) {
  const text = String(value ?? "").trim();
  if (!text || text === DEFAULT_DROPOFF) return null;
  if (text.length < 2 || text.length > 120) return null;
  if (/^GPS\b/i.test(text)) return null;
  if (/^\d+(\.\d+)?\s*,\s*\d+/.test(text)) return null;
  return text;
}

/**
 * سجّل مكانًا من طلب مؤكد أو من استخراج ناجح.
 * @param {string | null | undefined} raw
 * @param {{ alias?: string | null }} [opts]
 */
export function rememberCustomerPlace(raw, opts = {}) {
  ensureLoaded();
  const usable = usablePlace(raw);
  if (!usable) return null;

  // تطابق تام فقط عند التعلم — العناوين التفصيلية تُحفظ كاملة
  const exact = normalizeKnownPlace(usable, { learned: cache.places, partial: false }) || usable;
  if (isBuiltin(exact) || isBuiltin(usable)) {
    if (normKey(usable) !== normKey(exact)) bumpLearned(exact, usable);
    else bumpLearned(exact);
    return exact;
  }

  bumpLearned(usable, opts.alias || null);
  return usable;
}

function bumpLearned(name, alias) {
  ensureLoaded();
  const key = normKey(name);
  let row = cache.places.find((p) => normKey(p.name) === key);
  if (!row) {
    row = {
      name: name.slice(0, 120),
      aliases: [],
      hits: 0,
      kind: "متعلم",
      updatedAt: new Date().toISOString()
    };
    cache.places.push(row);
  }
  row.hits += 1;
  row.updatedAt = new Date().toISOString();
  if (alias) {
    const a = String(alias).trim().slice(0, 80);
    if (a && normKey(a) !== normKey(row.name) && !row.aliases.some((x) => normKey(x) === normKey(a))) {
      row.aliases.push(a);
      if (row.aliases.length > 12) row.aliases = row.aliases.slice(-12);
    }
  }
  scheduleSave();
}

/** أماكن ديناميكية: خريطة (Google/OSM) + تعلّم الزبائن */
export function getExtraPlaces(limit = 200) {
  ensureLoaded();
  const merged = new Map();
  for (const p of loadMapPlaces()) {
    if (!p?.name) continue;
    const key = normKey(p.name);
    if (!merged.has(key)) {
      merged.set(key, {
        name: String(p.name).slice(0, 120),
        aliases: Array.isArray(p.aliases) ? p.aliases : [],
        kind: p.kind || "مكان",
        hits: Number(p.hits) || 1,
        source: p.source || "map"
      });
    }
  }
  for (const p of cache.places) {
    const key = normKey(p.name);
    const prev = merged.get(key);
    if (!prev) merged.set(key, { ...p, source: "learned" });
    else {
      merged.set(key, {
        ...prev,
        hits: Math.max(prev.hits || 1, p.hits || 1) + 1,
        aliases: [...new Set([...(prev.aliases || []), ...(p.aliases || [])])].slice(0, 12)
      });
    }
  }
  return [...merged.values()].sort((a, b) => (b.hits || 0) - (a.hits || 0)).slice(0, limit);
}

/** أماكن متعلّمة/خريطة مرتبة حسب الاستخدام — للتوافق مع الاستدعاءات الحالية */
export function getLearnedPlaces(limit = 80) {
  return getExtraPlaces(limit);
}

/**
 * طبّع مكان باستخدام الدليل الثابت + الخريطة + المتعلّم.
 * @param {string | null | undefined} raw
 */
export function resolvePlaceLabel(raw) {
  ensureLoaded();
  const usable = usablePlace(raw);
  if (!usable) return usable;
  return normalizeKnownPlace(usable, { learned: getExtraPlaces(400) }) || usable;
}

/**
 * إن بقي الاسم غامضًا جرّب Google Places حيًا (يتطلب مفتاح).
 * @param {string | null | undefined} raw
 */
export async function resolvePlaceLabelLive(raw) {
  const usable = usablePlace(raw);
  if (!usable) return usable;
  const local = resolvePlaceLabel(usable);
  if (local && normKey(local) !== normKey(usable)) return local;
  // إذا كان الاسم أصلًا معروفًا تمامًا
  if (isBuiltin(local) || getExtraPlaces(400).some((p) => normKey(p.name) === normKey(local))) {
    return local;
  }
  const hit = await liveLookupPlace(usable);
  if (hit?.name) {
    rememberCustomerPlace(hit.name, { alias: usable !== hit.name ? usable : null });
    return hit.name;
  }
  return local;
}

/**
 * سجّل من/إلى بعد تأكيد الطلب.
 * @param {{ pickup?: string | null, dropoff?: string | null }} order
 */
export function learnFromConfirmedOrder(order) {
  const pickup = rememberCustomerPlace(order?.pickup);
  const dropoff = rememberCustomerPlace(order?.dropoff);
  return { pickup, dropoff };
}
