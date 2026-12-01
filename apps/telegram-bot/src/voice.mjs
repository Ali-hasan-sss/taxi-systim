/**
 * تفريغ فويس تيليغرام عبر OpenAI Whisper → نص عربي.
 */

function openAiKey() {
  return (process.env.OPENAI_API_KEY ?? "").trim();
}

export function isVoiceTranscriptionEnabled() {
  const flag = (process.env.TELEGRAM_VOICE_ENABLED ?? "true").trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off" || flag === "no") return false;
  return Boolean(openAiKey());
}

/**
 * @param {{ token: string, fileId: string, timeoutMs?: number }} input
 * @returns {Promise<string>}
 */
export async function transcribeTelegramVoice(input) {
  const token = String(input.token ?? "").trim();
  const fileId = String(input.fileId ?? "").trim();
  const apiKey = openAiKey();
  const timeoutMs = Math.max(8000, Number(input.timeoutMs ?? process.env.OPENAI_TIMEOUT_MS ?? 45000) || 45000);

  if (!token || !fileId) throw new Error("ملف الصوت غير صالح");
  if (!apiKey) throw new Error("تفريغ الفويس يحتاج مفتاح OpenAI");

  const fileMetaRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId })
  });
  const fileMeta = await fileMetaRes.json().catch(() => ({}));
  if (!fileMetaRes.ok || fileMeta.ok === false || !fileMeta.result?.file_path) {
    throw new Error(fileMeta.description || "ما قدرنا نحمّل الفويس من تيليغرام");
  }

  const filePath = String(fileMeta.result.file_path);
  const fileUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const audioRes = await fetch(fileUrl);
  if (!audioRes.ok) throw new Error("فشل تنزيل ملف الصوت");
  const audioBuf = Buffer.from(await audioRes.arrayBuffer());
  if (!audioBuf.length) throw new Error("ملف الصوت فاضي");

  const ext = pathExt(filePath) || "ogg";
  const mime = mimeForExt(ext);
  const form = new FormData();
  form.append("file", new Blob([audioBuf], { type: mime }), `voice.${ext}`);
  form.append("model", (process.env.OPENAI_TRANSCRIBE_MODEL ?? "whisper-1").trim() || "whisper-1");
  form.append("language", "ar");
  form.append("response_format", "json");

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let whisperRes;
  try {
    whisperRes = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }

  const body = await whisperRes.json().catch(() => ({}));
  if (!whisperRes.ok) {
    throw new Error(body?.error?.message || `تعذر تفريغ الفويس (${whisperRes.status})`);
  }

  const text = String(body.text ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) throw new Error("ما قدرت أفهم الفويس، عيدو أو اكتب نص");
  return text.slice(0, 2000);
}

function pathExt(filePath) {
  const m = String(filePath).match(/\.([a-z0-9]+)$/i);
  return m?.[1]?.toLowerCase() || "";
}

function mimeForExt(ext) {
  if (ext === "ogg" || ext === "opus") return "audio/ogg";
  if (ext === "mp3") return "audio/mpeg";
  if (ext === "m4a" || ext === "mp4") return "audio/mp4";
  if (ext === "wav") return "audio/wav";
  if (ext === "webm") return "audio/webm";
  return "application/octet-stream";
}

/** استخرج file_id من رسالة صوت/تسجيل */
export function getVoiceFileId(message) {
  if (!message || typeof message !== "object") return null;
  if (message.voice?.file_id) return message.voice.file_id;
  if (message.audio?.file_id) return message.audio.file_id;
  return null;
}

const ARABIC_DIGIT_WORDS = [
  "صفر",
  "واحد",
  "اثنين",
  "ثلاثة",
  "أربعة",
  "خمسة",
  "ستة",
  "سبعة",
  "ثمانية",
  "تسعة"
];

