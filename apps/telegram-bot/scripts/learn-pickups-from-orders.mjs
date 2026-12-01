/**
 * تعلّم الحارات والمعالم من خانة «من» (pickupAddress) في الطلبات.
 *
 * على السيرفر / محليًا (افتراضي = كل الطلبات، كل العناوين):
 *   pnpm --filter @taxi/telegram-bot places:learn
 *   pnpm --filter @taxi/telegram-bot places:learn -- --apply --scrub-weak --promote-unknown
 *   pnpm --filter @taxi/telegram-bot places:learn -- --days=30 --min=2   # آخر شهر فقط
 *   pnpm --filter @taxi/telegram-bot places:learn -- --all --min=1 --apply
 *
 * يحتاج DATABASE_URL في .env (نفس قاعدة الـ API).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function stripQuotes(value) {
  const t = String(value ?? "").trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return false;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = stripQuotes(trimmed.slice(eq + 1));
    const cur = stripQuotes(process.env[key] ?? "");
    if (!cur) process.env[key] = value;
  }
  return true;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const botRoot = path.resolve(here, "..");
const root = path.resolve(here, "../../..");
const apiRoot = path.resolve(root, "apps/api");

const ENV_CANDIDATES = [
  path.join(root, ".env"),
  path.join(root, ".env.production"),
  path.join(root, ".env.local"),
  path.join(apiRoot, ".env"),
  path.join(apiRoot, ".env.production"),
  path.join(apiRoot, ".env.local"),
  path.join(botRoot, ".env"),
  path.join(botRoot, ".env.production"),
  "/etc/taxi-office.env",
  "/var/www/taxi-systim/.env",
  "/var/www/taxi-systim/apps/api/.env"
];

const loadedEnvFiles = [];
for (const file of ENV_CANDIDATES) {
  if (loadEnvFile(file)) loadedEnvFiles.push(file);
}

const DATA_FILE = path.join(botRoot, "data/neighborhoods.json");
const REPORT_FILE = path.join(botRoot, "data/pickup-learn-report.json");

function parseArgs(argv) {
  // افتراضي: كل الطلبات عبر الزمن، بلا حد أقصى للعناوين، min=1
  const out = {
    days: 0,
    min: 1,
    limit: 0,
    apply: false,
    scrubWeak: false,
    promoteUnknown: false,
    promoteMin: 2,
    databaseUrl: null,
    all: true
  };
  for (const a of argv) {
    if (!a || a === "--") continue;
    if (a === "--apply") out.apply = true;
    else if (a === "--scrub-weak") out.scrubWeak = true;
    else if (a === "--promote-unknown") out.promoteUnknown = true;
    else if (a === "--all") {
      out.all = true;
      out.days = 0;
      out.limit = 0;
    } else if (a.startsWith("--days=")) {
      out.days = Math.max(0, Number(a.slice(7)) || 0);
      out.all = out.days === 0;
    } else if (a.startsWith("--min=")) out.min = Math.max(1, Number(a.slice(6)) || 1);
    else if (a.startsWith("--limit=")) out.limit = Math.max(0, Number(a.slice(8)) || 0);
    else if (a.startsWith("--promote-min=")) out.promoteMin = Math.max(1, Number(a.slice(14)) || 2);
    else if (a.startsWith("--database-url=")) out.databaseUrl = stripQuotes(a.slice("--database-url=".length));
  }
  return out;
}

function normKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/[ًٌٍَُِّْـ]/gu, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ة/gu, "ه")
    .replace(/ى/gu, "ي")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function cleanPlace(value) {
  return String(value ?? "")
    .trim()
    .replace(/^[،,.\s]+|[،,.\s]+$/gu, "")
    .replace(/\s+/g, " ");
}

function isJunkPickup(value) {
  const p = cleanPlace(value);
  if (!p || p.length < 2) return true;
  if (/^\.{2,}$|أقرب معلم|موقع الخريطة|موقعك الحالي|GPS|undefined|null/i.test(p)) return true;
  if (/^\d+(\.\d+)?\s*,\s*\d+(\.\d+)?$/.test(p)) return true;
  if (/^-?\d+\.\d{3,}/.test(p)) return true;
  if (/^(ال)?(تعرف|نفس|رقم|تواصل|سيارة|تكسي|طلب|تمام|مرحبا|مرجبا|اهلا|هلا)$/u.test(p)) return true;
  if (/^(بيت|دار|منزل)\s*(جدي|جدتي|عمي|عمتي|خالي|خالتي|اختي|اخوي|ابوي|امي)|^(بيتنا|دارنا|عندي|البيت)$/u.test(p)) {
    return true;
  }
  return false;
}

function guessKind(name) {
  const n = String(name ?? "");
  if (/جامع|مسجد/u.test(n)) return "جامع";
  if (/كنيسة/u.test(n)) return "كنيسة";
  if (/مدرسة|ثانوية|إعدادية|ابتدائية|معهد/u.test(n)) return "مدرسة";
  if (/مشفى|مستشفى|مستوصف|عيادة/u.test(n)) return "مشفى";
  if (/دوار/u.test(n)) return "دوار";
  if (/سوق|كراج|الكراج/u.test(n)) return "سوق";
  if (/مقهى|قهوة|كوفي|اسبريسو|كافيه/u.test(n)) return "مقهى";
  if (/(?:^|[\s])(?:فندق)(?![\u0621-\u064A])/u.test(n)) return "فندق";
  if (/صيدلية/u.test(n)) return "صيدلية";
  if (/محطة|بانزين|وقود/u.test(n)) return "محطة";
  if (/برج|مول/u.test(n)) return "معلم";
  if (/فروج|فلافل|مطعم|معجنات|شاورما|بيتزا|برغر|برجر|مأكولات|مطبخ|محمصة/u.test(n)) return "مطعم";
  if (/سوبر|بقالة|محل|كولبة|كولية/u.test(n)) return "محل";
  if (/شارع|جادة/u.test(n)) return "شارع";
  return "معلم";
}

/** معلم ضعيف/فضفاض ما ينضاف لوحده */
function isWeakLandmark(name) {
  const p = cleanPlace(name).replace(/[🔴🟡🟢⭐️✨📍]+/gu, "").trim();
  if (!p || p.length < 3) return true;
  if (p.length > 70) return true;
  if (/^(مول|صيدلية|روضة|مدرسة|جامع|مطعم|مقهى|سوق|دوار|برج|محطة|كراج|القديم|الجديد|مقابل|جانب)$/u.test(p)) {
    return true;
  }
  if (/^(خلف|ورا|قدام|مقابل|جنب|عند|قبل|بعد|نزلة|طلعة|باتجاه|مدخل)\b/u.test(p)) return true;
  if (/قبل\s+كازية|ب\s*\d+\s*بنايات|حديثة\s*ونضيفة|نظيفة|نضيفة/u.test(p)) return true;
  if (/^(حي|الحي)\s+/u.test(p) && p.split(/\s+/).length <= 2) return true;
  return false;
}

