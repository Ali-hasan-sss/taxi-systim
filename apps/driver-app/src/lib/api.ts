import { getSocketOriginFromApiBase, nativeAppHeaders, resolveExpoApiBase } from "@taxi/expo-api-base";
import { mapDriverLoginError, mapRefreshTokenError } from "./auth-errors";
import type { DriverSession } from "./session";
import type { DriverAppNotification } from "../store";

const API_BASE = resolveExpoApiBase();

function noStoreAuthHeaders(accessToken: string): HeadersInit {
  return {
    ...nativeAppHeaders("driver"),
    Authorization: `Bearer ${accessToken}`,
    "Cache-Control": "no-cache",
    Pragma: "no-cache"
  };
}

async function driverFetchWithRefresh(
  pathWithSlash: string,
  init: RequestInit,
  accessToken: string
): Promise<Response> {
  const url = `${API_BASE}${pathWithSlash.startsWith("/") ? pathWithSlash : `/${pathWithSlash}`}`;
  const run = (token: string) => {
    const h = new Headers(noStoreAuthHeaders(token));
    if (init.headers) {
      new Headers(init.headers).forEach((value: string, key: string) => h.set(key, value));
    }
    return fetch(url, { ...init, headers: h });
  };
  let res = await run(accessToken);
  if (res.status !== 401) return res;
  const sessionMod = await import("./session");
  const next = await sessionMod.tryRefreshDriverSession();
  if (!next) return res;
  return run(next.accessToken);
}

export interface DriverOrderStats {
  active: number;
  pending: number;
  completed: number;
  cancelled: number;
  /** طلبات مُعلَّمة «متعثرة» اليوم (توقيت سوريا) */
  stuckToday: number;
  /** مجموع العمولة المستحقة (غير المسددة) لطلبات أُكملت اليوم بتوقيت سوريا */
  commissionDueTodaySyria: number;
  /** العمولة غير المدفوعة فقط (بدون غرامات وتعويضات) */
  unpaidCommissionAmount: number;
  /** مجموع التعويضات التي أُضيفت للسائق */
  compensationAmount: number;
  /** الغرامات غير المسددة بعد آخر تسديد */
  fineAmount: number;
  /** عدد الغرامات المسجّلة — يُعرض في مسبق الدفع بدل القيمة */
  fineCount?: number;
  /** الخصومات غير المسددة */
  deductionAmount: number;
  /** الديون الإضافية غير المسددة */
  extraDebtAmount: number;
  /** المبلغ المترتب = عمولات غير مدفوعة + غرامات + خصومات + ديون − تعويضات مطبّقة */
  amountOwed: number;
  /** الحد الأعلى للمبلغ المترتب قبل الإيقاف */
  commissionDebtLimit?: number;
  paymentMode?: "POSTPAID" | "PREPAID";
  workBlocked?: boolean;
  debtWarning?: boolean;
  workBlockMessage?: string | null;
  debtWarningMessage?: string | null;
  summaryDaySyria?: string;
}

export async function driverRefreshAccessToken(refreshToken: string): Promise<{ accessToken: string }> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...nativeAppHeaders("driver") },
      body: JSON.stringify({ refreshToken })
    });
  } catch {
    throw new Error("تعذر الاتصال بالخادم لتجديد الجلسة. تحقق من الشبكة.");
  }
  const body = (await res.json().catch(() => ({}))) as { message?: string; accessToken?: string };
  if (!res.ok) {
    throw new Error(mapRefreshTokenError(typeof body.message === "string" ? body.message : ""));
  }
  if (typeof body.accessToken !== "string") {
    throw new Error("استجابة غير صالحة من الخادم عند تجديد الجلسة.");
  }
  return { accessToken: body.accessToken };
}

