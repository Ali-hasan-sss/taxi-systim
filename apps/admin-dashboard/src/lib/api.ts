const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";
const SESSION_KEY = "taxi_admin_session";

export type AdminCaptureAlert = {
  id: string;
  driverId: string;
  driverName: string;
  driverPhone: string | null;
  kind: string;
  detail: string;
  createdAt: string;
};

export interface AdminLoginResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    role: "ADMIN" | "COORDINATOR" | "DRIVER";
  };
}

export type VehicleKind = "PUBLIC" | "PRIVATE" | "VIP";
export type VehicleCondition = "NEW" | "OLD";
export type OrderVehicleCondition = "ANY" | "NEW" | "OLD";

export interface EmployeeDriverProfile {
  id?: string;
  vehicleBrand: string | null;
  vehicleKind: VehicleKind | null;
  vehicleCondition?: VehicleCondition | null;
  vehicleColor: string | null;
  vehicleNumber: string | null;
  /** null يعني استخدام الحد العام من إعدادات المنصة */
  commissionDebtLimit?: string | number | null;
  remainingDebt?: string | number | null;
  /** false = سحب للاستلام. true = السماح بالنقر */
  allowTapAccept?: boolean;
}

export interface Employee {
  id: string;
  email: string | null;
  fullName: string;
  phone?: string | null;
  role: "ADMIN" | "COORDINATOR" | "DRIVER";
  isActive: boolean;
  createdAt: string;
  /** هل سجّل الجهاز رمز Expo Push (من قائمة الموظفين — بدون طلب إضافي) */
  hasPushToken?: boolean;
  driver?: EmployeeDriverProfile | null;
}

export interface EmployeeCoordinatorProfile {
  id: string;
}

export interface EmployeeDriverDetail extends EmployeeDriverProfile {
  id: string;
  isOnline?: boolean;
  isBusy?: boolean;
}

export interface EmployeeProfileStats {
  completedOrders: number;
  pendingOrders: number;
  inProgressOrders: number;
  dueCommissionAmount: string;
  totalPaidCommissions: string;
}

export interface DriverSettlementInvoiceLine {
  id?: string;
  orderId?: string;
  reason?: string;
  completedAt?: string | null;
  createdAt?: string;
  amount: string;
}

export interface DriverSettlementInvoice {
  driverId: string;
  driverName: string;
  driverPhone: string | null;
  settledAt: string;
  periodFrom: string;
  periodTo: string;
  commissions: DriverSettlementInvoiceLine[];
  fines: DriverSettlementInvoiceLine[];
  compensations: DriverSettlementInvoiceLine[];
  totals: {
    commissionAmount: string;
    fineAmount: string;
    compensationAmount: string;
    netAmount: string;
  };
}

export interface DriverBalanceRow {
  driverId: string;
  userId: string;
  fullName: string;
  phone: string | null;
  isActive: boolean;
  remainingDebt: string;
}

export interface EmployeeProfile extends Omit<Employee, "driver"> {
  driver: EmployeeDriverDetail | null;
  coordinator: EmployeeCoordinatorProfile | null;
  stats: EmployeeProfileStats;
}

export interface DriverCoordinatorOption {
  id: string;
  fullName: string;
  phone: string | null;
}

export type CommissionType = "PERCENTAGE" | "FIXED";
export type CommissionPaymentMode = "POSTPAID" | "PREPAID";

export interface CommissionSetting {
  id: string;
  key: string;
  commissionType: CommissionType;
  commissionValue: string | number;
  commissionDebtLimit?: string | number;
  telegramMinFare?: string | number;
  telegramPer100mFare?: string | number;
  telegramBotEnabled?: boolean;
  orderDraftPulseEnabled?: boolean;
  driverCancelFine?: string | number;
  paymentMode?: CommissionPaymentMode;
  updatedAt?: string;
}

export interface PaymentModeSwitchPreview {
  needsZeroing: boolean;
  nonzeroDriverCount: number;
  driverCount: number;
  totalDebt: string;
  totalPrepaidCredit: string;
  unusedCompensationTotal: string;
  unpaidCommissionTotal: string;
  unpaidFinesTotal: string;
  message: string;
}

export class CommissionSettingsConflictError extends Error {
  code = "BALANCES_REQUIRE_ZEROING";
  preview: PaymentModeSwitchPreview | null;

  constructor(message: string, preview: PaymentModeSwitchPreview | null) {
    super(message);
    this.name = "CommissionSettingsConflictError";
    this.preview = preview;
  }
}

export interface PaymentModeSettlementItem {
  id: string;
  driverId: string;
  driverName: string;
  remainingDebt: string;
  unusedCompensation: string;
  unpaidCommission: string;
  unpaidFines: string;
}

export interface PaymentModeSettlement {
  id: string;
  fromMode: CommissionPaymentMode;
  toMode: CommissionPaymentMode;
  createdByUserId: string | null;
  notes: string | null;
  createdAt: string;
  items: PaymentModeSettlementItem[];
}

export type DebtsDuesKind = "debt" | "credit" | "zero";

export interface DebtsDuesDriverRow {
  driverId: string;
  userId: string;
  fullName: string;
  phone: string | null;
  isActive: boolean;
  remainingDebt: string;
  unusedCompensation: string;
  unpaidCommission: string;
  unpaidFines: string;
  unpaidDeductions: string;
  extraDebt: string;
  kind: DebtsDuesKind;
}

export interface DebtsDuesSummary {
  driverCount: number;
  debtDriverCount: number;
  creditDriverCount: number;
  zeroDriverCount: number;
  totalDebt: string;
  totalCredit: string;
}

export interface DebtsDuesResponse {
  paymentMode: CommissionPaymentMode;
  summary: DebtsDuesSummary;
  rows: DebtsDuesDriverRow[];
  archives: PaymentModeSettlement[];
}

export interface AppVersionSettings {
  id: string;
  driverMinVersion: string;
  driverAndroidUrl: string;
  driverIosUrl: string;
  coordinatorMinVersion: string;
  coordinatorAndroidUrl: string;
  coordinatorIosUrl: string;
  updatedAt?: string;
}

export interface AppReleaseRow {
  id: string;
  app: "driver" | "coordinator" | string;
  platform: "android" | "ios" | string;
  version: string;
  notes: string;
  filename: string;
  fileSize: number;
  url: string;
  createdByUserId?: string | null;
  createdAt: string;
}

export interface BrandingAsset {
  url: string | null;
  version: string | null;
}

export interface BrandingSettings {
  appName: string;
  logo: BrandingAsset;
  coordinatorBackground: BrandingAsset;
  driverBackground: BrandingAsset;
}

export type BrandingSlot = "logo" | "coordinator-background" | "driver-background";

export type FinanceOrderStatus =
  | "PENDING"
  | "ACCEPTED"
  | "ARRIVED"
  | "EN_ROUTE_TO_CUSTOMER"
  | "STARTED"
  | "STUCK"
  | "COMPLETED"
  | "CANCELLED";

export type FinancePaymentStatus = "UNPAID" | "PARTIAL" | "PAID";