function splitPickup(raw) {
  const text = cleanPlace(raw);
  if (!text) return { landmark: null, areaHint: null, raw: text };

  // «معلم — حارة» أو «معلم - حارة»
  const dash = text.split(/\s*[—\-–]\s*/u).map(cleanPlace).filter(Boolean);
  if (dash.length >= 2) {
    return { landmark: dash[0], areaHint: dash.slice(1).join(" — "), raw: text };
  }

  // «حارة (معلم)»
  const paren = text.match(/^(.+?)\s*\(([^)]+)\)\s*$/u);
  if (paren) {
    return { landmark: cleanPlace(paren[2]), areaHint: cleanPlace(paren[1]), raw: text };
  }

  return { landmark: text, areaHint: null, raw: text };
}

function findNeighborhoodInFile(list, text) {
  const nText = normKey(text);
  if (!nText || nText.length < 2) return null;
  let best = null;
  let bestLen = 0;
  for (const n of list) {
    const keys = [n.name, ...(n.aliases || [])].map(normKey).filter((k) => k.length >= 3);
    for (const key of keys) {
      // تطابق صارم أكثر: مساواة أو النص يحتوي اسم الحارة كاملًا (مو العكس لأسماء قصيرة)
      const exact = nText === key;
      const textHasArea = nText.includes(key) && key.length >= 4;
      if (!(exact || textHasArea)) continue;
      if (key.length > bestLen) {
        best = n;
        bestLen = key.length;
      }
    }
  }
  return best;
}