export async function driverLogin(phone: string, password: string): Promise<DriverSession> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...nativeAppHeaders("driver") },
      body: JSON.stringify({ phone, password })
    });
  } catch {
    throw new Error(
      "تعذر الاتصال بالخادم. تحقق من الإنترنت، وأن خادم الـ API يعمل، ومن متغير EXPO_PUBLIC_API_URL على الجهاز الحقيقي."
    );
  }
  let parsed: unknown = {};
  try {
    parsed = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const msg =
      typeof parsed === "object" &&
      parsed !== null &&
      "message" in parsed &&
      typeof (parsed as { message: unknown }).message === "string"
        ? (parsed as { message: string }).message
        : "";
    throw new Error(mapDriverLoginError(res.status, msg));
  }
  const body = parsed as {
    accessToken?: string;
    refreshToken?: string;
    user?: { id: string; email?: string | null; phone?: string | null; fullName?: string; role?: string };
  };
  if (body.user?.role !== "DRIVER") {
    throw new Error("هذا الحساب ليس حساب سائق.");
  }
  if (!body.accessToken || !body.refreshToken || !body.user) {
    throw new Error("استجابة غير كاملة من الخادم.");
  }
  return {
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    user: {
      id: body.user.id,
      email: body.user.email ?? null,
      phone: body.user.phone ?? null,
      fullName: body.user.fullName ?? "",
      role: body.user.role ?? "DRIVER"
    }
  };
}

export async function fetchDriverOrderStats(accessToken: string): Promise<DriverOrderStats> {
  const res = await driverFetchWithRefresh(`/orders/driver/stats?t=${Date.now()}`, { cache: "no-store" }, accessToken);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل الإحصائيات");
  }
  const data = (await res.json()) as Partial<DriverOrderStats>;
  return {
    active: typeof data.active === "number" ? data.active : 0,
    pending: typeof data.pending === "number" ? data.pending : 0,
    completed: typeof data.completed === "number" ? data.completed : 0,
    cancelled: typeof data.cancelled === "number" ? data.cancelled : 0,
    stuckToday: typeof data.stuckToday === "number" ? data.stuckToday : 0,
    commissionDueTodaySyria:
      typeof data.commissionDueTodaySyria === "number" ? data.commissionDueTodaySyria : 0,
    unpaidCommissionAmount: typeof data.unpaidCommissionAmount === "number" ? data.unpaidCommissionAmount : 0,
    compensationAmount: typeof data.compensationAmount === "number" ? data.compensationAmount : 0,
    fineAmount: typeof data.fineAmount === "number" ? data.fineAmount : 0,
    fineCount: typeof data.fineCount === "number" ? data.fineCount : 0,
    deductionAmount: typeof data.deductionAmount === "number" ? data.deductionAmount : 0,
    extraDebtAmount: typeof data.extraDebtAmount === "number" ? data.extraDebtAmount : 0,
    amountOwed: typeof data.amountOwed === "number" ? data.amountOwed : 0,
    commissionDebtLimit: typeof data.commissionDebtLimit === "number" ? data.commissionDebtLimit : 0,
    paymentMode: data.paymentMode === "PREPAID" ? "PREPAID" : "POSTPAID",
    workBlocked: Boolean(data.workBlocked),
    debtWarning: Boolean(data.debtWarning),
    workBlockMessage: typeof data.workBlockMessage === "string" ? data.workBlockMessage : null,
    debtWarningMessage: typeof data.debtWarningMessage === "string" ? data.debtWarningMessage : null,
    summaryDaySyria: typeof data.summaryDaySyria === "string" ? data.summaryDaySyria : undefined
  };
}

export interface DriverFineRow {
  id: string;
  amount: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  isPaid?: boolean;
}

export interface DriverFinesLedger {
  driver: { id: string; fullName: string; phone: string | null } | null;
  from: string | null;
  to: string | null;
  totalAmount: string;
  count: number;
  unpaidAmount?: string;
  unpaidCount?: number;
  rows: DriverFineRow[];
}

export async function fetchDriverFines(accessToken: string): Promise<DriverFinesLedger> {
  const res = await driverFetchWithRefresh(`/orders/driver/fines?t=${Date.now()}`, { cache: "no-store" }, accessToken);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل سجل الغرامات");
  }
  const data = (await res.json()) as Partial<DriverFinesLedger>;
  return {
    driver: data.driver ?? null,
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    totalAmount: typeof data.totalAmount === "string" ? data.totalAmount : "0.00",
    count: typeof data.count === "number" ? data.count : 0,
    unpaidAmount: typeof data.unpaidAmount === "string" ? data.unpaidAmount : undefined,
    unpaidCount: typeof data.unpaidCount === "number" ? data.unpaidCount : undefined,
    rows: Array.isArray(data.rows) ? data.rows : []
  };
}

