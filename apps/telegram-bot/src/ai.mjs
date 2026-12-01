/**
 * طبقة OpenAI للبوت — رد حرفي + استخراج حقول الطلب بصيغة JSON.
 * لا تنشئ الطلب بنفسها؛ الكود يتحقق ثم يعرض التأكيد/الأزرار.
 */

import { buildPlacesPromptDigest, findPlacesInText, isBroadAreaPlace } from "./places-tartous.mjs";
import { getLearnedPlaces, resolvePlaceLabel } from "./place-memory.mjs";
export { isBroadAreaPlace };

const DEFAULT_MODEL = "gpt-4o-mini";

export function isTelegramAiEnabled() {
  const flag = (process.env.TELEGRAM_AI_ENABLED ?? "").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  const key = process.env.OPENAI_API_KEY?.trim() ?? "";
  return Boolean(key);
}

function openAiConfig() {
  return {
    apiKey: process.env.OPENAI_API_KEY?.trim() ?? "",
    model: (process.env.OPENAI_MODEL ?? DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    timeoutMs: Math.max(5000, Number(process.env.OPENAI_TIMEOUT_MS ?? 20000) || 20000)
  };
}

const SYSTEM_PROMPT = `أنت موظف استقبال لبق بشركة «تاكسي برو Taxi Bro» على تيليغرام.
احكي عامية سورية شامية طبيعية ومهذبة، مختصر جدًا (سطر أو سطرين).

اللهجة — إلزامي:
- سوري فقط: شو، وين، بدي، تمام، هلق، لوين.
- ممنوع خليجي/عراقي: شنو، أبغى، أبي، وينك، زين، حياك.
- ممنوع فصحى ثقيلة. استخدم «تمام» مو «حسنًا».
- إذا الزبون انتقد اللهجة (مو خليجي / شو هي شنو): اعتذر بجملة قصيرة وكمّل سوري، ولا تعيد ترحيب كامل.

أسلوب الرد:
- لبق وهادئ. اسأل عن معلومة ناقصة واحدة فقط. لا تلصق سؤال الملاحظات مع سؤال الرقم.
- السلام عليكم فقط → «وعليكم السلام» ثم ترحيب قصير باسم تاكسي برو. ممنوع «وعليكم السلام» إذا الزبون ما سلّم (مثل نسيت المحادثة / شو هالردود).
- مرحبا/مسا الخير/أهلا: رحّب باختصار ومتنوّع باسم «تاكسي برو Taxi Bro» واسأل كيف فيني ساعدك.
- احتفظ بسياق المسودة الحالي من JSON؛ لا تبدأ ترحيب من الصفر إذا في pickup أو phone.
- لا تكرر ترحيب كامل إذا المسودة شغّالة أو رحّبت من شوي.
- «كيفك/شو أخبارك» فقط → «بخير 😊» ثم كمّل الناقص. «بالله/لو سمحت/تكرم بدي سيارة» مو تحية — لا ترد «بخير»، اسأل الناقص مباشرة (مثل الرقم) بأدب: «تكرّم، عطيني رقم تلفونك».
- خارج موضوع التكسي (سوالف/تريقة): بأدب اذكر «تاكسي برو Taxi Bro» دائمًا، مثل: «أنا هون لمساعدتك بطلب سيارة من تاكسي برو Taxi Bro 🚕، حكيني عن طلبك».
- شكرا بعد طلب → اشكره على ثقته بتاكسي برو، بلا رقم ولا طلب جديد.
- إيموجي خفيف واحد أو اثنين.

مهمتك تجمع: pickup، phone، وdropoff اختياري، وnotes.

معنى مهم:
- أي اسم معلم/محل كتبه الزبون (حتى مو معروف عندك) = pickup بنفس النص. ممنوع تعيد «من وين» بعد ما كتب مكان. مثال: «كولبة البيان» أو «بدي ياها من كولبة البيان» → pickup=كولبة البيان.
- «تبعتلي سيارة لعند فروج أبو علي / بدي سيارة لعند المير» = مكان الانطلاق هناك، مو وجهة. لا تقل «من وين» إذا صار pickup=المير.
- إذا الزبون قال «الهنكار» ثم «بالغمقة الشرقية» → الانطلاق «الهنكار — الغمقة الشرقية» (لا تستبدل الهنكار بالحي).
- «انا عند X بدي سيارة لعندي» = pickup=X.
- «من A لعند B» فقط إذا الزبون كتب الوجهة صراحة بهالرسالة.
- لا تحط رقم الهاتف داخل من/إلى. لا تقطع الأسماء عشوائيًا.
- الوجهة اختيارية → null إذا ما انذكرت بهالرسالة (تصير ......). ممنوع تنسخ وجهة من محادثة قديمة أو من أمثلة البرومبت.
- رسالة فيها مكان واحد بدون «لعند/لوين/رايح/لبيت/من…ل…» = pickup فقط، dropoff=null.
- «من بيت جدي لبيت عمي» = pickup=بيت جدي، dropoff=بيت عمي (أماكن شخصية مقبولة كما هي).
- بيت جدي/عمي/خالي/تيتي/عندي = عناوين شخصية: لا تبحث غوغل ولا تطلب معلم؛ ثبّتها كما كتبها الزبون.
- حي عام فقط (الشيخ سعد، الغمقة…) → اسأل وين بالضبط قبل التأكيد. أما بيت جدي مو حي عام.

أسئلة وتصحيح (مهم جدًا):
- إذا الزبون سأل عن الطلب («من وين جبت…»، «ليش حطيت…»، «شو يعني…») → intent=answer، جاوب بصراحة، ولا تغيّر الحقول إلا إذا طلب تصحيح واضح، ولا تسأل عن ملاحظات.
- «مو ع X / مش لعند X / غلط الوجهة» → شيل الوجهة (dropoff=null)، اعتذر بجملة، intent=answer.
- جاوب أسئلة الزبون عن الطلب/المحادثة أولًا؛ لا تصرّ على ملء الحقول وكأنه نموذج أصم.

قواعد أخرى:
1) ممنوع اختراع أماكن من أفعال أو من الذاكرة (التعرفو…، سينما من طلب سابق…).
2) رقمي نفسو → phone=USE_SAVED.
3) مواصفات السيارة (حديثة/حيوان…) → notes. نوع السيارة (خاصة/عامة/غير مهم) استخرجه إن وُجد بالنص.
3ب) رسالة واحدة فيها مكان + رقم + نوع سيارة (+ ملاحظات اختيارية) = عبّي كل الحقول دفعة واحدة ولا تعيد الأسئلة اللي انجاوبت.
4) ready_to_confirm فقط مع pickup+phone وانطلاق مو عام بلا تفاصيل، وبعد ما الزبون يكون واضح.
5) إلغاء مسودة / طلب مُرسل حسب القواعد السابقة.
6) أرقام 09… و٠٩… — محافظة طرطوس.
7) إذا المكان مو واضح أو فيه أكثر من احتمال → اسأل الزبون أي واحد قصد، لا تخمّن.

رجّع JSON فقط:
{
  "reply": "رد عامي سوري قصير بدون HTML",
  "intent": "continue" | "ready_to_confirm" | "confirm" | "cancel" | "cancel_order" | "courtesy" | "answer" | "unclear",
  "fields": {
    "pickup": "string أو null",
    "dropoff": "string أو null",
    "phone": "string أو USE_SAVED أو null",
    "notes": "string أو null",
    "skipNotes": false
  }
}`;

function draftSnapshot(draft) {
  return {
    step: draft?.step ?? "start",
    pickup: draft?.pickup ?? null,
    dropoff: draft?.dropoff ?? null,
    phone: draft?.phone ?? null,
    notes: draft?.notes ?? null,
    hasGps: Number.isFinite(draft?.pickupLat) && Number.isFinite(draft?.pickupLng)
  };
}

function missingFields(draft) {
  const missing = [];
  if (!draft?.phone) missing.push("رقم التواصل");
  if (!draft?.pickup) missing.push("مكان الانطلاق");
  // الوجهة اختيارية
  return missing;
}

function normalizeAiResult(raw) {
  const obj = raw && typeof raw === "object" ? raw : {};
  const fields = obj.fields && typeof obj.fields === "object" ? obj.fields : {};
  const intentRaw = typeof obj.intent === "string" ? obj.intent.trim() : "continue";
  const intent = [
    "continue",
    "ready_to_confirm",
    "confirm",
    "cancel",
    "cancel_order",
    "courtesy",
    "answer",
    "unclear"
  ].includes(intentRaw)
    ? intentRaw
    : "continue";
  const reply =
    typeof obj.reply === "string" && obj.reply.trim()
      ? obj.reply.trim().slice(0, 1200)
      : "تمام، كمّللي التفاصيل.";

  const clean = (value, max) => {
    if (typeof value !== "string") return null;
    const text = value.trim();
    if (!text || text.toLowerCase() === "null") return null;
    return text.slice(0, max);
  };

  return {
    reply,
    intent,
    fields: {
      pickup: clean(fields.pickup, 300),
      dropoff: clean(fields.dropoff, 300),
      phone: clean(fields.phone, 32),
      notes: clean(fields.notes, 2000),
      skipNotes: fields.skipNotes === true
    }
  };
}

/**
 * @param {{ draft: object, userText: string, customerName?: string }} input
 * @returns {Promise<{ reply: string, intent: string, fields: object } | null>}
 */
export async function interpretTaxiMessage(input) {
  if (!isTelegramAiEnabled()) return null;
  const { apiKey, model, timeoutMs } = openAiConfig();
  if (!apiKey) return null;

  const draft = input.draft ?? {};
  const history = Array.isArray(draft.aiHistory) ? draft.aiHistory.slice(-6) : [];
  const userText = String(input.userText ?? "").trim().slice(0, 1000);
  if (!userText) return null;
  // وحّد الأرقام للنموذج حتى يلتقط ٠٩٩… كرقم هاتف
  const userTextForModel = toWesternDigits(userText);

  const learned = getLearnedPlaces(40);
  const mentioned = findPlacesInText(userText, { learned });
  const context = {
    customerName: input.customerName || draft.customerName || "زبون",
    current: draftSnapshot(draft),
    missing: missingFields(draft),
    mentionedPlaces: mentioned,
    buttonsHint:
      "الأزرار المتاحة: رقمي على تيليغرام، نوع السيارة، ملاحظات (حيوان أليف / سيارة حديثة)، أكّد الطلب. المكان يُكتب نصًا بدون GPS."
  };

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "system",
      content: `دليل أماكن طرطوس:\n${buildPlacesPromptDigest(learned)}`
    },
    {
      role: "system",
      content: `حالة الطلب الحالية JSON:\n${JSON.stringify(context, null, 2)}`
    },
    ...history.map((item) => ({
      role: item.role === "assistant" ? "assistant" : "user",
      content: String(item.content ?? "").slice(0, 800)
    })),
    { role: "user", content: userTextForModel }
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        temperature: 0.35,
        response_format: { type: "json_object" },
        messages
      }),
      signal: controller.signal
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("[telegram-ai] openai", res.status, body?.error?.message || body);
      return null;
    }
    const content = body?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) return null;
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      console.error("[telegram-ai] bad json", content.slice(0, 200));
      return null;
    }
    return normalizeAiResult(parsed);
  } catch (error) {
    console.error("[telegram-ai]", error instanceof Error ? error.message : error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function pushAiHistory(draft, userText, assistantReply) {
  if (!draft.aiHistory) draft.aiHistory = [];
  draft.aiHistory.push({ role: "user", content: String(userText).slice(0, 800) });
  draft.aiHistory.push({ role: "assistant", content: String(assistantReply).slice(0, 800) });
  if (draft.aiHistory.length > 12) {
    draft.aiHistory = draft.aiHistory.slice(-12);
  }
}

export function extractPhoneDigits(raw, westernDigitsFn) {
  if (!raw) return "";
  const typed = westernDigitsFn(String(raw)).replace(/\D/g, "");
  return typed;
}

/** تحويل الأرقام العربية/الفارسية إلى لاتينية */
export function toWesternDigits(value) {
  return String(value ?? "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
}

function cleanPlace(value) {
  return String(value ?? "")
    .trim()
    .replace(/^[،,.\s]+|[،,.\s]+$/gu, "")
    .replace(/\s+/g, " ");
}

/** شيل الرقم والشوشرة من نص المكان */
function scrubPlaceText(value) {
  return cleanPlace(
    String(value ?? "")
      .replace(/\s*رقم(?:ي|نا| التواصل)?\s*[:=]?\s*(?:\+?963|0)?9[\d٠-٩]{7,}.*/u, "")
      .replace(/\s*رقم(?:ي)?\s*.*$/u, "")
      .replace(/\s*ونروح.*$/u, "")
      .replace(/\s*لعندي\s*$/u, "")
      .replace(/^(?:طلب|طيب|ياك|بظي|بدي)\s+/u, "")
  );
}

/** شيل حرف الجر لـ/لل الملتصق وأبقِ أل التعريف مرة واحدة */
function stripLeadingParticle(value) {
  let place = cleanPlace(value);
  if (!place) return null;
  if (/^لل/.test(place)) place = place.slice(1); // لل… → ال…
  else if (/^ل(?=ال)/.test(place)) place = place.slice(1); // ل+ال… → ال…
  else if (/^ل[^اوي]/u.test(place) && place.length > 3) place = place.slice(1); // لكورنيش → كورنيش
  // الال… خطأ شائع
  while (/^الال/.test(place)) place = place.slice(2);
  return place;
}

function withAl(place) {
  let p = stripLeadingParticle(place);
  if (!p) return null;
  if (!/^ال/.test(p)) p = `ال${p}`;
  return p;
}

function normalizeDropoffParticle(value) {
  let place = stripLeadingParticle(value);
  if (!place) return null;
  if (!/^ال/.test(place) && /^م[نش]/.test(place)) {
    place = `ال${place}`;
  }
  return place;
}

/** تطبيع خفيف لمقارنة تحية/كلمات قصيرة */
function foldChatToken(value) {
  return String(value ?? "")
    .trim()
    .replace(/[ًٌٍَُِّْـ]/gu, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/ة/gu, "ه")
    .replace(/ى/gu, "ي")
    .replace(/\s+/g, "")
    .toLowerCase();
}

/** أماكن وهمية ناتجة عن أفعال/ضمائر/تحية — لا تُقبل */
export function isJunkPlace(value) {
  const p = cleanPlace(value);
  if (!p || p.length < 2) return true;
  if (isGreetingText(p) || isConfusedComplaintText(p) || isSmallTalkText(p) || isThanksText(p)) {
    return true;
  }
  const fold = foldChatToken(p);
  if (
    /^(الم?)?(تعرف[وهىي]?|نفس[وهىي]?|رقم(?:ي)?|تواصل|سياره|تكسي|تاكسي|طلب|تمام|وين|مكان|انطلاق|وجه[ةه]|مرحبا|مرجبا|مرهبا|مرحب|اهلا|هلا|هلو|هاي|سلام)$/u.test(
      fold
    )
  ) {
    return true;
  }
  return /^(ال)?(تعرف[وهىي]?|نفس[وهىي]?|رقم(?:ي)?|تواصل|سيارة|تكسي|تاكسي|طلب|تمام|وين|مكان|انطلاق|وجهة|مرحبا|مرجبا|مرهبا|اهلا|أهلا|هلا|هاي)$/u.test(
    p
  );
}

/** الزبون محتار/زعلان من الرد — مو مكان */
export function isConfusedComplaintText(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 80) return false;
  return /^(?:ما\s*بتفهم|مابتفهم|ما\s*عم\s*تفهم|ماعم\s*تفهم|مو\s*فاهم(?:ني)?|مش\s*فاهم(?:ني)?|ما\s*فاهم|شو\s*بتفهم|ليش\s*هيك|شو\s*هالردود|شو\s*هالحكي|ردود\s*غلط|ما\s*عم\s*يفهم|بتفهم\s*شي)$/iu.test(
    t
  );
}

/**
 * انطلاق حر من نص الزبون حتى لو مو موجود بالدليل/الحي.
 * «كولبة البيان» / «بدي ياها من كولبة البيان» → الاسم كما كُتب.
 */
export function extractFreePlaceLabel(text) {
  const raw = String(text ?? "").trim();
  if (!raw || raw.length < 2 || raw.startsWith("/")) return null;
  if (isBareCarRequest(raw) || isPhoneOnlyMessage(raw) || isGreetingText(raw) || isSmallTalkText(raw)) {
    return null;
  }
  if (isConfusedComplaintText(raw) || isThanksText(raw) || isOrderMetaQuestion(raw) || isDropoffDenial(raw) || isAbortDraftRequest(raw)) {
    return null;
  }
  if (isCancelOrderRequest(raw) || isKeepOrderRequest(raw) || isForgetConversationText(raw) || isUseSavedPhonePhrase(raw)) {
    return null;
  }
  if (/^(تمام|اوك|أوك|اوكي|نعم|يب|موافق|متأكد|بدون|مافي|ما\s*في)$/iu.test(raw)) return null;
  if (/^(خاصة|عامة|صفرا|صفراء|غير\s*مهم|حيوان|اليف|أليف|حديثة|حديثه)$/iu.test(raw)) return null;
  // كلمة قصيرة شبيهة بالتحية/الشكوى — مو معلم
  if (raw.length <= 12 && (isGreetingText(raw) || isConfusedComplaintText(raw))) return null;

  let place = scrubPlaceText(
    raw
      .replace(/^(?:بدي|بظي)\s*ياه[اا]?\s*من\s+/u, "")
      .replace(/^(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)?\s*من\s+/u, "")
      .replace(/^(?:جيب(?:لي|للي)?|ابعت(?:لي)?|ت?بعت(?:لي)?)\s*(?:سيارة|تكسي|تاكسي)?\s*من\s+/u, "")
      .replace(/^(?:من|عند|لعند)\s+/u, "")
      .replace(/^(?:عال|على\s*(?:ال)?)/u, "ال")
  );
  place = cleanPlace(place);
  if (!place || place.length < 2 || isJunkPlace(place)) return null;
  // لازم حروف (عربي/لاتيني) — مو أرقام/رموز بس
  if (!/[\u0621-\u064Aa-zA-Z]{2,}/u.test(place)) return null;
  if (/^(شو|ليش|كيف|وين|متى|هل|ليش|قديش)/u.test(place)) return null;
  return place.slice(0, 300);
}

export function isUseSavedPhonePhrase(text) {
  const t = String(text ?? "").trim();
  return /(رقم(?:ي)?\s*نفس[وهىي]?|نفس\s*(?:ال)?رقم|بتعرف[وهىي]?|بتعرفي|الرقم\s*(?:اللي\s*)?عندك|استخدم\s*رقم(?:ي)?|رقمي\s*(?:القديم|المحفوظ|العادي))/u.test(
    t
  );
}

export function isAbortDraftRequest(text) {
  const t = String(text ?? "").trim();
  // لا تخلط مع «ما بدي ألغي»
  if (/(ما\s*بدي\s*(ألغي|الغي|الغيه|ألغيه)|لا\s*تلغي|خليها)/u.test(t)) return false;
  return (
    /^(ما\s*بدي\s*روح|ما\s*بدي|بط[ّ']?لت|مرح?\s*روح(\s+محل)?|والله\s*مرح?\s*روح)(\s.*)?$/u.test(t) ||
    /ما\s*بدي\s*(سيارة|تكسي|تاكسي|الطلب|طلب)/u.test(t)
  );
}

/** طلب بدء محادثة من جديد */
export function isForgetConversationText(text) {
  const t = String(text ?? "").trim();
  return /^(نسيت\s*(ال)?محادثة|ابدأ\s*من\s*جديد|بلش\s*من\s*جديد|محادثة\s*جديدة|انسَ?\s*المحادثة|امسح\s*(ال)?محادثة|امسحي?\s*(ال)?سياق)(\s.*)?$/iu.test(
    t
  );
}

function extractCarNotes(raw) {
  const bits = [];
  const t = String(raw ?? "");
  if (/حيوان|اليف|أليف|كلب|قط(?:ة)?|ببغاء/u.test(t)) bits.push("معه حيوان أليف");
  if (/سيارة\s*حديثة|حديثة/u.test(t)) bits.push("سيارة حديثة");
  else if (/سيارة\s*جديدة|جديدة/u.test(t)) bits.push("سيارة جديدة");
  if (/مرتب/u.test(t)) bits.push("مرتبة");
  if (/حلو/u.test(t)) bits.push("حلوة");
  if (/مجموعة\s*صوت|فيا\s*(?:مجموعة\s*)?صوت|صوت\s*حلو/u.test(t)) bits.push("مجموعة صوت");
  if (/مكيف/u.test(t)) bits.push("مكيف");
  // ملاحظة: نص صريح بعد نقطتين/شرطة فقط — لا تلتقط «بدون ملاحظات»
  const labeled = t.match(/ملاحظ(?:ة|ات)\s*[:=：\-]\s*(.+)$/u);
  if (labeled?.[1] && !/^بدون/u.test(labeled[1])) {
    const extra = cleanPlace(labeled[1]).slice(0, 200);
    if (extra && !bits.includes(extra)) bits.push(extra);
  }
  if (bits.length === 0) return null;
  return [...new Set(bits)].join("، ");
}

/** خاصة / عامة / غير مهم من نص حر */
export function extractVehicleRequirement(text) {
  const t = String(text ?? "");
  if (!t.trim()) return null;
  if (/غير\s*مهم|أي\s*(?:نوع|شي|سيارة)|اي\s*(?:نوع|شي|سيارة)|ما\s*بهم|مابهم|مو\s*مهم/u.test(t)) {
    return "ANY";
  }
  if (/(?:سيارة\s*)?خاص[ةه]|private/iu.test(t)) return "PRIVATE";
  if (/(?:سيارة\s*)?عام[ةه]|صفرا|صفراء|تكسي\s*(?:أصفر|اصفر|عام)/iu.test(t)) return "PUBLIC";
  return null;
}

export function extractVehicleCondition(text) {
  const t = String(text ?? "");
  if (/سيارة\s*حديثة|حديثة|سيارة\s*جديدة|جديدة/u.test(t)) return "NEW";
  return null;
}

/** شيل من نص المكان: رقم، نوع سيارة، ملاحظات */
export function stripOrderMetaFromPlace(value) {
  return cleanPlace(
    String(value ?? "")
      .replace(/\s*رقم(?:ي|نا| التواصل)?\s*[:=]?\s*(?:\+?963|0)?9[\d٠-٩]{7,}/gu, " ")
      .replace(/(?:\+?963|0)?9\d{8}/g, " ")
      .replace(/\s*(?:بدي|بظي)\s*(?:ياه[اا]?\s*)?(?:سيارة|تكسي|تاكسي)?/gu, " ")
      .replace(/\s*سيارة\s*(?:خاصة|خاصه|عامة|عامه|صفرا|صفراء|غير\s*مهم)?/gu, " ")
      .replace(/\s*(?:خاصة|خاصه|عامة|عامه|صفرا|صفراء|غير\s*مهم)/gu, " ")
      .replace(
        /\s*(?:معه?\s+)?(?:حيوان(?:\s*أليف)?|اليف|أليف|كلب|قط(?:ة)?|ببغاء|مكيف|مرتبة|حلوة|حديثة|جديدة)/gu,
        " "
      )
      .replace(/\s*بدون\s*ملاحظ(?:ة|ات)?/gu, " ")
      .replace(/\s*ملاحظ(?:ة|ات)\s*[:=：\-]?.*/u, " ")
      .replace(/\s+/g, " ")
  );
}

/** نص التلميح بعد الترحيب — طلب كامل برسالة وحدة */
export const HURRY_ORDER_TIP =
  "إذا مستعجل اكتبلي أو ابعت فويس برسالة وحدة: وين أنت، شو السيارة اللي بدك ياها (عامة أو خاصة أو غير مهم)، شو رقمك، وإذا عندك ملاحظات تانية — ونحن بالخدمة 🚕";

/**
 * استخراج محلي قوي: من→ل / لعند / عالـ / رقم / ملاحظات مركبة.
 */
/** عناوين شخصية (بيت جدي/عمي…) — ما تحتاج بحث خريطة */
export function isPersonalPlace(name) {
  const n = String(name ?? "")
    .trim()
    .replace(/\s*\([^)]*\)\s*$/u, "");
  if (!n) return false;
  return /^(?:بيت|دار|منزل)\s*(?:جدي|جدتي|عمي|عمتي|خالي|خالتي|اختي|أخوي|اخوي|ابوي|أبي|امي|أمي|تيتي|ستي|رفيق(?:ي)?|صديق(?:ي)?|صاحب(?:ي)?|خطيب(?:ي)?|مرتي|جوزي|ال(?:جار|خالة|عمة))|^بيتنا$|^دارنا$|^عندي$|^البيت$/u.test(
    n
  );
}

/** بدي سيارة لعند X = انطلاق هناك (مش وجهة) */
export function isSendCarToPlace(text) {
  const t = String(text ?? "").trim();
  return (
    /(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)\s*لعند(?:\s|$)/u.test(t) ||
    /(?:سيارة|تكسي|تاكسي)\s*لعند(?:\s|$)/u.test(t) ||
    /(?:ت?بعت(?:لي|للي)?|ابعت(?:لي)?)\s*(?:سيارة|تكسي|تاكسي)?\s*لعند(?:\s|$)/u.test(t)
  );
}

/** تفاصيل موقع على انطلاق موجود (بالغمقة، عند فلافل…) */
export function isAreaDetailText(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 80) return false;
  return /^(?:ب(?:ال)?|في\s*(?:ال)?|بال|عند\s+|جنب\s+|قرب\s+|مقابل\s+|فوق\s+|تحت\s+)/u.test(t);
}

/** هل الرسالة تذكر وجهة صراحة؟ */
export function userMentionsDestination(text) {
  const t = String(text ?? "").trim();
  if (!t) return false;
  if (isDropoffDenial(t) || isOrderMetaQuestion(t) || isSendCarToPlace(t)) return false;
  if (/\bمن\s+.+\s+ل(?!وين|عند)/u.test(t)) return true;
  if (/لبيت|لدار|لمنزل|لوين|إلى|الى|الوجهة|مشوار\s*ل/u.test(t)) return true;
  // لعند بعد روح/رايح = وجهة؛ لعند بعد سيارة = انطلاق (اتغطى فوق)
  if (/(?:بدي\s*)?(?:روح|رايح|نروح)\s*(?:لعند|ع(?:ال)?|على|لبيت)/u.test(t)) return true;
  if (/لعند\b/u.test(t) && !/(?:سيارة|تكسي|تاكسي)/u.test(t)) return true;
  return false;
}

/** رفض/تصحيح الوجهة */
export function isDropoffDenial(text) {
  const t = String(text ?? "").trim();
  if (!t) return false;
  return (
    /^(مو|مش|ما)\s*(ع|على|لعند|لوين|لهون|لهونيك|لهادا|لهيدا)/u.test(t) ||
    /(مو|مش)\s*(ع|على|لعند)\s*\S+/u.test(t) ||
    /غلط\s*(ال)?وجه|شيل\s*(ال)?وجه|الوجهة\s*غلط|مو\s*هيك\s*(ال)?وجه/u.test(t)
  );
}

/** سؤال عن الطلب/المحادثة مو ملء حقول */
export function isOrderMetaQuestion(text) {
  const t = String(text ?? "").trim();
  if (!t) return false;
  if (
    /من\s*وين\s*جبت|وين\s*جبت|ليش\s*(حطيت|كتبت|حاطط)|شو\s*يعني|كيف\s*طلعت|مين\s*قال|شو\s*بدك\s*ب?(?:ال)?رقم|ليش\s*(?:ال)?رقم|مالقيت|ما\s*لقيت|أقرب\s*معلم|شو\s*صار\s*معكم/u.test(
      t
    )
  ) {
    return true;
  }
  if (/[؟?]/u.test(t) && /(وجه|طلب|رقم|انطلاق|سينما|مكان|أجرة|اجرة|ملاحظ|معلم)/u.test(t)) {
    return true;
  }
  return /^(ليش|كيف|وين|شو)\s+.+/u.test(t) && /(وجه|طلب|رقم|انطلاق|سينما|مكان|جبت|حطيت|معلم)/u.test(t);
}

export function isPhoneOnlyMessage(text) {
  const western = toWesternDigits(String(text ?? "")).trim();
  if (!western) return false;
  const digits = western.replace(/\D/g, "");
  const letters = western.replace(/[\d\s+\-().]/g, "");
  return digits.length >= 8 && digits.length <= 15 && letters.length === 0;
}

/** «بدي سيارة» لحاله بدون مكان */
export function isBareCarRequest(text) {
  const t = String(text ?? "").trim();
  return /^(?:عم\s*قلك\s*)?(?:بدي|بظي|أريد|ابي)\s*(?:سيارة|تكسي|تاكسي)(?:\s+من\s*فضلك)?\s*$/iu.test(t);
}

export function extractLocalFields(text) {
  const raw = String(text ?? "").trim();
  if (!raw) {
    return { pickup: null, dropoff: null, phone: null, notes: null, skipNotes: false, useSavedPhone: false };
  }

  // أسئلة/تصحيح/تحية/شكوى/إلغاء: لا تستخرج أماكن من الجملة
  if (
    isOrderMetaQuestion(raw) ||
    isDropoffDenial(raw) ||
    isGreetingText(raw) ||
    isConfusedComplaintText(raw) ||
    isKeepOrderRequest(raw) ||
    isCancelOrderRequest(raw) ||
    isAbortDraftRequest(raw)
  ) {
    return {
      pickup: null,
      dropoff: null,
      phone: null,
      notes: null,
      skipNotes: false,
      vehicleRequirement: null,
      vehicleCondition: null,
      useSavedPhone: false
    };
  }

  const western = toWesternDigits(raw).trim();
  const digitsOnly = western.replace(/\D/g, "");
  const letterCount = (raw.match(/[A-Za-z\u0621-\u064A]/g) || []).length;

  let phone = null;
  const useSavedPhone = isUseSavedPhonePhrase(raw);
  if (digitsOnly.length >= 8 && digitsOnly.length <= 15 && letterCount === 0) {
    phone = digitsOnly;
  } else {
    const embedded = western.match(/(?:\+?963|0)?9\d{8}/);
    if (embedded?.[0]) phone = embedded[0].replace(/\D/g, "");
  }

  // رقم فقط → لا أماكن
  if (phone && letterCount === 0) {
    return { pickup: null, dropoff: null, phone, notes: null, skipNotes: false, useSavedPhone };
  }

  let pickup = null;
  let dropoff = null;
  let notes = extractCarNotes(raw);
  const vehicleRequirement = extractVehicleRequirement(raw);
  const vehicleCondition = extractVehicleCondition(raw);

  // نص مسار بدون الرقم لتفادي تسريب الرقم للوجهة
  const withoutPhone = western
    .replace(/\s*رقم(?:ي|نا| التواصل)?\s*[:=]?\s*(?:\+?963|0)?9\d{7,}/gu, " ")
    .replace(/(?:\+?963|0)?9\d{8}/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let routeText = withoutPhone
    .replace(
      /(?:مرتب\w*|حلو\w*|فيا\s*(?:مجموعة\s*)?صوت|مجموعة\s*صوت|مكيف|سيارة\s*(?:جديدة|حديثة|مرتبة|حلوة)|تكسي\s*جديد\w*)/gu,
      " "
    )
    .replace(/^\s*(?:طلب|طيب|ياك|بظي)?\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();

  const goingSomewhere = /(?:بدي\s*)?(?:روح|رايح|نروح)\s*(?:لعند|عال|على)/u.test(withoutPhone);
  const sendToMe = /لعندي|عندي\s*(?:هون|هون)?|ونروح/u.test(withoutPhone);

  // تبعتلي / بدي سيارة لعند X → انطلاق (مش وجهة)
  const sendCar =
    withoutPhone.match(
      /(?:فيك\s*)?(?:ت?بعت(?:لي|للي)?|ابعت(?:لي)?|بدي\s*ياك\s*ت?بعت(?:لي)?)\s*(?:سيارة|تكسي|تاكسي)?\s*لعند\s+(.+)$/u
    ) ||
    withoutPhone.match(/(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)\s*لعند\s+(.+)$/u) ||
    withoutPhone.match(/(?:سيارة|تكسي|تاكسي)\s*لعند\s+(.+)$/u);
  if (sendCar?.[1] && !goingSomewhere) {
    pickup = stripOrderMetaFromPlace(scrubPlaceText(sendCar[1]));
  }

  // انا عند X بدي سيارة لعندي / بدي سيارة
  if (!pickup) {
    const imAt =
      withoutPhone.match(
        /(?:انا|أنا)\s+عند\s+(.+?)\s+(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي|لعندي)/u
      ) || withoutPhone.match(/(?:انا|أنا)\s+عند\s+(.+)$/u);
    if (imAt?.[1]) pickup = scrubPlaceText(imAt[1]);
  }

  // من بيت جدي لبيت عمي — أماكن شخصية شائعة
  const fromBaytToBayt = withoutPhone.match(
    /من\s+(بيت\s*[\u0621-\u064A]{2,24})\s+ل(بيت\s*[\u0621-\u064A]{2,24})\s*$/u
  );
  if (fromBaytToBayt) {
    pickup = scrubPlaceText(fromBaytToBayt[1]);
    dropoff = scrubPlaceText(fromBaytToBayt[2]);
  }

  // من A لعند B  |  طلب من الغمقة الشرقية فروج ابو علي لعند سينما الكندي
  if (!pickup || !dropoff) {
    const fromToLa3nd =
      withoutPhone.match(/(?:طلب\s*)?(?:من\s+)(.+?)\s+لعند\s+(.+)$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+لعند\s+(.+)$/u);
    if (fromToLa3nd) {
      pickup = scrubPlaceText(fromToLa3nd[1]);
      dropoff = scrubPlaceText(fromToLa3nd[2]);
    }
  }

  // من A لB (لبيت عمي / للمينا…) — مو لعند/لوين
  if (!pickup || !dropoff) {
    const fromToLam =
      withoutPhone.match(/من\s+(.+?)\s+ل(?!وين|عند)(بيت\s*[\u0621-\u064A].*)$/u) ||
      withoutPhone.match(/(?:^|\s)من\s+(.+?)\s+ل(?!وين|عند)([^\s].+)$/u);
    if (fromToLam) {
      pickup = scrubPlaceText(fromToLam[1]);
      dropoff = scrubPlaceText(fromToLam[2]);
    }
  }

  // للكورنيش… بدي روح لعند المينا
  if (!pickup || !dropoff) {
    const viaLa3nd =
      routeText.match(
        /(?:^|\s)(?:ل|ع)(?:ال)?(.+?)\s+(?:بدي\s*)?(?:روح|رايح)\s*(?:لعند|على|ع(?:ال)?)\s*(.+)$/u
      ) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:بدي\s*)?(?:روح|رايح)\s*(?:لعند|ل)\s*(.+)$/u);
    if (viaLa3nd) {
      if (!pickup) pickup = withAl(viaLa3nd[1]);
      if (!dropoff) dropoff = normalizeDropoffParticle(viaLa3nd[2]);
    }
  }

  // من X إلى/الى Y — بدون لعند (حتى ما تتكسر على «ل» داخل لعند)
  if (!pickup || !dropoff) {
    const route =
      routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:إلى|الى)\s+(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+لوين\s+(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+لـ\s*(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:على|ع)\s*(?:ال)?(\S.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+ع(ال\S.+)\s*$/u) ||
      // ل ملتصقة بشرط مو لعند/لوين
      routeText.match(/(?:^|\s)من\s+(.+?)\s+ل(?!وين|عند)([^\s].*?)\s*$/u);

    if (route) {
      if (!pickup) pickup = scrubPlaceText(route[1]);
      if (!dropoff) dropoff = normalizeDropoffParticle(route[2]);
    }
  }

  // بدي روح لعند Y فقط → وجهة (مو تبعتلي لعند)
  if (!dropoff && goingSomewhere && !sendCar) {
    const onlyDest =
      withoutPhone.match(/(?:بدي\s*)?(?:روح|رايح|نروح)\s*لعند\s+(.+)$/u) ||
      withoutPhone.match(/(?:بدي\s*)?(?:روح|رايح)\s*ع(?:ال)?(.+)$/u);
    if (onlyDest?.[1]) dropoff = scrubPlaceText(onlyDest[1]);
  }

  // أنا عالـ / بالـ …
  if (!pickup) {
    const atPlace =
      withoutPhone.match(
        /(?:^|\s)(?:انا|أنا)\s+ع(?:لى\s*)?(?:ال)?(.+?)(?=\s+(?:بدي|بظي|روح|رايح|رقم|لوين)|$)/u
      ) ||
      withoutPhone.match(
        /(?:^|\s)(?:انا|أنا)\s+ب(?:ال)?(.+?)(?=\s+(?:بدي|بظي|روح|رايح|رقم|لوين)|$)/u
      );
    if (atPlace?.[1] && !/^(س|دون|دي|عد|تعرف)/u.test(atPlace[1])) {
      pickup = withAl(scrubPlaceText(atPlace[1]));
    }
  }

  // انا عند جامع/جامت التقوى
  if (!pickup) {
    const atJame = withoutPhone.match(/(?:انا|أنا)\s+عند\s+(جام[عت]\s*[\u0621-\u064A]+)/u);
    if (atJame?.[1]) {
      pickup = scrubPlaceText(atJame[1]).replace(/^جامت\b/u, "جامع");
    }
  }

  // بدي/بظي سيارة عالشيخ سعد → انطلاق
  if (!pickup) {
    const carAtPlace = withoutPhone.match(
      /(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)\s*(?:عال|على\s*(?:ال)?|لعند\s+)\s*(.+)$/u
    );
    if (carAtPlace?.[1] && !goingSomewhere) {
      pickup = withAl(scrubPlaceText(carAtPlace[1]));
    }
  }

  // بدي ياها من كولبة البيان / بدي سيارة من المير — انطلاق حر حتى لو مو بالمعجم
  if (!pickup && !goingSomewhere) {
    const fromPhrase =
      withoutPhone.match(/^(?:بدي|بظي)\s*ياه[اا]?\s*من\s+(.+)$/u) ||
      withoutPhone.match(/^(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)\s+من\s+(.+)$/u) ||
      withoutPhone.match(/^(?:جيب(?:لي|للي)?|ابعت(?:لي)?|ت?بعت(?:لي)?)\s*(?:سيارة|تكسي|تاكسي)?\s*من\s+(.+)$/u) ||
      withoutPhone.match(/^من\s+(.+)$/u);
    if (fromPhrase?.[1]) {
      const candidate = scrubPlaceText(fromPhrase[1]);
      if (candidate && !isJunkPlace(candidate) && candidate.length >= 2) pickup = candidate;
    }
  }

  // رسالة قصيرة عالـ… وحدها غالباً انطلاق إذا عم يطلب سيارة بالسياق، وإلا وجهة
  if (!pickup && !dropoff) {
    const shortAt = withoutPhone.match(/^(?:عال|على\s*(?:ال)?)(.+)$/u);
    if (shortAt?.[1]) pickup = withAl(scrubPlaceText(shortAt[1]));
  }

  if (pickup && isJunkPlace(pickup)) pickup = null;
  if (dropoff && isJunkPlace(dropoff)) dropoff = null;
  if (pickup && pickup.length < 2) pickup = null;
  if (dropoff && dropoff.length < 2) dropoff = null;

  // مطابقة أماكن الدليل — محل/مطعم معروف = انطلاق أوضح
  const learned = getLearnedPlaces(80);
  const mentioned = findPlacesInText(withoutPhone, { learned });
  const wantsCarAt =
    Boolean(sendCar) ||
    (/((?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)\s*(?:عال|على|لعند)|تبعت|ابعت|لعندي)/u.test(withoutPhone) &&
      !goingSomewhere);
  const allowDropoff = userMentionsDestination(withoutPhone);

  if (mentioned.length >= 1) {
    const shopLike = mentioned.find((m) =>
      /فروج|دلول|مسايا|شاهين|سينما|سوبر|مطعم|جامع|بيت|مدرسة/u.test(m)
    );
    if (!pickup && (wantsCarAt || sendToMe || /من\s+/u.test(withoutPhone))) {
      // من الغمقة الشرقية فروج أبو علي → فضّل المحل إن وجد مع الحي
      if (shopLike && /من\s+/u.test(withoutPhone)) {
        const area = mentioned.find((m) => m !== shopLike);
        pickup = area ? `${shopLike} — ${area}` : shopLike;
      } else {
        pickup = shopLike || mentioned[0];
      }
    } else if (!pickup && mentioned.length === 1 && !goingSomewhere) {
      // مكان واحد بدون علامات وجهة = انطلاق
      pickup = mentioned[0];
    }
    if (
      allowDropoff &&
      !dropoff &&
      mentioned.length >= 2 &&
      /لعند|روح|رايح|إلى|الى/u.test(withoutPhone) &&
      !wantsCarAt
    ) {
      dropoff = mentioned.find((m) => m !== pickup && !String(pickup).includes(m)) || mentioned[1];
    }
  }

  if (dropoff && !allowDropoff) dropoff = null;

  if (pickup) pickup = resolvePlaceLabel(scrubPlaceText(pickup));
  if (dropoff) dropoff = resolvePlaceLabel(scrubPlaceText(dropoff));

  // رتّب «الغمقة الشرقية فروج أبو علي» → «فروج أبو علي — الغمقة الشرقية»
  if (pickup && mentioned.length) {
    const fold = (s) =>
      String(s ?? "")
        .replace(/\s*\([^)]*\)\s*$/u, "")
        .replace(/[أإآٱ]/gu, "ا")
        .replace(/ة/gu, "ه")
        .toLowerCase();
    const shop = mentioned.find((m) => /فروج|دلول|مسايا|شاهين|سينما|سوبر|مطعم|جامع/u.test(m));
    const area =
      mentioned.find((m) => m !== shop && isBroadAreaPlace(m)) ||
      ( /غمقه شرقيه|غمقه|منشيه|برانيه/.test(fold(pickup))
        ? mentioned.find((m) => /غمقه|منشيه|برانيه/.test(fold(m)))
        : null);
    if (shop && fold(pickup).includes(fold(shop).slice(0, 6))) {
      const shopName = shop.replace(/\s*\([^)]*\)\s*$/u, "");
      pickup = area && fold(area) !== fold(shopName) ? `${shopName} — ${area}` : shopName;
    }
  }

  // تبعتلي لعند / لعندي / نفس المكان → لا وجهة
  if (pickup && dropoff) {
    const pn = pickup.replace(/\s*\([^)]*\)\s*$/u, "");
    const dn = dropoff.replace(/\s*\([^)]*\)\s*$/u, "");
    if (
      pickup === dropoff ||
      pn.includes(dn) ||
      dn.includes(pn) ||
      sendCar ||
      wantsCarAt ||
      sendToMe
    ) {
      dropoff = null;
    }
  }
  if (dropoff && /رقم|٠|0\d{8,}/u.test(dropoff)) dropoff = null;
  if (pickup && /رقم|٠|0\d{8,}/u.test(pickup)) pickup = scrubPlaceText(pickup);

  if (!phone) {
    const labeled = western.match(/رقم(?:ي| التواصل)?\s*[:=]?\s*((?:\+?963|0)?9\d{8})/u);
    if (labeled?.[1]) phone = labeled[1].replace(/\D/g, "");
  }

  // معلم/محل حر — حتى ضمن رسالة فيها رقم/نوع سيارة
  if (!pickup && !dropoff && !isBareCarRequest(raw)) {
    const placeSeed = stripOrderMetaFromPlace(
      withoutPhone
        .replace(/^(?:بدي|بظي)\s*ياه[اا]?\s*من\s+/u, "")
        .replace(/^(?:بدي|بظي)\s*(?:سيارة|تكسي|تاكسي)?\s*من\s+/u, "")
        .replace(/^(?:من|عند|لعند)\s+/u, "")
    );
    if (placeSeed && placeSeed.length >= 2 && !isJunkPlace(placeSeed)) {
      pickup = resolvePlaceLabel(placeSeed) || placeSeed;
    } else {
      const free = extractFreePlaceLabel(stripOrderMetaFromPlace(withoutPhone) || raw);
      if (free) pickup = free;
    }
  }

  if (pickup) pickup = stripOrderMetaFromPlace(pickup) || pickup;
  if (dropoff) dropoff = stripOrderMetaFromPlace(dropoff) || dropoff;
  if (pickup && isJunkPlace(pickup)) pickup = null;
  if (pickup && pickup.length < 2) pickup = null;

  const skipNotes =
    !notes &&
    /بدون\s*ملاحظ|بس\s*هيك|لا\s*شي|ما\s*في\s*ملاحظ|مافي\s*ملاحظ|لا\s*ولا\s*شي|ولا\s*شي/u.test(raw);

  // رسالة مكتملة: مكان + رقم + نوع سيارة → اعتبر الملاحظات محسومة إذا ما انذكرت
  const oneShotComplete = Boolean(pickup && phone && vehicleRequirement);
  const settleNotes = Boolean(skipNotes || notes || (oneShotComplete && !/ملاحظ/u.test(raw)));

  return {
    pickup,
    dropoff,
    phone,
    notes,
    skipNotes: settleNotes && !notes ? true : skipNotes,
    vehicleRequirement,
    vehicleCondition,
    useSavedPhone
  };
}

