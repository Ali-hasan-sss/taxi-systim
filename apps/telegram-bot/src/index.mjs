import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCourtesyReply,
  buildLocalReply,
  buildWelcomeReply,
  extractLocalFields,
  extractPhoneDigits,
  interpretTaxiMessage,
  isAbortDraftRequest,
  isBroadAreaPlace,
  isCancelOrderRequest,
  isGreetingText,
  isKeepOrderRequest,
  isTelegramAiEnabled,
  isTelegramNumberPhrase,
  isThanksText,
  isUseSavedPhonePhrase,
  localFieldsUseful,
  mergeFields,
  pushAiHistory,
  shouldPreferLocalReply,
  toWesternDigits
} from "./ai.mjs";
import { learnFromConfirmedOrder, resolvePlaceLabel, resolvePlaceLabelLive } from "./place-memory.mjs";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.resolve(here, "../../../.env"));
loadEnvFile(path.resolve(here, "../.env"));

const token = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
const secret = process.env.TELEGRAM_BOT_SECRET?.trim() ?? "";
const apiBase = (process.env.API_BASE_URL ?? "http://localhost:4000/api").replace(/\/$/, "");

const CURRENT = "📍 لموقعي هاد";
const OTHER = "📌 لموقع تاني";
const DEFAULT_DROPOFF = "......";
const CANCEL = "❌ إلغاء";
const USE_MY_NUMBER = "📱 رقمي على تيليغرام";
const NO_NOTES = "⏭ بدون ملاحظة";
const CONFIRM = "✅ أكّد الطلب";

const drafts = new Map();
/** ذاكرة خفيفة للزبون بعد إرسال الطلب */
const customerMemory = new Map();

function rememberCustomer(chatId, patch) {
  const prev = customerMemory.get(String(chatId)) || {};
  customerMemory.set(String(chatId), { ...prev, ...patch, updatedAt: Date.now() });
}

function getCustomerMemory(chatId) {
  return customerMemory.get(String(chatId)) || null;
}

function draftIsActive(draft) {
  if (!draft) return false;
  if (draft.step === "confirm") return true;
  return Boolean(draft.phone || draft.pickup || draft.dropoff || draft.notesSettled);
}

function displayName(user) {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();
  return name || "زبون تيليغرام";
}

function keyboard(rows, { typing = false, placeholder = "اختار زر من تحت" } = {}) {
  return {
    keyboard: rows,
    resize_keyboard: true,
    is_persistent: !typing,
    one_time_keyboard: false,
    input_field_placeholder: placeholder.slice(0, 64)
  };
}

function btn(text, extra = {}) {
  return { text, ...extra };
}

const menuKeyboard = keyboard([[btn(CURRENT, { request_location: true, style: "primary" })], [btn(OTHER)]]);
const otherPlaceKeyboard = keyboard(
  [[btn("🗺️ حدد من الخريطة", { request_location: true, style: "primary" })], [btn(CANCEL, { style: "danger" })]],
  { typing: true, placeholder: "أو اكتب المكان هون" }
);
function phoneKeyboardFor(memory) {
  const rows = [];
  if (memory?.phone) {
    rows.push([btn(`📱 رقمي السابق ${memory.phone}`, { style: "primary" })]);
  }
  rows.push([btn(USE_MY_NUMBER, { request_contact: true, style: "primary" })]);
  rows.push([btn(CANCEL, { style: "danger" })]);
  return keyboard(rows, { typing: true, placeholder: "أو اكتب رقم تاني" });
}

const phoneKeyboard = phoneKeyboardFor(null);
const notesKeyboard = keyboard(
  [[btn(NO_NOTES)], [btn(CANCEL, { style: "danger" })]],
  { typing: true, placeholder: "اكتب ملاحظتك إذا في" }
);
const confirmKeyboard = keyboard(
  [[btn(CONFIRM, { style: "success" })], [btn(CANCEL, { style: "danger" })]],
  { placeholder: "اضغط أكّد الطلب" }
);