export async function fetchDriverDeductions(accessToken: string): Promise<DriverFinesLedger> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/deductions?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل سجل الخصومات");
  }
  const data = (await res.json()) as Partial<DriverFinesLedger>;
  return {
    driver: data.driver ?? null,
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    totalAmount: typeof data.totalAmount === "string" ? data.totalAmount : "0.00",
    count: typeof data.count === "number" ? data.count : 0,
    unpaidAmount: typeof data.unpaidAmount === "string" ? data.unpaidAmount : undefined,
    unpaidCount: typeof data.unpaidCount === "number" ? data.unpaidCount : undefined,
    rows: Array.isArray(data.rows) ? data.rows : []
  };
}

export async function fetchDriverDebts(accessToken: string): Promise<DriverFinesLedger> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/debts?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل سجل الديون");
  }
  const data = (await res.json()) as Partial<DriverFinesLedger>;
  return {
    driver: data.driver ?? null,
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    totalAmount: typeof data.totalAmount === "string" ? data.totalAmount : "0.00",
    count: typeof data.count === "number" ? data.count : 0,
    unpaidAmount: typeof data.unpaidAmount === "string" ? data.unpaidAmount : undefined,
    unpaidCount: typeof data.unpaidCount === "number" ? data.unpaidCount : undefined,
    rows: Array.isArray(data.rows) ? data.rows : []
  };
}

export interface DriverCompensationRow {
  id: string;
  amount: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  source?: "promo" | "manual";
  sourceLabel?: string;
  isUsed?: boolean;
  status?: "unused" | "used" | "promo";
  statusLabel?: string;
}

export interface DriverCompensationsLedger {
  driver: { id: string; fullName: string; phone: string | null } | null;
  from: string | null;
  to: string | null;
  totalAmount: string;
  count: number;
  unusedAmount?: string;
  unusedCount?: number;
  rows: DriverCompensationRow[];
}

export async function fetchDriverCompensations(accessToken: string): Promise<DriverCompensationsLedger> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/compensations?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل سجل التعويضات");
  }
  const data = (await res.json()) as Partial<DriverCompensationsLedger>;
  return {
    driver: data.driver ?? null,
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    totalAmount: typeof data.totalAmount === "string" ? data.totalAmount : "0.00",
    count: typeof data.count === "number" ? data.count : 0,
    unusedAmount: typeof data.unusedAmount === "string" ? data.unusedAmount : undefined,
    unusedCount: typeof data.unusedCount === "number" ? data.unusedCount : undefined,
    rows: Array.isArray(data.rows) ? data.rows : []
  };
}

export interface DriverCommissionRow {
  id: string;
  orderId?: string;
  amount: string;
  remainingAmount?: string;
  paidAmount?: string;
  paymentStatus?: string;
  pickupAddress?: string | null;
  dropoffAddress?: string | null;
  orderAmount?: string;
  createdAt: string;
  paidAt?: string | null;
  driverId?: string;
  driverName?: string;
  isPaid?: boolean;
}

export interface DriverCommissionsLedger {
  driver: { id: string; fullName: string; phone: string | null } | null;
  from: string | null;
  to: string | null;
  totalAmount: string;
  count: number;
  unpaidAmount?: string;
  unpaidCount?: number;
  rows: DriverCommissionRow[];
}

export async function fetchDriverCommissions(accessToken: string): Promise<DriverCommissionsLedger> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/commissions?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل سجل العمولات");
  }
  const data = (await res.json()) as Partial<DriverCommissionsLedger>;
  return {
    driver: data.driver ?? null,
    from: typeof data.from === "string" ? data.from : null,
    to: typeof data.to === "string" ? data.to : null,
    totalAmount: typeof data.totalAmount === "string" ? data.totalAmount : "0.00",
    count: typeof data.count === "number" ? data.count : 0,
    unpaidAmount: typeof data.unpaidAmount === "string" ? data.unpaidAmount : undefined,
    unpaidCount: typeof data.unpaidCount === "number" ? data.unpaidCount : undefined,
    rows: Array.isArray(data.rows) ? data.rows : []
  };
}