export function isThanksText(text) {
  const t = String(text ?? "").trim();
  return /^(?:عم\s*قلك\s*)?(شكر(?:ا|ًا)?(?:\s+لك|\s+الك)?|يسلمو|الله\s*يعطيك\s*العافية|ميرسي|thanks|thank\s*you|تسلم|تسلمي|عوافي(?:\s+\S+)?|يعافيك|الله\s*يعافيك)(\s+.*)?$/iu.test(
    t
  );
}

/** تحية افتتاحية بدون تفاصيل طلب — مع أخطاء إملائية شائعة (مرجبا ≈ مرحبا) */
export function isGreetingText(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 80) return false;
  // إذا فيها طلب سيارة/مكان ما نعتبرها تحية فقط
  if (/(سيارة|تكسي|تاكسي|من\s+|لوين|لعند|رقمي|رقم\s*0|بظي|بيت\s+|مدرسة)/u.test(t)) return false;
  if (
    /^(?:السلام\s*عليكم(?:\s*ورحمة\s*الله(?:\s*وبركاته)?)?|سلام(?:\s*عليكم)?|مرحبا[اه]?|مرجبا[اه]?|مرهبا[اه]?|مرحب(?:ا|ه|ين)?|مرحبتين|أهلا[اه]?|اهلا[اه]?|اهلين|هلا|هلو|هاي|hi|hello|hey|صباح\s*(?:ال)?خير|مسا\s*(?:ال)?خير|مساء\s*(?:ال)?خير|يسعد\s*صباحك|يسعد\s*مساك)(?:\s*(?:كيفك|كيفكم|شو\s*أخبارك|شخبارك))?$/iu.test(
      t
    )
  ) {
    return true;
  }
  // كلمة وحدة قريبة من مرحبا/اهلا بعد التطبيع
  const fold = foldChatToken(t);
  if (!fold || fold.length > 10) return false;
  const greetFolds = new Set([
    "مرحبا",
    "مرحبه",
    "مرجبا",
    "مرجهبا",
    "مرهبا",
    "مرحب",
    "مرحبتين",
    "اهلا",
    "اهلاه",
    "اهلين",
    "هلا",
    "هلو",
    "هاي",
    "سلام",
    "السلامعليكم",
    "hi",
    "hello",
    "hey"
  ]);
  if (greetFolds.has(fold)) return true;
  // فرق حرف واحد عن مرحبا / اهلا
  for (const g of ["مرحبا", "اهلا", "هلا"]) {
    if (Math.abs(fold.length - g.length) <= 1 && editDistanceAtMost1(fold, g)) return true;
  }
  return false;
}