function typingKeyboard(placeholder) {
  return keyboard([[btn(CANCEL, { style: "danger" })]], { typing: true, placeholder });
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function isCancel(text) {
  return text === CANCEL || text === "إلغاء" || text === "/cancel";
}

function isReservedBotText(text) {
  return (
    !text ||
    text.startsWith("/") ||
    text === CURRENT ||
    text === OTHER ||
    text === CANCEL ||
    text === USE_MY_NUMBER ||
    text === NO_NOTES ||
    text === CONFIRM ||
    text === "🗺️ حدد من الخريطة" ||
    text === "طلب سيارة لموقعي الحالي" ||
    text === "طلب سيارة لموقع آخر" ||
    text === "استخدام رقمي الحالي" ||
    text === "بدون ملاحظات" ||
    text === "إلغاء"
  );
}

function effectiveDropoff(draft) {
  const value = String(draft?.dropoff ?? "").trim();
  return value.length >= 2 ? value : DEFAULT_DROPOFF;
}

function keyboardForDraft(draft, chatId) {
  if (!draft?.phone) return phoneKeyboardFor(chatId != null ? getCustomerMemory(chatId) : null);
  if (unresolvedPlace(draft.pickup)) return otherPlaceKeyboard;
  if (draft.step === "pickup_detail" || (isBroadAreaPlace(draft.pickup) && !draft.pickupPrecise)) {
    return typingKeyboard("وين بالضبط؟ معلم قريب");
  }
  if (draft.step === "confirm") return confirmKeyboard;
  if (draft.notes === undefined && draft.step === "notes") return notesKeyboard;
  if (draft.pickup && draft.phone && (draft.pickupPrecise || !isBroadAreaPlace(draft.pickup))) {
    return confirmKeyboard;
  }
  return notesKeyboard;
}

function isSavedPhoneButton(text, memory) {
  if (!memory?.phone || !text) return false;
  return text.includes(memory.phone) && /رقم(?:ي)?\s*السابق|استخدم/u.test(text);
}

function applyAiFields(draft, fields, westernDigitsFn, memory = null) {
  let changed = false;
  if (fields.useSavedPhone && memory?.phone && !draft.phone) {
    draft.phone = memory.phone;
    changed = true;
  }
  if (fields.phone && fields.phone !== "USE_SAVED") {
    const digits = extractPhoneDigits(fields.phone, westernDigitsFn);
    if (digits.length >= 8 && digits.length <= 15) {
      draft.phone = digits;
      changed = true;
    }
  }
  if (fields.pickup && fields.pickup.length >= 2) {
    draft.pickup = resolvePlaceLabel(fields.pickup.slice(0, 300));
    // نص يدوي بدون إحداثيات خريطة
    if (!Number.isFinite(draft.pickupLat) || !Number.isFinite(draft.pickupLng)) {
      draft.pickupLat = undefined;
      draft.pickupLng = undefined;
    }
    changed = true;
  }
  if (fields.dropoff && fields.dropoff.length >= 2) {
    draft.dropoff = resolvePlaceLabel(fields.dropoff.slice(0, 300));
    changed = true;
  }
  if (fields.skipNotes) {
    draft.notes = undefined;
    draft.notesSettled = true;
    changed = true;
  } else if (fields.notes) {
    draft.notes = fields.notes.slice(0, 2000);
    draft.notesSettled = true;
    changed = true;
  }
  return changed;
}

function placesOverlap(a, b) {
  const x = String(a ?? "")
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .trim();
  const y = String(b ?? "")
    .replace(/\s*\([^)]*\)\s*$/u, "")
    .trim();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function syncDraftStep(draft) {
  if (!draft.phone) {
    draft.step = "phone";
    return;
  }
  if (unresolvedPlace(draft.pickup)) {
    draft.step = "pickup";
    return;
  }
  // حي/مدينة عامة → لازم تفاصيل أدق
  if (isBroadAreaPlace(draft.pickup) && !draft.pickupPrecise) {
    draft.step = "pickup_detail";
    return;
  }
  // الوجهة اختيارية — ما منوقف عندها
  if (!draft.notesSettled && draft.notes === undefined && draft.step !== "confirm") {
    draft.step = "notes";
    return;
  }
  draft.step = "confirm";
}

function draftReadyForConfirm(draft) {
  return Boolean(
    draft.phone &&
      !unresolvedPlace(draft.pickup) &&
      (draft.pickupPrecise || !isBroadAreaPlace(draft.pickup))
  );
}

function askPickupDetail(chatId, draft) {
  draft.step = "pickup_detail";
  draft.waitingPickupDetail = true;
  drafts.set(chatId, draft);
  return say(
    chatId,
    `📍 تمام، الانطلاق <b>${esc(draft.pickup)}</b>\nوين بالضبط؟ اكتب معلم قريب (جامع، دوار، محل، بناء…).`,
    typingKeyboard("مثال: جنب جامع التقوى")
  );
}

function isExplicitConfirmText(text) {
  const t = text.trim().toLowerCase();
  return /^(✅\s*)?(أك[ّ']?د(\s*الطلب)?|اكد(\s*الطلب)?|تمام|أرسل|ارسل|نعم|اوك|أوك|اوكي|أوكي|ok|okay|متأكد|متاكد|موافق|يب|يبى|يلا)(\s+.*)?$/u.test(
    t
  );
}

async function cancelLatestOrder(chatId) {
  const res = await officeFetch("/telegram/orders/cancel-latest", {
    method: "POST",
    body: JSON.stringify({ chatId: String(chatId) })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || "ما قدرنا نلغي الطلب");
  return body;
}

async function finalizeConfirmedOrder(chatId, draft) {
  try {
    if (unresolvedPlace(draft.pickup)) {
      await say(chatId, "مكان الانطلاق غير محدد. أعد إرسال الموقع.", confirmKeyboard);
      return;
    }
    const created = await submitOrder({
      customerName: draft.customerName,
      customerPhone: draft.phone ?? "",
      pickupAddress: draft.pickup,
      pickupLat: draft.pickupLat,
      pickupLng: draft.pickupLng,
      dropoffAddress: effectiveDropoff(draft),
      notes: noteLine(draft),
      telegramChatId: String(chatId)
    });
    drafts.delete(chatId);
    learnFromConfirmedOrder({
      pickup: created.pickupAddress,
      dropoff: created.dropoffAddress
    });
    rememberCustomer(chatId, {
      customerName: draft.customerName,
      phone: draft.phone,
      username: draft.username,
      lastPickup: created.pickupAddress,
      lastDropoff: created.dropoffAddress,
      lastOrderAt: Date.now(),
      awaitingFeedback: true
    });
    await say(
      chatId,
      [
        "✅ <b>تم إرسال الطلب للسائقين</b>",
        `📍 <b>من:</b> ${esc(created.pickupAddress)}`,
        `🏁 <b>إلى:</b> ${esc(created.dropoffAddress)}`,
        `💰 <b>أجرة أول 2 كم:</b> ${esc(money(created.amount))}`,
        "المسافة الزيادة بتنحسب وقت التوصيل.",
        "",
        "شكرًا لثقتك بـ تاكسي برو 🚕 نتمنالك رحلة مريحة."
      ].join("\n"),
      menuKeyboard
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "تعذر إنشاء الطلب";
    await say(chatId, `${reason}\nيمكنك المحاولة مرة أخرى أو الإلغاء.`, confirmKeyboard);
  }
}

async function handleAiText(chatId, message, text) {
  if (!isTelegramAiEnabled() || isReservedBotText(text) || message.location || message.contact) {
    return false;
  }

  const memory = getCustomerMemory(chatId);
  let draft = drafts.get(chatId);

  // شكر / مجاملة: لا تفتح طلب جديد ولا تسأل عن الرقم
  if ((isThanksText(text) || /^(عم\s*قلك\s*)?شكر/u.test(text.trim())) && !draftIsActive(draft)) {
    if (draft && !draftIsActive(draft)) drafts.delete(chatId);
    const reply = buildCourtesyReply(memory);
    await say(chatId, reply, menuKeyboard);
    if (memory?.awaitingFeedback) {
      rememberCustomer(chatId, { awaitingFeedback: false });
    }
    return true;
  }

  // تحية: ترحيب دافئ باسم تاكسي برو
  if (isGreetingText(text) && !draftIsActive(draft)) {
    if (draft && !draftIsActive(draft)) drafts.delete(chatId);
    const reply = buildWelcomeReply(displayName(message.from));
    await say(chatId, reply, menuKeyboard);
    return true;
  }

  // طلب استخدام رقم تيليغرام نصيًا
  if (isTelegramNumberPhrase(text)) {
    if (!draft) {
      draft = {
        step: "phone",
        mode: "ai",
        customerName: displayName(message.from),
        username: message.from.username,
        phone: memory?.phone,
        aiHistory: []
      };
      drafts.set(chatId, draft);
    }
    if (memory?.phone && !draft.phone) {
      draft.phone = memory.phone;
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      if (draftReadyForConfirm(draft)) {
        await showConfirm(chatId, draft);
        return true;
      }
      await say(chatId, `تمام، استخدمنا رقمك المحفوظ: ${esc(draft.phone)}`, keyboardForDraft(draft, chatId));
      return true;
    }
    await say(
      chatId,
      memory?.phone
        ? `تمام، فيك تضغط «رقمي السابق» أو «رقمي على تيليغرام» أو تكتب رقم تاني 📱`
        : "تمام، اضغط زر «رقمي على تيليغرام» تحت ليوصّلنا رقمك مباشرة 📱",
      phoneKeyboardFor(memory)
    );
    return true;
  }

  const createdNow = !draft;
  if (!draft) {
    draft = {
      step: "start",
      mode: "ai",
      customerName: displayName(message.from),
      username: message.from.username,
      // لا نملأ الرقم المحفوظ تلقائيًا — نعرضه بزر «رقمي السابق» أو رقم تاني
      aiHistory: []
    };
    drafts.set(chatId, draft);
  }

  // تأكيد نصي صريح أثناء خطوة التأكيد بدون انتظار النموذج
  if (draft.step === "confirm" && isExplicitConfirmText(text) && draftReadyForConfirm(draft)) {
    await finalizeConfirmedOrder(chatId, draft);
    return true;
  }

  // الزبون ما بده يلغي
  if (isKeepOrderRequest(text)) {
    const reply = "تمام، الطلب بخير. إذا بدك شي تاني خبرني 🚕";
    pushAiHistory(draft, text, reply);
    drafts.set(chatId, draft);
    await say(chatId, reply, draftReadyForConfirm(draft) ? confirmKeyboard : keyboardForDraft(draft, chatId));
    return true;
  }

  // ما بدي روح / بطلت — إلغاء المسودة فقط
  if (isAbortDraftRequest(text)) {
    drafts.delete(chatId);
    await showMenu(chatId, "تمام، لغينا المسودة. إذا بدك سيارة بعدين خبرنا 🚕");
    return true;
  }

  // إلغاء طلب مُرسل / بلاه
  if (isCancelOrderRequest(text)) {
    try {
      await cancelLatestOrder(chatId);
      drafts.delete(chatId);
      rememberCustomer(chatId, { lastOrderAt: null, awaitingFeedback: false });
      await showMenu(chatId, "❌ <b>تم إلغاء الطلب</b>\nإذا بدك طلب جديد اختار من تحت.");
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ما قدرنا نلغي";
      await say(chatId, `⚠️ ${esc(reason)}`, menuKeyboard);
    }
    return true;
  }

  // استخدام الرقم المحفوظ بزر / تمام / «رقمي نفسو بتعرفو»
  if (
    memory?.phone &&
    !draft.phone &&
    (isSavedPhoneButton(text, memory) ||
      isUseSavedPhonePhrase(text) ||
      (isExplicitConfirmText(text) && draft.pickup))
  ) {
    draft.phone = memory.phone;
    const localPhoneMsg = extractLocalFields(text);
    applyAiFields(draft, localPhoneMsg, toWesternDigits, memory);
    syncDraftStep(draft);
    drafts.set(chatId, draft);
    if (draftReadyForConfirm(draft)) {
      try {
        draft.fareQuote = await fetchFareQuote();
        draft.minFare = draft.fareQuote.minFare;
      } catch {
        draft.minFare = 150;
      }
      await showConfirm(chatId, draft);
      return true;
    }
    await say(
      chatId,
      `تمام، رقمك ${esc(draft.phone)}${draft.pickup ? `\n📍 من: ${esc(draft.pickup)}` : "\n📍 من وين بدك السيارة؟"}`,
      keyboardForDraft(draft, chatId)
    );
    return true;
  }

  const local = extractLocalFields(text);
  const ai = await interpretTaxiMessage({
    draft,
    userText: text,
    customerName: draft.customerName
  });

  if (!ai && !localFieldsUseful(local)) {
    if (
      createdNow &&
      draft.step === "start" &&
      !draft.phone &&
      unresolvedPlace(draft.pickup) &&
      !draft.dropoff
    ) {
      drafts.delete(chatId);
    }
    return false;
  }

  if (ai?.intent === "cancel_order") {
    try {
      await cancelLatestOrder(chatId);
      drafts.delete(chatId);
      rememberCustomer(chatId, { lastOrderAt: null, awaitingFeedback: false });
      await showMenu(chatId, `❌ <b>تم إلغاء الطلب</b>\n${esc(ai.reply || "تم الإلغاء.")}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ما قدرنا نلغي";
      await say(chatId, `⚠️ ${esc(reason)}`, menuKeyboard);
    }
    return true;
  }

  if (ai?.intent === "cancel") {
    pushAiHistory(draft, text, ai.reply);
    await showMenu(chatId, `❌ <b>انلغى الطلب</b>\n${esc(ai.reply)}`);
    return true;
  }

  if (ai?.intent === "courtesy" && !draftIsActive(draft)) {
    drafts.delete(chatId);
    const reply = ai.reply || buildCourtesyReply(memory);
    await say(chatId, esc(reply), menuKeyboard);
    return true;
  }

  // تفاصيل أدق على حي عام (بعد ما يصير الرقم جاهز)
  if (draft.phone && draft.pickup && (draft.waitingPickupDetail || draft.step === "pickup_detail")) {
    const digits = toWesternDigits(text).replace(/\D/g, "");
    const isPhoneOnly =
      digits.length >= 8 && digits.length <= 15 && !/[A-Za-z\u0621-\u064A]/.test(text);
    if (
      !isPhoneOnly &&
      text.length >= 2 &&
      !isGreetingText(text) &&
      !isCancelOrderRequest(text) &&
      !isExplicitConfirmText(text)
    ) {
      const detail = text.slice(0, 200);
      if (!String(draft.pickup).includes(detail)) {
        draft.pickup = `${draft.pickup} — ${detail}`;
      }
      draft.pickupPrecise = true;
      draft.waitingPickupDetail = false;
    }
  }

  const merged = mergeFields(ai?.fields, local, draft);
  if (merged.useSavedPhone && memory?.phone) {
    merged.phone = memory.phone;
  }
  applyAiFields(draft, merged, toWesternDigits, memory);
  if (draft.pickup && draft.dropoff && placesOverlap(draft.pickup, draft.dropoff)) {
    draft.dropoff = undefined;
  }
  if (draft.pickup && !isBroadAreaPlace(draft.pickup)) {
    draft.pickupPrecise = true;
  }
  syncDraftStep(draft);

  const localReply = buildLocalReply(draft, memory);
  const aiReply =
    ai?.reply && ai.reply !== "تمام، كمّللي التفاصيل." ? ai.reply : null;
  const replyText =
    (aiReply && !shouldPreferLocalReply(aiReply, draft) ? aiReply : null) || localReply;

  pushAiHistory(draft, text, replyText);
  drafts.set(chatId, draft);

  if (draft.step === "pickup_detail" && !draft.pickupPrecise) {
    await askPickupDetail(chatId, draft);
    return true;
  }

  const wantsConfirm =
    ai?.intent === "confirm" ||
    isExplicitConfirmText(text) ||
    (draft.step === "confirm" && isExplicitConfirmText(text));

  if (wantsConfirm && draftReadyForConfirm(draft)) {
    draft.step = "confirm";
    drafts.set(chatId, draft);
    await finalizeConfirmedOrder(chatId, draft);
    return true;
  }

  // لا تعرض التأكيد إلا إذا الحقول مكتملة فعليًا (مو بس intent من النموذج)
  if (draftReadyForConfirm(draft)) {
    if (!draft.notesSettled && draft.notes === undefined && ai?.intent !== "ready_to_confirm") {
      draft.step = "notes";
      drafts.set(chatId, draft);
      await say(chatId, `${esc(replyText)}\n\n📝 في ملاحظة؟ اكتبها، أو اضغط «بدون ملاحظة».`, notesKeyboard);
      return true;
    }
    try {
      draft.fareQuote = await fetchFareQuote();
      draft.minFare = draft.fareQuote.minFare;
    } catch {
      draft.minFare = 150;
    }
    await showConfirm(chatId, draft);
    return true;
  }

  const markup = keyboardForDraft(draft, chatId);
  await say(chatId, esc(replyText), markup);
  return true;
}

async function callTelegram(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.ok === false) {
    throw new Error(payload.description || `Telegram ${method} failed`);
  }
  return payload.result;
}

function say(chatId, text, replyMarkup) {
  return callTelegram("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    reply_markup: replyMarkup
  });
}

function showMenu(
  chatId,
  text = "🚕 <b>أهلا وسهلا فيك بـ تاكسي برو Taxi Bro</b>\nكيف فيني ساعدك اليوم؟ إذا بدك سيارة اختار من تحت، أو اكتبلي وين بدك تنطلق:"
) {
  drafts.delete(chatId);
  return say(chatId, text, menuKeyboard);
}

function showPhone(chatId) {
  const memory = getCustomerMemory(chatId);
  const hint = memory?.phone
    ? `في رقم محفوظ ${memory.phone} — اضغط «رقمي السابق» أو ابعت رقم تاني.`
    : "اكتب الرقم كامل، أو اضغط «رقمي على تيليغرام».";
  return say(chatId, `📱 <b>رقم التواصل</b>\n${esc(hint)}`, phoneKeyboardFor(memory));
}

function money(value) {
  const amount = Number(value);
  const shown = Number.isFinite(amount) ? amount : 0;
  return `${new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 0 }).format(shown)} ل.س`;
}

async function officeFetch(path, init) {
  return fetch(`${apiBase}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      "X-Telegram-Bot-Secret": secret,
      ...(init?.headers ?? {})
    }
  });
}

async function fetchFareQuote() {
  const res = await officeFetch("/telegram/fare");
  if (!res.ok) throw new Error("تعذر قراءة السعر الابتدائي");
  const body = await res.json();
  return {
    minFare: typeof body.minFare === "number" && body.minFare > 0 ? body.minFare : 150,
    per100mFare: typeof body.per100mFare === "number" && body.per100mFare >= 0 ? body.per100mFare : 10
  };
}

async function resolvePlace(lat, lng) {
  const res = await officeFetch("/telegram/place", {
    method: "POST",
    body: JSON.stringify({ lat, lng })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || typeof body.place !== "string" || body.place.trim().length < 2) {
    throw new Error(body.message || "تعذر تحديد أقرب معلم");
  }
  return body.place.trim();
}

function unresolvedPlace(value) {
  return !value || /أقرب معلم|موقع الخريطة|موقعك الحالي|\d+\.\d{3,}/.test(value);
}

async function captureLocation(chatId, draft, location) {
  draft.pickupLat = location.latitude;
  draft.pickupLng = location.longitude;
  drafts.set(chatId, draft);
  await say(chatId, "🔄 <b>عم دور على أقرب معلم...</b>", keyboard([[btn(CANCEL, { style: "danger" })]]));
  try {
    draft.pickup = await resolvePlace(location.latitude, location.longitude);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "ما قدرنا نلاقي معلم قريب";
    if (draft.mode === "current" && !draft.phone) {
      drafts.delete(chatId);
      await say(chatId, `⚠️ ${esc(reason)}\nاضغط «لموقعي هاد» مرة تانية.`, menuKeyboard);
      return;
    }
    draft.step = "pickup";
    drafts.set(chatId, draft);
    await say(chatId, `⚠️ ${esc(reason)}\nاكتب المكان أو حدده من الخريطة مرة تانية.`, otherPlaceKeyboard);
    return;
  }
  drafts.set(chatId, draft);
  if (!draft.phone) {
    draft.step = "phone";
    drafts.set(chatId, draft);
    await say(
      chatId,
      `📍 <b>الموقع:</b> ${esc(draft.pickup)}\n\n📱 <b>ابعت رقم التواصل</b>\nاكتب الرقم كامل برسالة وحدة، أو اضغط «رقمي على تيليغرام».`,
      phoneKeyboard
    );
    return;
  }
  draft.step = "notes";
  drafts.set(chatId, draft);
  await say(
    chatId,
    `📍 <b>الموقع:</b> ${esc(draft.pickup)}\n\n📝 <b>في ملاحظة أو وجهة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».`,
    notesKeyboard
  );
}

async function submitOrder(input) {
  const res = await officeFetch("/telegram/orders", {
    method: "POST",
    body: JSON.stringify(input)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || "تعذر إنشاء الطلب");
  return {
    amount: body.amount ?? "0",
    pickupAddress: body.pickupAddress ?? input.pickupAddress ?? "",
    dropoffAddress: body.dropoffAddress ?? input.dropoffAddress
  };
}

async function enrichDraftPlacesFromMaps(draft) {
  if (draft.pickup) {
    draft.pickup = (await resolvePlaceLabelLive(draft.pickup)) || draft.pickup;
  }
  if (draft.dropoff && draft.dropoff !== DEFAULT_DROPOFF) {
    draft.dropoff = (await resolvePlaceLabelLive(draft.dropoff)) || draft.dropoff;
  }
}

async function showConfirm(chatId, draft) {
  const quote = draft.fareQuote ?? (await fetchFareQuote().catch(() => ({ minFare: 150, per100mFare: 10 })));
  draft.fareQuote = quote;
  draft.minFare = quote.minFare;
  await enrichDraftPlacesFromMaps(draft).catch(() => {});
  draft.dropoff = effectiveDropoff(draft);
  draft.step = "confirm";
  drafts.set(chatId, draft);
  const notes = draft.notes?.trim() ? esc(draft.notes.trim()) : "ما في";
  await say(
    chatId,
    [
      "🚕 <b>هيك الطلب</b>",
      "",
      `📍 <b>من:</b> ${esc(draft.pickup)}`,
      `🏁 <b>إلى:</b> ${esc(draft.dropoff)}`,
      `📱 <b>الرقم:</b> ${esc(draft.phone)}`,
      `📝 <b>ملاحظات:</b> ${notes}`,
      `💰 <b>أجرة أول 2 كم:</b> ${esc(money(quote.minFare))}`,
      `➕ <b>بعد الـ 2 كم:</b> ${esc(money(quote.per100mFare))} لكل 100 متر`,
      "",
      "إذا تمام: اضغط «أكّد الطلب» أو اكتب اوك / متأكد."
    ].join("\n"),
    confirmKeyboard
  );
}

function westernDigits(value) {
  return value
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
}

function noteLine(draft) {
  const parts = [draft.notes?.trim(), draft.username ? `تيليغرام: @${draft.username}` : ""].filter(Boolean);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function askPickup(chatId, draft) {
  if (draft.pickup && !unresolvedPlace(draft.pickup)) {
    draft.step = "notes";
    drafts.set(chatId, draft);
    return say(
      chatId,
      "📝 <b>في ملاحظة أو وجهة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».",
      notesKeyboard
    );
  }
  draft.step = "pickup";
  drafts.set(chatId, draft);
  return say(
    chatId,
    "📌 <b>من وين بدك السيارة؟</b>\nاكتب المكان، أو اضغط «حدد من الخريطة».",
    otherPlaceKeyboard
  );
}

async function botIsEnabled() {
  try {
    const res = await officeFetch("/telegram/status");
    if (!res.ok) return true;
    const body = await res.json();
    return body.enabled !== false;
  } catch {
    return true;
  }
}

async function sayMaintenance(chatId) {
  await officeFetch("/telegram/paused-chat", {
    method: "POST",
    body: JSON.stringify({ chatId: String(chatId) })
  }).catch(() => undefined);
  await say(
    chatId,
    [
      "🛠️ <b>البوت في حالة صيانة</b>",
      "سيتم اعلامك حين العودة للعمل.",
      "",
      "يمكنك طلب سيارة بالاتصال أو مراسلة واتساب للأرقام التالية:",
      '<a href="tel:+963985717666">0985717666</a> · <a href="https://wa.me/963985717666">واتساب</a>',
      '<a href="tel:+963985717999">0985717999</a> · <a href="https://wa.me/963985717999">واتساب</a>',
      '<a href="tel:+963985717333">0985717333</a> · <a href="https://wa.me/963985717333">واتساب</a>'
    ].join("\n"),
    { remove_keyboard: true }
  );
}

async function deliverResumeNotices() {
  if (!(await botIsEnabled())) return;
  const res = await officeFetch("/telegram/resume-notices");
  if (!res.ok) return;
  const body = await res.json().catch(() => ({}));
  const chatIds = Array.isArray(body.chatIds) ? body.chatIds : [];
  const sent = [];
  for (const id of chatIds) {
    try {
      await showMenu(id, "✅ <b>انتهت الصيانة</b>\nرجع البوت يشتغل، فيك تطلب سيارة.");
      sent.push(String(id));
    } catch (error) {
      console.error("[telegram] resume", error);
    }
  }
  if (sent.length > 0) {
    await officeFetch("/telegram/resume-notices/ack", {
      method: "POST",
      body: JSON.stringify({ chatIds: sent })
    }).catch(() => undefined);
  }
}

async function handle(message) {
  if (message.chat.type !== "private" || !message.from) return;
  const chatId = message.chat.id;
  const text = message.text?.trim() ?? "";

  if (!(await botIsEnabled())) {
    await sayMaintenance(chatId);
    return;
  }

  if (!drafts.has(chatId) && message.location) {
    const draft = {
      step: "start",
      mode: "current",
      customerName: displayName(message.from),
      username: message.from.username
    };
    drafts.set(chatId, draft);
    await captureLocation(chatId, draft, message.location);
    return;
  }

  if (text === "/start" || isCancel(text)) {
    await showMenu(
      chatId,
      isCancel(text) ? "❌ <b>انلغى الطلب</b>\nإذا بدك، اختار من جديد." : undefined
    );
    return;
  }

  if (text === CURRENT || text === "طلب سيارة لموقعي الحالي" || text === OTHER || text === "طلب سيارة لموقع آخر") {
    const mode = text === OTHER || text === "طلب سيارة لموقع آخر" ? "other" : "current";
    const draft = {
      step: "phone",
      mode,
      customerName: displayName(message.from),
      username: message.from.username
    };
    drafts.set(chatId, draft);
    await showPhone(chatId);
    return;
  }

  // نص حر → الذكاء الاصطناعي (مع بقاء الأزرار للمسارات التقليدية)
  if (text && !message.location && !message.contact) {
    const handledByAi = await handleAiText(chatId, message, text);
    if (handledByAi) return;
  }

  const draft = drafts.get(chatId);
  if (!draft) {
    await showMenu(chatId);
    return;
  }

  if (draft.step === "phone") {
    const memory = getCustomerMemory(chatId);
    if (message.contact?.phone_number) {
      const digits = westernDigits(message.contact.phone_number).replace(/\D/g, "");
      if (digits.length < 8 || digits.length > 15) {
        await say(chatId, "⚠️ الرقم اللي وصلني مو صالح. اكتب الرقم كامل.", phoneKeyboardFor(memory));
        return;
      }
      draft.phone = digits;
      drafts.set(chatId, draft);
      await askPickup(chatId, draft);
      return;
    }
    if (isSavedPhoneButton(text, memory) && memory?.phone) {
      draft.phone = memory.phone;
      drafts.set(chatId, draft);
      await askPickup(chatId, draft);
      return;
    }
    if (text === USE_MY_NUMBER || text === "استخدام رقمي الحالي") {
      await say(chatId, "📱 اضغط الزر الأزرق ليوصلك رقمك على تيليغرام.", phoneKeyboardFor(memory));
      return;
    }
    const typed = westernDigits(text).replace(/\D/g, "");
    const hasLetters = /[A-Za-z\u0621-\u064A]/.test(text);
    if (!hasLetters && typed.length >= 8 && typed.length <= 15) {
      draft.phone = typed;
      drafts.set(chatId, draft);
      await askPickup(chatId, draft);
      return;
    }
    await say(
      chatId,
      memory?.phone
        ? `🔢 اكتب رقم تاني، أو اضغط «رقمي السابق ${memory.phone}».`
        : "🔢 اكتب الرقم كامل برسالة وحدة، مثل 0933123456.",
      phoneKeyboardFor(memory)
    );
    return;
  }

  if (draft.step === "pickup") {
    if (message.location) {
      await captureLocation(chatId, draft, message.location);
      return;
    }
    if (text.length < 2 || text.startsWith("/")) {
      await say(chatId, "✍️ اكتب مكان الانطلاق، أو اضغط «حدد من الخريطة».", otherPlaceKeyboard);
      return;
    }
    draft.pickup = text.slice(0, 300);
    if (isBroadAreaPlace(draft.pickup) && !draft.pickupPrecise) {
      await askPickupDetail(chatId, draft);
      return;
    }
    draft.pickupPrecise = true;
    draft.step = "notes";
    drafts.set(chatId, draft);
    await say(chatId, "📝 <b>في ملاحظة أو وجهة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».", notesKeyboard);
    return;
  }

  if (draft.step === "pickup_detail") {
    if (text.length < 2 || text.startsWith("/")) {
      await askPickupDetail(chatId, draft);
      return;
    }
    draft.pickup = `${draft.pickup} — ${text.slice(0, 200)}`;
    draft.pickupPrecise = true;
    draft.waitingPickupDetail = false;
    draft.step = "notes";
    drafts.set(chatId, draft);
    await say(chatId, "📝 <b>في ملاحظة أو وجهة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».", notesKeyboard);
    return;
  }

  if (draft.step === "dropoff") {
    // الوجهة اختيارية — فراغ/تخطي → قيمة افتراضية
    if (!text || text.startsWith("/") || text === NO_NOTES || text === "بدون ملاحظات") {
      draft.dropoff = DEFAULT_DROPOFF;
    } else {
      draft.dropoff = text.slice(0, 300);
    }
    draft.step = "notes";
    drafts.set(chatId, draft);
    await say(chatId, "📝 <b>في ملاحظة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».", notesKeyboard);
    return;
  }

  if (draft.step === "notes") {
    if (!text) {
      await say(chatId, "📝 اكتب الملاحظة، أو اضغط «بدون ملاحظة».", notesKeyboard);
      return;
    }
    draft.notes = text === NO_NOTES || text === "بدون ملاحظات" ? undefined : text.slice(0, 2000);
    draft.notesSettled = true;
    if (unresolvedPlace(draft.pickup)) {
      draft.step = "pickup";
      drafts.set(chatId, draft);
      await say(chatId, "⚠️ مكان الانطلاق مو واضح. اكتبه أو حدده من الخريطة.", otherPlaceKeyboard);
      return;
    }
    try {
      draft.fareQuote = await fetchFareQuote();
      draft.minFare = draft.fareQuote.minFare;
    } catch {
      draft.minFare = 150;
    }
    await showConfirm(chatId, draft);
    return;
  }

  if (draft.step === "confirm") {
    if (text !== CONFIRM && !isExplicitConfirmText(text)) {
      await say(chatId, "اضغط تأكيد الطلب للإرسال، أو إلغاء للبدء من جديد.", confirmKeyboard);
      return;
    }
    await finalizeConfirmedOrder(chatId, draft);
  }
}

async function poll() {
  let offset = 0;
  for (;;) {
    try {
      await deliverResumeNotices();
      const updates = await callTelegram("getUpdates", {
        offset,
        timeout: 25,
        allowed_updates: ["message"]
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.message) {
          await handle(update.message).catch((error) => {
            console.error("[telegram] message", error);
          });
        }
      }
    } catch (error) {
      console.error("[telegram] poll", error);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
}

const localBotStopped = fs.existsSync(new URL("../.local-stop", import.meta.url));

if (!token || !secret) {
  console.log("بوت تيليغرام بانتظار TELEGRAM_BOT_TOKEN و TELEGRAM_BOT_SECRET في ملف .env");
  setInterval(() => undefined, 60_000);
} else if (localBotStopped) {
  console.log("بوت تيليغرام المحلي متوقف");
  setInterval(() => undefined, 60_000);
} else {
  console.log(
    isTelegramAiEnabled()
      ? "بوت تيليغرام يعمل (AI مفعّل — ردود حرفية + أزرار)"
      : "بوت تيليغرام يعمل (AI متوقف — الأزرار فقط)"
  );
  void poll();
}