function landmarkExists(neighborhood, landmarkName) {
  const lmKey = normKey(landmarkName);
  return (neighborhood.landmarks || []).some((l) => {
    const keys = [l.name, ...(l.aliases || [])].map(normKey);
    return keys.some((k) => k === lmKey || (k.length >= 4 && (lmKey.includes(k) || k.includes(lmKey))));
  });
}

function findLandmarkInFile(list, text) {
  const nText = normKey(
    String(text ?? "")
      .trim()
      .replace(/\s*\([^)]*\)\s*$/u, "")
      .split(/\s*[—\-–]/u)[0]
      .trim()
  );
  if (!nText || nText.length < 2) return null;
  let best = null;
  let bestLen = 0;
  for (const n of list) {
    for (const lm of n.landmarks || []) {
      const keys = [lm.name, ...(lm.aliases || [])].map(normKey).filter((k) => k.length >= 3);
      for (const key of keys) {
        if (nText === key || (key.length >= 4 && (nText.includes(key) || key.includes(nText)))) {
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

function detectAreaInsideText(list, text) {
  const nText = normKey(text);
  let best = null;
  let bestLen = 0;
  // كلمات عامة ممنوعة كمفتاح حارة داخل نص (تسبب تعلّم غلط)
  const bannedKeys = new Set(["مشفى", "مستشفى", "كراج", "الكراج", "محطة", "سوق", "دوار", "حي"]);
  for (const n of list) {
    const keys = [n.name, ...(n.aliases || [])]
      .map(normKey)
      .filter((k) => k.length >= 5 && !bannedKeys.has(k));
    for (const key of keys) {
      if (nText.includes(key) && key.length > bestLen) {
        best = { neighborhood: n, key };
        bestLen = key.length;
      }
    }
  }
  if (!best) return null;
  // شيل اسم الحارة من النص ليتبقى المعلم
  let rest = cleanPlace(text);
  const variants = [best.neighborhood.name, ...(best.neighborhood.aliases || [])].sort(
    (a, b) => b.length - a.length
  );
  for (const v of variants) {
    const re = new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
    rest = cleanPlace(rest.replace(re, " "));
  }
  rest = cleanPlace(
    rest
      .replace(/^(?:ب|في|بال|على|عند|لعند|حي)\s+/u, "")
      .replace(/\s+(?:خلف|ورا|قدام|مقابل|جنب)\s+/gu, " ")
  );
  if (!rest || rest.length < 3 || isWeakLandmark(rest)) {
    return { neighborhood: best.neighborhood, landmark: null };
  }
  return {
    neighborhood: best.neighborhood,
    landmark: normKey(rest) !== normKey(best.neighborhood.name) ? rest : null
  };
}

function ensureFamousArea(neighborhoods, name, aliases = [], landmarks = []) {
  let area = neighborhoods.find((n) => normKey(n.name) === normKey(name));
  if (!area) {
    area = { name, aliases, landmarks: [] };
    neighborhoods.push(area);
  }
  if (!Array.isArray(area.aliases)) area.aliases = [];
  for (const a of aliases) {
    if (!area.aliases.some((x) => normKey(x) === normKey(a))) area.aliases.push(a);
  }
  if (!Array.isArray(area.landmarks)) area.landmarks = [];
  for (const lm of landmarks) {
    if (!landmarkExists(area, lm.name)) {
      area.landmarks.push({
        name: lm.name,
        aliases: lm.aliases || [],
        kind: lm.kind || guessKind(lm.name)
      });
    }
  }
  return area;
}

function scrubWeakLandmarks(neighborhoods) {
  let removed = 0;
  for (const n of neighborhoods) {
    if (!Array.isArray(n.landmarks)) continue;
    const before = n.landmarks.length;
    n.landmarks = n.landmarks.filter((l) => l?.name && !isWeakLandmark(l.name));
    removed += before - n.landmarks.length;
  }
  return removed;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const databaseUrl = stripQuotes(opts.databaseUrl || process.env.DATABASE_URL || "");
  if (!databaseUrl) {
    console.error("❌ DATABASE_URL غير موجود.");
    console.error("الملفات التي جُرّبت:");
    for (const f of ENV_CANDIDATES) {
      console.error(`   ${fs.existsSync(f) ? "✓" : "·"} ${f}`);
    }
    console.error("");
    console.error("حل سريع على السيرفر:");
    console.error('  export DATABASE_URL="postgresql://USER:PASS@127.0.0.1:5432/taxi_office?schema=public"');
    console.error("  pnpm --filter @taxi/telegram-bot places:learn:apply");
    console.error("أو:");
    console.error('  pnpm --filter @taxi/telegram-bot places:learn -- --apply --database-url="postgresql://..."');
    process.exit(1);
  }
  if (loadedEnvFiles.length) {
    console.log(`🔐 env من: ${loadedEnvFiles.join(", ")}`);
  }

  let pg;
  try {
    pg = await import("pg");
  } catch {
    console.error("❌ حزمة pg غير متوفرة. من جذر المشروع: pnpm --filter @taxi/api add pg  أو pnpm install");
    process.exit(1);
  }

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();

  const useAllTime = !opts.days || opts.days <= 0 || opts.all;
  const since = useAllTime ? null : new Date(Date.now() - opts.days * 24 * 60 * 60 * 1000);
  console.log(
    useAllTime
      ? "📥 جلب كل عناوين «من» من كل الطلبات (بدون حد زمني)..."
      : `📥 جلب الطلبات منذ ${since.toISOString().slice(0, 10)} (آخر ${opts.days} يوم)...`
  );

  const params = [];
  let sql = `
    SELECT "pickupAddress" AS pickup, COUNT(*)::int AS cnt
    FROM "Order"
    WHERE "pickupAddress" IS NOT NULL
      AND LENGTH(TRIM("pickupAddress")) >= 2
  `;
  if (since) {
    params.push(since);
    sql += ` AND "createdAt" >= $${params.length}`;
  }
  sql += ` GROUP BY "pickupAddress" ORDER BY cnt DESC, pickup ASC`;
  if (opts.limit > 0) {
    params.push(opts.limit);
    sql += ` LIMIT $${params.length}`;
  }

  const { rows } = await client.query(sql, params);
  await client.end();
  console.log(`   عناوين فريدة: ${rows.length} — مجموع تكرار: ${rows.reduce((s, r) => s + Number(r.cnt || 0), 0)}`);

  if (!fs.existsSync(DATA_FILE)) {
    console.error("❌ ملف الأحياء غير موجود:", DATA_FILE);
    process.exit(1);
  }

  const rawFile = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const neighborhoods = Array.isArray(rawFile.neighborhoods) ? rawFile.neighborhoods : [];

  // بذور معالم/أحياء شائعة من طلبات طرطوس (حتى لو ما انذكرت بحارة)
  ensureFamousArea(neighborhoods, "وسط البلد", ["الوسط", "وسط طرطوس"], [
    { name: "دوار الساعة", aliases: ["دوار الساعه", "الساعة", "الساعه"], kind: "دوار" },
    { name: "دوار الفندارة", aliases: ["الفندارة", "فندارة"], kind: "دوار" },
    { name: "دوار الفقاسة", aliases: ["الفقاسة", "فقاسة"], kind: "دوار" },
    { name: "دوار السعدي", aliases: ["السعدي"], kind: "دوار" },
    { name: "البنك العربي", aliases: ["بنك عربي"], kind: "معلم" },
    { name: "البرج الأخضر", aliases: ["البرج الاخضر", "برج اخضر"], kind: "معلم" },
    { name: "برج شاهين", aliases: ["شاهين"], kind: "معلم" },
    { name: "سوق الهال", aliases: ["الهال"], kind: "سوق" },
    { name: "الإنشاءات", aliases: ["الانشاءات", "انشاءات"], kind: "معلم" },
    { name: "منير ديب", aliases: [], kind: "معلم" },
    { name: "المحكمة", aliases: ["محكمة طرطوس"], kind: "معلم" },
    { name: "سوق الباعة", aliases: ["الباعة"], kind: "سوق" },
    { name: "المنطقة الحرة", aliases: ["منطقه حره", "الحرة"], kind: "معلم" },
    { name: "التجمع الشرقي", aliases: [], kind: "معلم" },
    { name: "حي السجن", aliases: ["السجن"], kind: "معلم" }
  ]);
  ensureFamousArea(neighborhoods, "الكراج الجديد", ["كراج جديد", "باب الكراج الجديد", "كراج طرطوس"], []);
  ensureFamousArea(neighborhoods, "حي الغدير", ["الغدير", "غدير"], [
    { name: "معهد أوغاريت", aliases: ["معهد اوغاريت", "اوغاريت", "أوغاريت"], kind: "مدرسة" }
  ]);
  ensureFamousArea(neighborhoods, "المشافي", ["منطقة المشافي"], [
    { name: "مشفى الكندي", aliases: ["الكندي", "مشفى كندى"], kind: "مشفى" },
    { name: "المشفى الوطني", aliases: ["الوطني", "مشفى وطني"], kind: "مشفى" },
    { name: "مشفى المشرق", aliases: ["المشرق"], kind: "مشفى" },
    { name: "مشفى المنى", aliases: ["المنى", "منى"], kind: "مشفى" },
    { name: "مشفى الأطفال", aliases: ["الاطفال", "الأطفال"], kind: "مشفى" },
    { name: "مشفى التوليد", aliases: ["التوليد"], kind: "مشفى" },
    { name: "مشفى الباسل", aliases: ["الباسل"], kind: "مشفى" },
    { name: "مشفى الرازي", aliases: ["الرازي"], kind: "مشفى" },
    { name: "مشفى الحكمة", aliases: ["الحكمه", "الحكمة"], kind: "مشفى" },
    { name: "مشفى الطب الحديث", aliases: ["الطب الحديث", "طبي حديث", "الطبي الحديث"], kind: "مشفى" },
    { name: "مشفى جورية", aliases: ["جوريه", "جورية"], kind: "مشفى" }
  ]);
  ensureFamousArea(neighborhoods, "البورتو", ["بورتو", "porto"], []);
  ensureFamousArea(neighborhoods, "جامع الحسين", ["الحسين"], [
    { name: "جامع الحسين", aliases: [], kind: "جامع" }
  ]);
  ensureFamousArea(neighborhoods, "السكن الشبابي", ["سكن شبابي"], [
    { name: "السكن الشبابي الساحة الأولى", aliases: ["السكن الشبابي الساحة الاولى", "الساحة الاولى"], kind: "معلم" }
  ]);

  let scrubbed = 0;
  if (opts.scrubWeak || opts.apply) {
    scrubbed = scrubWeakLandmarks(neighborhoods);
  }

  const totals = {
    groups: rows.length,
    orders: rows.reduce((s, r) => s + Number(r.cnt || 0), 0),
    junk: 0,
    matchedAreaOnly: 0,
    matchedLandmark: 0,
    alreadyKnown: 0,
    parsedDash: 0,
    unknown: 0,
    addedLandmarks: 0,
    promotedUnknown: 0,
    scrubbedWeak: scrubbed,
    skippedBelowMin: 0,
    skippedWeak: 0
  };

  const byArea = new Map(); // areaName -> Map(landmark -> count)
  const unknownFreq = new Map();
  const samples = [];

  for (const row of rows) {
    const pickup = cleanPlace(row.pickup);
    const cnt = Number(row.cnt || 0);
    if (isJunkPickup(pickup)) {
      totals.junk += cnt;
      continue;
    }

    // معلم معروف مسبقًا بالملف → لا تعيد إضافته ولا تعتبره unknown
    const knownLm = findLandmarkInFile(neighborhoods, pickup);
    if (knownLm?.landmark?.name) {
      totals.alreadyKnown += cnt;
      continue;
    }

    const parts = splitPickup(pickup);
    let areaName = null;
    let landmarkName = null;

    if (parts.areaHint) {
      const area = findNeighborhoodInFile(neighborhoods, parts.areaHint);
      if (area) {
        areaName = area.name;
        landmarkName = parts.landmark;
        totals.parsedDash += cnt;
      }
    }

    if (!areaName) {
      const hit = detectAreaInsideText(neighborhoods, pickup);
      if (hit?.neighborhood) {
        areaName = hit.neighborhood.name;
        landmarkName = hit.landmark || (parts.areaHint ? parts.landmark : null);
        if (landmarkName) totals.matchedLandmark += cnt;
        else totals.matchedAreaOnly += cnt;
      }
    }

    if (!areaName) {
      const asArea = findNeighborhoodInFile(neighborhoods, pickup);
      if (asArea) {
        const head = normKey(pickup);
        const keys = [asArea.name, ...(asArea.aliases || [])].map(normKey);
        if (keys.some((k) => k === head)) {
          totals.matchedAreaOnly += cnt;
          continue;
        }
      }
      unknownFreq.set(pickup, (unknownFreq.get(pickup) || 0) + cnt);
      totals.unknown += cnt;
      samples.push({ pickup, cnt, status: "unknown" });
      continue;
    }

    if (!landmarkName || normKey(landmarkName) === normKey(areaName) || landmarkName.length < 3) {
      continue;
    }
    if (isWeakLandmark(landmarkName)) {
      totals.skippedWeak += cnt;
      continue;
    }

    if (!byArea.has(areaName)) byArea.set(areaName, new Map());
    const lmMap = byArea.get(areaName);
    lmMap.set(landmarkName, (lmMap.get(landmarkName) || 0) + cnt);
    samples.push({ pickup, cnt, status: "learn", area: areaName, landmark: landmarkName });
  }

  const proposals = [];
  for (const [areaName, lmMap] of byArea.entries()) {
    const area = neighborhoods.find((n) => n.name === areaName);
    if (!area) continue;
    if (!Array.isArray(area.landmarks)) area.landmarks = [];
    for (const [landmark, cnt] of [...lmMap.entries()].sort((a, b) => b[1] - a[1])) {
      if (cnt < opts.min) {
        totals.skippedBelowMin += 1;
        continue;
      }
      if (isWeakLandmark(landmark)) {
        totals.skippedWeak += 1;
        continue;
      }
      if (landmarkExists(area, landmark)) continue;
      const item = {
        area: areaName,
        landmark,
        count: cnt,
        kind: guessKind(landmark)
      };
      proposals.push(item);
      if (opts.apply) {
        area.landmarks.push({
          name: landmark,
          aliases: [],
          kind: item.kind
        });
        totals.addedLandmarks += 1;
      }
    }
  }

  const unknownAll = [...unknownFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([pickup, count]) => ({ pickup, count }));
  const unknownTop = unknownAll.slice(0, 100);

  // ترقية كل العناوين المجهولة المتكررة → معالم شائعة (مو بس أول 80)
  if (opts.promoteUnknown || opts.apply) {
    const famous = ensureFamousArea(neighborhoods, "معالم شائعة", ["معلم شائع"], []);
    for (const u of unknownAll) {
      if (u.count < opts.promoteMin) continue;
      if (isWeakLandmark(u.pickup)) continue;
      if (findLandmarkInFile(neighborhoods, u.pickup)) continue;
      if (findNeighborhoodInFile(neighborhoods, u.pickup)) {
        const area = findNeighborhoodInFile(neighborhoods, u.pickup);
        const head = normKey(u.pickup);
        const keys = [area.name, ...(area.aliases || [])].map(normKey);
        if (keys.some((k) => k === head)) continue;
      }
      if (landmarkExists(famous, u.pickup)) continue;
      famous.landmarks.push({
        name: u.pickup.slice(0, 120),
        aliases: [],
        kind: guessKind(u.pickup)
      });
      totals.promotedUnknown += 1;
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    since: since ? since.toISOString() : null,
    days: opts.days || "all",
    allTime: !since,
    minCount: opts.min,
    applied: opts.apply,
    scrubWeak: opts.scrubWeak,
    promoteUnknown: opts.promoteUnknown,
    totals,
    proposals,
    unknownTop,
    note:
      "proposals = معالم بحارة معروفة. unknownTop = من دون حارة. استخدم --scrub-weak لتنظيف الضعيف و--promote-unknown لترقية الشائع."
  };

  fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  if (opts.apply || opts.scrubWeak || opts.promoteUnknown) {
    rawFile.neighborhoods = neighborhoods;
    fs.writeFileSync(DATA_FILE, `${JSON.stringify(rawFile, null, 2)}\n`, "utf8");
  }

  console.log("");
  console.log("📊 ملخص تعلّم خانة «من»");
  console.log(`   مجموعات عناوين: ${totals.groups}`);
  console.log(`   مجموع طلبات: ${totals.orders}`);
  console.log(`   متجاهل (junk/شخصي/GPS): ${totals.junk}`);
  console.log(`   معروف مسبقًا بالملف: ${totals.alreadyKnown}`);
  console.log(`   غير معروف حارة: ${totals.unknown}`);
  console.log(`   مقترحات معالم (عدّ ≥ ${opts.min}): ${proposals.length}`);
  console.log(`   معالم ضعيفة متجاهلة: ${totals.skippedWeak}`);
  console.log(`   تنظيف ضعيف من الملف: ${totals.scrubbedWeak}`);
  console.log(`   ترقية unknowns (≥${opts.promoteMin}): ${totals.promotedUnknown}`);
  console.log(
    `   ${opts.apply ? `تمت إضافة معالم: ${totals.addedLandmarks}` : "وضع معاينة — للتطبيق: --apply [--scrub-weak]"}`
  );
  console.log("");
  if (proposals.length) {
    console.log("✨ أهم المقترحات:");
    for (const p of proposals.slice(0, 25)) {
      console.log(`   - [${p.count}] ${p.landmark} → ${p.area} (${p.kind})`);
    }
  }
  if (unknownTop.length) {
    console.log("");
    console.log("❓ أكثر العناوين بدون حارة معروفة:");
    for (const u of unknownTop.slice(0, 20)) {
      console.log(`   - [${u.count}] ${u.pickup}`);
    }
  }
  console.log("");
  console.log(`📄 التقرير: ${REPORT_FILE}`);
  if (opts.apply || opts.scrubWeak || opts.promoteUnknown) console.log(`💾 الأحياء: ${DATA_FILE}`);
}

main().catch((error) => {
  console.error("❌", error instanceof Error ? error.message : error);
  process.exit(1);
});