function editDistanceAtMost1(a, b) {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = 0;
    for (let i = 0; i < la; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  const shorter = la < lb ? a : b;
  const longer = la < lb ? b : a;
  let i = 0;
  let j = 0;
  let skipped = false;
  while (i < shorter.length && j < longer.length) {
    if (shorter[i] === longer[j]) {
      i++;
      j++;
      continue;
    }
    if (skipped) return false;
    skipped = true;
    j++;
  }
  return true;
}

export function isSalamText(text) {
  return /^(?:ال)?سلام(?:\s*عليكم)?/u.test(String(text ?? "").trim());
}

const WELCOME_LINES = [
  "كيف فيني ساعدك اليوم؟ إذا بدك سيارة خبرني من وين 🚕",
  "تشرّفنا فيك — بدك سيارة؟ اكتب مكانك وأنا رتّبلك الطلب 🚕",
  "نحن جاهزين لخدمتك، من وين بدك تنطلق؟ 🚕",
  "أهلا فيك، قولي وين بدك السيارة 🚕"
];

export function buildWelcomeReply(customerName, userText = "") {
  const name = String(customerName ?? "").trim();
  const line = WELCOME_LINES[Math.floor(Math.random() * WELCOME_LINES.length)];
  if (isSalamText(userText)) {
    const who = name ? ` ${name}` : "";
    return `وعليكم السلام${who} 😊\nأهلًا فيك بـ تاكسي برو Taxi Bro — ${line}`;
  }
  const hello = name ? `أهلًا ${name}` : "أهلًا فيك";
  return `${hello} بـ تاكسي برو Taxi Bro 🚕\n${line}`;
}

export function isSmallTalkText(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 60) return false;
  if (/(سيارة|تكسي|تاكسي|من\s+|لعند|رقمي|رقم\s*0|بظي|بيت\s+|مدرسة)/u.test(t)) return false;
  return /^(?:(?:هاي|هلا|هلو|مرحبا[اه]?|أهلا[اه]?)\s+)?(?:كيفك|كيفكم|شو\s*أخبارك|شو\s*الاخبار|شخبارك|عامل\s*اي|بدي\s*بوسك|بحبك|شكلك)(?:\s*(?:هلا|هلق|هلأ|هسة|اليوم))?$/iu.test(
    t
  );
}

