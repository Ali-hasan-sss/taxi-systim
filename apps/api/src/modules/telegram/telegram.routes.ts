import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import type { Server } from "socket.io";
import { z } from "zod";
import { dispatchNewPendingOrderToDrivers } from "../../socket";
import {
  ackResumeChats,
  cancelLatestTelegramOrderByChatId,
  createTelegramOrder,
  getTelegramConversation,
  getTelegramFareQuote,
  isTelegramBotEnabled,
  listResumeChats,
  rememberPausedChat,
  resolveTelegramPlace,
  upsertTelegramConversation
} from "./telegram.service";

export const telegramRouter = Router();

function secretsMatch(provided: string, expected: string): boolean {
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function requireBotSecret(header: string | undefined): boolean {
  const expected = process.env.TELEGRAM_BOT_SECRET?.trim() ?? "";
  if (!expected || !header) return false;
  return secretsMatch(header.trim(), expected);
}

const createDto = z.object({
  customerName: z.string().trim().max(80).default(""),
  customerPhone: z.string().trim().min(3).max(32),
  pickupAddress: z.string().trim().max(300).optional(),
  pickupLat: z.number().finite().optional(),
  pickupLng: z.number().finite().optional(),
  dropoffAddress: z.string().trim().max(300).optional().default("......"),
  notes: z.string().trim().max(2000).optional(),
  telegramChatId: z.string().trim().min(1).max(32),
  vehicleRequirement: z.enum(["ANY", "PUBLIC", "PRIVATE", "VIP"]).optional(),
  vehicleCondition: z.enum(["NEW", "OLD", "ANY"]).optional()
});

telegramRouter.get("/status", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const quote = await getTelegramFareQuote();
    res.json({ enabled: await isTelegramBotEnabled(), ...quote });
  } catch (error) {
    next(error);
  }
});

const chatDto = z.object({ chatId: z.string().trim().min(1).max(32) });

telegramRouter.post("/paused-chat", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = chatDto.parse(req.body);
    await rememberPausedChat(body.chatId);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

telegramRouter.get("/resume-notices", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    res.json({ chatIds: await listResumeChats() });
  } catch (error) {
    next(error);
  }
});

telegramRouter.post("/resume-notices/ack", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = z.object({ chatIds: z.array(z.string().trim().min(1).max(32)).max(100) }).parse(req.body);
    await ackResumeChats(body.chatIds);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

telegramRouter.get("/fare", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    res.json(await getTelegramFareQuote());
  } catch (error) {
    next(error);
  }
});

const placeDto = z.object({
  lat: z.number().finite(),
  lng: z.number().finite()
});

telegramRouter.post("/place", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = placeDto.parse(req.body);
    res.json({ place: await resolveTelegramPlace(body.lat, body.lng) });
  } catch (error) {
    next(error);
  }
});

telegramRouter.post("/orders", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = createDto.parse(req.body);
    const order = await createTelegramOrder(body);
    const io = req.app.get("io") as Server | undefined;
    if (io) await dispatchNewPendingOrderToDrivers(io, order);
    res.status(201).json({
      id: order.id,
      amount: order.amount.toString(),
      pickupAddress: order.pickupAddress,
      dropoffAddress: order.dropoffAddress
    });
  } catch (error) {
    next(error);
  }
});

telegramRouter.post("/orders/cancel-latest", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = chatDto.parse(req.body);
    const cancelled = await cancelLatestTelegramOrderByChatId(body.chatId);
    res.json({ ok: true, order: cancelled });
  } catch (error) {
    next(error);
  }
});

telegramRouter.get("/conversation/:chatId", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    res.json(await getTelegramConversation(String(req.params.chatId ?? "")));
  } catch (error) {
    next(error);
  }
});

const conversationUpsertDto = z.object({
  customerName: z.string().trim().max(80).optional().nullable(),
  username: z.string().trim().max(80).optional().nullable(),
  customerPhone: z.string().trim().max(32).optional().nullable(),
  draft: z.record(z.string(), z.unknown()).optional().nullable(),
  memory: z.record(z.string(), z.unknown()).optional().nullable(),
  messages: z
    .array(
      z.object({
        role: z.string().trim().min(1).max(20),
        content: z.string().trim().min(1).max(2000),
        at: z.string().trim().max(40).optional()
      })
    )
    .max(40)
    .optional()
    .nullable(),
  appendMessage: z
    .object({
      role: z.string().trim().min(1).max(20),
      content: z.string().trim().min(1).max(2000),
      at: z.string().trim().max(40).optional()
    })
    .optional()
    .nullable(),
  clearDraft: z.boolean().optional()
});

telegramRouter.put("/conversation/:chatId", async (req, res, next) => {
  try {
    if (!requireBotSecret(req.get("x-telegram-bot-secret"))) {
      res.status(401).json({ message: "غير مصرح" });
      return;
    }
    const body = conversationUpsertDto.parse(req.body);
    res.json(
      await upsertTelegramConversation({
        chatId: String(req.params.chatId ?? ""),
        ...body
      })
    );
  } catch (error) {
    next(error);
  }
});
