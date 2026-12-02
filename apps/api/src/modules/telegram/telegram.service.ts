import {
  OrderBroadcastTarget,
  OrderSource,
  OrderStatus,
  OrderVehicleRequirement,
  Prisma,
  VehicleCondition
} from "@prisma/client";
import { prisma } from "../../shared/prisma";
import { AppError } from "../../shared/app-error";
import { nearestLandmarkName } from "../../shared/reverse-geocode";
import { isValidPhoneDigits, normalizePhoneDigits } from "../../shared/phone";
import { ordersService } from "../orders/orders.service";
import { ensureTelegramCoordinatorUserId } from "./telegram-coordinator";

const TELEGRAM_CANCELLABLE: OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.EN_ROUTE_TO_CUSTOMER,
  OrderStatus.ACCEPTED,
  OrderStatus.ARRIVED,
  OrderStatus.STARTED,
  OrderStatus.STUCK
];

const DEFAULT_MIN_FARE = 150;
const UNRESOLVED_PLACE = /أقرب معلم|موقع الخريطة|موقعك الحالي|\d+\.\d{3,}/;

function isResolvedPlace(value: string | null | undefined): value is string {
  const text = value?.trim() ?? "";
  return text.length >= 2 && !UNRESOLVED_PLACE.test(text);
}

export async function resolveTelegramPlace(lat: number, lng: number): Promise<string> {
  const place = await nearestLandmarkName(lat, lng);
  if (!isResolvedPlace(place)) {
    throw new AppError("تعذر تحديد أقرب معلم من الخريطة. أعد إرسال الموقع.", 422);
  }
  return place;
}

export async function getTelegramFareQuote(): Promise<{ minFare: number; per100mFare: number }> {
  const setting = await prisma.systemSettings.findFirst({
    where: { key: "commission" },
    select: { telegramMinFare: true, telegramPer100mFare: true }
  });
  const minFare = Number(setting?.telegramMinFare ?? DEFAULT_MIN_FARE);
  const per100mFare = Number(setting?.telegramPer100mFare ?? 10);
  return {
    minFare: Number.isFinite(minFare) && minFare > 0 ? minFare : DEFAULT_MIN_FARE,
    per100mFare: Number.isFinite(per100mFare) && per100mFare >= 0 ? per100mFare : 10
  };
}

export async function getTelegramMinFare(): Promise<number> {
  return (await getTelegramFareQuote()).minFare;
}

export async function isTelegramBotEnabled(): Promise<boolean> {
  const setting = await prisma.systemSettings.findFirst({
    where: { key: "commission" },
    select: { telegramBotEnabled: true }
  });
  return setting?.telegramBotEnabled !== false;
}

export async function rememberPausedChat(chatId: string): Promise<void> {
  const id = chatId.trim();
  if (!id) return;
  await prisma.telegramSubscriber.upsert({
    where: { chatId: id },
    update: { awaitingResumeNotice: true },
    create: { chatId: id, awaitingResumeNotice: true }
  });
}

export async function listResumeChats(): Promise<string[]> {
  const rows = await prisma.telegramSubscriber.findMany({
    where: { awaitingResumeNotice: true },
    select: { chatId: true },
    take: 100
  });
  return rows.map((row) => row.chatId);
}

export async function ackResumeChats(chatIds: string[]): Promise<void> {
  const ids = [...new Set(chatIds.map((id) => id.trim()).filter(Boolean))].slice(0, 100);
  if (ids.length === 0) return;
  await prisma.telegramSubscriber.updateMany({
    where: { chatId: { in: ids } },
    data: { awaitingResumeNotice: false }
  });
}