export interface FinanceOrderRow {
  id: string;
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  amount: string;
  status: FinanceOrderStatus;
  createdAt: string;
  completedAt: string | null;
  driver: null | {
    id: string;
    fullName: string;
    phone: string | null;
  };
  coordinator: null | {
    id: string;
    fullName: string;
    phone: string | null;
  };
  commission: null | {
    id: string;
    calculatedCommission: string;
    paidAmount: string;
    remainingAmount: string;
    paymentStatus: FinancePaymentStatus;
    paidAt: string | null;
  };
}

export interface FinanceReportSummary {
  completedOrdersCount: number;
  completedOrdersAmount: string;
  totalCommissionAmount: string;
  dueCommissionAmount: string;
  compensationAmount: string;
  fineAmount: string;
  deductionAmount: string;
  adjustedDueCommissionAmount: string;
  from: string;
  to: string;
}

export interface FinanceReportResponse {
  rows: FinanceOrderRow[];
  nextCursor: string | null;
  summary: FinanceReportSummary;
}

export type PrepaidTopupMethod = "OFFICE" | "SHAM_CASH" | "DEBT";

export type PrepaidTopupRow = {
  id: string;
  amount: string;
  notes: string;
  paymentMethod: PrepaidTopupMethod | null;
  paymentMethodLabel: string;
  createdAt: string;
  createdByName: string | null;
  driverName: string;
  driverPhone: string | null;
};

export type PrepaidTopupMethodStat = {
  method: PrepaidTopupMethod | null;
  label: string;
  count: number;
  amount: string;
};

export type PrepaidTopupLedger = {
  from: string | null;
  to: string | null;
  count: number;
  totalAmount: string;
  stats?: {
    driverCount: number;
    averageAmount: string;
    methods: PrepaidTopupMethodStat[];
  };
  rows: PrepaidTopupRow[];
};

export interface FinanceExportFile {
  blob: Blob;
  filename: string;
}

export interface DriverFineRow {
  id: string;
  amount: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  driverId?: string;
  driverName?: string | null;
  driverPhone?: string | null;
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
  stats?: {
    driverCount: number;
    averageAmount: string;
    paidCount: number;
    paidAmount: string;
    unpaidCount: number;
    unpaidAmount: string;
  };
  rows: DriverFineRow[];
}

export interface DriverCompensationRow {
  id: string;
  amount: string;
  reason: string;
  notes: string | null;
  createdAt: string;
  createdByName: string | null;
  driverId?: string;
  driverName?: string | null;
  driverPhone?: string | null;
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
  stats?: {
    driverCount: number;
    averageAmount: string;
    paymentMode: "PREPAID" | "POSTPAID";
    unusedCount: number;
    unusedAmount: string;
    settledCount: number;
    settledAmount: string;
    prepaidCreditCount: number;
    prepaidCreditAmount: string;
    promoCount: number;
    promoAmount: string;
    manualCount: number;
    manualAmount: string;
  };
  rows: DriverCompensationRow[];
}

export interface CustomerRow {
  id: string;
  phone: string;
  phoneDisplay: string;
  name: string | null;
  ordersCount: number;
  lastOrderAt: string | null;
  lastContactedAt?: string | null;
  needsContact?: boolean;
  createdAt: string;
}

export interface CustomersListResponse {
  filter: "all" | "most_orders" | "inactive";
  contact?: "uncontacted" | "contacted" | null;
  page: number;
  limit: number;
  total: number;
  totalAll: number;
  inactiveCount: number;
  uncontactedInactiveCount?: number;
  contactedInactiveCount?: number;
  hasMore: boolean;
  customers: CustomerRow[];
}

export type PromotionChannel = "WEB_LINK" | "LOYALTY";
export type PromotionRewardType = "FIXED_DISCOUNT" | "FREE_ORDER";

export interface PromotionRow {
  id: string;
  title: string;
  description: string | null;
  channel: PromotionChannel;
  rewardType: PromotionRewardType;
  ordersThreshold: number;
  discountAmount: string | null;
  code: string | null;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
  redemptionsCount: number;
  webBookPath: string | null;
}

export interface CreatePromotionPayload {
  title: string;
  description?: string;
  channel: PromotionChannel;
  rewardType: PromotionRewardType;
  ordersThreshold: number;
  discountAmount?: number;
  code?: string;
  isActive?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

export interface AdminDashboardDayRevenue {
  date: string;
  commissions: string;
  fines: string;
  compensations: string;
  revenue: string;
}

export interface AdminDashboardStats {
  today: string;
  month?: string;
  weekStart?: string;
  paymentMode?: "POSTPAID" | "PREPAID";
  revenueToday: string;
  commissionToday: string;
  fineToday?: string;
  compensationToday?: string;
  revenueMonth?: string;
  commissionMonth?: string;
  fineMonth?: string;
  compensationMonth?: string;
  dueCommission: string;
  fineAmount?: string;
  compensationAmount?: string;
  completedOrdersToday: number;
  activeTrips: number;
  activeDriversOnline: number;
  totalDrivers: number;
  employeesTotal: number;
  employeesByRole: {
    admin: number;
    coordinator: number;
    driver: number;
  };
  revenueWeek?: AdminDashboardDayRevenue[];
}

export type AdminOrdersRoomSegment =
  | "pending"
  | "in_progress"
  | "stuck"
  | "needs_info"
  | "needs_invoice"
  | "web_inquiries";

export interface AdminOrdersRoomFilterCounts {
  all: number;
  needs_info: number;
  needs_invoice: number;
  stuck: number;
  pending: number;
  in_progress: number;
  web_inquiries: number;
}

export interface AdminOrderRoomRow {
  id: string;
  driverId?: string | null;
  customerName: string;
  customerPhone: string | null;
  pickupAddress: string;
  dropoffAddress: string;
  amount: string;
  status: string;
  broadcastTarget: string;
  vehicleRequirement?: string;
  vehicleCondition?: OrderVehicleCondition;
  source?: string;
  driversNotifiedAt?: string | null;
  notes?: string | null;
  createdAt: string;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  coordinatorName: string;
  driver: null | {
    id: string;
    user: { fullName: string; phone: string | null };
    vehicleBrand?: string | null;
    vehicleColor?: string | null;
    vehicleNumber?: string | null;
    vehicleKind?: string | null;
  };
}

export interface CustomerOrderHistoryRow extends AdminOrderRoomRow {
  acceptedAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  originalAmount?: string | null;
  discountAmount?: string | null;
}

export interface CustomerOrdersResponse {
  customer: {
    id: string;
    phone: string;
    phoneDisplay: string;
    name: string | null;
    ordersCount: number;
    lastOrderAt: string | null;
    createdAt: string;
  };
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
  orders: CustomerOrderHistoryRow[];
}

export type AdminOrderStatus =
  | "PENDING"
  | "ACCEPTED"
  | "ARRIVED"
  | "EN_ROUTE_TO_CUSTOMER"
  | "STARTED"
  | "STUCK"
  | "COMPLETED"
  | "CANCELLED";

export type AdminOrderStatusFilter = AdminOrderStatus | "ALL";

export interface AdminOrdersTableStats {
  all: number;
  byStatus: Record<AdminOrderStatus, number>;
}

export interface AdminOrderRoutePoint {
  lat: number;
  lng: number;
  recordedAt: string;
}

export interface AdminOrderRoute {
  orderId: string;
  pickupAddress: string;
  dropoffAddress: string;
  status: string;
  driverName: string | null;
  tripDistanceMeters: number | null;
  points: AdminOrderRoutePoint[];
}

export interface AdminOrdersTableResponse {
  orders: AdminOrderRoomRow[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export type DriverLiveStatus = "online" | "busy" | "offline";

export type OrderBroadcastTarget = "ALL" | "NEAREST_THREE";

export type OrderVehicleRequirement = "ANY" | "PUBLIC" | "PRIVATE" | "VIP";

export interface LiveDriverSummary {
  totalDrivers: number;
  activeDrivers: number;
  driversOnMap: number;
}

export interface AdminLiveDriver {
  driverId: string;
  lat: number | null;
  lng: number | null;
  /** وقت آخر موقع مقبول بالميلي ثانية. المواقع الأقدم لا تُرسم. */
  locationAt?: number | null;
  fullName: string;
  phone: string | null;
  isBusy: boolean;
  isOnline: boolean;
  status: DriverLiveStatus;
  vehicleBrand: string | null;
  vehicleKind: VehicleKind | null;
  vehicleCondition?: VehicleCondition | null;
  vehicleColor: string | null;
  vehicleNumber: string | null;
}

export interface AdminLiveDriversResponse {
  drivers: AdminLiveDriver[];
  total: number;
  nextOffset: number | null;
  summary: LiveDriverSummary;
}

interface StoredSession {
  accessToken: string;
  refreshToken: string;
  user: AdminLoginResponse["user"];
}

const authHeaders = (accessToken: string, init?: RequestInit) => {
  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (!(init?.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }
  return headers;
};

const getSession = (): StoredSession | null => {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
};

const setSession = (session: StoredSession) => {
  if (typeof window !== "undefined") {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
};

const clearSession = () => {
  if (typeof window !== "undefined") {
    localStorage.removeItem(SESSION_KEY);
  }
};

export function getSocketOrigin(): string {
  try {
    return new URL(API_BASE).origin;
  } catch {
    return API_BASE.replace(/\/api\/?$/, "");
  }
}

const parseErrorMessage = async (res: Response, fallback: string) => {
  const body = (await res.json().catch(() => ({ message: fallback }))) as { message?: string };
  return body.message ?? fallback;
};

const parseDownloadFilename = (res: Response, fallback: string) => {
  const disposition = res.headers.get("content-disposition") ?? "";
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      return utf8Match[1];
    }
  }
  const basicMatch = disposition.match(/filename="?([^"]+)"?/i);
  return basicMatch?.[1] ?? fallback;
};

const refreshAccessToken = async () => {
  const session = getSession();
  if (!session?.refreshToken) return null;

  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refreshToken: session.refreshToken })
  });

  if (!res.ok) return null;
  const body = (await res.json()) as { accessToken: string };
  const next = { ...session, accessToken: body.accessToken };
  setSession(next);
  return body.accessToken;
};