export async function driverNotifyAtCustomer(
  accessToken: string,
  orderId: string,
  lat: number,
  lng: number,
  placeName?: string | null
): Promise<DriverOrderRow> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/at-customer`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat,
        lng,
        ...(placeName ? { placeName } : {})
      })
    },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر إبلاغ المنسق بالوصول");
  }
  return res.json() as Promise<DriverOrderRow>;
}

export async function driverMarkCustomerBoarded(
  accessToken: string,
  orderId: string,
  point?: { lat: number; lng: number; accuracy?: number; speed?: number | null } | null
): Promise<DriverOrderRow> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/board`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        point
          ? { lat: point.lat, lng: point.lng, accuracy: point.accuracy, speed: point.speed ?? undefined }
          : {}
      )
    },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تأكيد ركوب الزبون");
  }
  return res.json() as Promise<DriverOrderRow>;
}

export async function driverCancelOrder(
  accessToken: string,
  orderId: string
): Promise<DriverOrderRow & { cancelFine?: number }> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/driver-cancel`,
    { method: "PATCH" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر إلغاء الطلب");
  }
  return res.json() as Promise<DriverOrderRow & { cancelFine?: number }>;
}

export type DriverOrderVehicleRequirement = "ANY" | "PUBLIC" | "PRIVATE" | "VIP";
export type DriverVehicleCondition = "NEW" | "OLD" | "ANY";

export interface DriverOrderRow {
  id: string;
  driverId?: string | null;
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  amount: string;
  status: string;
  broadcastTarget: string;
  vehicleRequirement?: DriverOrderVehicleRequirement;
  vehicleCondition?: DriverVehicleCondition;
  notes?: string | null;
  source?: string;
  distanceFare?: boolean;
  tripDistanceMeters?: number | null;
  createdAt: string;
  /** وُقت إبلاغ المنسق بالوصول إلى موقع الزبون. غيابه يعني أن الرقم ما زال مخفيًا. */
  driverAtCustomerNotifiedAt?: string | null;
  /** وقت النقر على «تم استلام الزبون» */
  startedAt?: string | null;
  coordinatorName?: string | null;
  driver: null | {
    id: string;
    user: { fullName: string; phone: string | null };
    vehicleBrand?: string | null;
    vehicleColor?: string | null;
    vehicleNumber?: string | null;
    vehicleKind?: "PUBLIC" | "PRIVATE" | "VIP" | null;
  };
  commission?: null | {
    calculatedCommission: string;
    paymentStatus: "UNPAID" | "PARTIAL" | "PAID";
    remainingAmount: string;
  };
}

export type DriverOrdersScope = "active" | "archive";

/** شريحة أرشيف السائق (تبويب) — ترقيم 10 لكل شريحة */
export type DriverArchiveSegment = "completed" | "cancelled" | "stuck";

export interface DriverOrdersPage {
  orders: DriverOrderRow[];
  nextCursor: string | null;
}

export interface DriverOrdersReportSummary {
  orderCount: number;
  totalAmount: string;
  totalCommission: string;
  dueCommissionAmount?: string;
  fineAmount?: string;
  compensationAmount?: string;
  from: string;
  to: string;
}

export interface DriverOrdersReportPage {
  orders: DriverOrderRow[];
  nextCursor: string | null;
  summary: DriverOrdersReportSummary;
}

export interface DriverProfile {
  id: string;
  isBusy: boolean;
  isOnline: boolean;
  /** false = سحب الزر للاستلام. true = نقر عادي */
  allowTapAccept?: boolean;
}

export async function fetchDriverProfile(accessToken: string): Promise<DriverProfile> {
  const res = await driverFetchWithRefresh("/drivers/me", { cache: "no-store" }, accessToken);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل بيانات السائق");
  }
  return res.json() as Promise<DriverProfile>;
}

export type DriverDistanceFareQuote = {
  minFare: number;
  per100mFare: number;
  includedMeters: number;
  stepMeters: number;
};

export async function fetchDriverDistanceFareQuote(
  accessToken: string
): Promise<DriverDistanceFareQuote> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/distance-fare-quote?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل تسعيرة المسافة");
  }
  return res.json() as Promise<DriverDistanceFareQuote>;
}

export interface DriverOrderRoomResponse {
  inProgress: DriverOrderRow | null;
  pending: DriverOrderRow[];
  cancelFine?: number;
}

export async function fetchDriverOrderRoom(accessToken: string): Promise<DriverOrderRoomResponse> {
  const res = await driverFetchWithRefresh(
    `/orders/driver/room?t=${Date.now()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل غرفة الطلبات");
  }
  return res.json() as Promise<DriverOrderRoomResponse>;
}

