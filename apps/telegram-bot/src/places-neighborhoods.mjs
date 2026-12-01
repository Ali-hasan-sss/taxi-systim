/**
 * دليل الحارات والمعالم من data/neighborhoods.json
 * عبّي الملف → البوت يطابق ويقترح معالم ضمن الحارة تلقائيًا.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.resolve(here, "../data/neighborhoods.json");

/** @typedef {{ name: string, aliases?: string[], kind?: string }} Landmark */
/** @typedef {{ name: string, aliases?: string[], landmarks?: Landmark[] }} Neighborhood */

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

/** @type {{ neighborhoods: Neighborhood[], loadedAt: number }} */
let cache = { neighborhoods: [], loadedAt: 0 };

function loadRaw() {
  try {
    if (!fs.existsSync(DATA_FILE)) return [];
    const raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    const list = Array.isArray(raw?.neighborhoods) ? raw.neighborhoods : [];
    return list
      .filter((n) => n && typeof n.name === "string" && n.name.trim().length >= 2)
      .map((n) => ({
        name: String(n.name).trim(),
        aliases: Array.isArray(n.aliases)
          ? n.aliases.map((a) => String(a).trim()).filter(Boolean)
          : [],
        landmarks: Array.isArray(n.landmarks)
          ? n.landmarks
              .filter((l) => l && typeof l.name === "string" && l.name.trim().length >= 2)
              .map((l) => ({
                name: String(l.name).trim(),
                aliases: Array.isArray(l.aliases)
                  ? l.aliases.map((a) => String(a).trim()).filter(Boolean)
                  : [],
                kind: typeof l.kind === "string" ? l.kind : "معلم"
              }))
          : []
      }));
  } catch (error) {
    console.error("[neighborhoods] load failed", error instanceof Error ? error.message : error);
    return [];
  }
}

/** يعيد تحميل الملف إذا تغيّر على القرص (كل طلب تقريبًا خفيف) */
export function getNeighborhoods() {
  try {
    const stat = fs.existsSync(DATA_FILE) ? fs.statSync(DATA_FILE) : null;
    const mtime = stat?.mtimeMs || 0;
    if (mtime && mtime === cache.loadedAt && cache.neighborhoods.length) {
      return cache.neighborhoods;
    }
    cache = { neighborhoods: loadRaw(), loadedAt: mtime || Date.now() };
    return cache.neighborhoods;
  } catch {
    return cache.neighborhoods.length ? cache.neighborhoods : loadRaw();
  }
}

/**
 * حوّل الدليل إلى قائمة أماكن متوافقة مع places-tartous / place-memory
 * @returns {Array<{ name: string, aliases: string[], kind: string, area?: string, source: string }>}
 */
export function neighborhoodsAsPlaceList() {
  const out = [];
  for (const n of getNeighborhoods()) {
    out.push({
      name: n.name,
      aliases: n.aliases || [],
      kind: "حي",
      source: "neighborhoods"
    });
    for (const lm of n.landmarks || []) {
      out.push({
        name: lm.name,
        aliases: lm.aliases || [],
        kind: lm.kind || "معلم",
        area: n.name,
        source: "neighborhoods"
      });
    }
  }
  return out;
}

/**
 * ابحث عن معلم بالاسم وأرجع الحارة التابعة له
 * @param {string | null | undefined} text
 * @returns {{ landmark: Landmark, neighborhood: Neighborhood } | null}
 */
export function findLandmarkWithArea(text) {
  const raw = String(text ?? "")
    .trim()
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .split(/\s*[—\-–]/u)[0]
    .trim();
  const nText = normKey(raw);
  if (!nText || nText.length < 2) return null;
  let best = null;
  let bestLen = 0;
  for (const n of getNeighborhoods()) {
    for (const lm of n.landmarks || []) {
      const keys = [lm.name, ...(lm.aliases || [])].map(normKey).filter((k) => k.length >= 2);
      for (const key of keys) {
        if (nText === key || (key.length >= 4 && nText.includes(key))) {
          if (key.length > bestLen) {
            best = { landmark: lm, neighborhood: n };
            bestLen = key.length;
          }
        }
      }
    }
  }
  return best;
}

/**
 * ابحث عن حارة بالاسم أو الاسم البديل
 * @param {string | null | undefined} text
 * @returns {Neighborhood | null}
 */
