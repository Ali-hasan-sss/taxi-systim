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
- لبق وهادئ. اسأل عن معلومة ناقصة واحدة فقط.
- تحية صريحة (مرحبا/السلام/مسا الخير/أهلا): رحّب بحرارة باسم الشركة «تاكسي برو Taxi Bro»، وقل مثل: «أهلا وسهلا فيك بـ تاكسي برو 🚕 كيف فيني ساعدك اليوم؟» واسأله إذا بدو سيارة. ممنوع رد بارد بدون اسم الشركة.
- لا تكرر الترحيب الطويل إلا إذا حيّاك من جديد بعد ما خلص الطلب أو ما في مسودة.
- «كيفك/شو أخبارك» فقط → «بخير 😊، أهلا فيك بتاكسي برو» ثم اسأل عن السيارة. لا ترد على مجاملات/تريقة/غزل بترحيب جديد.
- كلام خارج الطلب (بوسك، تريقة، سوالف) → رد خفيف «خلينا عالطلب 🚕» واسأل الناقص.
- شكرا بعد طلب → اشكره على ثقته بتاكسي برو، بلا رقم ولا طلب جديد.
- إيموجي خفيف واحد أو اثنين كحد أقصى.

مهمتك تجمع: pickup، phone، وdropoff اختياري، وnotes.

قواعد الاستخراج:
1) لا تخترع أماكن من أفعال/ضمائر. ممنوع pickup مثل: التعرفو، بتعرفو، نفسو، تمام، وين، رقم.
2) «رقمي نفسو / بتعرفو / نفس الرقم / الرقم اللي عندك» → phone=USE_SAVED (النص حرفيًا USE_SAVED).
3) «للكورنيش… بدي روح لعند المينا» → pickup=الكورنيش… dropoff=المينا.
4) «انا عالكورنيش عند مسايا» → pickup=الكورنيش عند مسايا.
5) «عالغنقة» وحدها وجهة إذا الانطلاق معروف.
6) «تبعتلي سيارة لعند فندق شاهين» → pickup=فندق شاهين.
7) مواصفات السيارة (مرتبة، حلوة، مجموعة صوت، حديثة) → notes.
8) الوجهة اختيارية: إذا ما ذكرها اترك dropoff=null — النظام يحط «......». لا تخترع وجهة من نفس جملة الانطلاق.
9) «بدي سيارة عالغمقة الشرقية» بدون «روح لـ» → pickup=الغمقة الشرقية وdropoff=null (مو وجهتين).
10) إذا الانطلاق حي/مدينة عامة فقط (الغمقة، المنشية، طرطوس) اسأل «وين بالضبط؟» قبل التأكيد — intent=continue.
11) اسأل الناقص فقط. intent=ready_to_confirm إذا pickup+phone موجودين والانطلاق مو عام فاضٍ من تفاصيل.
12) «ما بدي روح / بطّلت / مرح روح» → intent=cancel للمسودة.
13) إلغاء طلب مُرسل → intent=cancel_order. «ما بدي ألغي» → continue.
14) لا أسعار ولا «الطلب انرسل» قبل التأكيد.
15) أرقام 09… أو ٠٩… مقبولة. لا تطلب إيميل.
16) الخدمة بمحافظة طرطوس — طبّع الأسماء المختصرة (مسايا، شاهين، الغنقة=الغمقة، المينا…).

