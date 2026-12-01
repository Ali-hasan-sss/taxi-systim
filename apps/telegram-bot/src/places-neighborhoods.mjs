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

function levenshtein(a, b) {
  const s = String(a ?? "");
  const t = String(b ?? "");
  const n = s.length;
  const m = t.length;
  if (!n) return m;
  if (!m) return n;
  /** @type {number[]} */
  let prev = Array.from({ length: m + 1 }, (_, i) => i);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[m];
}

/** تشابه 0..1 بعد التطبيع */
export function placeSimilarity(a, b) {
  const x = normKey(a);
  const y = normKey(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) {
    const ratio = Math.min(x.length, y.length) / Math.max(x.length, y.length);
    return 0.82 + 0.17 * ratio;
  }
  const d = levenshtein(x, y);
  const maxLen = Math.max(x.length, y.length);
  return Math.max(0, 1 - d / maxLen);
}

function placeHead(text) {
  return String(text ?? "")
    .trim()
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .split(/\s*[—\-–]/u)[0]
    .trim();
}

/**
 * ابحث عن معلم بالاسم وأرجع الحارة التابعة له
 * @param {string | null | undefined} text
 * @returns {{ landmark: Landmark, neighborhood: Neighborhood } | null}
 */
export function findLandmarkWithArea(text) {
  const raw = placeHead(text);
  const nText = normKey(raw);
  if (!nText || nText.length < 2) return null;
  let best = null;
  let bestLen = 0;
  for (const n of getNeighborhoods()) {
    for (const lm of n.landmarks || []) {
      const keys = [lm.name, ...(lm.aliases || [])].map(normKey).filter((k) => k.length >= 2);
      for (const key of keys) {
        if (nText === key || (key.length >= 4 && nText.includes(key)) || (nText.length >= 4 && key.includes(nText))) {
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
 * اقتراحات عند اشتباه خطأ إملائي
 * @param {string | null | undefined} text
 * @param {number} [limit]
 * @returns {Array<{ label: string, landmark: string, neighborhood: string | null, score: number }>}
 */
export function suggestSimilarPlaces(text, limit = 3) {
  const raw = placeHead(text);
  const nText = normKey(raw);
  if (!nText || nText.length < 3) return [];

  /** @type {Array<{ label: string, landmark: string, neighborhood: string | null, score: number }>} */
  const scored = [];
  const seen = new Set();

  for (const n of getNeighborhoods()) {
    // أحياء
    for (const key of [n.name, ...(n.aliases || [])]) {
      const score = placeSimilarity(nText, key);
      if (score < 0.72) continue;
      const label = n.name;
      if (seen.has(normKey(label))) continue;
      seen.add(normKey(label));
      scored.push({ label, landmark: n.name, neighborhood: n.name, score });
    }
    for (const lm of n.landmarks || []) {
      for (const key of [lm.name, ...(lm.aliases || [])]) {
        const score = placeSimilarity(nText, key);
        if (score < 0.72) continue;
        const label = n.name ? `${lm.name} — ${n.name}` : lm.name;
        if (seen.has(normKey(lm.name))) continue;
        seen.add(normKey(lm.name));
        scored.push({
          label,
          landmark: lm.name,
          neighborhood: n.name || null,
          score
        });
        break;
      }
    }
  }

  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, "ar"));
  return scored.slice(0, Math.max(1, limit));
}

/**
 * ثبّت نص الانطلاق لمعلم/حي معروف إن أمكن
 * @param {string | null | undefined} text
 * @returns {{ pickup: string, precise: boolean, known: boolean } | null}
 */
export function resolveKnownPickup(text) {
  const hit = findLandmarkWithArea(text);
  if (hit?.landmark?.name) {
    const area = hit.neighborhood?.name;
    const pickup = area ? `${hit.landmark.name} — ${area}` : hit.landmark.name;
    return { pickup, precise: true, known: true };
  }
  const areaOnly = findNeighborhood(text);
  if (areaOnly?.name && normKey(placeHead(text)).length <= normKey(areaOnly.name).length + 2) {
    // نص قصير ≈ اسم حي فقط
    const head = normKey(placeHead(text));
    const keys = [areaOnly.name, ...(areaOnly.aliases || [])].map(normKey);
    if (keys.some((k) => k === head || head.includes(k) || placeSimilarity(head, k) >= 0.9)) {
      return { pickup: areaOnly.name, precise: false, known: true };
    }
  }
  return null;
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
