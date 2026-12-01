import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildCourtesyReply,
  buildLocalReply,
  buildSmallTalkReply,
  buildWelcomeReply,
  extractFreePlaceLabel,
  extractLocalFields,
  extractPhoneDigits,
  HURRY_ORDER_TIP,
  interpretTaxiMessage,
  isAbortDraftRequest,
  isAreaDetailText,
  isBareCarRequest,
  isConfusedComplaintText,
  isJunkPlace,
  isBroadAreaPlace,
  isCancelOrderRequest,
  isDropoffDenial,
  isForgetConversationText,
  isGreetingText,
  isKeepOrderRequest,
  isOrderMetaQuestion,
  isPersonalPlace,
  isPhoneOnlyMessage,
  isSendCarToPlace,
  isSmallTalkText,
  isTelegramAiEnabled,
  isTelegramNumberPhrase,
  isThanksText,
  isUseSavedPhonePhrase,
  localFieldsUseful,
  mergeFields,
  pushAiHistory,
  shouldPreferLocalReply,
  toWesternDigits,
  userMentionsDestination
} from "./ai.mjs";
import { learnFromConfirmedOrder, resolvePlaceLabel, resolvePlaceLabelLive } from "./place-memory.mjs";
import {
  findLandmarkWithArea,
  findNeighborhood,
  formatLandmarkSuggestions,
  isKnownLandmark,
  learnLandmarkInNeighborhood,
  pickSuggestedLandmark,
  resolveKnownPickup,
  suggestSimilarPlaces
} from "./places-neighborhoods.mjs";
import { findPlacesInText } from "./places-tartous.mjs";
import {
  getVoiceFileId,
  isVoiceTranscriptionEnabled,
  synthesizeSpeech,
  transcribeTelegramVoice
} from "./voice.mjs";

function stripWrappingQuotes(value) {
  const trimmed = String(value ?? "").trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = stripWrappingQuotes(trimmed.slice(eq + 1));
    const current = process.env[key];
    const normalized = current === undefined ? "" : stripWrappingQuotes(current);
    if (!normalized) process.env[key] = value;
    else if (normalized !== String(current).trim()) process.env[key] = normalized;
  }
}

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnvFile(path.resolve(here, "../../../.env"));
loadEnvFile(path.resolve(here, "../.env"));

const token = stripWrappingQuotes(process.env.TELEGRAM_BOT_TOKEN ?? "");
const secret = stripWrappingQuotes(process.env.TELEGRAM_BOT_SECRET ?? "");
process.env.TELEGRAM_BOT_TOKEN = token;
process.env.TELEGRAM_BOT_SECRET = secret;
const apiBase = (process.env.API_BASE_URL ?? "http://localhost:4000/api").replace(/\/$/, "");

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

function serializeDraft(draft) {
  if (!draft || typeof draft !== "object") return null;
  const {
    step,
    mode,
    customerName,
    username,
    phone,
    pickup,
    pickupLat,
    pickupLng,
    dropoff,
    notes,
    notesSettled,
    noteTags,
    pickupPrecise,
    waitingPickupDetail,
    waitingUnknownArea,
    waitingPlaceConfirm,
    placeSuggestions,
    carTypeSettled,
    vehicleRequirement,
    vehicleCondition,
    minFare,
    aiHistory
  } = draft;
  return {
    step,
    mode,
    customerName,
    username,
    phone,
    pickup,
    pickupLat,
    pickupLng,
    dropoff,
    notes,
    notesSettled,
    noteTags: Array.isArray(noteTags) ? noteTags.slice(0, 12) : [],
    pickupPrecise,
    waitingPickupDetail,
    waitingUnknownArea: Boolean(waitingUnknownArea),
    waitingPlaceConfirm: Boolean(waitingPlaceConfirm),
    placeSuggestions: Array.isArray(placeSuggestions) ? placeSuggestions.slice(0, 3) : undefined,
    carTypeSettled: Boolean(carTypeSettled),
    vehicleRequirement: vehicleRequirement || null,
    vehicleCondition: vehicleCondition || "ANY",
    minFare,
    aiHistory: Array.isArray(aiHistory) ? aiHistory.slice(-12) : []
  };
}