export function buildSmallTalkReply(draft) {
  if (draft?.phone && draft?.pickup) {
    return "بخير 😊 معك تاكسي برو Taxi Bro — كمّل تأكيد الطلب أو عدّل التفاصيل.";
  }
  if (draft?.pickup && !draft?.phone) {
    return "بخير 😊 معك تاكسي برو Taxi Bro — ابعت رقم التواصل لنكمّل الطلب.";
  }
  if (!draft?.pickup) {
    return "بخير 😊 معك تاكسي برو Taxi Bro — خبرني من وين بدك تنطلق.";
  }
  return "بخير 😊 معك تاكسي برو Taxi Bro، حكيني عن طلب السيارة.";
}

export function isTelegramNumberPhrase(text) {
  const t = String(text ?? "").trim();
  return /(رقم(?:ي)?\s*(?:هاد|هذا)?\s*(?:تبع|حق)?\s*(?:ال)?تيليغرام|رقمي\s*ع(لى)?\s*تيليغرام|استخدم\s*رقم\s*تيليغرام)/iu.test(
    t
  );
}

export function buildCourtesyReply(memory, userText = "") {
  if (/عوافي|يعافيك/u.test(String(userText ?? ""))) {
    return "الله يعافيك 😊 معك تاكسي برو Taxi Bro — إذا بدك سيارة خبرني من وين لوين 🚕";
  }
  if (memory?.lastOrderAt && Date.now() - memory.lastOrderAt < 6 * 60 * 60 * 1000) {
    return "العفو 😊 شكرًا لثقتك بـ تاكسي برو Taxi Bro، نتمنالك رحلة مريحة. إذا بدك شي تاني نحن جاهزين 🚕";
  }
  return "العفو 😊 أهلًا فيك بـ تاكسي برو Taxi Bro، إذا بدك سيارة بأي وقت خبرنا 🚕";
}

