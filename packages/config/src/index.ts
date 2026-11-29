export const socketEvents = {
  NEW_ORDER: "NEW_ORDER",
  /** إسناد الطلب من المنسق — يُرسل لغرفة السائق ويُبث للتحديث */
  ORDER_ASSIGNED: "ORDER_ASSIGNED",
  /** إلغاء طلب معلق من المنسق — يزيله من قائمة السائقين */
  ORDER_PENDING_CANCELLED: "ORDER_PENDING_CANCELLED",
  /** تحديث حالة الطلب (ركوب، متعثر، إكمال، …) لتحديث قوائم المنسق */
  ORDER_STATUS_UPDATED: "ORDER_STATUS_UPDATED",
  ORDER_ACCEPTED: "ORDER_ACCEPTED",
  ORDER_STARTED: "ORDER_STARTED",
  ORDER_COMPLETED: "ORDER_COMPLETED",
  /** طلب تكسي جديد من صفحة الويب العامة — للمنسقين والأدمن فقط */
  WEB_ORDER_REQUEST: "WEB_ORDER_REQUEST",
  /** منسق يكتب طلبًا الآن — وميض شعار تطبيق السائق */
  ORDER_DRAFT_TYPING: "ORDER_DRAFT_TYPING",
  DRIVER_LOCATION_UPDATED: "DRIVER_LOCATION_UPDATED",
  DRIVER_ONLINE: "DRIVER_ONLINE",
  DRIVER_OFFLINE: "DRIVER_OFFLINE",
  /** المدير عطّل الحساب — التطبيق يفرض إيقاف الاتصال وإخلاء غرفة الطلبات */
  DRIVER_FORCE_OFFLINE: "DRIVER_FORCE_OFFLINE",
  /** المبلغ المترتب انخفض تحت حد الإيقاف — يمكن للسائق العودة للعمل */
  DRIVER_DEBT_CLEARED: "DRIVER_DEBT_CLEARED",
  /** تغيّر رصيد/غرامات/خصومات/تعويضات السائق — لتحديث الرئيسية فورًا */
  DRIVER_FINANCE_UPDATED: "DRIVER_FINANCE_UPDATED",
  /** إشعار داخل التطبيق للسائق */
  DRIVER_NOTIFICATION: "DRIVER_NOTIFICATION",
  /** سائق يشغّل تطبيق التقاط طلبات */
  DRIVER_CAPTURE_ALERT: "DRIVER_CAPTURE_ALERT",
  /** رسالة محادثة جديدة في غرفة */
  CHAT_MESSAGE: "CHAT_MESSAGE",
  /** الطرف الآخر يكتب */
  CHAT_TYPING: "CHAT_TYPING",
  /** توقف الكتابة */
  CHAT_TYPING_STOP: "CHAT_TYPING_STOP",
  /** تحديث حالة تسليم/قراءة رسالة */
  CHAT_RECEIPT: "CHAT_RECEIPT",
  /** اتصال/انقطاع مستخدم الدردشة (chat:register) */
  CHAT_USER_PRESENCE: "CHAT_USER_PRESENCE",
  /** أرشفة غرفة طلب (اكتمال/إلغاء) — لمسح شارة غير المقروء عند المنسق */
  CHAT_ROOM_ARCHIVED: "CHAT_ROOM_ARCHIVED"
} as const;

export const chatSocketEvents = {
  REGISTER: "chat:register",
  JOIN_ROOM: "chat:join",
  LEAVE_ROOM: "chat:leave",
  TYPING: "chat:typing",
  TYPING_STOP: "chat:typing-stop",
  DELIVERED: "chat:delivered",
  READ: "chat:read"
} as const;

export type ChatReceiptStatus = "sent" | "delivered" | "read";

/** تسمية مرسل المحادثة مع تمييز الدور (إدارة / منسق / سائق). */
export function formatChatSenderLabel(sender: { fullName: string; role: string }): string {
  const name = sender.fullName?.trim() || "مستخدم";
  if (sender.role === "ADMIN") return `${name} (الإدارة)`;
  if (sender.role === "COORDINATOR") return `${name} (منسق)`;
  if (sender.role === "DRIVER") return `${name} (سائق)`;
  return name;
}

/** أجرة المسافة (تيليجرام / distanceFare): أول 2 كم بالحد الأدنى ثم كل 100م. */
export const DISTANCE_FARE_INCLUDED_METERS = 2000;
export const DISTANCE_FARE_STEP_METERS = 100;
export const DISTANCE_FARE_DEFAULT_MIN = 150;
export const DISTANCE_FARE_DEFAULT_PER_100M = 10;

export function distanceTripFare(
  distanceMeters: number,
  baseFare: number,
  per100m: number
): number {
  const distance = Number.isFinite(distanceMeters) && distanceMeters > 0 ? distanceMeters : 0;
  const base = Number.isFinite(baseFare) && baseFare > 0 ? baseFare : 0;
  const stepPrice = Number.isFinite(per100m) && per100m > 0 ? per100m : 0;
  if (distance <= DISTANCE_FARE_INCLUDED_METERS) return Math.round(base * 100) / 100;
  const steps = Math.ceil((distance - DISTANCE_FARE_INCLUDED_METERS) / DISTANCE_FARE_STEP_METERS);
  return Math.round((base + steps * stepPrice) * 100) / 100;
}