export function findNeighborhood(text) {
  const raw = String(text ?? "").trim();
  if (!raw) return null;
  // خذ أول جزء قبل — أو (
  const head = raw.split(/\s*[—\-–(]/u)[0].trim();
  const nText = normKey(head);
  if (!nText) return null;

  let best = null;
  let bestLen = 0;
  for (const n of getNeighborhoods()) {
    const keys = [n.name, ...(n.aliases || [])].map(normKey).filter((k) => k.length >= 2);
    for (const key of keys) {
      if (nText === key || nText.includes(key) || key.includes(nText)) {
        if (key.length > bestLen) {
          best = n;
          bestLen = key.length;
        }
      }
    }
  }
  return best;
}

/**
 * اقترح معالم ضمن حارة (للرد على «وين بالضبط؟»)
 * @param {string | null | undefined} areaText
 * @param {number} [limit]
 * @returns {string[]}
 */
export function suggestLandmarksInArea(areaText, limit = 8) {
  const n = findNeighborhood(areaText);
  if (!n?.landmarks?.length) return [];
  return n.landmarks.map((l) => l.name).slice(0, Math.max(1, limit));
}

/**
 * نص اقتراح جاهز للبوت
 * @param {string | null | undefined} areaText
 */
export function formatLandmarkSuggestions(areaText) {
  const names = suggestLandmarksInArea(areaText, 8);
  if (!names.length) return null;
  const list = names.map((n, i) => `${i + 1}) ${n}`).join("\n");
  return `معالم معروفة بـ ${findNeighborhood(areaText)?.name || areaText}:\n${list}\nاكتب اسم المعلم أو رقم من القائمة.`;
}

/**
 * إذا الزبون كتب رقم من قائمة الاقتراح
 * @param {string} text
 * @param {string | null | undefined} areaText
 */
export function pickSuggestedLandmark(text, areaText) {
  const names = suggestLandmarksInArea(areaText, 12);
  if (!names.length) return null;
  const t = String(text ?? "").trim();
  if (/^\d{1,2}$/u.test(t)) {
    const idx = Number(t) - 1;
    if (idx >= 0 && idx < names.length) return names[idx];
  }
  const nText = normKey(t);
  for (const n of getNeighborhoods()) {
    if (findNeighborhood(areaText)?.name !== n.name) continue;
    for (const lm of n.landmarks || []) {
      const keys = [lm.name, ...(lm.aliases || [])].map(normKey);
      if (keys.some((k) => k === nText || nText.includes(k) || k.includes(nText))) {
        return lm.name;
      }
    }
  }
  return null;
}

/** أسماء الحارات الرسمية للعرض */
export function listNeighborhoodNames() {
  return getNeighborhoods().map((n) => n.name);
}

/**
 * هل النص يطابق معلم معروف بأي حارة؟
 * @param {string | null | undefined} text
 */
export function isKnownLandmark(text) {
  return Boolean(findLandmarkWithArea(text));
}

/**
 * أضف معلم لحارة موجودة في neighborhoods.json (إن ما كان مضاف).
 * @param {string} landmarkName
 * @param {string} areaText
 * @param {string} [kind]
 * @returns {{ neighborhood: string, landmark: string, added: boolean } | null}
 */
export function learnLandmarkInNeighborhood(landmarkName, areaText, kind = "معلم") {
  const area = findNeighborhood(areaText);
  const landmark = String(landmarkName ?? "")
    .trim()
    .replace(/\s*[—\-–].*$/u, "")
    .trim()
    .slice(0, 120);
  if (!area?.name || !landmark || landmark.length < 2) return null;

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (error) {
    console.error("[neighborhoods] read for learn failed", error instanceof Error ? error.message : error);
    return null;
  }
  if (!raw || typeof raw !== "object") raw = {};
  if (!Array.isArray(raw.neighborhoods)) raw.neighborhoods = [];

  const target = raw.neighborhoods.find((n) => n && normKey(n.name) === normKey(area.name));
  if (!target) return null;
  if (!Array.isArray(target.landmarks)) target.landmarks = [];

  const lmKey = normKey(landmark);
  const exists = target.landmarks.some((l) => {
    if (!l?.name) return false;
    const keys = [l.name, ...(Array.isArray(l.aliases) ? l.aliases : [])].map(normKey);
    return keys.some((k) => k === lmKey || (k.length >= 4 && (lmKey.includes(k) || k.includes(lmKey))));
  });

  let added = false;
  if (!exists) {
    target.landmarks.push({
      name: landmark,
      aliases: [],
      kind: kind || "معلم"
    });
    added = true;
    try {
      fs.writeFileSync(DATA_FILE, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
      cache = { neighborhoods: [], loadedAt: 0 };
      getNeighborhoods();
    } catch (error) {
      console.error("[neighborhoods] write learn failed", error instanceof Error ? error.message : error);
      return null;
    }
  }

  return { neighborhood: area.name, landmark, added };
}