export async function driverReportCaptureAlert(
  accessToken: string,
  kind: "overlay" | "accessibility",
  packages: string[]
): Promise<void> {
  await driverFetchWithRefresh(
    "/drivers/capture-alert",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind, packages })
    },
    accessToken
  );
}

export async function driverAcceptOrder(accessToken: string, orderId: string): Promise<DriverOrderRow> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/accept`,
    { method: "PATCH" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر قبول الطلب");
  }
  return res.json() as Promise<DriverOrderRow>;
}

export async function driverCompleteOrder(
  accessToken: string,
  orderId: string,
  point?: { lat: number; lng: number; accuracy?: number; speed?: number | null } | null,
  pathMeters?: number,
  pathPoints?: Array<{ lat: number; lng: number; at: number }>
): Promise<DriverOrderRow> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/complete`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(point ? { lat: point.lat, lng: point.lng, accuracy: point.accuracy, speed: point.speed ?? undefined } : {}),
        ...(pathMeters != null && Number.isFinite(pathMeters) ? { pathMeters: Math.round(pathMeters) } : {}),
        ...(pathPoints && pathPoints.length >= 1
          ? {
              pathPoints: pathPoints.slice(0, 4_000).map((item) => ({
                lat: item.lat,
                lng: item.lng,
                at: item.at
              }))
            }
          : {})
      })
    },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر إكمال التوصيل");
  }
  return res.json() as Promise<DriverOrderRow>;
}

export type OrderRoutePoint = { lat: number; lng: number; recordedAt: string };

export type OrderRouteResponse = {
  orderId: string;
  pickupAddress: string;
  dropoffAddress: string;
  status: string;
  driverName: string | null;
  tripDistanceMeters: number | null;
  points: OrderRoutePoint[];
};