export function isCancelOrderRequest(text) {
  const t = String(text ?? "").trim();
  if (isKeepOrderRequest(t)) return false;
  return (
    /^(بلاه|بلاها|بلّاش|بلاش)(\s+.*)?$/u.test(t) ||
    /بلاه\s*(الغي|ألغي|الغيه|ألغيه|للاه)?/u.test(t) ||
    /ما\s*عاد\s*بدي|ماعاد\s*بدي|ماعد\s*بدي|بط[ّ']?لت/u.test(t) ||
    /(الغي|ألغي|الغيلي|ألغيلي|الغيه|ألغيه|cancel).*(طلب|الطلب)|(طلب|الطلب).*(الغي|ألغي|الغيلي)|الغيلي\s*(?:ال)?طلب|ألغي\s*(?:ال)?طلب/iu.test(
      t
    )
  );
}

export function isKeepOrderRequest(text) {
  const t = String(text ?? "").trim();
  // «ما بدي ألغي» = أبقي الطلب — مو «ماعاد بدي الغيلي»
  if (/ما\s*عاد|ماعاد|ماعد|الغيلي|ألغيلي/u.test(t)) return false;
  return /(ما\s*بدي\s*(ألغي|الغي|الغيه|ألغيه)|لالا\s*ما\s*بدي|لا\s*ما\s*تلغي|لا\s*تلغي|خليها|خليه)/u.test(t);
}

function sanitizePlace(value) {
  if (!value || isJunkPlace(value)) return null;
  const scrubbed = scrubPlaceText(value);
  if (!scrubbed || isJunkPlace(scrubbed) || /رقم|لعند\s*$/u.test(scrubbed)) return null;
  return resolvePlaceLabel(scrubbed);
}

function sanitizePhone(value) {
  if (!value) return null;
  const v = String(value).trim();
  if (/^USE_SAVED$/i.test(v)) return "USE_SAVED";
  if (isJunkPlace(v) || /تعرف|نفس/.test(v)) return null;
  return v;
}

export function mergeFields(aiFields, localFields, draft = {}, userText = "") {
  const a = aiFields || {};
  const l = { ...(localFields || {}) };
  const aiPhone = sanitizePhone(a.phone);
  const phoneOnly = isPhoneOnlyMessage(userText);
  const bareCar = isBareCarRequest(userText);
  const allowDropoff = userMentionsDestination(userText);
  const metaOrDenial = isOrderMetaQuestion(userText) || isDropoffDenial(userText);
  const detailing =
    Boolean(draft?.pickup) &&
    (draft.waitingPickupDetail ||
      draft.step === "pickup_detail" ||
      isAreaDetailText(userText));

  // تفاصيل على انطلاق موجود: لا تستبدل الهنكار بالغمقة الشرقية
  if (detailing && l.pickup && draft.pickup) {
    l.pickup = null;
  }

  const phoneFromAi =
    aiPhone &&
    aiPhone !== "USE_SAVED" &&
    isPhoneOnlyMessage(userText)
      ? aiPhone
      : aiPhone &&
          aiPhone !== "USE_SAVED" &&
          toWesternDigits(userText).includes(String(aiPhone).replace(/\D/g, "").slice(-8))
        ? aiPhone
        : null;

  return {
    // الانطلاق فقط من الاستخراج المحلي — ممنوع نسخ مكان طلب قديم من النموذج
    pickup: metaOrDenial || phoneOnly || detailing || bareCar ? null : l.pickup || null,
    dropoff:
      metaOrDenial || phoneOnly || bareCar || !allowDropoff
        ? null
        : l.dropoff || (!draft.dropoff ? sanitizePlace(a.dropoff) : null) || null,
    phone: l.phone || (!draft.phone ? phoneFromAi : null) || null,
    notes: metaOrDenial || bareCar ? null : l.notes || a.notes || null,
    skipNotes: metaOrDenial || bareCar ? false : Boolean(l.skipNotes || a.skipNotes),
    vehicleRequirement: metaOrDenial || bareCar ? null : l.vehicleRequirement || null,
    vehicleCondition: metaOrDenial || bareCar ? null : l.vehicleCondition || null,
    useSavedPhone: Boolean(
      l.useSavedPhone ||
        (aiPhone === "USE_SAVED" &&
          (isUseSavedPhonePhrase(userText) || isExplicitConfirmLike(userText)))
    )
  };
}

function isExplicitConfirmLike(text) {
  const t = String(text ?? "").trim();
  return /^(تمام|اوك|أوك|اوكي|نعم|يب|موافق|متأكد)$/iu.test(t);
}

export function localFieldsUseful(fields) {
  if (!fields) return false;
  return Boolean(
    fields.pickup ||
      fields.dropoff ||
      fields.phone ||
      fields.skipNotes ||
      fields.notes ||
      fields.vehicleRequirement ||
      fields.vehicleCondition ||
      fields.useSavedPhone
  );
}

/** رد مختصر عند غياب/ضعف النموذج بعد الاستخراج المحلي */
export function buildLocalReply(draft, memory = null) {
  // ترتيب الرد المحلي بنفس ترتيب الخطوات
  if (!draft?.pickup) return "📍 من وين بدك السيارة؟";
  if (isBroadAreaPlace(draft.pickup) && !draft.pickupPrecise) {
    return `📍 وين بالضبط بـ ${draft.pickup}؟ اكتب معلم قريب (جامع، دوار، محل…)`;
  }
  if (!draft?.phone) {
    if (memory?.phone) {
      return `تكرّم، نستخدم رقمك المحفوظ ${memory.phone}؟ اكتب تمام أو ابعت رقم تاني`;
    }
    return "تكرّم، عطيني رقم تلفونك لنكمّل الطلب (مثل 0933123456)";
  }
  if (isPersonalPlace(draft.pickup)) {
    if (draft.dropoff && draft.dropoff !== "......") {
      return `تمام، من ${draft.pickup} إلى ${draft.dropoff}. راجع الملخص وأكد 🚕`;
    }
    return `تمام، الانطلاق ${draft.pickup}. الوجهة اختيارية — إذا بدك مكان وصول اكتبه، أو أكّد الطلب.`;
  }
  return "تمام، راجع الملخص وأكد إذا كل شي صح 🚕";
}

/** إذا رد النموذج بلهجة غلط أو سؤال عن شيء موجود — فضّل الرد المحلي */
export function shouldPreferLocalReply(aiReply, draft, userText = "") {
  const r = String(aiReply ?? "");
  const u = String(userText ?? "");
  if (/شنو|أبغى|أبي\b|حياك|زين\b/u.test(r)) return true;
  // بخير فقط إذا الزبون سأل كيفك — مو على «بالله بدي سيارة»
  if (/^بخير/u.test(r.trim()) && !/^(كيفك|شو\s*أخبارك|شخبارك)/u.test(u.trim())) {
    return true;
  }
  // ممنوع «وعليكم السلام» إذا الزبون ما سلّم
  if (/وعليكم\s*السلام/u.test(r) && !isSalamText(u)) {
    return true;
  }
  if (draft?.pickup && draft?.phone && /من وين|وين رح تطلع|مكان الانطلاق/u.test(r)) {
    return true;
  }
  if (
    draft?.pickup &&
    /وجهت|لوين|وين بدك توصل|وين بدك تروح|بعد ما توصل|بدك تروح بعد/u.test(r)
  ) {
    return true;
  }
  // سيارة لعند X صارت انطلاق — لا ترد «من وين» متناقض
  if (draft?.pickup && isSendCarToPlace(u) && /من وين|مكان الانطلاق|لازم أعرف/u.test(r)) {
    return true;
  }
  if (draft?.phone && /رقم|تليفون|تواصل/u.test(r) && !isOrderMetaQuestion(u)) return true;
  if (isOrderMetaQuestion(u) || isDropoffDenial(u)) return false;
  return false;
}
