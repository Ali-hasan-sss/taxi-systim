/**
 * دليل أماكن محافظة طرطوس للبوت — أحياء، معالم، فنادق، مطاعم، فعاليات.
 * يُستخدم لتطبيع الأسماء وتغذية النموذج، مع إمكانية التعلم لاحقًا.
 * الحارات التفصيلية: data/neighborhoods.json عبر places-neighborhoods.mjs
 */

import { neighborhoodsAsPlaceList } from "./places-neighborhoods.mjs";

/** @typedef {{ name: string, aliases?: string[], kind: string, area?: string }} TartousPlace */

/** @type {TartousPlace[]} */
export const TARTOUS_PLACES = [
  // —— أحياء المدينة ——
  { name: "المنشية", aliases: ["منشية", "حي المنشية", "المنشيه"], kind: "حي" },
  { name: "البرانية", aliases: ["برانية", "حي البرانية", "البرانيه"], kind: "حي" },
  { name: "الغمقة", aliases: ["غمقة", "الغنقة", "غنقة", "دوار الغمقة", "دوار الغنقة"], kind: "حي" },
  { name: "الغمقة الشرقية", aliases: ["غمقة شرقية", "غمقة الشرقية", "الغنقة الشرقية", "غنقة شرقية"], kind: "حي" },
  { name: "الغمقة الغربية", aliases: ["غمقة غربية", "غمقة الغربية", "الغنقة الغربية"], kind: "حي" },
  { name: "الرابية", aliases: ["رابية", "حي الرابية"], kind: "حي" },
  { name: "الرمال", aliases: ["رمال", "حي الرمال"], kind: "حي" },
  { name: "الملعب", aliases: ["ملعب", "حي الملعب", "ملعب الباسل"], kind: "حي" },
  { name: "المحطة", aliases: ["محطة", "حي المحطة", "محطة الباصات"], kind: "حي" },
  { name: "المينا", aliases: ["مينا", "المينة", "مينة", "الميناء", "ميناء طرطوس"], kind: "حي" },
  { name: "الكرامة", aliases: ["كرامة", "حي الكرامة"], kind: "حي" },
  { name: "المشروع السادس", aliases: ["مشروع سادس", "المشروع 6"], kind: "حي" },
  { name: "الحمرات", aliases: ["حمرات", "حي الحمرات"], kind: "حي" },
  { name: "وادي الشاطر", aliases: ["وادي الشاطر", "الشاطر"], kind: "حي" },
  { name: "المدينة القديمة", aliases: ["طرطوس القديمة", "القلعة", "حي القلعة"], kind: "حي" },
  { name: "الكورنيش البحري", aliases: ["الكورنيش", "كورنيش", "كورنيش طرطوس", "الكورنيش البحري طرطوس"], kind: "معلم" },
  { name: "دوار النجمة", aliases: ["النجمة", "دوار نجمة"], kind: "معلم" },
  { name: "شارع هنانو", aliases: ["هنانو"], kind: "شارع" },
  { name: "حديقة الباسل", aliases: ["حديقة باسل", "حديقة الطرطوس"], kind: "معلم" },

  // —— جوامع ومساجد معروفة ——
  { name: "جامع المنى", aliases: ["جامع منى", "المنى"], kind: "جامع" },
  { name: "جامع التقوى", aliases: ["جامع تقوى", "التقوى", "جامت التقوى", "جامت تقوى"], kind: "جامع" },
  { name: "جامع خديجة", aliases: ["جامع السيدة خديجة"], kind: "جامع" },
  { name: "جامع المنصور", aliases: ["المنصور"], kind: "جامع", area: "البرانية" },

  // —— فنادق ومنتجعات ——
  { name: "فندق شاهين", aliases: ["شاهين", "برج شاهين", "منتجع شاهين", "فندق برج شاهين"], kind: "فندق" },
  { name: "منتجع جونادا", aliases: ["جونادا", "جنادا", "فندق جونادا"], kind: "منتجع" },
  { name: "هوليداي بيتش", aliases: ["holiday beach", "هولي داي بيتش"], kind: "منتجع" },
  { name: "فندق أنترادوس", aliases: ["انترادوس", "أنترودوس"], kind: "فندق" },
  { name: "فندق مارينا", aliases: ["مارينا", "marina hotel", "فندق المارينا"], kind: "فندق" },
  { name: "الرمال الذهبية", aliases: ["رمال ذهبية", "منتجعات الرمال الذهبية"], kind: "منطقة" },
  { name: "شاطئ الأحلام", aliases: ["الاحلام", "الكرنك"], kind: "شاطئ" },
  { name: "شاطئ الحميدية", aliases: ["الحميدية", "حميدية"], kind: "شاطئ" },
  { name: "بلو باي", aliases: ["blue bay", "منتجع بلو باي"], kind: "منتجع" },
  { name: "بالما بيتش", aliases: ["palma beach", "منتجع بالما"], kind: "منتجع" },
  { name: "الشاطئ الأخضر", aliases: ["شاطئ اخضر"], kind: "منتجع" },
  { name: "فندق السفراء", aliases: ["السفراء"], kind: "فندق" },

  // —— مطاعم ومقاهي مشهورة ——
  { name: "مطعم مسايا", aliases: ["مسايا", "massaya", "عند مسايا"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "مطعم الخواجا", aliases: ["الخواجا", "خواجا"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "مطعم اليم", aliases: ["اليم", "يم"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "مطعم البجعة", aliases: ["البجعة", "سوان", "swan"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "البيسترو", aliases: ["bistrot", "بسترو"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "طلة طرطوس", aliases: ["طلة"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "سلسبيلا", aliases: ["سلسبيلة"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "بوسيدون", aliases: ["poseidon"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "مطعم الصباح", aliases: ["الصباح"], kind: "مطعم", area: "المدينة القديمة" },
  { name: "بيليكان", aliases: ["البيليكان", "pelican"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "المجرة", aliases: ["galaxy", "جالاكسي"], kind: "مطعم", area: "الكورنيش البحري" },
  { name: "ماريسا", aliases: ["marisa"], kind: "مطعم" },
  { name: "نارة", aliases: ["nara"], kind: "مطعم", area: "جونادا" },
  { name: "أفريكانو", aliases: ["افريكانو", "africano"], kind: "مطعم" },
  { name: "فروج أبو علي", aliases: ["فروج ابو علي", "فروج أبو علي", "ابو علي الفروج"], kind: "مطعم", area: "الغمقة" },
  { name: "سوبرماركت دلول", aliases: ["دلول", "سوبر دلول", "دلول سوبرماركت"], kind: "محل" },
  { name: "سينما الكندي", aliases: ["الكندي", "سينما كندى", "سينما الكندى"], kind: "معلم" },
  { name: "بيت بو ناجي", aliases: ["بو ناجي", "بيت بوناجي", "بوناجي"], kind: "معلم" },
  { name: "بيت هالتي", aliases: ["هالتي", "بيت هالتي"], kind: "معلم" },
  {
    name: "مدرسة المتفوقين",
    aliases: ["المتفوقين", "مدرسة المتفوفين", "المتفوفين", "متفوقين"],
    kind: "معلم"
  },
  { name: "الشيخ سعد", aliases: ["شيخ سعد", "الشيخ سعد"], kind: "حي" },
  { name: "مستر برغر", aliases: ["مستر برجر", "mr burger"], kind: "مطعم", area: "هنانو" },
  { name: "معجنات فراس", aliases: ["فراس", "معجنات فراس البرانية"], kind: "مطعم", area: "البرانية" },
  { name: "اسبريسو حمادة", aliases: ["حمادة", "اسبريسو"], kind: "مقهى", area: "البرانية" },
  { name: "مطعم الميلاد", aliases: ["الميلاد"], kind: "مطعم", area: "الغمقة" },
  { name: "مطعم الزهراء", aliases: ["الزهراء"], kind: "مطعم" },
  { name: "تفاحتين", aliases: ["التفاحتين"], kind: "مطعم" },
  { name: "اليوشع", aliases: ["يوشع"], kind: "مطعم" },

  // —— تسوق وأسواق ——
  { name: "سوق طرطوس الشعبي", aliases: ["السوق الشعبي", "سوق الغمقة", "السوق"], kind: "سوق", area: "الغمقة" },
  { name: "المير", aliases: ["سوبرماركت المير", "المير سوبرماركت"], kind: "محل" },
  { name: "الهنكار", aliases: ["هنكار", "الهنجر", "هنجر", "الهنكر"], kind: "معلم", area: "الغمقة" },
  {
    name: "فلافل أبو غانم",
    aliases: ["فلافل ابو غانم", "ابو غانم", "أبو غانم", "فلافل غانم"],
    kind: "مطعم",
    area: "الغمقة الشرقية"
  },
  { name: "المشبكة", aliases: ["عالمشبكة", "شبكة"], kind: "محل" },

  // —— معالم أثرية / فعاليات ——
  { name: "كاتدرائية طرطوس", aliases: ["المتحف الوطني", "متحف طرطوس", "الكاتدرائية"], kind: "معلم" },
  { name: "جزيرة أرواد", aliases: ["أرواد", "ارواد", "جزيرة ارواد"], kind: "معلم" },
  { name: "عمريت", aliases: ["آثار عمريت"], kind: "معلم" },
  { name: "قلعة المرقب", aliases: ["المرقب"], kind: "معلم", area: "بانياس" },
  { name: "صافيتا", aliases: ["برج صافيتا", "البرج الأبيض"], kind: "مدينة" },
  { name: "بانياس", aliases: ["مدينة بانياس"], kind: "مدينة" },
  { name: "الدريكيش", aliases: ["دريكيش"], kind: "مصيف" },
  { name: "مشتى الحلو", aliases: ["مشتى", "مصيف مشتى الحلو"], kind: "مصيف" },
  { name: "الكفرون", aliases: ["كفرون"], kind: "مصيف" },
  { name: "القدموس", aliases: ["قدموس"], kind: "مصيف" },
  { name: "عين السن", aliases: ["نبع عين السن"], kind: "معلم" },
  { name: "حصن سليمان", aliases: ["بيتوكيكي"], kind: "معلم" },
  { name: "قلعة يحمور", aliases: ["يحمور", "حصن يحمور"], kind: "معلم" },
  { name: "الشيخ بدر", aliases: ["شيخ بدر"], kind: "مدينة" },
  { name: "الحميدية", aliases: ["بلدة الحميدية"], kind: "بلدة" },

  // —— مشافي ومرافق ——
  { name: "المشفى الوطني", aliases: ["مشفى طرطوس", "المستشفى الوطني", "مشفى الوطني"], kind: "مشفى" },
  { name: "مشفى الباسل", aliases: ["مشفى الأسد", "مشفى الاسد"], kind: "مشفى" },
  { name: "جامعة طرطوس", aliases: ["الجامعة"], kind: "معلم" },
  { name: "دوار الزراعة", aliases: ["الزراعة"], kind: "معلم" },
  { name: "دوار المحافظة", aliases: ["المحافظة"], kind: "معلم" },
  { name: "الكراج", aliases: ["كراج طرطوس", "كراج الباصات", "موقف الباصات"], kind: "معلم" }
];

const DEFAULT_DROPOFF = "......";
const BROAD_KINDS = new Set(["حي", "مدينة", "مصيف", "بلدة", "منطقة", "محافظة"]);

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

function allCatalogPlaces() {
  /** @type {TartousPlace[]} */
  const fromFile = neighborhoodsAsPlaceList().map((p) => ({
    name: p.name,
    aliases: p.aliases,
    kind: p.kind,
    area: p.area
  }));
  // ملف الحارات أولًا (أحدث/أدق)، ثم الدليل الثابت بدون تكرار الاسم
  const seen = new Set(fromFile.map((p) => normKey(p.name)));
  const merged = [...fromFile];
  for (const p of TARTOUS_PLACES) {
    const k = normKey(p.name);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push(p);
  }
  return merged;
}

/** @type {Map<string, TartousPlace>} */
let aliasIndex = new Map();
let aliasBuiltFor = 0;

function rebuildAliasIndex() {
  aliasIndex = new Map();
  for (const place of allCatalogPlaces()) {
    const keys = [place.name, ...(place.aliases ?? [])];
    for (const key of keys) {
      const n = normKey(key);
      if (n.length >= 2 && !aliasIndex.has(n)) aliasIndex.set(n, place);
    }
  }
  aliasBuiltFor = Date.now();
}

rebuildAliasIndex();

function ensureAliasIndex() {
  // إعادة بناء خفيفة عند تغيّر ملف الحارات (getNeighborhoods يحدّث الكاش)
  if (Date.now() - aliasBuiltFor > 3000) rebuildAliasIndex();
}

/**
 * طبّع اسم مكان معروف (أو أرجعه كما هو إن ما انطابق).
 * العناوين الطويلة التفصيلية تُترك كما هي؛ المختصرات تُوسَّع (مسايا→مطعم مسايا).
 * @param {string | null | undefined} raw
 * @param {{ learned?: Array<{ name: string, aliases?: string[] }>, partial?: boolean }} [opts]
 */
export function normalizeKnownPlace(raw, opts = {}) {
  ensureAliasIndex();
  const text = String(raw ?? "").trim();
  if (!text || text === DEFAULT_DROPOFF) return text || null;
  const nText = normKey(text);

  const direct = aliasIndex.get(nText);
  if (direct) return formatPlace(direct);

  for (const learned of opts.learned ?? []) {
    const keys = [learned.name, ...(learned.aliases ?? [])];
    if (keys.some((k) => normKey(k) === nText)) {
      return learned.name;
    }
  }

  // عنوان طويل مخصص — لا تطويه لحي عام
  const allowPartial = opts.partial !== false && nText.length <= 28;
  if (!allowPartial) return text;

  const candidates = [...allCatalogPlaces(), ...(opts.learned ?? [])].sort(
    (a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0)
  );
  for (const place of candidates) {
    const keys = [place.name, ...(place.aliases ?? [])]
      .map(normKey)
      .filter((k) => k.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const key of keys) {
      if (nText === key || nText.includes(key)) {
        // إذا النص أطول بكثير من المفتاح وفيه تفاصيل إضافية، أبقِ النص الأصلي
        if (nText.length > key.length + 6) return text;
        return place.area && place.kind !== "حي" ? `${place.name} (${place.area})` : place.name;
      }
    }
  }

  return text;
}

function formatPlace(place) {
  return place.area ? `${place.name} (${place.area})` : place.name;
}

/**
 * ابحث عن أماكن مذكورة داخل جملة حرّة.
 * @param {string} text
 * @param {{ learned?: Array<{ name: string, aliases?: string[] }> }} [opts]
 * @returns {string[]}
 */
export function findPlacesInText(text, opts = {}) {
  ensureAliasIndex();
  const raw = String(text ?? "").trim();
  if (!raw) return [];
  const nText = normKey(raw);
  const found = [];
  const foundKeys = [];
  const pool = [...allCatalogPlaces(), ...(opts.learned ?? [])].sort(
    (a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0)
  );
  for (const place of pool) {
    const keys = [place.name, ...(place.aliases ?? [])]
      .map(normKey)
      .filter((k) => k.length >= 4)
      .sort((a, b) => b.length - a.length);
    for (const key of keys) {
      if (!nText.includes(key)) continue;
      // لا تضف «الغمقة» إذا انمسكت قبلها «الغمقة الشرقية»
      if (foundKeys.some((k) => k.includes(key) || key.includes(k))) break;
      const label = place.area && place.kind !== "حي" ? `${place.name} (${place.area})` : place.name;
      if (!found.includes(label)) {
        found.push(label);
        foundKeys.push(normKey(place.name));
      }
      break;
    }
  }
  return found;
}

/**
 * هل المكان حي/مدينة/محافظة عامة يحتاج تحديد أدق؟
 * @param {string | null | undefined} name
 */
export function isBroadAreaPlace(name) {
  const raw = String(name ?? "").trim();
  if (!raw || raw === DEFAULT_DROPOFF || raw === "وجهة غير مذكورة") return false;
  // فيه تفاصيل إضافية (جنب، عند، شارع، بناء…)
  if (/(جنب|قرب|عند|شارع|بناء|طابق|دوار|مجمع|مقابل|فوق|تحت|بعد|قبل)|[,،\-—]/u.test(raw)) {
    return false;
  }
  ensureAliasIndex();
  const n = normKey(raw.replace(/\s*\([^)]*\)\s*$/u, ""));
  if (/^(طرطوس|محافظة\s*طرطوس)$/u.test(n)) return true;
  for (const place of allCatalogPlaces()) {
    if (!BROAD_KINDS.has(place.kind)) continue;
    const keys = [place.name, ...(place.aliases ?? [])].map(normKey);
    if (keys.includes(n)) return true;
  }
  // حي معروف بصيغة قصيرة بدون معلم
  if (/^(ال)?(منشيه|برانيه|غمقه|غنقه|رابيه|رمال|ملعب|محطه|مينا|ميناء|كرامه|حمرات)$/u.test(n)) {
    return true;
  }
  return false;
}

/**
 * ملخص مضغوط للنموذج (أحياء + أشهر معالم).
 * @param {Array<{ name: string, kind?: string, hits?: number }>} [learned]
 */
export function buildPlacesPromptDigest(learned = []) {
  ensureAliasIndex();
  const catalog = allCatalogPlaces();
  const byKind = (kind) =>
    catalog
      .filter((p) => p.kind === kind)
      .map((p) => p.name)
      .slice(0, 40)
      .join("، ");

  const fromMap = learned.filter((p) => p.source === "google" || p.source === "osm" || p.source === "map");
  const fromUsers = learned.filter((p) => !fromMap.includes(p));
  const learnedLine =
    fromUsers.length > 0
      ? `أماكن من الزبائن: ${fromUsers
          .slice(0, 30)
          .map((p) => p.name)
          .join("، ")}.`
      : "";
  const mapLine =
    fromMap.length > 0
      ? `أماكن من الخريطة (${fromMap.length}+): ${fromMap
          .slice(0, 50)
          .map((p) => p.name)
          .join("، ")}.`
      : "أماكن الخريطة: بعد المزامنة (Google Places أو OSM) تتوسّع القائمة تلقائيًا.";

  return [
    "نطاق الخدمة: محافظة طرطوس (مدينة طرطوس وريفها وبانياس وصافيتا والمصايف).",
    `أحياء (من neighborhoods.json + الدليل): ${byKind("حي")}.`,
    `معالم/شواطئ: ${[...catalog.filter((p) => ["معلم", "شاطئ", "منطقة", "شارع"].includes(p.kind))]
      .map((p) => p.name)
      .slice(0, 80)
      .join("، ")}.`,
    `فنادق/منتجعات: ${[...catalog.filter((p) => ["فندق", "منتجع"].includes(p.kind))]
      .map((p) => p.name)
      .join("، ")}.`,
    `مطاعم/مقاهي: ${[...catalog.filter((p) => ["مطعم", "مقهى"].includes(p.kind))]
      .map((p) => p.name)
      .slice(0, 60)
      .join("، ")}.`,
    `مدن/مصايف: ${[...catalog.filter((p) => ["مدينة", "مصيف", "بلدة"].includes(p.kind))]
      .map((p) => p.name)
      .join("، ")}.`,
    "إذا قال الزبون اسم مختصر معروف طبّعه للاسم الكامل. عند حي عام اقترح معالم من neighborhoods.json.",
    mapLine,
    learnedLine
  ]
    .filter(Boolean)
    .join("\n");
}