export async function driverGetOrderRoute(
  accessToken: string,
  orderId: string
): Promise<OrderRouteResponse> {
  const res = await driverFetchWithRefresh(
    `/orders/${encodeURIComponent(orderId)}/route`,
    { method: "GET" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل مسار الرحلة");
  }
  return res.json() as Promise<OrderRouteResponse>;
}

/** حمولة أحداث السوكيت للطلب (مطابقة للخادم) */
export interface DriverSocketOrderPayload {
  orderId: string;
  coordinatorId: string;
  coordinatorName?: string | null;
  driverId: string | null;
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  pickupLat: number | null;
  pickupLng: number | null;
  amount: number;
  status: string;
  broadcastTarget: string;
  vehicleRequirement: DriverOrderVehicleRequirement;
  vehicleCondition?: DriverVehicleCondition;
  notes: string | null;
  createdAt: string;
}

export function socketPayloadToDriverOrderRow(p: DriverSocketOrderPayload): DriverOrderRow {
  return {
    id: p.orderId,
    customerName: p.customerName,
    customerPhone: p.customerPhone,
    pickupAddress: p.pickupAddress,
    dropoffAddress: p.dropoffAddress,
    amount: String(p.amount),
    status: p.status,
    broadcastTarget: p.broadcastTarget,
    vehicleRequirement: p.vehicleRequirement ?? "ANY",
    vehicleCondition:
      p.vehicleCondition === "OLD" ? "OLD" : p.vehicleCondition === "ANY" ? "ANY" : "NEW",
    notes: p.notes ?? null,
    createdAt: p.createdAt,
    coordinatorName: p.coordinatorName?.trim() || "—",
    driver: p.driverId
      ? { id: p.driverId, user: { fullName: "", phone: null } }
      : null
  };
}

export async function driverListOrders(
  accessToken: string,
  scope: DriverOrdersScope,
  opts?: { cursor?: string | null; limit?: number; archiveSegment?: DriverArchiveSegment }
): Promise<DriverOrdersPage> {
  const params = new URLSearchParams({ scope, t: String(Date.now()) });
  if (opts?.cursor) params.set("cursor", opts.cursor);
  if (opts?.limit != null) params.set("limit", String(opts.limit));
  if (scope === "archive" && opts?.archiveSegment) {
    params.set("archiveSegment", opts.archiveSegment);
  }
  const res = await driverFetchWithRefresh(
    `/orders/driver/orders?${params.toString()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل الطلبات");
  }
  return res.json() as Promise<DriverOrdersPage>;
}

export async function driverOrdersReport(
  accessToken: string,
  opts?: {
    from?: string;
    to?: string;
    cursor?: string | null;
    limit?: number;
  }
): Promise<DriverOrdersReportPage> {
  const params = new URLSearchParams({ t: String(Date.now()) });
  if (opts?.from) params.set("from", opts.from);
  if (opts?.to) params.set("to", opts.to);
  if (opts?.cursor) params.set("cursor", opts.cursor);
  params.set("limit", String(opts?.limit ?? 20));

  const res = await driverFetchWithRefresh(
    `/orders/driver/reports?${params.toString()}`,
    { cache: "no-store" },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل التقرير");
  }
  const data = (await res.json()) as {
    orders?: DriverOrderRow[];
    nextCursor?: string | null;
    summary?: Partial<DriverOrdersReportSummary>;
  };
  return {
    orders: Array.isArray(data.orders) ? data.orders : [],
    nextCursor: data.nextCursor ?? null,
    summary: {
      orderCount: typeof data.summary?.orderCount === "number" ? data.summary.orderCount : 0,
      totalAmount: typeof data.summary?.totalAmount === "string" ? data.summary.totalAmount : "0.00",
      totalCommission: typeof data.summary?.totalCommission === "string" ? data.summary.totalCommission : "0.00",
      dueCommissionAmount:
        typeof data.summary?.dueCommissionAmount === "string" ? data.summary.dueCommissionAmount : "0.00",
      fineAmount: typeof data.summary?.fineAmount === "string" ? data.summary.fineAmount : "0.00",
      compensationAmount:
        typeof data.summary?.compensationAmount === "string" ? data.summary.compensationAmount : "0.00",
      from: typeof data.summary?.from === "string" ? data.summary.from : "",
      to: typeof data.summary?.to === "string" ? data.summary.to : ""
    }
  };
}

export function getSocketOrigin(): string {
  return getSocketOriginFromApiBase(API_BASE);
}

export async function fetchDriverNotifications(
  accessToken: string
): Promise<{ notifications: DriverAppNotification[]; unreadCount: number }> {
  const res = await driverFetchWithRefresh(`/notifications?t=${Date.now()}`, { cache: "no-store" }, accessToken);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تحميل الإشعارات");
  }
  const data = (await res.json()) as {
    notifications?: Array<{
      id?: string;
      type?: string;
      title?: string;
      body?: string;
      readAt?: string | null;
      createdAt?: string;
    }>;
    unreadCount?: number;
  };
  const notifications = (Array.isArray(data.notifications) ? data.notifications : [])
    .filter((row): row is { id: string; title: string; body: string; createdAt: string } =>
      typeof row.id === "string" && typeof row.title === "string" && typeof row.body === "string" && typeof row.createdAt === "string"
    )
    .map((row) => ({
      id: row.id,
      type: typeof row.type === "string" ? row.type : "GENERAL",
      title: row.title,
      body: row.body,
      readAt: typeof row.readAt === "string" ? row.readAt : null,
      createdAt: row.createdAt
    }));
  return {
    notifications,
    unreadCount: typeof data.unreadCount === "number" ? data.unreadCount : notifications.filter((n) => !n.readAt).length
  };
}

export async function markDriverNotificationsRead(accessToken: string): Promise<void> {
  await driverFetchWithRefresh(
    "/notifications/read",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...nativeAppHeaders("driver") },
      body: JSON.stringify({})
    },
    accessToken
  );
}

export async function registerExpoPushToken(accessToken: string, expoToken: string): Promise<void> {
  const res = await driverFetchWithRefresh(
    "/auth/push-token",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...nativeAppHeaders("driver") },
      body: JSON.stringify({ token: expoToken })
    },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "تعذر تسجيل إشعارات الجهاز");
  }
}

export async function clearExpoPushToken(accessToken: string): Promise<void> {
  await driverFetchWithRefresh("/auth/push-token", { method: "DELETE" }, accessToken);
}

export async function driverChangePassword(
  accessToken: string,
  payload: { currentPassword: string; newPassword: string }
): Promise<void> {
  const res = await driverFetchWithRefresh(
    "/auth/driver/change-password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...nativeAppHeaders("driver") },
      body: JSON.stringify(payload)
    },
    accessToken
  );
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? "فشل تغيير كلمة المرور");
  }
}
