/**
 * تعلّم الحارات والمعالم من خانة «من» (pickupAddress) في الطلبات.
 *
 * على السيرفر / محليًا:
 *   pnpm --filter @taxi/telegram-bot places:learn
 *   pnpm --filter @taxi/telegram-bot places:learn -- --days=30
 *   pnpm --filter @taxi/telegram-bot places:learn -- --apply
 *   pnpm --filter @taxi/telegram-bot places:learn -- --days=45 --min=2 --apply
 *
 * يحتاج DATABASE_URL في .env (نفس قاعدة الـ API).
 * افتراضي: تقرير فقط (dry-run). مع --apply يحدّث data/neighborhoods.json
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
  const out = { days: 30, min: 2, apply: false, limit: 5000, databaseUrl: null };
  for (const a of argv) {
    if (a === "--apply") out.apply = true;
    else if (a.startsWith("--days=")) out.days = Math.max(1, Number(a.slice(7)) || 30);
    else if (a.startsWith("--min=")) out.min = Math.max(1, Number(a.slice(6)) || 2);
    else if (a.startsWith("--limit=")) out.limit = Math.max(100, Number(a.slice(8)) || 5000);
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
  if (/مدرسة|ثانوية|إعدادية|ابتدائية/u.test(n)) return "مدرسة";
  if (/مشفى|مستشفى|مستوصف|عيادة/u.test(n)) return "مشفى";
  if (/دوار/u.test(n)) return "دوار";
  if (/سوق/u.test(n)) return "سوق";
  if (/مقهى|قهوة|كوفي|اسبريسو/u.test(n)) return "مقهى";
  if (/فندق|نزل/u.test(n)) return "فندق";
  if (/صيدلية/u.test(n)) return "صيدلية";
  if (/محطة|بانزين|وقود/u.test(n)) return "محطة";
  if (/فروج|فلافل|مطعم|معجنات|شاورما|بيتزا|برغر|برجر|مأكولات|مطبخ/u.test(n)) return "مطعم";
  if (/سوبر|بقالة|محل|كولبة|كولية/u.test(n)) return "محل";
  if (/شارع|جادة/u.test(n)) return "شارع";
  return "معلم";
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

function landmarkExists(neighborhood, landmarkName) {
  const lmKey = normKey(landmarkName);
  return (neighborhood.landmarks || []).some((l) => {
    const keys = [l.name, ...(l.aliases || [])].map(normKey);
    return keys.some((k) => k === lmKey || (k.length >= 4 && (lmKey.includes(k) || k.includes(lmKey))));
  });
}

function detectAreaInsideText(list, text) {
  const nText = normKey(text);
  let best = null;
  let bestLen = 0;
  for (const n of list) {
    const keys = [n.name, ...(n.aliases || [])].map(normKey).filter((k) => k.length >= 3);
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
  rest = cleanPlace(rest.replace(/^(?:ب|في|بال|على|عند|لعند)\s+/u, ""));
  return {
    neighborhood: best.neighborhood,
    landmark: rest.length >= 2 && normKey(rest) !== normKey(best.neighborhood.name) ? rest : null
  };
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

  const since = new Date(Date.now() - opts.days * 24 * 60 * 60 * 1000);
  console.log(`📥 جلب الطلبات منذ ${since.toISOString().slice(0, 10)} (آخر ${opts.days} يوم)...`);

  const { rows } = await client.query(
    `
    SELECT "pickupAddress" AS pickup, COUNT(*)::int AS cnt
    FROM "Order"
    WHERE "createdAt" >= $1
      AND "pickupAddress" IS NOT NULL
      AND LENGTH(TRIM("pickupAddress")) >= 2
    GROUP BY "pickupAddress"
    ORDER BY cnt DESC, pickup ASC
    LIMIT $2
    `,
    [since, opts.limit]
  );
  await client.end();

  if (!fs.existsSync(DATA_FILE)) {
    console.error("❌ ملف الأحياء غير موجود:", DATA_FILE);
    process.exit(1);
  }

  const rawFile = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  const neighborhoods = Array.isArray(rawFile.neighborhoods) ? rawFile.neighborhoods : [];

  const totals = {
    groups: rows.length,
    orders: rows.reduce((s, r) => s + Number(r.cnt || 0), 0),
    junk: 0,
    matchedAreaOnly: 0,
    matchedLandmark: 0,
    parsedDash: 0,
    unknown: 0,
    addedLandmarks: 0,
    skippedBelowMin: 0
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
      if (asArea && normKey(asArea.name) === normKey(pickup)) {
        totals.matchedAreaOnly += cnt;
        continue;
      }
      unknownFreq.set(pickup, (unknownFreq.get(pickup) || 0) + cnt);
      totals.unknown += cnt;
      samples.push({ pickup, cnt, status: "unknown" });
      continue;
    }

    if (!landmarkName || normKey(landmarkName) === normKey(areaName) || landmarkName.length < 2) {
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

  const unknownTop = [...unknownFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 80)
    .map(([pickup, count]) => ({ pickup, count }));

  const report = {
    generatedAt: new Date().toISOString(),
    since: since.toISOString(),
    days: opts.days,
    minCount: opts.min,
    applied: opts.apply,
    totals,
    proposals,
    unknownTop,
    note:
      "proposals = معالم مقترحة لحارات موجودة. unknownTop = نصوص من لم تُطابَق حارة — راجعها يدويًا أو أضف حارة ثم أعد التشغيل."
  };

  fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  if (opts.apply && totals.addedLandmarks > 0) {
    fs.writeFileSync(DATA_FILE, `${JSON.stringify(rawFile, null, 2)}\n`, "utf8");
  }

  console.log("");
  console.log("📊 ملخص تعلّم خانة «من»");
  console.log(`   مجموعات عناوين: ${totals.groups}`);
  console.log(`   مجموع طلبات: ${totals.orders}`);
  console.log(`   متجاهل (junk/شخصي/GPS): ${totals.junk}`);
  console.log(`   غير معروف حارة: ${totals.unknown}`);
  console.log(`   مقترحات معالم (عدّ ≥ ${opts.min}): ${proposals.length}`);
  console.log(`   ${opts.apply ? `تمت إضافة: ${totals.addedLandmarks}` : "وضع معاينة (بدون تعديل) — أضف --apply للتطبيق"}`);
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
  if (opts.apply) console.log(`💾 الأحياء: ${DATA_FILE}`);
}

main().catch((error) => {
  console.error("❌", error instanceof Error ? error.message : error);
  process.exit(1);
});
