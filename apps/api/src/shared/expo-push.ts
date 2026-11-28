import type { Server } from "socket.io";
import type { Order } from "@prisma/client";
import { Role } from "@prisma/client";
import { Expo, type ExpoPushMessage } from "expo-server-sdk";
import { getPushTargetDriverUserIdsForNewOrder } from "../socket";
import { prisma } from "./prisma";

const expo = new Expo();

/** Payload for outbound pushes; `sound` defaults to `"default"` when omitted. */
export type ExpoPushPayload = Pick<ExpoPushMessage, "title" | "body"> & {
  data?: ExpoPushMessage["data"];
  sound?: ExpoPushMessage["sound"];
};

export type OrderPushType =
  | "NEW_ORDER"
  | "ORDER_ASSIGNED"
  | "ORDER_RESUMED"
  | "ORDER_NEEDS_INFO"
  | "ORDER_ACCEPTED"
  | "ORDER_STUCK"
  | "ORDER_COMPLETED"
  | "ORDER_NEEDS_INVOICE"
  | "WEB_ORDER_REQUEST";

export type ChatPushType = "CHAT_MESSAGE";

export type ChatMessagePushPayload = {
  messageId: string;
  roomId: string;
  orderId: string | null;
  roomTitle: string;
  senderName: string;
  body: string | null;
  hasImage: boolean;
  hasVoice?: boolean;
};

type ExpoPushApiError = Error & {
  code?: string;
  details?: Record<string, string[]>;
};

function isTooManyExperienceIdsError(e: unknown): e is ExpoPushApiError {
  if (typeof e !== "object" || e === null) return false;
  const err = e as ExpoPushApiError;
  return err.code === "PUSH_TOO_MANY_EXPERIENCE_IDS" && !!err.details && typeof err.details === "object";
}

function buildPushMessages(tokens: string[], payload: ExpoPushPayload): ExpoPushMessage[] {
  const unique = [...new Set(tokens.map((t) => t.trim()).filter(Boolean))];
  const valid = unique.filter((t) => Expo.isExpoPushToken(t));
  return valid.map((to) => ({
    to,
    sound: payload.sound ?? "default",
    title: payload.title,
    body: payload.body,
    data: payload.data,
    priority: "high",
    channelId: "default"
  }));
}

async function sendPushMessageChunk(messages: ExpoPushMessage[], payload: ExpoPushPayload): Promise<void> {
  if (messages.length === 0) return;
  try {
    await expo.sendPushNotificationsAsync(messages);
  } catch (e) {
    if (isTooManyExperienceIdsError(e)) {
      const groups = Object.values(e.details!).filter(
        (tokens): tokens is string[] => Array.isArray(tokens) && tokens.length > 0
      );
      if (groups.length > 1) {
        for (const groupTokens of groups) {
          await sendExpoPush(groupTokens, payload);
        }
        return;
      }
    }
    console.error("[expo-push] send failed", e);
  }
}

export async function sendExpoPush(
  tokens: string[],
  payload: ExpoPushPayload
): Promise<void> {
  const messages = buildPushMessages(tokens, payload);
  if (messages.length === 0) return;

  const chunks = expo.chunkPushNotifications(messages);
  for (const chunk of chunks) {
    await sendPushMessageChunk(chunk, payload);
  }
}

async function tokensForUserIds(userIds: string[], roles?: Role[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const users = await prisma.user.findMany({
    where: {
      id: { in: userIds },
      isActive: true,
      expoPushToken: { not: null },
      ...(roles?.length ? { role: { in: roles } } : {})
    },
    select: { expoPushToken: true }
  });
  return users.map((u) => u.expoPushToken!).filter(Boolean);
}

async function tokenForDriverId(driverId: string | null | undefined): Promise<string | null> {
  if (!driverId) return null;
  const row = await prisma.driver.findUnique({
    where: { id: driverId },
    select: { user: { select: { expoPushToken: true, role: true, isActive: true } } }
  });
  if (!row?.user.expoPushToken || row.user.role !== Role.DRIVER || !row.user.isActive) return null;
  return row.user.expoPushToken;
}

async function tokenForCoordinatorId(coordinatorId: string): Promise<string | null> {
  const row = await prisma.coordinator.findUnique({
    where: { id: coordinatorId },
    select: { user: { select: { expoPushToken: true, role: true, isActive: true, deletedAt: true } } }
  });
  if (!row?.user.expoPushToken || row.user.role !== Role.COORDINATOR || !row.user.isActive || row.user.deletedAt) {
    return null;
  }
  return row.user.expoPushToken;
}

function shortLabel(value: string, max = 60): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}