const authorizedFetch = async (path: string, init: RequestInit, providedAccessToken?: string) => {
  let token = getSession()?.accessToken ?? providedAccessToken;
  if (!token) {
    clearSession();
    throw new Error("SESSION_EXPIRED");
  }

  let res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(token, init), ...(init.headers ?? {}) }
  });

  if (res.status !== 401) return res;

  const refreshed = await refreshAccessToken();
  if (!refreshed) {
    clearSession();
    throw new Error("SESSION_EXPIRED");
  }

  token = refreshed;
  res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(token, init), ...(init.headers ?? {}) }
  });
  return res;
};

export type AppReleaseUploadProgress = {
  loaded: number;
  total: number;
  percent: number;
  phase: "uploading" | "retrying" | "done";
  attempt: number;
  maxAttempts: number;
};

const sleepMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isRetryableUploadError(err: Error): boolean {
  const msg = err.message.toLowerCase();
  if (err.name === "AbortError") return false;
  if (msg === "session_expired") return false;
  if (msg.includes("413") || msg.includes("too large") || msg.includes("كبير")) return false;
  if (msg.includes("400") || msg.includes("401") || msg.includes("403") || msg.includes("404")) return false;
  // أخطاء شبكة / مهلة / بوابة
  return (
    msg.includes("network") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("فشل الاتصال") ||
    msg.includes("انتهت مهلة") ||
    msg.includes("502") ||
    msg.includes("503") ||
    msg.includes("504") ||
    msg.includes("status 0")
  );
}

function xhrFormUpload<T>(opts: {
  url: string;
  token: string;
  body: FormData;
  timeoutMs: number;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", opts.url);
    xhr.timeout = opts.timeoutMs;
    xhr.responseType = "text";
    xhr.setRequestHeader("Authorization", `Bearer ${opts.token}`);

    const onAbort = () => {
      xhr.abort();
    };
    opts.signal?.addEventListener("abort", onAbort);

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable && ev.total <= 0) return;
      opts.onProgress?.(ev.loaded, ev.total || 0);
    };

    xhr.onload = () => {
      opts.signal?.removeEventListener("abort", onAbort);
      const status = xhr.status;
      const raw = typeof xhr.responseText === "string" ? xhr.responseText : "";
      let parsed: unknown = null;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        parsed = null;
      }
      if (status === 401) {
        reject(new Error("SESSION_EXPIRED"));
        return;
      }
      if (status < 200 || status >= 300) {
        const message =
          parsed && typeof parsed === "object" && parsed !== null && "message" in parsed
            ? String((parsed as { message?: unknown }).message ?? "")
            : "";
        reject(new Error(message || `فشل رفع ملف التطبيق (${status})`));
        return;
      }
      resolve((parsed ?? {}) as T);
    };

    xhr.onerror = () => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new Error("فشل الاتصال بالسيرفر أثناء الرفع (شبكة ضعيفة أو منقطعة)"));
    };
    xhr.ontimeout = () => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new Error("انتهت مهلة الرفع — تحقق من الاتصال وأعد المحاولة"));
    };
    xhr.onabort = () => {
      opts.signal?.removeEventListener("abort", onAbort);
      reject(new DOMException("Aborted", "AbortError"));
    };

    xhr.send(opts.body);
  });
}

