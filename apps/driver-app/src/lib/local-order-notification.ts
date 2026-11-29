import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { ensureAndroidNotificationChannel } from "@taxi/expo-push";

const ORDERS_CHANNEL = "orders";
const recentLocalOrderIds = new Map<string, number>();
const recentPendingBumpIds = new Map<string, number>();
const DEDUPE_MS = 45_000;

function pruneMap(map: Map<string, number>, now: number) {
  if (map.size <= 40) return;
  for (const [id, at] of map) {
    if (now - at > DEDUPE_MS) map.delete(id);
  }
}

async function ensureOrdersChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(ORDERS_CHANNEL, {
    name: "الطلبات",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    sound: "default",
    enableVibrate: true,
    bypassDnd: false
  });
  // الإبقاء على القناة الافتراضية أيضاً لدعم إشعارات Expo Push القديمة
  await ensureAndroidNotificationChannel("default", "الطلبات");
}

function shouldSkipDuplicate(orderId: string): boolean {
  const now = Date.now();
  const prev = recentLocalOrderIds.get(orderId) ?? 0;
  if (now - prev < DEDUPE_MS) return true;
  recentLocalOrderIds.set(orderId, now);
  pruneMap(recentLocalOrderIds, now);
  return false;
}

/** يزيد عداد الطلبات المعلقة مرة واحدة لكل طلب خلال نافذة قصيرة (سوكيت + push). */
export function bumpRoomPendingOnce(orderId: string): boolean {
  if (!orderId) return false;
  const now = Date.now();
  const prev = recentPendingBumpIds.get(orderId) ?? 0;
  if (now - prev < DEDUPE_MS) return false;
  recentPendingBumpIds.set(orderId, now);
  pruneMap(recentPendingBumpIds, now);
  return true;
}

/** إشعار نظام محلي عند طلب جديد والتطبيق في الخلفية (احتياط إن تأخر/فشل FCM). */
export async function notifyNewOrderLocally(opts: {
  orderId: string;
  pickupAddress?: string | null;
}): Promise<void> {
  if (!opts.orderId) return;
  // انتظر قليلاً: إن وصل FCM أولاً نتخطى المحلي لتفادي إشعارين
  await new Promise((r) => setTimeout(r, 1800));
  if (shouldSkipDuplicate(opts.orderId)) return;
  try {
    await ensureOrdersChannel();
    const pickup = opts.pickupAddress?.trim();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: "طلب جديد",
        body: pickup ? `من: ${pickup}` : "يوجد طلب جديد في الغرفة",
        data: { type: "NEW_ORDER", orderId: opts.orderId },
        sound: true,
        ...(Platform.OS === "android" ? { channelId: ORDERS_CHANNEL } : {})
      },
      trigger: null
    });
  } catch (e) {
    console.warn("[local-order-notification]", e instanceof Error ? e.message : e);
  }
}

/** يمنع تكرار إشعار محلي إن وصل نفس الطلب عبر FCM أولاً. */
export function markNewOrderNotified(orderId: string): void {
  if (!orderId) return;
  recentLocalOrderIds.set(orderId, Date.now());
}