function pickupLine(order: Order): string {
  return order.pickupAddress.length > 100 ? `${order.pickupAddress.slice(0, 97)}…` : order.pickupAddress;
}

/** طلب معلّق جديد في غرفة السائقين */
export async function notifyDriversNewOrderPush(order: Order, io?: Server): Promise<void> {
  try {
    const userIds = await getPushTargetDriverUserIdsForNewOrder(order, io);
    const tokens = await tokensForUserIds(userIds, [Role.DRIVER]);
    await sendExpoPush(tokens, {
      title: "طلب جديد",
      body: `من: ${pickupLine(order)}`,
      data: { type: "NEW_ORDER" satisfies OrderPushType, orderId: order.id }
    });
  } catch (e) {
    console.error("[expo-push] notifyDriversNewOrderPush", e);
  }
}

/** إسناد طلب معلّق لسائق محدد */
export async function notifyDriverOrderAssignedPush(order: Order): Promise<void> {
  try {
    const token = await tokenForDriverId(order.driverId);
    if (!token) return;
    await sendExpoPush([token], {
      title: "طلب مُسند إليك",
      body: `من: ${pickupLine(order)}`,
      data: { type: "ORDER_ASSIGNED" satisfies OrderPushType, orderId: order.id }
    });
  } catch (e) {
    console.error("[expo-push] notifyDriverOrderAssignedPush", e);
  }
}

/** إعادة طلب متعثّر لنفس السائق */
export async function notifyDriverOrderResumedPush(order: Order): Promise<void> {
  try {
    const token = await tokenForDriverId(order.driverId);
    if (!token) return;
    const name =
      order.customerName.length > 50 ? `${order.customerName.slice(0, 47)}…` : order.customerName;
    await sendExpoPush([token], {
      title: "طلب متعثّر — أُعيد إليك",
      body: `${name} — توجّه إلى الزبون`,
      data: { type: "ORDER_RESUMED" satisfies OrderPushType, orderId: order.id }
    });
  } catch (e) {
    console.error("[expo-push] notifyDriverOrderResumedPush", e);
  }
}

async function getCoordinatorOrderContext(orderId: string): Promise<{
  token: string | null;
  customerName: string;
  driverName: string;
  pickupAddress: string;
  amount: number;
  tripDistanceMeters: number | null;
  distanceFare: boolean;
  source: string;
} | null> {
  const row = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      customerName: true,
      pickupAddress: true,
      coordinatorId: true,
      amount: true,
      tripDistanceMeters: true,
      distanceFare: true,
      source: true,
      driver: {
        select: {
          user: {
            select: {
              fullName: true
            }
          }
        }
      }
    }
  });
  if (!row) return null;
  const token = await tokenForCoordinatorId(row.coordinatorId);
  return {
    token,
    customerName: row.customerName,
    driverName: row.driver?.user.fullName?.trim() || "سائق",
    pickupAddress: row.pickupAddress?.trim() || "—",
    amount: Number(row.amount),
    tripDistanceMeters: row.tripDistanceMeters,
    distanceFare: row.distanceFare,
    source: row.source
  };
}

function formatPushMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "—";
  return `${new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 0 }).format(amount)} ل.س`;
}

function formatPushDistanceKm(meters: number | null): string | null {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return null;
  return `${(meters / 1000).toFixed(2)} كم`;
}

/** الطلب في الطريق إلى الزبون — يحتاج إرسال معلومات السائق */
export async function notifyCoordinatorNeedsInfoPush(orderId: string): Promise<void> {
  try {
    const row = await getCoordinatorOrderContext(orderId);
    if (!row?.token) return;
    await sendExpoPush([row.token], {
      title: "أرسل معلومات السائق",
      body: `${shortLabel(row.customerName)} — ${shortLabel(row.driverName, 40)} في الطريق`,
      data: { type: "ORDER_NEEDS_INFO" satisfies OrderPushType, orderId }
    });
  } catch (e) {
    console.error("[expo-push] notifyCoordinatorNeedsInfoPush", e);
  }
}

/** @deprecated استخدم notifyCoordinatorNeedsInfoPush — للتوافق مع الإصدارات السابقة */
export async function notifyCoordinatorOrderAcceptedPush(orderId: string): Promise<void> {
  return notifyCoordinatorNeedsInfoPush(orderId);
}