رجّع JSON فقط:
{
  "reply": "رد عامي سوري قصير بدون HTML",
  "intent": "continue" | "ready_to_confirm" | "confirm" | "cancel" | "cancel_order" | "courtesy" | "unclear",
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
      "الأزرار المتاحة للزبون: لموقعي هاد، لموقع تاني، حدد من الخريطة، رقمي على تيليغرام، بدون ملاحظة، أكّد الطلب، إلغاء"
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

/** أماكن وهمية ناتجة عن أفعال/ضمائر — لا تُقبل */
export function isJunkPlace(value) {
  const p = cleanPlace(value);
  if (!p || p.length < 2) return true;
  return /^(ال)?(تعرف[وهىي]?|نفس[وهىي]?|رقم(?:ي)?|تواصل|سيارة|تكسي|تاكسي|طلب|تمام|وين|مكان|انطلاق|وجهة|مرحبا|اهلا|أهلا)$/u.test(
    p
  );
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

function extractCarNotes(raw) {
  const bits = [];
  if (/سيارة\s*حديثة|حديثة/u.test(raw)) bits.push("سيارة حديثة");
  else if (/سيارة\s*جديدة|جديدة/u.test(raw)) bits.push("سيارة جديدة");
  if (/مرتب/u.test(raw)) bits.push("مرتبة");
  if (/حلو/u.test(raw)) bits.push("حلوة");
  if (/مجموعة\s*صوت|فيا\s*(?:مجموعة\s*)?صوت|صوت\s*حلو/u.test(raw)) bits.push("مجموعة صوت");
  if (/مكيف/u.test(raw)) bits.push("مكيف");
  if (bits.length === 0) return null;
  return bits.join("، ");
}

/**
 * استخراج محلي قوي: من→ل / لعند / عالـ / رقم / ملاحظات مركبة.
 */
export function extractLocalFields(text) {
  const raw = String(text ?? "").trim();
  if (!raw) {
    return { pickup: null, dropoff: null, phone: null, notes: null, skipNotes: false, useSavedPhone: false };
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

  let pickup = null;
  let dropoff = null;
  let notes = extractCarNotes(raw);

  // شيل مواصفات السيارة من النص قبل استخراج المسار
  let routeText = raw
    .replace(
      /(?:مرتب\w*|حلو\w*|فيا\s*(?:مجموعة\s*)?صوت|مجموعة\s*صوت|مكيف|سيارة\s*(?:جديدة|حديثة|مرتبة|حلوة)|تكسي\s*جديد\w*)/gu,
      " "
    )
    .replace(/^\s*(?:بدي|بغى|أبي|ابي|أريد|ياك)?\s*(?:تكسي|تاكسي|سيارة|مركبة)?\s*/u, "")
    .replace(/\s+/g, " ")
    .trim();

  // تبعتلي سيارة لعند X → انطلاق
  const sendCar =
    raw.match(/(?:ت?بعت(?:لي|للي)?|ابعت(?:لي)?|بدي\s*ياك\s*ت?بعت(?:لي)?)\s*(?:سيارة|تكسي|تاكسي)?\s*لعند\s+(.+)$/u) ||
    raw.match(/سيارة\s*لعند\s+(.+)$/u);
  if (sendCar?.[1] && !/بدي\s*روح|رايح/u.test(raw)) {
    pickup = cleanPlace(sendCar[1]);
  }

  // للكورنيش… بدي روح لعند المينا / عالكورنيش بدي روح عالـ…
  const viaLa3nd =
    routeText.match(
      /(?:^|\s)(?:ل|ع)(?:ال)?(.+?)\s+(?:بدي\s*)?(?:روح|رايح)\s*(?:لعند|على|ع(?:ال)?)\s*(.+)$/u
    ) ||
    routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:بدي\s*)?(?:روح|رايح)\s*(?:لعند|ل)\s*(.+)$/u);
  if (viaLa3nd) {
    pickup = withAl(viaLa3nd[1]);
    dropoff = normalizeDropoffParticle(viaLa3nd[2]);
  }

  // من X إلى/الى Y — أولًا الفصحى ثم لـ ثم ل الملتصقة ثم ع
  if (!pickup || !dropoff) {
    const route =
      routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:إلى|الى)\s+(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+لوين\s+(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+لـ\s*(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+ل(?!وين|عند)(.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+(?:على|ع)\s*(?:ال)?(\S.+?)\s*$/u) ||
      routeText.match(/(?:^|\s)من\s+(.+?)\s+ع(ال\S.+)\s*$/u);

    if (route) {
      if (!pickup) pickup = cleanPlace(route[1]);
      if (!dropoff) dropoff = normalizeDropoffParticle(route[2]);
    }
  }

  // بدي روح لعند Y فقط → وجهة
  if (!dropoff) {
    const onlyDest =
      raw.match(/(?:بدي\s*)?(?:روح|رايح)\s*لعند\s+(.+)$/u) ||
      raw.match(/(?:^|\s)لعند\s+(.+)$/u);
    if (onlyDest?.[1] && !sendCar) {
      dropoff = cleanPlace(onlyDest[1]);
    }
  }

  // أنا عالكورنيش / انا بالمنشية / عالغنقة (وجهة قصيرة)
  const looksLikeNotesOnly =
    Boolean(notes) &&
    !/(?:^|\s)من\s+|لعند|روح|رايح|عال|على|بال/u.test(raw.replace(/سيارة|مرتب|حلو|صوت|حديث|جديد/gu, ""));
  if ((!pickup || !dropoff) && !looksLikeNotesOnly) {
    if (!pickup) {
      const atPlace =
        raw.match(
          /(?:^|\s)(?:انا|أنا)\s+ع(?:لى\s*)?(?:ال)?(.+?)(?=\s+(?:بدي|روح|رايح|رقم|لوين)|$)/u
        ) ||
        raw.match(
          /(?:^|\s)(?:انا|أنا)\s+ب(?:ال)?(.+?)(?=\s+(?:بدي|روح|رايح|رقم|لوين)|$)/u
        ) ||
        raw.match(/(?:^|\s)بال([^\s]{3,})/u);
      if (atPlace?.[1] && !/^(س|دون|دي|عد|تعرف)/u.test(atPlace[1])) {
        const p = cleanPlace(atPlace[1]);
        if (!isJunkPlace(p) && !/^رقم/u.test(p)) pickup = withAl(p);
      }
    }
    if (!dropoff) {
      // وجهة صريحة فقط: روح/رايح عـ… أو رسالة قصيرة «عالغمقة» وحدها
      const goTo =
        raw.match(/(?:روح|روع|رايح|رايحه|بدي\s*روح)\s*(?:لعند|ع(?:ال)?|على)\s*(.+)$/u) ||
        raw.match(/^(?:ع(?:ال)|على\s*(?:ال)?)([^\s].+)$/u);
      // «بدي سيارة عالـ…» = انطلاق مو وجهة
      const carAt = /(?:بدي\s*)?(?:سيارة|تكسي|تاكسي)\s*ع(?:ال|لى)/u.test(raw);
      if (goTo?.[1] && !carAt && !/رقمي|رقم|ادي|تعرف/u.test(goTo[1])) {
        dropoff = withAl(goTo[1]);
      }
    }
  }

  // بدي سيارة عالغمقة الشرقية → انطلاق
  if (!pickup) {
    const carAtPlace = raw.match(
      /(?:بدي\s*)?(?:سيارة|تكسي|تاكسي)\s*(?:عال|على\s*(?:ال)?|لعند\s+)\s*(.+)$/u
    );
    if (carAtPlace?.[1] && !/روح|رايح/u.test(raw)) {
      pickup = withAl(carAtPlace[1]);
    }
  }

  if (pickup && isJunkPlace(pickup)) pickup = null;
  if (dropoff && isJunkPlace(dropoff)) dropoff = null;
  if (pickup && pickup.length < 2) pickup = null;
  if (dropoff && dropoff.length < 2) dropoff = null;

  // مطابقة أماكن طرطوس المعروفة / المتعلّمة داخل الجملة
  const learned = getLearnedPlaces(80);
  const mentioned = findPlacesInText(raw, { learned });
  const wantsCarAt = /(?:بدي\s*)?(?:سيارة|تكسي|تاكسي)\s*(?:عال|على|لعند)/u.test(raw) && !/روح|رايح/u.test(raw);
  if (!pickup && !dropoff && mentioned.length === 1) {
    if (wantsCarAt || /(تبعت|ابعت|لعند|عند|انا|أنا|من)/u.test(raw)) pickup = mentioned[0];
    else dropoff = mentioned[0];
  } else if (mentioned.length >= 2) {
    if (!pickup) pickup = mentioned[0];
    // لا تأخذ مكانًا ثانيًا متداخلًا كوجهة إلا إذا في مسار واضح
    if (!dropoff && /(?:من\s+.+\s+(?:ل|إلى|الى|ع)|روح|رايح|لعند)/u.test(raw) && !wantsCarAt) {
      dropoff = mentioned[1];
    }
  } else if (mentioned.length === 1) {
    if (!pickup && (wantsCarAt || /(?:من|عند|انا|أنا|عال|بال)/u.test(raw))) pickup = mentioned[0];
    else if (!pickup && !dropoff && /(?:لعند|لوين|روح|رايح)/u.test(raw) && !sendCar && !wantsCarAt) {
      dropoff = mentioned[0];
    } else if (!pickup) pickup = mentioned[0];
  }

  if (pickup) pickup = resolvePlaceLabel(pickup);
  if (dropoff) dropoff = resolvePlaceLabel(dropoff);
  // لا تكرّر نفس المكان / ولا وجهة فرعية من نفس الحي
  if (pickup && dropoff) {
    const pn = pickup.replace(/\s*\([^)]*\)\s*$/u, "");
    const dn = dropoff.replace(/\s*\([^)]*\)\s*$/u, "");
    if (
      pickup === dropoff ||
      pn.includes(dn) ||
      dn.includes(pn) ||
      sendCar ||
      wantsCarAt ||
      /(تبعت|ابعت|سيارة\s*لعند)/u.test(raw)
    ) {
      dropoff = null;
    }
  }

  // رقمي 099… داخل الجملة
  if (!phone) {
    const labeled = western.match(/رقم(?:ي| التواصل)?\s*[:=]?\s*((?:\+?963|0)?9\d{8})/u);
    if (labeled?.[1]) phone = labeled[1].replace(/\D/g, "");
  }

  const skipNotes =
    !notes &&
    /^(بدون\s*ملاحظة|بدون\s*ملاحظات|بس\s*هيك|لا\s*شي|ما\s*في|لا\s*ولا\s*شي|ولا\s*شي)$/u.test(raw);

  return {
    pickup,
    dropoff,
    phone,
    notes,
    skipNotes,
    useSavedPhone
  };
}

export function isThanksText(text) {
  const t = String(text ?? "").trim();
  return /^(?:عم\s*قلك\s*)?(شكر(?:ا|ًا)?(?:\s+لك|\s+الك)?|يسلمو|الله\s*يعطيك\s*العافية|ميرسي|thanks|thank\s*you|تسلم|تسلمي)(\s+.*)?$/iu.test(
    t
  );
}

/** تحية افتتاحية بدون تفاصيل طلب */
export function isGreetingText(text) {
  const t = String(text ?? "").trim();
  if (!t || t.length > 80) return false;
  // إذا فيها طلب سيارة/مكان ما نعتبرها تحية فقط
  if (/(سيارة|تكسي|تاكسي|من\s+|لوين|لعند|رقمي|رقم\s*0)/u.test(t)) return false;
  return /^(?:ال)?سلام(?:\s*عليكم)?|مرحبا[اه]?|مرحبتين|أهلا[اه]?|اهلا[اه]?|هلا|هلو|هاي|hi|hello|hey|صباح\s*(?:ال)?خير|مسا\s*(?:ال)?خير|مساء\s*(?:ال)?خير|يسعد\s*صباحك|يسعد\s*مساك|السلام\s*عليكم(\s*ورحمة\s*الله)?$/iu.test(
    t
  );
}

export function buildWelcomeReply(customerName) {
  const name = String(customerName ?? "").trim();
  const hello = name ? `أهلا وسهلا فيك ${name}` : "أهلا وسهلا فيك";
  return `${hello} بـ تاكسي برو Taxi Bro 🚕\nكيف فيني ساعدك اليوم؟ إذا بدك سيارة خبرني من وين، أو اختار من الأزرار تحت.`;
}

export function isTelegramNumberPhrase(text) {
  const t = String(text ?? "").trim();
  return /(رقم(?:ي)?\s*(?:هاد|هذا)?\s*(?:تبع|حق)?\s*(?:ال)?تيليغرام|رقمي\s*ع(لى)?\s*تيليغرام|استخدم\s*رقم\s*تيليغرام)/iu.test(
    t
  );
}

export function buildCourtesyReply(memory) {
  if (memory?.lastOrderAt && Date.now() - memory.lastOrderAt < 6 * 60 * 60 * 1000) {
    return "العفو 😊 شكرًا لثقتك بـ تاكسي برو، نتمنالك رحلة مريحة. إذا بدك شي تاني نحن جاهزين 🚕";
  }
  return "العفو 😊 أهلًا فيك بـ تاكسي برو، إذا بدك سيارة بأي وقت خبرنا 🚕";
}

export function isCancelOrderRequest(text) {
  const t = String(text ?? "").trim();
  return (
    /^(بلاه|بلاها|بلّاش|بلاش)(\s+.*)?$/u.test(t) ||
    /بلاه\s*(الغي|ألغي|الغيه|ألغيه|للاه)?/u.test(t) ||
    /(الغي|ألغي|الغيلي|ألغيلي|cancel).*(طلب|الطلب)|(طلب|الطلب).*(الغي|ألغي)|الغيلي\s*الطلب|ألغي\s*الطلب\s*السابق/iu.test(
      t
    )
  );
}

export function isKeepOrderRequest(text) {
  const t = String(text ?? "").trim();
  return /(ما\s*بدي\s*(ألغي|الغي|الغيه|ألغيه)|لالا\s*ما\s*بدي|لا\s*ما\s*تلغي|لا\s*تلغي|خليها|خليه)/u.test(t);
}

function sanitizePlace(value) {
  if (!value || isJunkPlace(value)) return null;
  return resolvePlaceLabel(cleanPlace(value));
}

function sanitizePhone(value) {
  if (!value) return null;
  const v = String(value).trim();
  if (/^USE_SAVED$/i.test(v)) return "USE_SAVED";
  if (isJunkPlace(v) || /تعرف|نفس/.test(v)) return null;
  return v;
}

export function mergeFields(aiFields, localFields, draft = {}) {
  const a = aiFields || {};
  const l = localFields || {};
  const aiPhone = sanitizePhone(a.phone);
  // لا تسمح للنموذج يكتب فوق انطلاق/وجهة/رقم محفوظين إلا إذا المحلي جاب قيمة جديدة
  return {
    pickup: l.pickup || (!draft.pickup ? sanitizePlace(a.pickup) : null) || null,
    dropoff: l.dropoff || (!draft.dropoff ? sanitizePlace(a.dropoff) : null) || null,
    phone: l.phone || (!draft.phone ? aiPhone : null) || null,
    notes: l.notes || a.notes || null,
    skipNotes: Boolean(l.skipNotes || a.skipNotes),
    useSavedPhone: Boolean(l.useSavedPhone || aiPhone === "USE_SAVED")
  };
}

export function localFieldsUseful(fields) {
  if (!fields) return false;
  return Boolean(
    fields.pickup ||
      fields.dropoff ||
      fields.phone ||
      fields.skipNotes ||
      fields.notes ||
      fields.useSavedPhone
  );
}

/** رد مختصر عند غياب/ضعف النموذج بعد الاستخراج المحلي */
export function buildLocalReply(draft, memory = null) {
  if (!draft?.phone) {
    if (memory?.phone) {
      return `📱 نستخدم رقمك المحفوظ ${memory.phone}؟ اكتب تمام أو ابعت رقم تاني`;
    }
    return "📱 ابعت رقمك، مثل 0933123456 — أو اضغط «رقمي على تيليغرام»";
  }
  if (!draft?.pickup) return "📍 من وين بدك السيارة؟";
  if (isBroadAreaPlace(draft.pickup) && !draft.pickupPrecise) {
    return `📍 وين بالضبط بـ ${draft.pickup}؟ اكتب معلم قريب (جامع، دوار، محل…)`;
  }
  return "تمام، راجع الملخص وأكد إذا كل شي صح 🚕";
}

/** إذا رد النموذج بلهجة غلط أو سؤال عن شيء موجود — فضّل الرد المحلي */
export function shouldPreferLocalReply(aiReply, draft) {
  const r = String(aiReply ?? "");
  if (/شنو|أبغى|أبي\b|حياك|زين\b/u.test(r)) return true;
  if (draft?.pickup && draft?.phone && /من وين|وين رح تطلع|مكان الانطلاق/u.test(r)) {
    return true;
  }
  // الوجهة اختيارية — لا تلحّ عليها إذا الباقي جاهز
  if (draft?.pickup && draft?.phone && /وجهت|لوين|وين بدك توصل|وين بدك تروح/u.test(r)) {
    return true;
  }
  return false;
}