export async function createTelegramOrder(input: {
  customerName: string;
  customerPhone: string;
  pickupAddress?: string;
  pickupLat?: number;
  pickupLng?: number;
  dropoffAddress?: string;
  notes?: string;
  telegramChatId?: string;
  vehicleRequirement?: "ANY" | "PUBLIC" | "PRIVATE" | "VIP";
  vehicleCondition?: "NEW" | "OLD" | "ANY";
}) {
  if (!(await isTelegramBotEnabled())) {
    throw new AppError("البوت في حالة صيانة", 503);
  }
  const phone = normalizePhoneDigits(input.customerPhone);
  if (!isValidPhoneDigits(phone)) {
    throw new AppError("رقم التواصل غير صالح", 400);
  }

  const dropoffRaw = String(input.dropoffAddress ?? "").trim();
  const dropoff = dropoffRaw.length >= 2 ? dropoffRaw : "......";

  const hasPoint = Number.isFinite(input.pickupLat) && Number.isFinite(input.pickupLng);
  let pickup = "";
  if (hasPoint) {
    try {
      pickup = await resolveTelegramPlace(input.pickupLat!, input.pickupLng!);
    } catch (error) {
      if (isResolvedPlace(input.pickupAddress)) pickup = input.pickupAddress.trim();
      else throw error;
    }
  } else {
    pickup = input.pickupAddress?.trim() ?? "";
  }
  if (!isResolvedPlace(pickup)) throw new AppError("مكان الانطلاق غير واضح", 400);

  const name = input.customerName.trim();
  const customerName = name.length >= 2 ? name.slice(0, 80) : `زبون ${phone}`;
  const amount = await getTelegramMinFare();
  const notes = ["طلب من تيليغرام", input.notes?.trim()].filter(Boolean).join("\n").slice(0, 2000);

  const ownerId = await ensureTelegramCoordinatorUserId();
  const chatId = input.telegramChatId?.trim();

  const requirementMap = {
    ANY: OrderVehicleRequirement.ANY,
    PUBLIC: OrderVehicleRequirement.PUBLIC,
    PRIVATE: OrderVehicleRequirement.PRIVATE,
    VIP: OrderVehicleRequirement.VIP
  } as const;
  const conditionMap = {
    NEW: VehicleCondition.NEW,
    OLD: VehicleCondition.OLD,
    ANY: VehicleCondition.ANY
  } as const;
  const vehicleRequirement =
    requirementMap[input.vehicleRequirement ?? "ANY"] ?? OrderVehicleRequirement.ANY;
  const vehicleCondition = conditionMap[input.vehicleCondition ?? "ANY"] ?? VehicleCondition.ANY;

  const created = await ordersService.createOrder(
    ownerId,
    {
      customerName,
      customerPhone: phone,
      pickupAddress: pickup,
      dropoffAddress: dropoff,
      amount,
      notes,
      pickupLat: hasPoint ? input.pickupLat : undefined,
      pickupLng: hasPoint ? input.pickupLng : undefined,
      vehicleRequirement,
      vehicleCondition,
      broadcastTarget: OrderBroadcastTarget.ALL
    },
    { source: OrderSource.TELEGRAM, skipPromotions: true }
  );
  if (!chatId) return created;
  return prisma.order.update({
    where: { id: created.id },
    data: { telegramChatId: chatId }
  });
}

type ConversationMessage = { role: string; content: string; at?: string };

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asMessages(value: unknown): ConversationMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const row = item as Record<string, unknown>;
      return {
        role: typeof row.role === "string" ? row.role : "user",
        content: typeof row.content === "string" ? row.content.slice(0, 2000) : "",
        at: typeof row.at === "string" ? row.at : undefined
      };
    })
    .filter((item) => item.content.length > 0)
    .slice(-40);
}

export async function getTelegramConversation(chatIdRaw: string) {
  const chatId = chatIdRaw.trim();
  if (!chatId) throw new AppError("معرّف المحادثة غير صالح", 400);
  const row = await prisma.telegramConversation.findUnique({ where: { chatId } });
  if (!row) {
    return {
      chatId,
      customerId: null,
      customerPhone: null,
      customerName: null,
      username: null,
      draft: null,
      memory: null,
      messages: [] as ConversationMessage[]
    };
  }
  return {
    chatId: row.chatId,
    customerId: row.customerId,
    customerPhone: row.customerPhone,
    customerName: row.customerName,
    username: row.username,
    draft: asObject(row.draft),
    memory: asObject(row.memory),
    messages: asMessages(row.messages)
  };
}