/** طلب متعثّر — السائق لم يعثر على الزبون */
export async function notifyCoordinatorOrderStuckPush(order: Order): Promise<void> {
  try {
    const token = await tokenForCoordinatorId(order.coordinatorId);
    if (!token) return;
    const name = shortLabel(order.customerName);
    await sendExpoPush([token], {
      title: "طلب متعثّر",
      body: `${name} — السائق لم يعثر على الزبون`,
      data: { type: "ORDER_STUCK" satisfies OrderPushType, orderId: order.id }
    });
  } catch (e) {
    console.error("[expo-push] notifyCoordinatorOrderStuckPush", e);
  }
}

/** طلب مكتمل — يحتاج إرسال فاتورة للزبون؛ وللمسعّر آلياً يُذكر المسافة والأجرة */
export async function notifyCoordinatorOrderCompletedPush(orderId: string): Promise<void> {
  try {
    const row = await getCoordinatorOrderContext(orderId);
    if (!row?.token) return;
    const autoPriced = row.distanceFare || row.source === "TELEGRAM";
    const km = formatPushDistanceKm(row.tripDistanceMeters);
    const fare = formatPushMoney(row.amount);
    const customer = shortLabel(row.customerName);
    const driver = shortLabel(row.driverName, 40);

    if (autoPriced) {
      const distancePart = km ? `المسافة ${km}` : "المسافة غير متاحة";
      const from = shortLabel(row.pickupAddress, 48);
      await sendExpoPush([row.token], {
        title: "طلب مسعر آلياً — اكتمل",
        body: `السائق: ${driver} · من: ${from} · ${distancePart} · الأجرة ${fare}`,
        data: {
          type: "ORDER_COMPLETED" satisfies OrderPushType,
          orderId,
          distanceFare: true,
          tripDistanceMeters: row.tripDistanceMeters,
          amount: row.amount,
          driverName: row.driverName,
          pickupAddress: row.pickupAddress,
          customerName: row.customerName
        }
      });
      return;
    }

    await sendExpoPush([row.token], {
      title: "أرسل الفاتورة للزبون",
      body: `${customer} — اكتمل الطلب`,
      data: { type: "ORDER_NEEDS_INVOICE" satisfies OrderPushType, orderId }
    });
  } catch (e) {
    console.error("[expo-push] notifyCoordinatorOrderCompletedPush", e);
  }
}

function chatMessagePreview(message: ChatMessagePushPayload): string {
  const text = message.body?.trim();
  if (text) return shortLabel(text, 80);
  if (message.hasVoice) return "أرسل رسالة صوتية";
  if (message.hasImage) return "أرسل صورة";
  return "رسالة جديدة";
}

/** رسالة محادثة جديدة — للمنسق أو السائق عند إغلاق التطبيق */
export async function notifyChatMessagePush(
  recipientUserIds: string[],
  message: ChatMessagePushPayload
): Promise<void> {
  try {
    const tokens = await tokensForUserIds(recipientUserIds);
    if (tokens.length === 0) return;

    const senderName = shortLabel(message.senderName, 40);
    const roomTitle = shortLabel(message.roomTitle, 30);
    await sendExpoPush(tokens, {
      title: `${senderName} — ${roomTitle}`,
      body: chatMessagePreview(message),
      data: {
        type: "CHAT_MESSAGE" satisfies ChatPushType,
        messageId: message.messageId,
        roomId: message.roomId,
        roomTitle: message.roomTitle,
        roomType: message.orderId ? "ORDER" : "GLOBAL",
        senderName: message.senderName,
        body: message.body,
        hasImage: message.hasImage,
        hasVoice: message.hasVoice === true,
        ...(message.orderId ? { orderId: message.orderId } : {})
      }
    });
  } catch (e) {
    console.error("[expo-push] notifyChatMessagePush", e);
  }
}

/** طلب تكسي جديد من صفحة الويب العامة — لكل المنسقين والأدمن */
export async function notifyCoordinatorsWebOrderRequestPush(order: Order): Promise<void> {
  try {
    const users = await prisma.user.findMany({
      where: {
        role: { in: [Role.COORDINATOR, Role.ADMIN] },
        isActive: true,
        expoPushToken: { not: null }
      },
      select: { expoPushToken: true }
    });
    const tokens = users.map((u) => u.expoPushToken!).filter(Boolean);
    const phone = order.customerPhone?.trim() || order.customerName;
    await sendExpoPush(tokens, {
      title: "طلب تكسي من الويب",
      body: `${phone} — ${pickupLine(order)}`,
      data: { type: "WEB_ORDER_REQUEST" satisfies OrderPushType, orderId: order.id }
    });
  } catch (e) {
    console.error("[expo-push] notifyCoordinatorsWebOrderRequestPush", e);
  }
}