export const api = {
  async adminLogin(email: string, password: string): Promise<AdminLoginResponse> {
    const res = await fetch(`${API_BASE}/auth/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, "Login failed"));
    return res.json() as Promise<AdminLoginResponse>;
  },

  async captureAlerts(accessToken: string): Promise<{ alerts: AdminCaptureAlert[] }> {
    const res = await authorizedFetch("/admin/capture-alerts", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل تنبيهات الالتقاط"));
    return res.json() as Promise<{ alerts: AdminCaptureAlert[] }>;
  },

  async markCaptureAlertSeen(accessToken: string, id: string): Promise<void> {
    const res = await authorizedFetch(`/admin/capture-alerts/${encodeURIComponent(id)}/seen`, { method: "PATCH" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحديث التنبيه"));
  },

  async me(accessToken: string) {
    const res = await authorizedFetch("/auth/admin/me", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "Unauthorized"));
    return res.json() as Promise<{ id: string; email: string; fullName: string; role: "ADMIN" }>;
  },

  async updateAdminProfile(accessToken: string, payload: { fullName: string }) {
    const res = await authorizedFetch(
      "/auth/profile",
      {
        method: "PATCH",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث اسم الحساب"));
    const user = (await res.json()) as { id: string; email: string | null; fullName: string; role: "ADMIN" };
    const session = getSession();
    if (session) {
      setSession({
        ...session,
        user: {
          ...session.user,
          fullName: user.fullName,
          email: user.email ?? session.user.email
        }
      });
    }
    return user;
  },

  async getDashboardStats(accessToken: string) {
    const res = await authorizedFetch("/admin/dashboard-stats", { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل الإحصائيات"));
    return res.json() as Promise<AdminDashboardStats>;
  },

  async listOrdersRoom(
    accessToken: string,
    segment?: AdminOrdersRoomSegment | null,
    opts?: { cursor?: string; limit?: number }
  ) {
    const params = new URLSearchParams({ t: String(Date.now()) });
    if (segment) params.set("segment", segment);
    if (opts?.cursor) params.set("cursor", opts.cursor);
    if (opts?.limit) params.set("limit", String(opts.limit));
    const res = await authorizedFetch(`/admin/orders-room?${params.toString()}`, { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل الطلبات"));
    const body = (await res.json()) as { orders?: AdminOrderRoomRow[]; nextCursor?: string | null };
    return {
      orders: Array.isArray(body.orders) ? body.orders : [],
      nextCursor: body.nextCursor ?? null
    };
  },

  async getOrdersRoomStats(accessToken: string) {
    const res = await authorizedFetch("/admin/orders-room/stats", { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل إحصائيات الطلبات"));
    const body = (await res.json()) as { filterCounts?: AdminOrdersRoomFilterCounts };
    return {
      all: 0,
      needs_info: 0,
      needs_invoice: 0,
      stuck: 0,
      pending: 0,
      in_progress: 0,
      web_inquiries: 0,
      ...(body.filterCounts ?? {})
    };
  },

  async listAdminOrders(
    accessToken: string,
    params?: {
      status?: AdminOrderStatusFilter;
      q?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const query = new URLSearchParams({ t: String(Date.now()) });
    if (params?.status && params.status !== "ALL") query.set("status", params.status);
    if (params?.q?.trim()) query.set("q", params.q.trim());
    if (params?.page) query.set("page", String(params.page));
    if (params?.limit) query.set("limit", String(params.limit));
    const res = await authorizedFetch(`/admin/orders?${query.toString()}`, { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل الطلبات"));
    return res.json() as Promise<AdminOrdersTableResponse>;
  },

  async getAdminOrdersStats(accessToken: string) {
    const res = await authorizedFetch("/admin/orders/stats", { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل إحصائيات الطلبات"));
    return res.json() as Promise<AdminOrdersTableStats>;
  },

  async updateAdminOrderAmount(accessToken: string, orderId: string, amount: number) {
    const res = await authorizedFetch(
      `/admin/orders/${encodeURIComponent(orderId)}/amount`,
      { method: "PATCH", body: JSON.stringify({ amount }) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تعديل الأجرة"));
    return res.json() as Promise<AdminOrderRoomRow>;
  },

  async getAdminOrderRoute(accessToken: string, orderId: string) {
    const res = await authorizedFetch(
      `/admin/orders/${encodeURIComponent(orderId)}/route`,
      { method: "GET", cache: "no-store" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل مسار الرحلة"));
    return res.json() as Promise<AdminOrderRoute>;
  },

  async deleteAdminOrder(accessToken: string, orderId: string) {
    const res = await authorizedFetch(
      `/admin/orders/${encodeURIComponent(orderId)}`,
      { method: "DELETE" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر حذف الطلب"));
    return res.json() as Promise<{ id: string }>;
  },

  async cancelAdminOrder(accessToken: string, orderId: string) {
    const res = await authorizedFetch(`/orders/${encodeURIComponent(orderId)}/cancel`, { method: "PATCH" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر إلغاء الطلب"));
    return res.json() as Promise<AdminOrderRoomRow>;
  },

  async resumeStuckAdminOrder(accessToken: string, orderId: string) {
    const res = await authorizedFetch(
      `/orders/${encodeURIComponent(orderId)}/resume-stuck`,
      { method: "PATCH" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر إعادة الطلب للسائق"));
    return res.json() as Promise<AdminOrderRoomRow>;
  },

  async updateAdminOrderDetails(
    accessToken: string,
    orderId: string,
    payload: {
      customerName?: string;
      customerPhone?: string;
      pickupAddress?: string;
      dropoffAddress?: string;
      notes?: string;
    }
  ) {
    const res = await authorizedFetch(
      `/admin/orders/${encodeURIComponent(orderId)}/details`,
      { method: "PATCH", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تعديل تفاصيل الطلب"));
    return res.json() as Promise<AdminOrderRoomRow>;
  },

  async listEmployees(accessToken: string, params?: { role?: Employee["role"]; q?: string }) {
    const query = new URLSearchParams();
    if (params?.role) query.set("role", params.role);
    if (params?.q?.trim()) query.set("q", params.q.trim());
    const qs = query.toString();
    const res = await authorizedFetch(`/users${qs ? `?${qs}` : ""}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب الموظفين"));
    return res.json() as Promise<Employee[]>;
  },

  async listCustomers(
    accessToken: string,
    params?: {
      filter?: "all" | "most_orders" | "inactive";
      contact?: "uncontacted" | "contacted";
      q?: string;
      page?: number;
      limit?: number;
    }
  ) {
    const query = new URLSearchParams();
    if (params?.filter) query.set("filter", params.filter);
    if (params?.filter === "inactive" && params.contact) query.set("contact", params.contact);
    if (params?.q?.trim()) query.set("q", params.q.trim());
    if (params?.page) query.set("page", String(params.page));
    if (params?.limit) query.set("limit", String(params.limit));
    const qs = query.toString();
    const res = await authorizedFetch(`/customers${qs ? `?${qs}` : ""}`, { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب الزبائن"));
    return res.json() as Promise<CustomersListResponse>;
  },

  async listCustomerOrders(
    accessToken: string,
    customerId: string,
    params?: { page?: number; limit?: number; q?: string }
  ) {
    const query = new URLSearchParams();
    if (params?.page) query.set("page", String(params.page));
    if (params?.limit) query.set("limit", String(params.limit));
    if (params?.q?.trim()) query.set("q", params.q.trim());
    const qs = query.toString();
    const res = await authorizedFetch(
      `/customers/${encodeURIComponent(customerId)}/orders${qs ? `?${qs}` : ""}`,
      { method: "GET", cache: "no-store" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب سجل طلبات الزبون"));
    return res.json() as Promise<CustomerOrdersResponse>;
  },

  async markCustomerContacted(accessToken: string, customerId: string) {
    const res = await authorizedFetch(
      `/customers/${encodeURIComponent(customerId)}/contacted`,
      { method: "PATCH" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تسجيل التواصل مع الزبون"));
    return res.json() as Promise<{ id: string; lastContactedAt: string | null; needsContact: boolean }>;
  },

  async listPromotions(accessToken: string) {
    const res = await authorizedFetch("/promotions", { method: "GET", cache: "no-store" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب العروض"));
    return res.json() as Promise<{ promotions: PromotionRow[] }>;
  },

  async createPromotion(accessToken: string, payload: CreatePromotionPayload) {
    const res = await authorizedFetch(
      "/promotions",
      { method: "POST", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إنشاء العرض"));
    return res.json() as Promise<PromotionRow>;
  },

  async updatePromotion(accessToken: string, id: string, payload: Partial<CreatePromotionPayload>) {
    const res = await authorizedFetch(
      `/promotions/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث العرض"));
    return res.json() as Promise<PromotionRow>;
  },

  async deletePromotion(accessToken: string, id: string) {
    const res = await authorizedFetch(`/promotions/${encodeURIComponent(id)}`, { method: "DELETE" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل حذف العرض"));
    return res.json() as Promise<{ ok: boolean }>;
  },

  async downloadEmployeesExport(accessToken: string): Promise<FinanceExportFile> {
    const res = await authorizedFetch("/users/export.xlsx", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تصدير الموظفين"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "employees-export.xlsx")
    };
  },

  async getEmployeeProfile(accessToken: string, userId: string) {
    const res = await authorizedFetch(`/users/${encodeURIComponent(userId)}/profile`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل تفاصيل الموظف"));
    return res.json() as Promise<EmployeeProfile>;
  },

  async listDriverCoordinators(accessToken: string, userId: string) {
    const res = await authorizedFetch(`/users/${encodeURIComponent(userId)}/coordinators`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل قائمة المنسقين"));
    return res.json() as Promise<DriverCoordinatorOption[]>;
  },

  async createEmployee(
    accessToken: string,
    payload: {
      email?: string;
      password: string;
      fullName: string;
      phone?: string;
      role: Employee["role"];
      driverProfile?: {
        vehicleBrand?: string | null;
        vehicleKind?: VehicleKind | null;
        vehicleCondition?: VehicleCondition | null;
        vehicleColor?: string | null;
        plateNumber?: string | null;
        allowTapAccept?: boolean;
      };
    }
  ) {
    const res = await authorizedFetch(
      "/users",
      {
      method: "POST",
      body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إضافة الموظف"));
    return res.json() as Promise<Employee>;
  },

  async bulkCreateDrivers(
    accessToken: string,
    drivers: {
      fullName: string;
      phone: string;
      password: string;
      vehicleBrand?: string | null;
      vehicleKind?: VehicleKind | null;
      vehicleColor?: string | null;
      plateNumber?: string | null;
    }[]
  ) {
    const res = await authorizedFetch(
      "/users/bulk-drivers",
      {
        method: "POST",
        body: JSON.stringify({ drivers })
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل استيراد السائقين"));
    return res.json() as Promise<{
      createdCount: number;
      failed: { row: number; fullName: string; reason: string }[];
      created: { id: string; fullName: string; phone: string | null }[];
    }>;
  },

  async updateEmployee(
    accessToken: string,
    userId: string,
    payload: {
      email?: string;
      password?: string;
      fullName?: string;
      phone?: string;
      role?: Employee["role"];
      driverProfile?: {
        vehicleBrand?: string | null;
        vehicleKind?: VehicleKind | null;
        vehicleCondition?: VehicleCondition | null;
        vehicleColor?: string | null;
        plateNumber?: string | null;
        commissionDebtLimit?: number | null;
        allowTapAccept?: boolean;
      };
    }
  ) {
    const res = await authorizedFetch(
      `/users/${userId}`,
      {
      method: "PATCH",
      body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تعديل بيانات الموظف"));
    return res.json() as Promise<Employee>;
  },

  async toggleEmployeeStatus(accessToken: string, userId: string, isActive: boolean) {
    const res = await authorizedFetch(
      `/users/${userId}/status`,
      {
      method: "PATCH",
      body: JSON.stringify({ isActive })
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تغيير حالة الموظف"));
    return res.json() as Promise<Employee>;
  },

  async deleteEmployee(accessToken: string, userId: string) {
    const res = await authorizedFetch(`/users/${userId}`, { method: "DELETE" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل حذف الموظف"));
    return res.json() as Promise<{ message: string }>;
  },

  async getCommissionSettings(accessToken: string) {
    const res = await authorizedFetch("/settings/commission", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب إعدادات العمولة"));
    return res.json() as Promise<CommissionSetting | null>;
  },

  async updateCommissionSettings(
    accessToken: string,
    payload: {
      commissionType: CommissionType;
      commissionValue: number;
      commissionDebtLimit: number;
      telegramMinFare?: number;
      telegramPer100mFare?: number;
      paymentMode?: CommissionPaymentMode;
      confirmZeroBalances?: boolean;
    }
  ) {
    const res = await authorizedFetch(
      "/settings/commission",
      {
        method: "PATCH",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        preview?: PaymentModeSwitchPreview;
      };
      throw new CommissionSettingsConflictError(
        body.message ?? "سيتم تصفير جميع أرصدة السائقين مع تخزين جميع المستحقات والديون",
        body.preview ?? null
      );
    }
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث إعدادات العمولة"));
    return res.json() as Promise<CommissionSetting>;
  },

  async updateTelegramSettings(
    accessToken: string,
    payload: { telegramMinFare: number; telegramPer100mFare: number; telegramBotEnabled: boolean }
  ) {
    const res = await authorizedFetch(
      "/settings/telegram",
      { method: "PATCH", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث إعدادات البوت"));
    return res.json() as Promise<CommissionSetting>;
  },

  async updateDriverCancelFine(accessToken: string, amount: number) {
    const res = await authorizedFetch(
      "/settings/driver-cancel-fine",
      { method: "PATCH", body: JSON.stringify({ amount }) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث غرامة الإلغاء"));
    return res.json() as Promise<CommissionSetting>;
  },

  async updateOrderDraftPulse(accessToken: string, enabled: boolean) {
    const res = await authorizedFetch(
      "/settings/order-draft-pulse",
      { method: "PATCH", body: JSON.stringify({ enabled }) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث وميض تجهيز الطلب"));
    return res.json() as Promise<CommissionSetting>;
  },

  async getAppVersionSettings(accessToken: string) {
    const res = await authorizedFetch("/settings/app-versions", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب إعدادات نسخ التطبيقات"));
    return res.json() as Promise<AppVersionSettings>;
  },

  async updateAppVersionSettings(
    accessToken: string,
    payload: {
      driverMinVersion: string;
      driverAndroidUrl: string;
      driverIosUrl: string;
      coordinatorMinVersion: string;
      coordinatorAndroidUrl: string;
      coordinatorIosUrl: string;
    }
  ) {
    const res = await authorizedFetch(
      "/settings/app-versions",
      {
        method: "PATCH",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحديث إعدادات نسخ التطبيقات"));
    return res.json() as Promise<AppVersionSettings>;
  },

  async uploadAppRelease(
    accessToken: string,
    opts: {
      app: "driver" | "coordinator";
      platform: "android" | "ios";
      version: string;
      notes?: string;
      file: File;
      onProgress?: (progress: AppReleaseUploadProgress) => void;
      signal?: AbortSignal;
    }
  ) {
    const body = new FormData();
    body.append("app", opts.app);
    body.append("platform", opts.platform);
    body.append("version", opts.version);
    body.append("notes", opts.notes ?? "");
    body.append("file", opts.file);

    const maxAttempts = 4;
    let token = getSession()?.accessToken ?? accessToken;
    if (!token) {
      clearSession();
      throw new Error("SESSION_EXPIRED");
    }

    let lastError: Error | null = null;
    let didRefreshSession = false;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (opts.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      opts.onProgress?.({
        loaded: 0,
        total: opts.file.size,
        percent: 0,
        phase: attempt > 1 ? "retrying" : "uploading",
        attempt,
        maxAttempts
      });
      try {
        const result = await xhrFormUpload<{
          settings: AppVersionSettings;
          release: AppReleaseRow;
          url: string;
          filename: string;
          ext: string;
        }>({
          url: `${API_BASE}/settings/app-versions/upload`,
          token,
          body,
          timeoutMs: 15 * 60 * 1000,
          signal: opts.signal,
          onProgress: (loaded, total) => {
            const safeTotal = total > 0 ? total : opts.file.size;
            const percent = safeTotal > 0 ? Math.min(99, Math.round((loaded / safeTotal) * 100)) : 0;
            opts.onProgress?.({
              loaded,
              total: safeTotal,
              percent,
              phase: "uploading",
              attempt,
              maxAttempts
            });
          }
        });
        opts.onProgress?.({
          loaded: opts.file.size,
          total: opts.file.size,
          percent: 100,
          phase: "done",
          attempt,
          maxAttempts
        });
        return result;
      } catch (err) {
        if (err instanceof Error && err.message === "SESSION_EXPIRED") {
          if (didRefreshSession) {
            clearSession();
            throw new Error("SESSION_EXPIRED");
          }
          const refreshed = await refreshAccessToken();
          if (!refreshed) {
            clearSession();
            throw new Error("SESSION_EXPIRED");
          }
          didRefreshSession = true;
          token = refreshed;
          attempt -= 1;
          continue;
        }
        lastError = err instanceof Error ? err : new Error("فشل رفع ملف التطبيق");
        if (lastError.name === "AbortError") throw lastError;
        const retryable = isRetryableUploadError(lastError);
        if (!retryable || attempt >= maxAttempts) break;
        opts.onProgress?.({
          loaded: 0,
          total: opts.file.size,
          percent: 0,
          phase: "retrying",
          attempt,
          maxAttempts
        });
        await sleepMs(Math.min(8000, 1200 * attempt));
      }
    }
    throw lastError ?? new Error("فشل رفع ملف التطبيق");
  },

  async listAppReleases(
    accessToken: string,
    opts?: { app?: "driver" | "coordinator"; platform?: "android" | "ios" }
  ) {
    const params = new URLSearchParams();
    if (opts?.app) params.set("app", opts.app);
    if (opts?.platform) params.set("platform", opts.platform);
    const qs = params.toString();
    const res = await authorizedFetch(
      `/settings/app-versions/releases${qs ? `?${qs}` : ""}`,
      { method: "GET" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب قائمة النسخ"));
    return res.json() as Promise<{ releases: AppReleaseRow[] }>;
  },

  async deleteAppRelease(accessToken: string, id: string) {
    const res = await authorizedFetch(
      `/settings/app-versions/releases/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل حذف النسخة"));
    return res.json() as Promise<{ ok: true; id: string }>;
  },

  async getBrandingSettings(accessToken: string) {
    const res = await authorizedFetch("/settings/branding", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل جلب هوية المنصة"));
    return res.json() as Promise<BrandingSettings>;
  },

  async updateBrandingAppName(accessToken: string, appName: string) {
    const res = await authorizedFetch(
      "/settings/branding",
      { method: "PATCH", body: JSON.stringify({ appName }) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل حفظ اسم التطبيق"));
    return res.json() as Promise<BrandingSettings>;
  },

  async uploadBrandingImage(accessToken: string, slot: BrandingSlot, file: File) {
    const body = new FormData();
    body.append("image", file);
    const res = await authorizedFetch(`/settings/branding/${slot}`, { method: "POST", body }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل رفع الصورة"));
    return res.json() as Promise<BrandingSettings>;
  },

  async changePassword(
    accessToken: string,
    payload: { currentPassword: string; newPassword: string }
  ) {
    const res = await authorizedFetch(
      "/auth/change-password",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تغيير كلمة المرور"));
  },

  async financeReport(
    accessToken: string,
    opts?: {
      from?: string;
      to?: string;
      driverId?: string | null;
      coordinatorId?: string | null;
      cursor?: string | null;
      limit?: number;
    }
  ) {
    const params = new URLSearchParams();
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.coordinatorId) params.set("coordinatorId", opts.coordinatorId);
    if (opts?.cursor) params.set("cursor", opts.cursor);
    params.set("limit", String(opts?.limit ?? 25));

    const res = await authorizedFetch(`/accounting/report?${params.toString()}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحميل التقرير المالي"));
    return res.json() as Promise<FinanceReportResponse>;
  },

  async recordDriverCompensation(
    accessToken: string,
    payload: { driverId: string; amount: number; notes?: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/compensations",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسجيل التعويض"));
    return res.json() as Promise<{ message: string; driverId: string; amount: number }>;
  },

  async recordDriverFine(
    accessToken: string,
    payload: { driverId: string; amount: number; notes?: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/fines",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسجيل الغرامة"));
    return res.json() as Promise<{ message: string; driverId: string; amount: number }>;
  },

  async recordDriverDeduction(
    accessToken: string,
    payload: { driverId: string; amount: number; reason: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/deductions",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسجيل الخصم"));
    return res.json() as Promise<{ message: string; driverId: string; amount: number; reason: string }>;
  },

  async listDriverDeductions(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ) {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(`/accounting/deductions${qs ? `?${qs}` : ""}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحميل سجل الخصومات"));
    return res.json() as Promise<DriverFinesLedger>;
  },

  async downloadDriverDeductionsExport(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ): Promise<FinanceExportFile> {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(
      `/accounting/deductions/export.xlsx${qs ? `?${qs}` : ""}`,
      { method: "GET" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تصدير سجل الخصومات"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "driver-deductions.xlsx")
    };
  },

  async listDriverFines(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ) {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(`/accounting/fines${qs ? `?${qs}` : ""}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحميل سجل الغرامات"));
    return res.json() as Promise<DriverFinesLedger>;
  },

  async downloadDriverFinesExport(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ): Promise<FinanceExportFile> {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(
      `/accounting/fines/export.xlsx${qs ? `?${qs}` : ""}`,
      { method: "GET" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تصدير سجل الغرامات"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "driver-fines.xlsx")
    };
  },

  async listDriverCompensations(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ) {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(`/accounting/compensations${qs ? `?${qs}` : ""}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحميل سجل التعويضات"));
    return res.json() as Promise<DriverCompensationsLedger>;
  },

  async downloadDriverCompensationsExport(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string }
  ): Promise<FinanceExportFile> {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    const qs = params.toString();
    const res = await authorizedFetch(
      `/accounting/compensations/export.xlsx${qs ? `?${qs}` : ""}`,
      { method: "GET" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تصدير سجل التعويضات"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "driver-compensations.xlsx")
    };
  },

  async settleDriverFine(accessToken: string, payload: { fineId: string; notes?: string }) {
    const res = await authorizedFetch(
      "/accounting/fines/settle",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسديد الغرامة"));
    return res.json() as Promise<{ message: string; fineId: string; driverId: string; amount: number }>;
  },

  async downloadFinanceExport(
    accessToken: string,
    opts?: {
      from?: string;
      to?: string;
      driverId?: string | null;
      coordinatorId?: string | null;
    }
  ): Promise<FinanceExportFile> {
    const params = new URLSearchParams();
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.coordinatorId) params.set("coordinatorId", opts.coordinatorId);

    const query = params.toString();
    const path = query ? `/accounting/report/export.xlsx?${query}` : "/accounting/report/export.xlsx";
    const res = await authorizedFetch(path, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تصدير التقرير"));

    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "finance-report.xlsx")
    };
  },

  async liveDrivers(
    accessToken: string,
    opts?: {
      q?: string;
      limit?: number;
      offset?: number;
      includeInactive?: boolean;
    }
  ) {
    const params = new URLSearchParams({ t: String(Date.now()) });
    if (opts?.q?.trim()) params.set("q", opts.q.trim());
    if (typeof opts?.limit === "number") params.set("limit", String(opts.limit));
    if (typeof opts?.offset === "number") params.set("offset", String(opts.offset));
    if (opts?.includeInactive) params.set("includeInactive", "true");

    const res = await authorizedFetch(
      `/drivers/live?${params.toString()}`,
      { method: "GET", cache: "no-store", headers: { Pragma: "no-cache" } },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تحميل مواقع السائقين"));
    const data = (await res.json()) as Partial<AdminLiveDriversResponse>;
    return {
      drivers: Array.isArray(data.drivers) ? data.drivers : [],
      total: typeof data.total === "number" ? data.total : 0,
      nextOffset: typeof data.nextOffset === "number" ? data.nextOffset : null,
      summary: {
        totalDrivers: typeof data.summary?.totalDrivers === "number" ? data.summary.totalDrivers : 0,
        activeDrivers: typeof data.summary?.activeDrivers === "number" ? data.summary.activeDrivers : 0,
        driversOnMap: typeof data.summary?.driversOnMap === "number" ? data.summary.driversOnMap : 0
      }
    } satisfies AdminLiveDriversResponse;
  },

  async createOrder(
    accessToken: string,
    payload: {
      customerName?: string;
      customerPhone?: string;
      pickupAddress: string;
      dropoffAddress: string;
      amount?: number;
      distanceFare?: boolean;
      notes?: string;
      broadcastTarget?: OrderBroadcastTarget;
      vehicleRequirement?: OrderVehicleRequirement;
      vehicleCondition?: OrderVehicleCondition;
      assignToDriverId?: string;
    }
  ) {
    const res = await authorizedFetch(
      "/orders",
      {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          broadcastTarget: payload.broadcastTarget ?? "ALL",
          vehicleRequirement: payload.vehicleRequirement ?? "ANY",
          vehicleCondition: payload.vehicleCondition ?? "ANY"
        })
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إنشاء الطلب"));
    return res.json() as Promise<{ id: string }>;
  },

  async assignOrder(accessToken: string, orderId: string, driverId: string) {
    const res = await authorizedFetch(
      `/orders/${encodeURIComponent(orderId)}/assign`,
      {
        method: "PATCH",
        body: JSON.stringify({ driverId })
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إسناد الطلب"));
    return res.json() as Promise<{ id: string }>;
  },

  async settleOrderCommission(accessToken: string, payload: { orderId: string; notes?: string }) {
    const res = await authorizedFetch(
      "/accounting/payments/settle-order",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسديد عمولة الطلب"));
    return res.json() as Promise<{ message: string; paidCount: number; totalPaid: number }>;
  },

  async settleFilteredCommissions(
    accessToken: string,
    payload: { from?: string; to?: string; driverId?: string | null; coordinatorId?: string | null; notes?: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/payments/settle-filtered",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل التسديد الجماعي"));
    return res.json() as Promise<{
      message: string;
      paidCount: number;
      totalPaid: number;
      finesPaidCount?: number;
      finesTotalPaid?: number;
    }>;
  },

  async listDriverBalances(accessToken: string) {
    const res = await authorizedFetch("/accounting/driver-balances", {}, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل أرصدة السائقين"));
    const body = (await res.json()) as { rows?: DriverBalanceRow[] };
    return Array.isArray(body.rows) ? body.rows : [];
  },

  async settleDriverBalance(accessToken: string, payload: { driverId: string; notes?: string }) {
    const res = await authorizedFetch(
      "/accounting/payments/settle-driver",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسديد المبلغ المترتب"));
    return res.json() as Promise<{
      message: string;
      driverId: string;
      paidCount: number;
      totalPaid: number;
      finesPaidCount: number;
      finesTotalPaid: number;
      remainingDebt: string;
      invoice: DriverSettlementInvoice;
    }>;
  },

  async listPrepaidTopups(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string; paymentMethod?: PrepaidTopupMethod }
  ) {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    if (opts?.paymentMethod) params.set("paymentMethod", opts.paymentMethod);
    const qs = params.toString();
    const res = await authorizedFetch(`/accounting/prepaid-topups${qs ? `?${qs}` : ""}`, { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل سجل الشحن"));
    return res.json() as Promise<PrepaidTopupLedger>;
  },

  async downloadPrepaidTopupsExport(
    accessToken: string,
    opts?: { driverId?: string; from?: string; to?: string; paymentMethod?: PrepaidTopupMethod }
  ): Promise<FinanceExportFile> {
    const params = new URLSearchParams();
    if (opts?.driverId) params.set("driverId", opts.driverId);
    if (opts?.from) params.set("from", opts.from);
    if (opts?.to) params.set("to", opts.to);
    if (opts?.paymentMethod) params.set("paymentMethod", opts.paymentMethod);
    const qs = params.toString();
    const res = await authorizedFetch(
      `/accounting/prepaid-topups/export.xlsx${qs ? `?${qs}` : ""}`,
      { method: "GET" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تصدير سجل الشحن"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "prepaid-topups.xlsx")
    };
  },

  async prepaidTopup(
    accessToken: string,
    payload: { driverId: string; amount: number; paymentMethod: PrepaidTopupMethod; notes?: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/prepaid-topup",
      {
        method: "POST",
        body: JSON.stringify(payload)
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل شحن رصيد السائق"));
    return res.json() as Promise<{
      message: string;
      driverId: string;
      amount: string;
      debtPaid?: string;
      remainingDebt: string;
      prepaidCredit: string;
    }>;
  },

  async listDebtsDues(accessToken: string) {
    const res = await authorizedFetch("/accounting/debts-dues", {}, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل الديون والمستحقات"));
    const body = (await res.json()) as Partial<DebtsDuesResponse> & { rows?: unknown };
    const summary = body.summary;
    return {
      paymentMode: body.paymentMode === "PREPAID" ? "PREPAID" : "POSTPAID",
      summary: {
        driverCount: typeof summary?.driverCount === "number" ? summary.driverCount : 0,
        debtDriverCount: typeof summary?.debtDriverCount === "number" ? summary.debtDriverCount : 0,
        creditDriverCount: typeof summary?.creditDriverCount === "number" ? summary.creditDriverCount : 0,
        zeroDriverCount: typeof summary?.zeroDriverCount === "number" ? summary.zeroDriverCount : 0,
        totalDebt: typeof summary?.totalDebt === "string" ? summary.totalDebt : "0.00",
        totalCredit: typeof summary?.totalCredit === "string" ? summary.totalCredit : "0.00"
      },
      rows: Array.isArray(body.rows) ? (body.rows as DebtsDuesDriverRow[]) : [],
      archives: Array.isArray(body.archives) ? body.archives : []
    } satisfies DebtsDuesResponse;
  },

  async downloadDebtsDuesExport(accessToken: string): Promise<FinanceExportFile> {
    const res = await authorizedFetch("/accounting/debts-dues/export.xlsx", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تصدير تقرير الديون والمستحقات"));
    return {
      blob: await res.blob(),
      filename: parseDownloadFilename(res, "debts-dues.xlsx")
    };
  },

  async recordDriverExtraDebt(
    accessToken: string,
    payload: { driverId: string; amount: number; reason?: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/debts-dues/debt",
      { method: "POST", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إضافة الدين"));
    return res.json() as Promise<{
      message: string;
      driverId: string;
      amount: number;
      reason: string;
      paidFromCredit: number;
      previousExtraDebt: number;
      remainingExtraDebt: number;
      remainingDebt: number;
    }>;
  },

  async recordDriverDueCredit(
    accessToken: string,
    payload: { driverId: string; amount: number; reason: string }
  ) {
    const res = await authorizedFetch(
      "/accounting/debts-dues/credit",
      { method: "POST", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل إضافة المبلغ للسائق"));
    return res.json() as Promise<{ message: string; driverId: string; amount: number; reason: string }>;
  },

  async settleDriverDebt(accessToken: string, payload: { driverId: string; notes?: string }) {
    const res = await authorizedFetch(
      "/accounting/debts-dues/settle",
      { method: "POST", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تسديد الدين"));
    return res.json() as Promise<{
      message: string;
      driverId: string;
      remainingDebt: string;
      invoice?: DriverSettlementInvoice;
    }>;
  },

  async payoutDriverCredit(accessToken: string, payload: { driverId: string; notes?: string }) {
    const res = await authorizedFetch(
      "/accounting/debts-dues/payout",
      { method: "POST", body: JSON.stringify(payload) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "فشل تقبيض المبلغ"));
    return res.json() as Promise<{ message: string; driverId: string; amount: number; remainingDebt: string }>;
  },

  clearSession() {
    clearSession();
  },

  async listChatRooms(accessToken: string, scope: "active" | "archived" = "active", q?: string) {
    const params = new URLSearchParams();
    if (scope === "archived") params.set("scope", "archived");
    if (q?.trim()) params.set("q", q.trim());
    const qs = params.toString();
    const res = await authorizedFetch(`/chat/rooms${qs ? `?${qs}` : ""}`, {}, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل المحادثات"));
    const body = (await res.json()) as { rooms: ChatRoomRow[] };
    return body.rooms;
  },

  async listChatMessages(accessToken: string, roomId: string, cursor?: string) {
    const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    const res = await authorizedFetch(`/chat/rooms/${roomId}/messages${qs}`, {}, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل الرسائل"));
    return res.json() as Promise<{ messages: ChatMessageRow[]; nextCursor: string | null }>;
  },

  async sendChatMessage(accessToken: string, roomId: string, body: string) {
    const res = await authorizedFetch(
      `/chat/rooms/${roomId}/messages`,
      { method: "POST", body: JSON.stringify({ body }) },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر إرسال الرسالة"));
    return res.json() as Promise<ChatMessageRow>;
  },

  async uploadChatImage(accessToken: string, roomId: string, file: File, caption?: string) {
    const form = new FormData();
    form.append("image", file);
    if (caption?.trim()) form.append("caption", caption.trim());
    const res = await authorizedFetch(`/chat/rooms/${roomId}/images`, { method: "POST", body: form }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر رفع الصورة"));
    return res.json() as Promise<ChatMessageRow>;
  },

  async uploadChatVoice(accessToken: string, roomId: string, file: File, durationMs: number) {
    const form = new FormData();
    form.append("voice", file);
    form.append("durationMs", String(Math.round(durationMs)));
    const res = await authorizedFetch(`/chat/rooms/${roomId}/voice`, { method: "POST", body: form }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر إرسال الرسالة الصوتية"));
    return res.json() as Promise<ChatMessageRow>;
  },

  async markChatRoomRead(accessToken: string, roomId: string) {
    const res = await authorizedFetch(`/chat/rooms/${roomId}/read`, { method: "POST" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحديث حالة القراءة"));
  },

  async fetchChatImageObjectUrl(accessToken: string, imageUrl: string): Promise<string | null> {
    const rawName = imageUrl.split("?")[0].split("/").pop();
    if (!rawName) return null;
    const filename = decodeURIComponent(rawName);
    const res = await authorizedFetch(`/chat/images/${encodeURIComponent(filename)}`, {}, accessToken);
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async fetchChatVoiceObjectUrl(accessToken: string, voiceUrl: string): Promise<string | null> {
    const rawName = voiceUrl.split("?")[0].split("/").pop();
    if (!rawName) return null;
    const filename = decodeURIComponent(rawName);
    const res = await authorizedFetch(`/chat/voice/${encodeURIComponent(filename)}`, {}, accessToken);
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  async listWebInquiries(accessToken: string) {
    const res = await authorizedFetch("/public/web-inquiries", { method: "GET" }, accessToken);
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر تحميل طلبات الويب"));
    return res.json() as Promise<{ inquiries: AdminOrderRoomRow[]; count: number }>;
  },

  async publishWebInquiry(accessToken: string, orderId: string, amount: number) {
    const res = await authorizedFetch(
      `/public/web-inquiries/${encodeURIComponent(orderId)}/publish`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount, broadcastTarget: "ALL" })
      },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر إرسال الطلب إلى السائقين"));
  },

  async dismissWebInquiry(accessToken: string, orderId: string) {
    const res = await authorizedFetch(
      `/public/web-inquiries/${encodeURIComponent(orderId)}/dismiss`,
      { method: "PATCH" },
      accessToken
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, "تعذر رفض الطلب"));
  }
};

export type ChatMessageRow = {
  id: string;
  roomId: string;
  body: string | null;
  imageUrl: string | null;
  imageExpired: boolean;
  voiceUrl: string | null;
  voiceExpired: boolean;
  voiceDurationMs: number | null;
  locationLat?: number | null;
  locationLng?: number | null;
  sender: { id: string; fullName: string; role: string };
  createdAt: string;
  receiptStatus?: "sent" | "delivered" | "read";
};

export type ChatRoomRow = {
  id: string;
  type: "GLOBAL" | "ORDER";
  title: string;
  orderId: string | null;
  peerName: string | null;
  peerUserId: string | null;
  peerDriverId: string | null;
  peerOnline: boolean | null;
  orderLabel: string | null;
  coordinatorName?: string | null;
  driverName?: string | null;
  pickupAddress?: string | null;
  archivedAt: string | null;
  lastMessage: ChatMessageRow | null;
  updatedAt: string;
};
