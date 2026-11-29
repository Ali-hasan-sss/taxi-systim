import type { Request } from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";

type JsonRateLimiterOptions = {
  windowMs: number;
  limit: number;
  message: string;
  skipSuccessfulRequests?: boolean;
};

type MaybeAuthRequest = Request & {
  auth?: { userId?: string };
};

/**
 * المقيّد العام يعمل قبل requireAuth، لذا نقرأ userId من JWT إن وُجد
 * حتى لا يتشارك منسقو نفس المكتب (نفس الـ IP) نفس الحصة.
 */
const authOrIpKeyGenerator = (req: Request) => {
  const authReq = req as MaybeAuthRequest;
  if (authReq.auth?.userId) {
    return `user:${authReq.auth.userId}`;
  }
  const header = req.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();
    if (token) {
      try {
        const payload = jwt.decode(token) as { sub?: unknown } | null;
        if (payload && typeof payload.sub === "string" && payload.sub.length > 0) {
          return `user:${payload.sub}`;
        }
      } catch {
        /* تجاهل توكن غير قابل للفك */
      }
    }
  }
  return `ip:${req.ip}`;
};

const createJsonRateLimiter = ({
  windowMs,
  limit,
  message,
  skipSuccessfulRequests = false
}: JsonRateLimiterOptions) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skipSuccessfulRequests,
    keyGenerator: authOrIpKeyGenerator,
    handler: (_req, res) => {
      res.status(429).json({ message });
    }
  });

export const generalApiRateLimit = createJsonRateLimiter({
  windowMs: 60_000,
  // كان 360 وغالباً يُحسب على IP المكتب كله قبل فك JWT → رسائل «طلبات كثيرة»
  limit: Number(process.env.API_RATE_LIMIT_PER_MIN ?? 1200),
  message: "عدد الطلبات كبير جدًا، حاول بعد قليل."
});

export const authLoginRateLimit = createJsonRateLimiter({
  windowMs: 10 * 60_000,
  limit: Number(process.env.AUTH_LOGIN_RATE_LIMIT_PER_10_MIN ?? 10),
  message: "محاولات تسجيل الدخول كثيرة جدًا، حاول بعد 10 دقائق.",
  skipSuccessfulRequests: true
});

export const authRefreshRateLimit = createJsonRateLimiter({
  windowMs: 10 * 60_000,
  limit: Number(process.env.AUTH_REFRESH_RATE_LIMIT_PER_10_MIN ?? 80),
  message: "طلبات تجديد الجلسة كثيرة جدًا، حاول بعد قليل.",
  skipSuccessfulRequests: true
});

export const orderMutationRateLimit = createJsonRateLimiter({
  windowMs: 60_000,
  limit: Number(process.env.ORDER_MUTATION_RATE_LIMIT_PER_MIN ?? 240),
  message: "طلبات تعديل الطلبات كثيرة جدًا، حاول بعد قليل."
});

/** حماية من قصف خريطة السائقين الحية (منسق/إدارة) */
export const driversLiveRateLimit = createJsonRateLimiter({
  windowMs: 60_000,
  limit: Number(process.env.DRIVERS_LIVE_RATE_LIMIT_PER_MIN ?? 24),
  message: "تحديث مواقع السائقين متكرر جدًا، انتظر قليلاً."
});