export async function upsertTelegramConversation(input: {
  chatId: string;
  customerName?: string | null;
  username?: string | null;
  customerPhone?: string | null;
  draft?: Record<string, unknown> | null;
  memory?: Record<string, unknown> | null;
  messages?: ConversationMessage[] | null;
  appendMessage?: ConversationMessage | null;
  clearDraft?: boolean;
}) {
  const chatId = input.chatId.trim();
  if (!chatId) throw new AppError("معرّف المحادثة غير صالح", 400);

  const existing = await prisma.telegramConversation.findUnique({ where: { chatId } });
  let customerPhone =
    typeof input.customerPhone === "string" && input.customerPhone.trim()
      ? normalizePhoneDigits(input.customerPhone)
      : existing?.customerPhone ?? null;
  if (customerPhone && !isValidPhoneDigits(customerPhone)) {
    customerPhone = existing?.customerPhone ?? null;
  }

  let customerId = existing?.customerId ?? null;
  if (customerPhone) {
    const customer = await prisma.customer.upsert({
      where: { phone: customerPhone },
      create: {
        phone: customerPhone,
        name: input.customerName?.trim() || existing?.customerName || null
      },
      update: {
        name: input.customerName?.trim() || undefined
      },
      select: { id: true }
    });
    customerId = customer.id;
  }

  let messages = asMessages(input.messages ?? existing?.messages);
  if (input.appendMessage?.content) {
    messages = [
      ...messages,
      {
        role: input.appendMessage.role || "user",
        content: String(input.appendMessage.content).slice(0, 2000),
        at: input.appendMessage.at || new Date().toISOString()
      }
    ].slice(-40);
  }

  const draft = input.clearDraft
    ? null
    : input.draft === undefined
      ? asObject(existing?.draft)
      : input.draft;

  const memory =
    input.memory === undefined ? asObject(existing?.memory) : input.memory === null ? null : input.memory;

  const draftJson: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined =
    draft === null ? Prisma.DbNull : draft == null ? undefined : (draft as Prisma.InputJsonValue);
  const memoryJson: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined =
    memory === null ? Prisma.DbNull : memory == null ? undefined : (memory as Prisma.InputJsonValue);

  const row = await prisma.telegramConversation.upsert({
    where: { chatId },
    create: {
      chatId,
      customerId,
      customerPhone,
      customerName: input.customerName?.trim() || null,
      username: input.username?.trim() || null,
      draft: draftJson,
      memory: memoryJson,
      messages: messages as Prisma.InputJsonValue
    },
    update: {
      customerId,
      customerPhone,
      customerName: input.customerName?.trim() || existing?.customerName || null,
      username: input.username?.trim() || existing?.username || null,
      draft: draftJson,
      memory: memoryJson,
      messages: messages as Prisma.InputJsonValue
    }
  });

  return {
    chatId: row.chatId,
    customerId: row.customerId,
    customerPhone: row.customerPhone,
    customerName: row.customerName,
    username: row.username,
    draft: asObject(row.draft),
    memory: asObject(row.memory),
    messages: asMessages(row.messages)
  };
}

/** إلغاء آخر طلب تيليغرام نشط لنفس المحادثة */
export async function cancelLatestTelegramOrderByChatId(telegramChatId: string) {
  const chatId = telegramChatId.trim();
  if (!chatId) throw new AppError("معرّف المحادثة غير صالح", 400);

  const order = await prisma.order.findFirst({
    where: {
      source: OrderSource.TELEGRAM,
      telegramChatId: chatId,
      status: { in: TELEGRAM_CANCELLABLE }
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, status: true, pickupAddress: true, dropoffAddress: true }
  });
  if (!order) {
    throw new AppError("ما في طلب نشط لنلغيها", 404);
  }

  const cancelled = await ordersService.cancelByAdmin(order.id, "ألغاه الزبون عبر تيليغرام");
  return {
    id: cancelled.id,
    status: cancelled.status,
    pickupAddress: cancelled.pickupAddress,
    dropoffAddress: cancelled.dropoffAddress
  };
}