const ONES_M = ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة"];
const ONES_F = ["", "واحدة", "اثنتان", "ثلاث", "أربع", "خمس", "ست", "سبع", "ثمان", "تسع"];
const TEENS = [
  "عشرة",
  "أحد عشر",
  "اثنا عشر",
  "ثلاثة عشر",
  "أربعة عشر",
  "خمسة عشر",
  "ستة عشر",
  "سبعة عشر",
  "ثمانية عشر",
  "تسعة عشر"
];
const TENS = ["", "عشرة", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS = [
  "",
  "مئة",
  "مئتان",
  "ثلاثمئة",
  "أربعمئة",
  "خمسمئة",
  "ستمئة",
  "سبعمئة",
  "ثمانمئة",
  "تسعمئة"
];

function toWesternDigits(value) {
  return String(value ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

function underHundred(n, feminine = false) {
  if (n <= 0) return "";
  if (n < 10) return (feminine ? ONES_F : ONES_M)[n];
  if (n < 20) return TEENS[n - 10];
  const t = Math.floor(n / 10);
  const o = n % 10;
  if (!o) return TENS[t];
  return `${(feminine ? ONES_F : ONES_M)[o]} و${TENS[t]}`;
}

function underThousand(n) {
  if (n <= 0) return "";
  if (n < 100) return underHundred(n);
  const h = Math.floor(n / 100);
  const rest = n % 100;
  if (!rest) return HUNDREDS[h];
  return `${HUNDREDS[h]} و${underHundred(rest)}`;
}

/** عدد صحيح → كلمات عربية واضحة للصوت */
export function numberToArabicWords(value) {
  let n = Math.floor(Number(value));
  if (!Number.isFinite(n)) return String(value);
  if (n < 0) return `ناقص ${numberToArabicWords(-n)}`;
  if (n === 0) return "صفر";
  if (n >= 1_000_000_000) return String(n);

  const parts = [];
  const millions = Math.floor(n / 1_000_000);
  n %= 1_000_000;
  const thousands = Math.floor(n / 1000);
  n %= 1000;

  if (millions) {
    if (millions === 1) parts.push("مليون");
    else if (millions === 2) parts.push("مليونان");
    else if (millions >= 3 && millions <= 10) parts.push(`${underHundred(millions, true)} ملايين`);
    else parts.push(`${underThousand(millions)} مليون`);
  }
  if (thousands) {
    if (thousands === 1) parts.push("ألف");
    else if (thousands === 2) parts.push("ألفان");
    else if (thousands >= 3 && thousands <= 10) parts.push(`${underHundred(thousands, true)} آلاف`);
    else parts.push(`${underThousand(thousands)} ألف`);
  }
  if (n) parts.push(underThousand(n));
  return parts.join(" و");
}

function digitsSpelled(digitStr) {
  return [...String(digitStr)].map((ch) => ARABIC_DIGIT_WORDS[Number(ch)] || ch).join(" ");
}

/**
 * حضّر النص للقراءة الصوتية: أرقام عربية سلوسة + وقف لطيف
 * @param {string} text
 */
export function prepareSpeechText(text) {
  let s = toWesternDigits(String(text ?? ""));
  s = s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, " و ")
    .replace(/&lt;/gi, " ")
    .replace(/&gt;/gi, " ")
    .replace(/&quot;/gi, " ")
    .replace(/[🎧📍🏁📱🚗✨📝💰➕✅❌⚠️📌👇🐾🚕]+/gu, " ")
    .replace(/\bTaxi\s*Bro\b/gi, "تاكسي برو")
    .replace(/ل\.?\s*س(?![\u0621-\u064A])/gi, " ليرة سورية ")
    .replace(/(\d+)\s*كم(?![\u0621-\u064A])/gu, "$1 كيلومتر")
    .replace(/(\d+)\s*م(?![\u0621-\u064A])/gu, "$1 متر")
    .replace(/[+＋]/g, " زائد ")
    .replace(/[/|]/g, "، ")
    .replace(/[–—]/g, "، ")
    .replace(/\.{2,}/g, "، ")
    .replace(/!+/g, ".")
    .replace(/\?+/g, "؟");

  // أرقام الهاتف / سلاسل طويلة → رقم رقم (أوضح للصوت)
  s = s.replace(/(?<!\d)(\+?963|0)?(9\d{8})(?!\d)/g, (_, code, rest) => {
    const full = `${code || ""}${rest}`.replace(/\D/g, "");
    return ` ${digitsSpelled(full)} `;
  });
  s = s.replace(/(?<!\d)(\d{8,15})(?!\d)/g, (_, d) => ` ${digitsSpelled(d)} `);

  // كسور بسيطة مثل 2.5
  s = s.replace(/(?<!\d)(\d+)\.(\d+)(?!\d)/g, (_, a, b) => {
    return ` ${numberToArabicWords(a)} فاصلة ${digitsSpelled(b)} `;
  });

  // باقي الأعداد (أجرة/مسافة…) → كلمات عربية
  s = s.replace(/(?<!\d)(\d{1,6})(?!\d)/g, (_, d) => ` ${numberToArabicWords(d)} `);

  // إعادة تأكيد العملة بعد تنظيف الأرقام
  s = s.replace(/ليرة\s*سورية/gi, "ليرة سورية");

  return s
    .replace(/\s*([،,;:؟])\s*/g, "$1 ")
    .replace(/\s*\.\s*/g, ". ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
}

const DEFAULT_TTS_INSTRUCTIONS = [
  "Speak in warm, natural Syrian Levantine Arabic (شامي).",
  "Friendly taxi receptionist tone: calm, clear, and pleasant.",
  "Moderate pace, smooth phrasing, gentle pauses at commas.",
  "Pronounce every number in clear Arabic words; never digit-by-digit English.",
  "Do not sound robotic or rushed."
].join(" ");

/**
 * تحويل نص لفويس أجمل (gpt-4o-mini-tts) — opus لـ sendVoice
 * @param {string} text
 * @returns {Promise<Buffer>}
 */
export async function synthesizeSpeech(text) {
  const apiKey = openAiKey();
  if (!apiKey) throw new Error("الرد الصوتي يحتاج مفتاح OpenAI");
  const input = prepareSpeechText(text);
  if (!input) throw new Error("ما في نص للرد الصوتي");

  const model = (process.env.OPENAI_TTS_MODEL ?? "gpt-4o-mini-tts").trim() || "gpt-4o-mini-tts";
  const voice = (process.env.OPENAI_TTS_VOICE ?? "coral").trim() || "coral";
  const instructions = (process.env.OPENAI_TTS_INSTRUCTIONS ?? DEFAULT_TTS_INSTRUCTIONS).trim();
  const timeoutMs = Math.max(10000, Number(process.env.OPENAI_TIMEOUT_MS ?? 60000) || 60000);

  const body = {
    model,
    voice,
    input,
    response_format: "opus"
  };
  // التعليمات مدعومة بنماذج gpt-4o*-tts
  if (/gpt-4o/i.test(model) && instructions) {
    body.instructions = instructions;
  } else {
    body.speed = Math.min(1.05, Math.max(0.85, Number(process.env.OPENAI_TTS_SPEED ?? 0.95) || 0.95));
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } finally {
    clearTimeout(timer);
  }

  // إن فشل النموذج الجديد جرّب tts-1-hd
  if (!res.ok && /gpt-4o/i.test(model)) {
    const fallback = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: "tts-1-hd",
        voice: voice === "coral" ? "nova" : voice,
        input,
        response_format: "opus",
        speed: 0.95
      })
    });
    if (fallback.ok) {
      const buf = Buffer.from(await fallback.arrayBuffer());
      if (buf.length) return buf;
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `تعذر توليد الفويس (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error("فشل توليد الفويس");
  return buf;
}