async function loadConversationState(chatId) {
  try {
    const res = await officeFetch(`/telegram/conversation/${encodeURIComponent(String(chatId))}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function persistConversationState(chatId, opts = {}) {
  const draft = drafts.has(chatId) ? serializeDraft(drafts.get(chatId)) : null;
  const memory = getCustomerMemory(chatId);
  const phone = draft?.phone || memory?.phone || null;
  const payload = {
    customerName: draft?.customerName || memory?.customerName || null,
    username: draft?.username || memory?.username || null,
    customerPhone: phone,
    draft: opts.clearDraft ? null : draft,
    memory: memory || null,
    clearDraft: Boolean(opts.clearDraft),
    appendMessage: opts.clearMessages ? null : opts.appendMessage || null
  };
  if (opts.clearMessages) {
    payload.messages = opts.appendMessage
      ? [
          {
            role: opts.appendMessage.role || "user",
            content: String(opts.appendMessage.content).slice(0, 2000),
            at: opts.appendMessage.at || new Date().toISOString()
          }
        ]
      : [];
  }
  try {
    await officeFetch(`/telegram/conversation/${encodeURIComponent(String(chatId))}`, {
      method: "PUT",
      body: JSON.stringify(payload)
    });
  } catch (error) {
    console.error("[telegram] persist conversation", error instanceof Error ? error.message : error);
  }
}

const hydratedChats = new Set();
/** آخر رسائل محفوظة لربطها بمسودة جديدة بعد إعادة التشغيل */
const chatTranscripts = new Map();

async function ensureConversationHydrated(chatId) {
  const key = String(chatId);
  if (hydratedChats.has(key)) return;
  hydratedChats.add(key);
  const saved = await loadConversationState(chatId);
  if (!saved) return;
  if (Array.isArray(saved.messages) && saved.messages.length) {
    chatTranscripts.set(key, saved.messages.slice(-12));
  }
  if (saved.draft && typeof saved.draft === "object") {
    drafts.set(chatId, {
      ...saved.draft,
      aiHistory: Array.isArray(saved.draft.aiHistory)
        ? saved.draft.aiHistory
        : Array.isArray(saved.messages)
          ? saved.messages.slice(-12)
          : []
    });
  }
  if (saved.memory && typeof saved.memory === "object") {
    customerMemory.set(key, { ...saved.memory });
  } else if (saved.customerPhone) {
    rememberCustomer(chatId, {
      phone: saved.customerPhone,
      customerName: saved.customerName,
      username: saved.username
    });
  }
}

function draftIsActive(draft) {
  if (!draft) return false;
  if (draft.step === "confirm" || draft.step === "car_type" || draft.step === "notes") return true;
  return Boolean(
    draft.phone || draft.pickup || draft.dropoff || draft.notesSettled || draft.carTypeSettled
  );
}

function displayName(user) {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();
  return name || "زبون تيليغرام";
}

function keyboard(rows, { placeholder = "اختار زر من تحت" } = {}) {
  return {
    keyboard: rows,
    resize_keyboard: true,
    is_persistent: true,
    one_time_keyboard: false,
    input_field_placeholder: placeholder.slice(0, 64)
  };
}

function inlineKeyboard(rows) {
  return { inline_keyboard: rows };
}

function btn(text, extra = {}) {
  return { text, ...extra };
}

function ibtn(text, data) {
  return { text, callback_data: String(data).slice(0, 64) };
}

const hideReplyKeyboard = { remove_keyboard: true };

/** القائمة بدون أزرار موقع — الانطلاق بالنص فقط */
const menuKeyboard = hideReplyKeyboard;
/** عند طلب مكان الانطلاق: بدون خريطة / GPS */
const placeAskKeyboard = hideReplyKeyboard;
const otherPlaceKeyboard = hideReplyKeyboard;
const contactReplyKeyboard = keyboard([[btn(USE_MY_NUMBER, { request_contact: true })]]);

function phoneInlineFor(memory) {
  const rows = [];
  if (memory?.phone) {
    rows.push([ibtn(`📱 رقمي السابق ${memory.phone}`, "saved_phone")]);
  }
  rows.push([ibtn("📱 رقمي على تيليغرام", "want_contact")]);
  return inlineKeyboard(rows);
}

function carTypeInline() {
  return inlineKeyboard([
    [ibtn("🚗 خاصة", "car_private"), ibtn("🚕 عامة (صفراء)", "car_public")],
    [ibtn("➖ غير مهم", "car_any")]
  ]);
}

function notesInline() {
  return inlineKeyboard([
    [ibtn("🐾 معه حيوان أليف", "note_pet"), ibtn("✨ سيارة حديثة", "note_modern")],
    [ibtn(NO_NOTES, "no_notes")]
  ]);
}

function unknownAreaInline() {
  return inlineKeyboard([[ibtn("🤷 ما بعرف / كمّل الطلب", "area_skip")]]);
}

function placeConfirmInline(suggestions = []) {
  const rows = (suggestions || []).slice(0, 3).map((s, i) => {
    const title = String(s.landmark || s.label || "").slice(0, 28);
    return [ibtn(`✅ قصدك: ${title}`, `place_yes_${i}`)];
  });
  rows.push([ibtn("✍️ لا، كمّل كما كتبت", "place_no")]);
  return inlineKeyboard(rows);
}

function confirmInline() {
  return inlineKeyboard([[ibtn(CONFIRM, "confirm")], [ibtn("❌ إلغاء", "cancel")]]);
}

/** تخطي سؤال الحارة لمعلم غير معروف */
function isSkipUnknownAreaText(text) {
  const t = String(text ?? "").trim();
  if (!t) return true;
  return /^(ما\s*بعرف|مابعرف|مش\s*عارف|مو\s*عارف|ما\s*دري|مادري|ما\s*بعرف(?:ها|و)?|كم[ّ']?ل|كملي|تخط[ىي]|بلاها|ما\s*بيهم|مابهم|انسَ?ها|ما\s*مهم|غير\s*مهم|ما\s*في\s*فكرة|مافي\s*فكرة)$/iu.test(
    t
  );
}

/** معلم حر مو معروف بالملف ولا حي عام ولا مكان شخصي */
function shouldAskUnknownArea(pickup) {
  if (!pickup || unresolvedPlace(pickup)) return false;
  if (isPersonalPlace(pickup)) return false;
  if (isBroadAreaPlace(pickup)) return false;
  if (/[—\-–]/.test(String(pickup))) return false;
  if (isKnownLandmark(pickup) || resolveKnownPickup(pickup)) return false;
  if (findNeighborhood(pickup)) return false;
  return true;
}

function applySuggestedPlace(draft, suggestion) {
  if (!suggestion) return;
  if (suggestion.neighborhood && suggestion.landmark) {
    const same =
      String(suggestion.landmark).trim() === String(suggestion.neighborhood).trim();
    draft.pickup = same
      ? suggestion.neighborhood
      : `${suggestion.landmark} — ${suggestion.neighborhood}`;
    draft.pickupPrecise = !same || !isBroadAreaPlace(suggestion.neighborhood);
  } else if (suggestion.label) {
    draft.pickup = suggestion.label;
    draft.pickupPrecise = !isBroadAreaPlace(suggestion.label);
  }
  draft.waitingPlaceConfirm = false;
  draft.placeSuggestions = undefined;
  draft.waitingUnknownArea = false;
}

async function askPlaceConfirm(chatId, draft, suggestions) {
  draft.step = "place_confirm";
  draft.waitingPlaceConfirm = true;
  draft.placeSuggestions = suggestions.slice(0, 3);
  draft.pickupPrecise = true;
  drafts.set(chatId, draft);
  clearedReplyKb.delete(chatId);
  const typed = esc(String(draft.pickup || "").split(/\s*[—\-–]/u)[0].trim());
  const top = suggestions[0];
  const body =
    suggestions.length === 1
      ? `📍 كتبت «${typed}»\nقصدك <b>${esc(top.label)}</b>؟`
      : `📍 كتبت «${typed}» — أقرب أماكن:\n${suggestions
          .map((s, i) => `${i + 1}) ${esc(s.label)}`)
          .join("\n")}\nأي واحد قصدك؟`;
  await sayForTyping(chatId, body, placeConfirmInline(suggestions));
}

/**
 * بعد تثبيت نص الانطلاق: معروف → كمّل | اشتباه إملائي → أكّد | وإلا اسأل الحارة
 */
async function continueAfterPickupText(chatId, draft) {
  const known = resolveKnownPickup(draft.pickup);
  if (known?.pickup) {
    draft.pickup = known.pickup;
    draft.pickupPrecise = known.precise;
    draft.waitingUnknownArea = false;
    draft.waitingPlaceConfirm = false;
    if (known.precise) attachNeighborhoodArea(draft);
    syncDraftStep(draft);
    drafts.set(chatId, draft);
    if (needsPickupDetail(draft)) {
      await askPickupDetail(chatId, draft);
      return;
    }
    await advanceOrderFlow(chatId, draft);
    return;
  }

  attachNeighborhoodArea(draft);
  if (needsPickupDetail(draft)) {
    await askPickupDetail(chatId, draft);
    return;
  }

  const suggestions = suggestSimilarPlaces(draft.pickup, 3).filter((s) => s.score >= 0.74);
  if (suggestions.length) {
    const top = suggestions[0];
    const second = suggestions[1];
    const clearWinner = top.score >= 0.9 && (!second || top.score - second.score >= 0.06);
    if (clearWinner) {
      // قريب جدًا: ثبّت واذكر التصحيح بجملة قصيرة
      applySuggestedPlace(draft, top);
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      await say(chatId, `📍 تمام، اعتبرناها <b>${esc(top.label)}</b>.`);
      if (needsPickupDetail(draft)) {
        await askPickupDetail(chatId, draft);
        return;
      }
      await advanceOrderFlow(chatId, draft);
      return;
    }
    await askPlaceConfirm(chatId, draft, suggestions);
    return;
  }

  if (shouldAskUnknownArea(draft.pickup)) {
    await askUnknownArea(chatId, draft);
    return;
  }
  await advanceOrderFlow(chatId, draft);
}

async function finishUnknownAreaAndContinue(chatId, draft) {
  draft.waitingUnknownArea = false;
  draft.pickupPrecise = true;
  syncDraftStep(draft);
  drafts.set(chatId, draft);
  await advanceOrderFlow(chatId, draft);
}

async function applyUnknownAreaAnswer(chatId, draft, text) {
  if (isSkipUnknownAreaText(text) || isPhoneOnlyMessage(text)) {
    if (isPhoneOnlyMessage(text)) {
      const digits = toWesternDigits(text).replace(/\D/g, "");
      if (digits.length >= 8 && digits.length <= 15) draft.phone = digits;
    }
    pushAiHistory(draft, text, "تمام، كمّلنا بالمكان كما هو.");
    await finishUnknownAreaAndContinue(chatId, draft);
    return true;
  }

  const area = findNeighborhood(text);
  if (area?.name) {
    const base = String(draft.pickup || "")
      .split(/\s*[—\-–]/u)[0]
      .trim();
    const learned = learnLandmarkInNeighborhood(base, area.name);
    if (learned?.neighborhood) {
      draft.pickup = `${learned.landmark} — ${learned.neighborhood}`;
    } else {
      draft.pickup = `${base} — ${area.name}`;
    }
    draft.waitingUnknownArea = false;
    draft.pickupPrecise = true;
    syncDraftStep(draft);
    drafts.set(chatId, draft);
    pushAiHistory(draft, text, `تمام، ${draft.pickup}`);
    await say(chatId, `📍 تمام، سجّلناها بـ <b>${esc(area.name)}</b>.`);
    await advanceOrderFlow(chatId, draft);
    return true;
  }

  // حارة مو موجودة بالقائمة → كمّل الطلب عادي بنفس النص
  pushAiHistory(draft, text, "تمام، كمّلنا بالمكان.");
  await finishUnknownAreaAndContinue(chatId, draft);
  return true;
}

async function askUnknownArea(chatId, draft) {
  draft.step = "unknown_area";
  draft.waitingUnknownArea = true;
  draft.pickupPrecise = true;
  drafts.set(chatId, draft);
  clearedReplyKb.delete(chatId);
  const place = esc(draft.pickup);
  await sayForTyping(
    chatId,
    `📍 تمام، الانطلاق <b>${place}</b>\nوين موجود هالمكان بطرطوس؟ بأي حارة؟\nإذا مو عارف اضغط «ما بعرف / كمّل الطلب».`,
    unknownAreaInline()
  );
}

function appendNoteTag(draft, tag) {
  if (!Array.isArray(draft.noteTags)) draft.noteTags = [];
  if (!draft.noteTags.includes(tag)) draft.noteTags.push(tag);
  draft.notes = draft.noteTags.join("، ");
}

function carTypeLabel(draft) {
  if (draft?.vehicleRequirement === "PRIVATE") return "خاصة";
  if (draft?.vehicleRequirement === "PUBLIC") return "عامة (صفراء)";
  if (draft?.vehicleRequirement === "ANY" || draft?.carTypeSettled) return "غير مهم";
  return "غير محدد";
}

/** توافق مع الاستدعاءات القديمة */
const phoneKeyboard = phoneInlineFor(null);
const notesKeyboard = notesInline();
const confirmKeyboard = confirmInline();

function phoneKeyboardFor(memory) {
  return phoneInlineFor(memory);
}

function typingKeyboard(_placeholder) {
  return undefined;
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
    text === CANCEL ||
    text === USE_MY_NUMBER ||
    text === NO_NOTES ||
    text === CONFIRM ||
    text === "استخدام رقمي الحالي" ||
    text === "بدون ملاحظات" ||
    text === "إلغاء" ||
    text === "📍 لموقعي هاد" ||
    text === "📌 لموقع تاني" ||
    text === "🗺️ حدد من الخريطة"
  );
}

function effectiveDropoff(draft) {
  const value = String(draft?.dropoff ?? "").trim();
  return value.length >= 2 ? value : DEFAULT_DROPOFF;
}

function keyboardForDraft(draft, chatId) {
  if (!draft.pickup || unresolvedPlace(draft.pickup)) return placeAskKeyboard;
  if (needsPickupDetail(draft) || draft.step === "pickup_detail") return placeAskKeyboard;
  if (draft.waitingPlaceConfirm || draft.step === "place_confirm") {
    return placeConfirmInline(draft.placeSuggestions || []);
  }
  if (draft.waitingUnknownArea || draft.step === "unknown_area") return unknownAreaInline();
  if (!draft?.phone) return phoneInlineFor(chatId != null ? getCustomerMemory(chatId) : null);
  if (!draft.carTypeSettled || draft.step === "car_type") return carTypeInline();
  if (!draft.notesSettled || draft.step === "notes") return notesInline();
  if (draft.step === "confirm" || draftReadyForConfirm(draft)) return confirmInline();
  return notesInline();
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
  if (fields.vehicleRequirement === "PRIVATE" || fields.vehicleRequirement === "PUBLIC" || fields.vehicleRequirement === "ANY") {
    draft.vehicleRequirement = fields.vehicleRequirement;
    draft.carTypeSettled = true;
    changed = true;
  }
  if (fields.vehicleCondition === "NEW") {
    draft.vehicleCondition = "NEW";
    if (!Array.isArray(draft.noteTags)) draft.noteTags = [];
    if (!draft.noteTags.includes("سيارة حديثة")) draft.noteTags.push("سيارة حديثة");
    draft.notes = draft.noteTags.join("، ");
    changed = true;
  }
  // الملاحظات: من رسالة وحدة أو بعد نوع السيارة
  if (draft.carTypeSettled || fields.vehicleRequirement || fields.skipNotes || fields.notes) {
    if (fields.skipNotes) {
      if (!draft.notes?.trim()) draft.notes = undefined;
      draft.notesSettled = true;
      changed = true;
    } else if (fields.notes) {
      draft.notes = fields.notes.slice(0, 2000);
      draft.notesSettled = true;
      changed = true;
    }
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

/** هل الانطلاق جاهز ولا لسا بدّو تفصيل؟ */
function needsPickupDetail(draft) {
  if (!draft?.pickup || unresolvedPlace(draft.pickup)) return false;
  if (draft.pickupPrecise) return false;
  if (draft.waitingPickupDetail) return true;
  if (isBroadAreaPlace(draft.pickup)) return true;
  return false;
}

function syncDraftStep(draft) {
  // ترتيب صارم: انطلاق → تفصيل → حارة لمعلم مجهول → رقم → ملاحظات → تأكيد
  if (unresolvedPlace(draft.pickup)) {
    draft.step = "pickup";
    return;
  }
  if (needsPickupDetail(draft)) {
    draft.step = "pickup_detail";
    draft.waitingPickupDetail = true;
    return;
  }
  if (draft.waitingPlaceConfirm) {
    draft.step = "place_confirm";
    return;
  }
  if (draft.waitingUnknownArea) {
    draft.step = "unknown_area";
    return;
  }
  if (!draft.phone) {
    draft.step = "phone";
    return;
  }
  if (!draft.carTypeSettled) {
    draft.step = "car_type";
    return;
  }
  if (!draft.notesSettled) {
    draft.step = "notes";
    return;
  }
  draft.step = "confirm";
}

function draftReadyForConfirm(draft) {
  return Boolean(
    draft.phone &&
      !unresolvedPlace(draft.pickup) &&
      !needsPickupDetail(draft) &&
      (draft.pickupPrecise || !isBroadAreaPlace(draft.pickup)) &&
      draft.carTypeSettled &&
      draft.notesSettled
  );
}

/**
 * معلم من neighborhoods.json مع حارته → ثبّت الانطلاق دفعة واحدة
 * @returns {boolean} true إذا اغتني الاسم وصار دقيق
 */
function attachNeighborhoodArea(draft) {
  if (!draft?.pickup || /[—\-]/.test(draft.pickup)) return false;
  const hit = findLandmarkWithArea(draft.pickup);
  if (!hit?.neighborhood?.name) return false;
  const base = hit.landmark.name;
  const area = hit.neighborhood.name;
  if (String(draft.pickup).includes(area)) {
    draft.pickupPrecise = true;
    return true;
  }
  draft.pickup = `${base} — ${area}`;
  draft.pickupPrecise = true;
  draft.waitingPickupDetail = false;
  return true;
}

async function askPickupDetail(chatId, draft) {
  draft.step = "pickup_detail";
  draft.waitingPickupDetail = true;
  drafts.set(chatId, draft);
  clearedReplyKb.delete(chatId);
  const suggestions = formatLandmarkSuggestions(draft.pickup);
  const body = suggestions
    ? `📍 تمام، الانطلاق <b>${esc(draft.pickup)}</b>\nوين بالضبط؟\n\n${esc(suggestions)}`
    : `📍 تمام، الانطلاق <b>${esc(draft.pickup)}</b>\nوين بالضبط؟ اكتب معلم قريب أو اسم الشارع/المحلة.`;
  await say(chatId, body, placeAskKeyboard);
}

/** رسالة واحدة فقط حسب الخطوة الحالية — بدون خلط رقم + تفصيل */
async function advanceOrderFlow(chatId, draft) {
  syncDraftStep(draft);
  drafts.set(chatId, draft);
  void persistConversationState(chatId);

  if (draft.step === "pickup" || unresolvedPlace(draft.pickup)) {
    clearedReplyKb.delete(chatId);
    await say(chatId, "📍 من وين بدك السيارة؟ اكتب اسم المكان أو الحي.", placeAskKeyboard);
    return;
  }
  if (draft.step === "pickup_detail") {
    await askPickupDetail(chatId, draft);
    return;
  }
  if (draft.step === "place_confirm" || draft.waitingPlaceConfirm) {
    await askPlaceConfirm(chatId, draft, draft.placeSuggestions || suggestSimilarPlaces(draft.pickup, 3));
    return;
  }
  if (draft.step === "unknown_area" || draft.waitingUnknownArea) {
    await askUnknownArea(chatId, draft);
    return;
  }
  if (draft.step === "phone") {
    await showPhone(chatId);
    return;
  }
  if (draft.step === "car_type") {
    await sayForTyping(
      chatId,
      "🚗 شو بتحب السيارة؟\nاختار من الأزرار: خاصة، عامة (صفراء)، أو غير مهم.",
      carTypeInline()
    );
    return;
  }
  if (draft.step === "notes") {
    await sayForTyping(
      chatId,
      "📝 في ملاحظة؟\nاختار من الأزرار أو اكتب ملاحظتك، أو اضغط «بدون ملاحظة».",
      notesInline()
    );
    return;
  }
  if (draft.step === "confirm") {
    try {
      draft.fareQuote = await fetchFareQuote();
      draft.minFare = draft.fareQuote.minFare;
    } catch {
      draft.minFare = 150;
    }
    await showConfirm(chatId, draft);
  }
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
      telegramChatId: String(chatId),
      vehicleRequirement: draft.vehicleRequirement || "ANY",
      vehicleCondition: draft.vehicleCondition || "ANY"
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
    await persistConversationState(chatId, { clearDraft: true });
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

  await ensureConversationHydrated(chatId);
  const memory = getCustomerMemory(chatId);
  let draft = drafts.get(chatId);

  // نسيت المحادثة / ابدأ من جديد — مسح سياق محفوظ بدون رد سلام
  if (isForgetConversationText(text)) {
    await resetOrderDraft(chatId);
    await say(
      chatId,
      "تمام، بلّشنا محادثة جديدة 🚕\nمن وين بدك السيارة؟ اكتب اسم المكان أو الحي.",
      placeAskKeyboard
    );
    return true;
  }

  // اعتراض على الردود — اعتذار بدون اعتبار النص مكان انطلاق
  if (isConfusedComplaintText(text) || /^(شو\s*هالردود|شو\s*هالحكي|ليش\s*هيك|ردود\s*غلط|مو\s*فاهم)/iu.test(text.trim())) {
    if (draft?.pickup && isJunkPlace(draft.pickup)) {
      draft.pickup = undefined;
      draft.waitingUnknownArea = false;
      draft.pickupPrecise = false;
      draft.step = "pickup";
      drafts.set(chatId, draft);
    }
    const reply =
      "آسف إذا الردود كانت مش مناسبة 🙏 أنا هون لطلب سيارة من تاكسي برو — اكتب مكان الانطلاق (حي أو معلم) أو رقمك إذا ناقص.";
    if (draft) {
      pushAiHistory(draft, text, reply);
      drafts.set(chatId, draft);
      void persistConversationState(chatId);
      await say(chatId, reply, keyboardForDraft(draft, chatId));
    } else {
      await say(chatId, reply, placeAskKeyboard);
    }
    return true;
  }

  // شكر / مجاملة: لا تفتح طلب جديد ولا تسأل عن الرقم
  if ((isThanksText(text) || /^(عم\s*قلك\s*)?شكر/u.test(text.trim())) && !draftIsActive(draft)) {
    if (draft && !draftIsActive(draft)) drafts.delete(chatId);
    const reply = buildCourtesyReply(memory, text);
    await say(chatId, reply, menuKeyboard);
    if (memory?.awaitingFeedback) {
      rememberCustomer(chatId, { awaitingFeedback: false });
    }
    return true;
  }

  // تحية (حتى مع خطأ إملائي مثل مرجبا) — لا تُحسب مكان
  if (isGreetingText(text) || isSmallTalkText(text)) {
    if (draft?.pickup && isJunkPlace(draft.pickup)) {
      draft.pickup = undefined;
      draft.waitingUnknownArea = false;
      draft.pickupPrecise = false;
      drafts.delete(chatId);
      draft = undefined;
    }
    if (!draftIsActive(draft)) {
      if (draft && !draftIsActive(draft)) drafts.delete(chatId);
      const reply = isSmallTalkText(text)
        ? buildSmallTalkReply(null)
        : buildWelcomeReply(displayName(message.from), text);
      await say(chatId, reply, menuKeyboard);
      await say(chatId, HURRY_ORDER_TIP, menuKeyboard);
      void persistConversationState(chatId, {
        clearDraft: true,
        appendMessage: { role: "user", content: text, at: new Date().toISOString() }
      });
      return true;
    }
    // مسودة شغّالة: حيّي وخليك على الناقص بدون تغيير المكان
    const reply = isSmallTalkText(text) ? buildSmallTalkReply(draft) : "أهلًا 😊 كمّللي طلب السيارة من تاكسي برو.";
    pushAiHistory(draft, text, reply);
    drafts.set(chatId, draft);
    await say(chatId, reply, keyboardForDraft(draft, chatId));
    return true;
  }

  // سوالف أثناء مسودة شغّالة — لباقة ثم رجوع للناقص فقط
  if (isSmallTalkText(text) && draftIsActive(draft)) {
    const reply = buildSmallTalkReply(draft);
    pushAiHistory(draft, text, reply);
    drafts.set(chatId, draft);
    await say(chatId, reply, keyboardForDraft(draft, chatId));
    return true;
  }

  // اختيار من قائمة التباس سابقة أو معالم الحارة المقترحة
  if (draft?.pickupCandidates?.length && /^\d{1,2}$/u.test(text.trim())) {
    const idx = Number(text.trim()) - 1;
    if (idx >= 0 && idx < draft.pickupCandidates.length) {
      draft.pickup = draft.pickupCandidates[idx];
      draft.pickupAmbiguous = false;
      draft.pickupCandidates = undefined;
      draft.pickupPrecise = !isBroadAreaPlace(draft.pickup);
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      const reply = `تمام، الانطلاق: ${draft.pickup}`;
      pushAiHistory(draft, text, reply);
      if (draftReadyForConfirm(draft)) {
        await say(chatId, reply);
        await showConfirm(chatId, draft);
      } else {
        await say(chatId, reply, keyboardForDraft(draft, chatId));
      }
      return true;
    }
  }
  if (
    draft &&
    (draft.waitingPickupDetail || draft.step === "pickup_detail" || isBroadAreaPlace(draft.pickup)) &&
    !draft.pickupPrecise
  ) {
    const picked = pickSuggestedLandmark(text, draft.pickup);
    if (picked) {
      draft.pickup = `${picked} — ${String(draft.pickup).split(/\s*[—\-–]/u)[0].trim()}`;
      draft.pickupPrecise = true;
      draft.waitingPickupDetail = false;
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      const reply = `تمام، الانطلاق: ${draft.pickup}`;
      pushAiHistory(draft, text, reply);
      if (!draft.phone) {
        await say(chatId, reply);
        await showPhone(chatId);
      } else if (draftReadyForConfirm(draft)) {
        await say(chatId, reply);
        await showConfirm(chatId, draft);
      } else {
        await say(chatId, reply, keyboardForDraft(draft, chatId));
      }
      return true;
    }
  }

  // تصحيح وجهة: مو ع سينما… — شيل الوجهة وجاوب
  if (isDropoffDenial(text) && draft) {
    const denied = String(draft.dropoff || "").trim();
    draft.dropoff = undefined;
    const reply = denied
      ? `صح، آسف — شلت «${denied}». الوجهة اختيارية؛ إذا بدك مكان تاني اكتب لوين، أو كمّل تأكيد الطلب.`
      : "تمام، ما في وجهة مثبتة. إذا بدك مكان وصول اكتب لوين، أو أكّد الطلب هلق.";
    pushAiHistory(draft, text, reply);
    syncDraftStep(draft);
    drafts.set(chatId, draft);
    void persistConversationState(chatId, {
      appendMessage: { role: "user", content: text, at: new Date().toISOString() }
    });
    await say(chatId, reply, keyboardForDraft(draft, chatId));
    if (draftReadyForConfirm(draft)) await showConfirm(chatId, draft);
    return true;
  }

  // سؤال عن الطلب/المحادثة — جاوب ولا تصرّ على الملاحظات/التأكيد
  if (isOrderMetaQuestion(text)) {
    if (!draft) {
      draft = {
        step: "start",
        mode: "ai",
        customerName: displayName(message.from),
        username: message.from.username,
        aiHistory: chatTranscripts.get(String(chatId)) || []
      };
    }
    const mentionedInQ = findPlacesInText(text);
    if (draft.dropoff && mentionedInQ.some((p) => placesOverlap(draft.dropoff, p))) {
      draft.dropoff = undefined;
    }
    const ai = await interpretTaxiMessage({
      draft,
      userText: text,
      customerName: draft.customerName
    });
    let reply = ai?.reply && String(ai.reply).trim();
    if (!reply) {
      if (/رقم/u.test(text)) {
        reply = draft?.phone
          ? `الرقم عندي ${draft.phone} لنتواصل ونبعتلك السائق. إذا بدك تغيّره ابعت رقم تاني.`
          : "الرقم لنقدر نبعثلك السائق ونتواصل معك — مو إعلان. تكرم اكتب رقمك أو اضغط «رقمي على تيليغرام».";
      } else if (/معلم|مالقيت|ما\s*لقيت|شو\s*صار/u.test(text)) {
        reply =
          "الأماكن الشخصية مثل بيت جدي/بيت عمي منثبّتها كما هي. إذا بدك تفصّل أكتر اكتب معلم أو شارع قريب.";
      } else if (draft.dropoff) {
        reply = `الوجهة الحالية «${draft.dropoff}» — إذا مو صحيحة قلّي لوين أو اكتب «مو ع …» لشيلها.`;
      } else {
        reply =
          "ما حطيت وجهة من عندي بهالطلب؛ الوجهة اختيارية وبتكون ...... إلا إذا أنت ذكرتها. تكرم كمّللي الانطلاق أو الرقم إذا ناقص.";
      }
    }
    pushAiHistory(draft, text, reply);
    drafts.set(chatId, draft);
    void persistConversationState(chatId, {
      appendMessage: { role: "user", content: text, at: new Date().toISOString() }
    });
    await say(chatId, esc(reply), keyboardForDraft(draft, chatId));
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
      // طلب جديد: بلا تاريخ أماكن قديمة حتى ما يننسخ الانطلاق السابق
      aiHistory: []
    };
    drafts.set(chatId, draft);
  }

  // «بدي سيارة» لحاله = طلب جديد: امسح انطلاق/خيارات قديمة واسأل المكان من أول وجديد
  if (isBareCarRequest(text)) {
    draft.pickup = undefined;
    draft.pickupLat = undefined;
    draft.pickupLng = undefined;
    draft.dropoff = undefined;
    draft.pickupPrecise = false;
    draft.waitingPickupDetail = false;
    draft.waitingUnknownArea = false;
    draft.waitingPlaceConfirm = false;
    draft.placeSuggestions = undefined;
    draft.pickupAmbiguous = false;
    draft.pickupCandidates = undefined;
    draft.carTypeSettled = false;
    draft.notesSettled = false;
    draft.vehicleRequirement = undefined;
    draft.vehicleCondition = "ANY";
    draft.noteTags = [];
    draft.notes = undefined;
    draft.phone = undefined; // الرقم يُعرض لاحقًا بزر المحفوظ بعد المكان
    draft.step = "pickup";
    draft.aiHistory = [];
    drafts.set(chatId, draft);
    pushAiHistory(draft, text, "تكرّم، عطيني مكان الانطلاق.");
    await advanceOrderFlow(chatId, draft);
    return true;
  }

  // جواب سؤال «بأي حارة؟» لمعلم غير معروف — تجاهل التحية/الشكوى
  if (draft.waitingUnknownArea || draft.step === "unknown_area") {
    if (isGreetingText(text) || isSmallTalkText(text) || isConfusedComplaintText(text)) {
      if (isJunkPlace(draft.pickup)) {
        draft.pickup = undefined;
        draft.waitingUnknownArea = false;
        draft.pickupPrecise = false;
        draft.step = "pickup";
        drafts.set(chatId, draft);
        const reply = isGreetingText(text)
          ? buildWelcomeReply(displayName(message.from), text)
          : "آسف 🙏 اكتب مكان الانطلاق بوضوح (حي أو معلم).";
        await say(chatId, reply, placeAskKeyboard);
        if (isGreetingText(text)) await say(chatId, HURRY_ORDER_TIP, placeAskKeyboard);
        return true;
      }
      await say(
        chatId,
        isConfusedComplaintText(text)
          ? "آسف 🙏 اكتب اسم الحارة بطرطوس، أو اضغط «ما بعرف / كمّل الطلب»."
          : "أهلًا 😊 وين الحارة بهالمكان؟ أو اضغط «ما بعرف / كمّل الطلب».",
        unknownAreaInline()
      );
      return true;
    }
    await applyUnknownAreaAnswer(chatId, draft, text);
    return true;
  }

  // بانتظار الانطلاق: اقبل أي معلم/نص حر — ويدعم رسالة واحدة (مكان+رقم+نوع+ملاحظات)
  if (
    draft.step === "pickup" ||
    unresolvedPlace(draft.pickup) ||
    (draft.step === "start" && !draft.pickup)
  ) {
    const localShot = extractLocalFields(text);
    const freePickup = localShot.pickup || extractFreePlaceLabel(text);
    if (freePickup && !isJunkPlace(freePickup)) {
      draft.pickup = freePickup.slice(0, 300);
      draft.pickupLat = undefined;
      draft.pickupLng = undefined;
      draft.pickupAmbiguous = false;
      draft.pickupCandidates = undefined;
      draft.waitingUnknownArea = false;
      draft.waitingPlaceConfirm = false;
      draft.placeSuggestions = undefined;
      applyAiFields(draft, localShot, toWesternDigits, memory);
      if (isPersonalPlace(draft.pickup)) {
        draft.pickupPrecise = true;
        draft.waitingPickupDetail = false;
      } else if (isBroadAreaPlace(draft.pickup)) {
        draft.pickupPrecise = false;
      } else {
        draft.pickupPrecise = true;
        draft.waitingPickupDetail = false;
      }
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      pushAiHistory(draft, text, `تمام، الانطلاق: ${draft.pickup}`);
      await continueAfterPickupText(chatId, draft);
      return true;
    }
  }

  // تأكيد «قصدك …؟» بعد اشتباه إملائي
  if (draft.waitingPlaceConfirm || draft.step === "place_confirm") {
    const suggestions = draft.placeSuggestions || [];
    if (/^(لا|لأ|لاء|كم[ّ']?ل|كما\s*كتبت|نفس\s*اللي\s*كتبت)/iu.test(text.trim()) || isSkipUnknownAreaText(text)) {
      draft.waitingPlaceConfirm = false;
      draft.placeSuggestions = undefined;
      draft.pickupPrecise = true;
      drafts.set(chatId, draft);
      if (shouldAskUnknownArea(draft.pickup)) {
        await askUnknownArea(chatId, draft);
      } else {
        await advanceOrderFlow(chatId, draft);
      }
      return true;
    }
    if (/^(اي|أي|نعم|اه|آه|قصد[تو]|يب|ايوه|أيوه)$/iu.test(text.trim()) && suggestions[0]) {
      applySuggestedPlace(draft, suggestions[0]);
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      await say(chatId, `📍 تمام، ${esc(suggestions[0].label)}`);
      await advanceOrderFlow(chatId, draft);
      return true;
    }
    if (/^\d{1,2}$/u.test(text.trim())) {
      const idx = Number(text.trim()) - 1;
      if (idx >= 0 && idx < suggestions.length) {
        applySuggestedPlace(draft, suggestions[idx]);
        syncDraftStep(draft);
        drafts.set(chatId, draft);
        await say(chatId, `📍 تمام، ${esc(suggestions[idx].label)}`);
        await advanceOrderFlow(chatId, draft);
        return true;
      }
    }
    // إعادة كتابة مكان جديد
    const again = extractLocalFields(text).pickup || extractFreePlaceLabel(text);
    if (again && !isJunkPlace(again)) {
      draft.pickup = again.slice(0, 300);
      draft.waitingPlaceConfirm = false;
      draft.placeSuggestions = undefined;
      drafts.set(chatId, draft);
      await continueAfterPickupText(chatId, draft);
      return true;
    }
    await askPlaceConfirm(chatId, draft, suggestions.length ? suggestions : suggestSimilarPlaces(draft.pickup, 3));
    return true;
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

  if (ai?.intent === "cancel_order" && isCancelOrderRequest(text)) {
    try {
      await cancelLatestOrder(chatId);
      drafts.delete(chatId);
      rememberCustomer(chatId, { lastOrderAt: null, awaitingFeedback: false });
      await persistConversationState(chatId, { clearDraft: true });
      await showMenu(chatId, `❌ <b>تم إلغاء الطلب</b>\n${esc(ai.reply || "تم الإلغاء.")}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "ما قدرنا نلغي";
      await say(chatId, `⚠️ ${esc(reason)}`, menuKeyboard);
    }
    return true;
  }

  // لا تلغِ المسودة بمجرّد تخمين النموذج — إلا إذا الزبون طلب الإلغاء صراحة
  if (ai?.intent === "cancel" && (isAbortDraftRequest(text) || isCancel(text))) {
    drafts.delete(chatId);
    await persistConversationState(chatId, { clearDraft: true });
    pushAiHistory(draft, text, ai.reply);
    await showMenu(chatId, `❌ <b>انلغى الطلب</b>\n${esc(ai.reply)}`);
    return true;
  }

  if (ai?.intent === "courtesy" && !draftIsActive(draft)) {
    const reply = ai.reply || buildCourtesyReply(memory);
    // لا تمسح السياق المحفوظ ولا ترد سلام إذا الزبون ما سلّم
    await say(chatId, esc(reply), menuKeyboard);
    await persistConversationState(chatId, {
      appendMessage: { role: "user", content: text, at: new Date().toISOString() }
    });
    return true;
  }

  // تفاصيل أدق على مكان/حي — بالغمقة الشرقية، عند فلافل… (ما نستبدل الاسم الأصلي)
  const detailingNow =
    Boolean(draft.pickup) &&
    (draft.waitingPickupDetail ||
      draft.step === "pickup_detail" ||
      (isAreaDetailText(text) && !isSendCarToPlace(text) && !userMentionsDestination(text)));
  if (detailingNow) {
    const digits = toWesternDigits(text).replace(/\D/g, "");
    const isPhoneOnly =
      digits.length >= 8 && digits.length <= 15 && !/[A-Za-z\u0621-\u064A]/.test(text);
    const looksLikePlaceDetail =
      text.length >= 2 &&
      !isPhoneOnly &&
      !isGreetingText(text) &&
      !isSmallTalkText(text) &&
      !isCancelOrderRequest(text) &&
      !isExplicitConfirmText(text) &&
      !/^مافي|ما\s*في|بدون/u.test(text.trim());
    if (looksLikePlaceDetail) {
      let detail = text.slice(0, 200).trim();
      detail = detail
        .replace(/^(?:ب|في|بال)\s*/u, "")
        .replace(/^ال(?=ال)/u, "")
        .trim();
      const resolvedDetail = resolvePlaceLabel(detail) || detail;
      if (resolvedDetail && !String(draft.pickup).includes(resolvedDetail.replace(/^ال/u, ""))) {
        draft.pickup = `${draft.pickup} — ${resolvedDetail}`;
      }
      draft.pickupPrecise = true;
      draft.waitingPickupDetail = false;
      local.pickup = null;
      if (local.dropoff && (placesOverlap(resolvedDetail, local.dropoff) || placesOverlap(draft.pickup, local.dropoff))) {
        local.dropoff = null;
      }
    }
  }

  const merged = mergeFields(ai?.fields, local, draft, text);
  if (merged.useSavedPhone && memory?.phone) {
    merged.phone = memory.phone;
  }
  // لا تسمح للـ AI يكتب وجهة من تفاصيل الانطلاق أو رقم داخل المكان
  if (merged.dropoff && draft.pickup && placesOverlap(draft.pickup, merged.dropoff)) {
    merged.dropoff = null;
  }
  if (!userMentionsDestination(text)) {
    merged.dropoff = null;
  }
  if (isPhoneOnlyMessage(text)) {
    merged.pickup = null;
    merged.dropoff = null;
  }
  const prevPickup = draft.pickup;
  applyAiFields(draft, merged, toWesternDigits, memory);
  if (draft.pickup && draft.dropoff && placesOverlap(draft.pickup, draft.dropoff)) {
    draft.dropoff = undefined;
  }

  // أماكن شخصية (بيت جدي/عمي) تُقبل كما هي — بدون بحث غوغل/معلم
  if (draft.pickup && isPersonalPlace(draft.pickup)) {
    draft.pickupPrecise = true;
    draft.pickupAmbiguous = false;
    draft.pickupCandidates = undefined;
  }

  // معلم معروف بحارة من neighborhoods.json → الهنكار — الغمقة الشرقية مباشرة
  if (draft.pickup && !draft.pickupPrecise) {
    attachNeighborhoodArea(draft);
  }

  // بحث حي عن المكان العام فقط عند أول تثبيت انطلاق من نص
  if (
    draft.pickup &&
    draft.pickup !== prevPickup &&
    !Number.isFinite(draft.pickupLat) &&
    !isPersonalPlace(draft.pickup) &&
    !draft.pickupPrecise
  ) {
    const candidates = findPlacesInText(draft.pickup);
    if (candidates.length > 1) {
      draft.pickupAmbiguous = true;
      draft.pickupCandidates = candidates.slice(0, 4);
      draft.pickupPrecise = false;
      syncDraftStep(draft);
      drafts.set(chatId, draft);
      const list = candidates
        .slice(0, 4)
        .map((c, i) => `${i + 1}) ${c}`)
        .join("\n");
      const reply = `لقينا أكثر من مكان قريب من «${draft.pickup}»:\n${list}\nأي واحد قصدك؟ اكتب الرقم أو الاسم.`;
      pushAiHistory(draft, text, reply);
      await say(chatId, esc(reply), placeAskKeyboard);
      void persistConversationState(chatId, {
        appendMessage: { role: "user", content: text, at: new Date().toISOString() }
      });
      return true;
    }
    const live = await resolvePlaceLabelLive(draft.pickup);
    if (live) draft.pickup = live;
    attachNeighborhoodArea(draft);
    draft.pickupAmbiguous = false;
  }

  if (draft.pickup && !isBroadAreaPlace(draft.pickup) && !draft.pickupAmbiguous && !needsPickupDetail(draft)) {
    draft.pickupPrecise = true;
  }
  // لا تعلّم precise على حي عام قبل التفصيل
  if (draft.pickup && isBroadAreaPlace(draft.pickup) && !/[—\-]/.test(draft.pickup)) {
    draft.pickupPrecise = false;
  }

  syncDraftStep(draft);

  const answering = ai?.intent === "answer" || isOrderMetaQuestion(text) || isDropoffDenial(text);

  const localReply = buildLocalReply(draft, memory);
  const aiReply =
    ai?.reply && ai.reply !== "تمام، كمّللي التفاصيل." ? ai.reply : null;
  const preferLocal =
    shouldPreferLocalReply(aiReply || "", draft, text) ||
    (isSendCarToPlace(text) && Boolean(draft.pickup)) ||
    detailingNow ||
    needsPickupDetail(draft);
  const replyText =
    (aiReply && (answering || !preferLocal) ? aiReply : null) || localReply;

  pushAiHistory(draft, text, replyText);
  drafts.set(chatId, draft);
  void persistConversationState(chatId, {
    appendMessage: { role: "user", content: text, at: new Date().toISOString() }
  });

  if (answering) {
    await say(chatId, esc(replyText), keyboardForDraft(draft, chatId));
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

  // معلم جديد: معروف / تصحيح إملائي / سؤال حارة
  if (
    draft.pickup &&
    draft.pickup !== prevPickup &&
    !draft.waitingUnknownArea &&
    !draft.waitingPlaceConfirm
  ) {
    await continueAfterPickupText(chatId, draft);
    return true;
  }

  // خطوة واحدة فقط في كل رد
  await advanceOrderFlow(chatId, draft);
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

/** لما الزبون يبعت فويس — نرد فويس وما منكتب اللي سمعناه */
const voiceReplyChats = new Set();

function beginVoiceReply(chatId) {
  voiceReplyChats.add(String(chatId));
}

function endVoiceReply(chatId) {
  voiceReplyChats.delete(String(chatId));
}

function wantsVoiceReply(chatId) {
  return voiceReplyChats.has(String(chatId));
}

function plainTextForSpeech(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/[🎧📍🏁📱🚗✨📝💰➕✅❌⚠️📌👇]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function sendTelegramVoice(chatId, audioBuf, replyMarkup) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("voice", new Blob([audioBuf], { type: "audio/ogg" }), "reply.ogg");
  if (replyMarkup != null) {
    form.append("reply_markup", JSON.stringify(replyMarkup));
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendVoice`, {
    method: "POST",
    body: form
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.ok === false) {
    throw new Error(payload.description || "Telegram sendVoice failed");
  }
  return payload.result;
}

async function say(chatId, text, replyMarkup) {
  const raw = String(text ?? "");
  const plain = plainTextForSpeech(raw);
  const keyboardOnly = !plain || plain === "…" || /^👇+$/u.test(plain);

  // رد فويس على فويس — بدون كتابة نص الرد (الأزرار تبقى برسالة قصيرة)
  if (wantsVoiceReply(chatId) && !keyboardOnly && isVoiceTranscriptionEnabled()) {
    try {
      await callTelegram("sendChatAction", { chat_id: chatId, action: "record_voice" }).catch(() => {});
      const audio = await synthesizeSpeech(plain);
      await sendTelegramVoice(chatId, audio, replyMarkup ?? undefined);
      return;
    } catch (error) {
      console.error("[telegram] tts", error);
      // سقوط للنص إذا فشل الصوت
    }
  }

  const body = {
    chat_id: chatId,
    text: raw,
    parse_mode: "HTML"
  };
  if (replyMarkup != null) body.reply_markup = replyMarkup;
  return callTelegram("sendMessage", body);
}

/** محادثات أخفينا عنها ReplyKeyboard تحت الشاشة — الأزرار Inline فوق الرسالة */
const clearedReplyKb = new Set();

async function sayForTyping(chatId, text, inlineMarkup) {
  const body = String(text ?? "").trim() || "…";
  // تيليغرام يرفض النص الفارغ/ZWSP — نفك الـ ReplyKeyboard مع الرسالة الفعلية ثم نرفق Inline
  if (!clearedReplyKb.has(chatId)) {
    await say(chatId, body, hideReplyKeyboard);
    clearedReplyKb.add(chatId);
    if (inlineMarkup) {
      await say(chatId, "👇", inlineMarkup);
    }
    return;
  }
  await say(chatId, body, inlineMarkup || undefined);
}

async function resetOrderDraft(chatId) {
  drafts.delete(chatId);
  clearedReplyKb.delete(chatId);
  chatTranscripts.delete(String(chatId));
  // أبقِ hydrated لكن بدون مسودة قديمة؛ امسح المسودة والسجل من الـ DB
  await persistConversationState(chatId, { clearDraft: true, clearMessages: true });
}

async function showMenu(
  chatId,
  text = "🚕 <b>أهلا وسهلا فيك بـ تاكسي برو Taxi Bro</b>\nكيف فيني ساعدك اليوم؟ اكتبلي من وين بدك السيارة."
) {
  await resetOrderDraft(chatId);
  await say(chatId, text, menuKeyboard);
  await say(chatId, HURRY_ORDER_TIP, menuKeyboard);
}

async function showPhone(chatId) {
  const memory = getCustomerMemory(chatId);
  const hint = memory?.phone
    ? `تكرّم، في رقم محفوظ ${memory.phone} — اضغط «رقمي السابق» أو اكتب رقم تاني.`
    : "تكرّم، عطيني رقم تلفونك (مثل 0933123456) أو اضغط «رقمي على تيليغرام».";
  await sayForTyping(chatId, `📱 <b>رقم التواصل</b>\n${esc(hint)}`, phoneInlineFor(memory));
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
  await say(chatId, "🔄 <b>عم دور على أقرب معلم...</b>", hideReplyKeyboard);
  try {
    draft.pickup = await resolvePlace(location.latitude, location.longitude);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "ما قدرنا نلاقي معلم قريب";
    if (draft.mode === "current" && !draft.phone) {
      drafts.delete(chatId);
      await say(chatId, `⚠️ ${esc(reason)}\nابعت موقعك من الخريطة مرة تانية، أو اكتب المكان.`, placeAskKeyboard);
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
  if (draft.pickup && !isPersonalPlace(draft.pickup)) {
    draft.pickup = (await resolvePlaceLabelLive(draft.pickup)) || draft.pickup;
  }
  if (draft.dropoff && draft.dropoff !== DEFAULT_DROPOFF && !isPersonalPlace(draft.dropoff)) {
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
  const condition =
    draft.vehicleCondition === "NEW" ? "حديثة" : draft.vehicleCondition === "OLD" ? "قديمة" : "غير محدد";
  await say(
    chatId,
    [
      "🚕 <b>هيك الطلب</b>",
      "",
      `📍 <b>من:</b> ${esc(draft.pickup)}`,
      `🏁 <b>إلى:</b> ${esc(draft.dropoff || DEFAULT_DROPOFF)}`,
      `📱 <b>الرقم:</b> ${esc(draft.phone)}`,
      `🚗 <b>نوع السيارة:</b> ${esc(carTypeLabel(draft))}`,
      `✨ <b>حالة السيارة:</b> ${esc(condition)}`,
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

async function askPickup(chatId, draft) {
  if (draft.pickup && !unresolvedPlace(draft.pickup)) {
    draft.step = "notes";
    drafts.set(chatId, draft);
    await sayForTyping(
      chatId,
      "📝 <b>في ملاحظة أو وجهة؟</b>\nاكتبها إذا في، أو اضغط «بدون ملاحظة».",
      notesInline()
    );
    return;
  }
  draft.step = "pickup";
  drafts.set(chatId, draft);
  clearedReplyKb.delete(chatId);
  clearedReplyKb.delete(chatId);
  await say(
    chatId,
    "📌 <b>من وين بدك السيارة؟</b>\nاكتب اسم المكان أو الحي.",
    placeAskKeyboard
  );
}

async function handleCallbackQuery(query) {
  const chatId = query.message?.chat?.id;
  const data = String(query.data ?? "");
  if (!chatId || !data) return;
  try {
    await callTelegram("answerCallbackQuery", { callback_query_id: query.id });
  } catch {
    /* ignore */
  }

  await ensureConversationHydrated(chatId);

  if (data === "cancel") {
    await showMenu(chatId, "❌ <b>انلغى الطلب</b>\nإذا بدك، اختار من جديد.");
    return;
  }

  if (data === "want_contact") {
    clearedReplyKb.delete(chatId);
    await say(chatId, "📱 اضغط الزر الأزرق لمشاركة رقمك على تيليغرام:", contactReplyKeyboard);
    return;
  }

  let draft = drafts.get(chatId);
  const memory = getCustomerMemory(chatId);

  if (data === "area_skip") {
    if (!draft?.pickup) return;
    draft.waitingUnknownArea = false;
    draft.pickupPrecise = true;
    drafts.set(chatId, draft);
    await say(chatId, "تمام، كمّلنا بالمكان كما هو ✅");
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (data === "place_no") {
    if (!draft?.pickup) return;
    draft.waitingPlaceConfirm = false;
    draft.placeSuggestions = undefined;
    draft.pickupPrecise = true;
    drafts.set(chatId, draft);
    if (shouldAskUnknownArea(draft.pickup)) {
      await askUnknownArea(chatId, draft);
    } else {
      await advanceOrderFlow(chatId, draft);
    }
    return;
  }

  if (/^place_yes_\d+$/u.test(data)) {
    if (!draft?.pickup) return;
    const idx = Number(data.replace("place_yes_", ""));
    const suggestion = draft.placeSuggestions?.[idx];
    if (!suggestion) {
      draft.waitingPlaceConfirm = false;
      drafts.set(chatId, draft);
      await continueAfterPickupText(chatId, draft);
      return;
    }
    applySuggestedPlace(draft, suggestion);
    syncDraftStep(draft);
    drafts.set(chatId, draft);
    await say(chatId, `📍 تمام، ${esc(suggestion.label)}`);
    if (needsPickupDetail(draft)) {
      await askPickupDetail(chatId, draft);
      return;
    }
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (data === "saved_phone" && memory?.phone) {
    if (!draft) {
      draft = {
        step: "phone",
        mode: "ai",
        customerName: displayName(query.from),
        username: query.from?.username,
        aiHistory: []
      };
    }
    draft.phone = memory.phone;
    drafts.set(chatId, draft);
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (data === "car_private" || data === "car_public" || data === "car_any") {
    if (!draft) return;
    draft.vehicleRequirement =
      data === "car_private" ? "PRIVATE" : data === "car_public" ? "PUBLIC" : "ANY";
    draft.carTypeSettled = true;
    drafts.set(chatId, draft);
    await say(
      chatId,
      data === "car_private"
        ? "تمام، سيارة خاصة ✅"
        : data === "car_public"
          ? "تمام، سيارة عامة (صفراء) ✅"
          : "تمام، نوع السيارة غير مهم ✅"
    );
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (data === "note_pet") {
    if (!draft) return;
    appendNoteTag(draft, "معه حيوان أليف");
    drafts.set(chatId, draft);
    await sayForTyping(
      chatId,
      "🐾 تم إضافة «معه حيوان أليف».\nتقدر تضيف كمان أو تكتب ملاحظة، أو اضغط «بدون ملاحظة» للمتابعة.",
      notesInline()
    );
    return;
  }

  if (data === "note_modern") {
    if (!draft) return;
    draft.vehicleCondition = "NEW";
    appendNoteTag(draft, "سيارة حديثة");
    drafts.set(chatId, draft);
    await sayForTyping(
      chatId,
      "✨ تم: سيارة حديثة.\nتقدر تضيف كمان أو تكتب ملاحظة، أو اضغط «بدون ملاحظة» للمتابعة.",
      notesInline()
    );
    return;
  }

  if (data === "no_notes") {
    if (!draft) return;
    if (!draft.notes?.trim() && (!draft.noteTags || draft.noteTags.length === 0)) {
      draft.notes = undefined;
    } else if (Array.isArray(draft.noteTags) && draft.noteTags.length) {
      draft.notes = draft.noteTags.join("، ");
    }
    draft.notesSettled = true;
    drafts.set(chatId, draft);
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (data === "confirm") {
    if (!draft) {
      await showMenu(chatId);
      return;
    }
    if (!draft.carTypeSettled) {
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (!draft.notesSettled) {
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (draftReadyForConfirm(draft)) {
      await finalizeConfirmedOrder(chatId, draft);
      return;
    }
    await advanceOrderFlow(chatId, draft);
  }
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
  let text = message.text?.trim() ?? "";
  const voiceFileId = getVoiceFileId(message);

  if (!(await botIsEnabled())) {
    await sayMaintenance(chatId);
    return;
  }

  await ensureConversationHydrated(chatId);

  if (message.location) {
    await say(
      chatId,
      "ما منستخدم موقع GPS 🚕\nتكرم اكتب مكان الانطلاق نصًا (حي أو معلم).",
      hideReplyKeyboard
    );
    return;
  }

  // فويس / تسجيل صوتي → تفريغ صامت ثم رد فويس (بدون كتابة اللي انسمع)
  if (!text && voiceFileId) {
    if (!isVoiceTranscriptionEnabled()) {
      await say(
        chatId,
        "حاليًا ما فيني أفرّغ الفويس 🎧\nتكرم اكتب طلبك نصًا (المكان، نوع السيارة، الرقم).",
        hideReplyKeyboard
      );
      return;
    }
    beginVoiceReply(chatId);
    try {
      await callTelegram("sendChatAction", { chat_id: chatId, action: "record_voice" }).catch(() => {});
      text = await transcribeTelegramVoice({ token, fileId: voiceFileId });
      console.info("[telegram] voice transcript", chatId, text);
    } catch (error) {
      endVoiceReply(chatId);
      const reason = error instanceof Error ? error.message : "ما قدرت أفهم الفويس";
      console.error("[telegram] voice", error);
      await say(
        chatId,
        `⚠️ ${esc(reason)}\nعيد الفويس أو اكتب نصًا.`,
        hideReplyKeyboard
      );
      return;
    }
  }

  try {
  if (text === "/start" || isCancel(text)) {
    await showMenu(
      chatId,
      isCancel(text) ? "❌ <b>انلغى الطلب</b>\nإذا بدك، اختار من جديد." : undefined
    );
    return;
  }

  // نص حر (أو فويس مفرّغ) → الذكاء الاصطناعي (مع بقاء الأزرار للمسارات التقليدية)
  if (text && !message.location && !message.contact) {
    const handledByAi = await handleAiText(chatId, message, text);
    if (handledByAi) return;
    // لا تعرض ترحيب /start إذا النموذج ما فهم — حافظ على السياق
    if (isTelegramAiEnabled() && !isReservedBotText(text) && !drafts.has(chatId)) {
      await say(chatId, "ما فهمت عليك تمام 🚕\nاكتب من وين بدك السيارة (اسم المكان أو الحي).", placeAskKeyboard);
      return;
    }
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
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (isSavedPhoneButton(text, memory) && memory?.phone) {
      draft.phone = memory.phone;
      drafts.set(chatId, draft);
      await advanceOrderFlow(chatId, draft);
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
      await advanceOrderFlow(chatId, draft);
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
    if (text.length < 2 || text.startsWith("/")) {
      clearedReplyKb.delete(chatId);
      await say(chatId, "✍️ اكتب مكان الانطلاق (حي أو معلم).", placeAskKeyboard);
      return;
    }
    const freePickup = extractLocalFields(text).pickup || extractFreePlaceLabel(text) || text.slice(0, 300);
    draft.pickup = freePickup.slice(0, 300);
    draft.waitingUnknownArea = false;
    draft.waitingPlaceConfirm = false;
    draft.placeSuggestions = undefined;
    drafts.set(chatId, draft);
    await continueAfterPickupText(chatId, draft);
    return;
  }

  if (draft.step === "place_confirm" || draft.waitingPlaceConfirm) {
    const suggestions = draft.placeSuggestions || [];
    if (/^(لا|لأ|لاء|كم[ّ']?ل)/iu.test(text.trim())) {
      draft.waitingPlaceConfirm = false;
      draft.placeSuggestions = undefined;
      drafts.set(chatId, draft);
      if (shouldAskUnknownArea(draft.pickup)) await askUnknownArea(chatId, draft);
      else await advanceOrderFlow(chatId, draft);
      return;
    }
    if (/^(اي|أي|نعم|اه|آه|يب)$/iu.test(text.trim()) && suggestions[0]) {
      applySuggestedPlace(draft, suggestions[0]);
      drafts.set(chatId, draft);
      await say(chatId, `📍 تمام، ${esc(suggestions[0].label)}`);
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (/^\d{1,2}$/u.test(text.trim())) {
      const idx = Number(text.trim()) - 1;
      if (suggestions[idx]) {
        applySuggestedPlace(draft, suggestions[idx]);
        drafts.set(chatId, draft);
        await say(chatId, `📍 تمام، ${esc(suggestions[idx].label)}`);
        await advanceOrderFlow(chatId, draft);
        return;
      }
    }
    await askPlaceConfirm(chatId, draft, suggestions.length ? suggestions : suggestSimilarPlaces(draft.pickup, 3));
    return;
  }

  if (draft.step === "unknown_area" || draft.waitingUnknownArea) {
    await applyUnknownAreaAnswer(chatId, draft, text);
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
    drafts.set(chatId, draft);
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (draft.step === "dropoff") {
    // الوجهة اختيارية — فراغ/تخطي → قيمة افتراضية
    if (!text || text.startsWith("/") || text === NO_NOTES || text === "بدون ملاحظات") {
      draft.dropoff = DEFAULT_DROPOFF;
    } else {
      draft.dropoff = text.slice(0, 300);
    }
    drafts.set(chatId, draft);
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (draft.step === "car_type") {
    if (/خاص/u.test(text)) {
      draft.vehicleRequirement = "PRIVATE";
      draft.carTypeSettled = true;
      drafts.set(chatId, draft);
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (/عام|صفرا|صفراء|تكسي/u.test(text)) {
      draft.vehicleRequirement = "PUBLIC";
      draft.carTypeSettled = true;
      drafts.set(chatId, draft);
      await advanceOrderFlow(chatId, draft);
      return;
    }
    if (/غير\s*مهم|أي\s*شي|اي\s*شي|ما\s*بهم/u.test(text)) {
      draft.vehicleRequirement = "ANY";
      draft.carTypeSettled = true;
      drafts.set(chatId, draft);
      await advanceOrderFlow(chatId, draft);
      return;
    }
    await sayForTyping(
      chatId,
      "🚗 شو بتحب السيارة؟ اختار من الأزرار: خاصة، عامة (صفراء)، أو غير مهم.",
      carTypeInline()
    );
    return;
  }

  if (draft.step === "notes") {
    if (!text) {
      await sayForTyping(
        chatId,
        "📝 اكتب الملاحظة، أو اختار من الأزرار، أو اضغط «بدون ملاحظة».",
        notesInline()
      );
      return;
    }
    if (text === NO_NOTES || text === "بدون ملاحظات") {
      if (!draft.notes?.trim() && (!draft.noteTags || !draft.noteTags.length)) {
        draft.notes = undefined;
      }
      draft.notesSettled = true;
    } else if (/حيوان|اليف|أليف/u.test(text)) {
      appendNoteTag(draft, "معه حيوان أليف");
      await sayForTyping(
        chatId,
        "🐾 تم. تقدر تضيف كمان أو اضغط «بدون ملاحظة» للمتابعة.",
        notesInline()
      );
      drafts.set(chatId, draft);
      return;
    } else if (/حديثة|حديثه|جديدة/u.test(text)) {
      draft.vehicleCondition = "NEW";
      appendNoteTag(draft, "سيارة حديثة");
      await sayForTyping(
        chatId,
        "✨ تم. تقدر تضيف كمان أو اضغط «بدون ملاحظة» للمتابعة.",
        notesInline()
      );
      drafts.set(chatId, draft);
      return;
    } else {
      draft.notes = text.slice(0, 2000);
      draft.notesSettled = true;
    }
    drafts.set(chatId, draft);
    if (unresolvedPlace(draft.pickup)) {
      draft.step = "pickup";
      drafts.set(chatId, draft);
      await say(chatId, "⚠️ مكان الانطلاق مو واضح. اكتب الحي أو معلم قريب.", otherPlaceKeyboard);
      return;
    }
    await advanceOrderFlow(chatId, draft);
    return;
  }

  if (draft.step === "confirm") {
    if (text !== CONFIRM && !isExplicitConfirmText(text)) {
      await say(chatId, "اضغط تأكيد الطلب للإرسال، أو إلغاء للبدء من جديد.", confirmKeyboard);
      return;
    }
    await finalizeConfirmedOrder(chatId, draft);
  }
  } finally {
    endVoiceReply(chatId);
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
        allowed_updates: ["message", "callback_query"]
      });
      for (const update of updates) {
        offset = update.update_id + 1;
        if (update.callback_query) {
          await handleCallbackQuery(update.callback_query).catch((error) => {
            console.error("[telegram] callback", error);
          });
        } else if (update.message) {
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
