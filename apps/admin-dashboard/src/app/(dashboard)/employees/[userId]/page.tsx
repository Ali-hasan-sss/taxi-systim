"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, Bell } from "lucide-react";
import { TopupPaymentMethodField } from "../../../../components/topup-payment-method-field";
import { ConfirmModal } from "../../../../components/confirm-modal";
import { DriverCompensationsModal } from "../../../../components/driver-compensations-modal";
import { DriverFinesModal } from "../../../../components/driver-fines-modal";
import { DriverSettlementInvoiceModal } from "../../../../components/driver-settlement-invoice-modal";
import {
  api,
  type DriverCoordinatorOption,
  type DriverSettlementInvoice,
  type EmployeeProfile,
  type FinanceOrderRow,
  type PrepaidTopupMethod,
  type FinanceOrderStatus,
  type FinancePaymentStatus,
  type VehicleKind
} from "../../../../lib/api";
import { remainingBalanceCopy } from "../../../../lib/remaining-balance";
import styles from "./page.module.css";

const REPORT_PAGE_SIZE = 25;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const roleText: Record<EmployeeProfile["role"], string> = {
  ADMIN: "أدمن",
  COORDINATOR: "منسق",
  DRIVER: "سائق"
};

const vehicleKindText: Record<VehicleKind, string> = {
  PUBLIC: "عامة",
  PRIVATE: "خاصة",
  VIP: "VIP"
};

const ORDER_STATUS_LABELS: Record<FinanceOrderStatus, string> = {
  PENDING: "معلق",
  ACCEPTED: "مقبول",
  ARRIVED: "وصل",
  EN_ROUTE_TO_CUSTOMER: "في الطريق",
  STARTED: "بدأت الرحلة",
  STUCK: "متعثر",
  COMPLETED: "مكتمل",
  CANCELLED: "ملغى"
};

const PAYMENT_STATUS_LABELS: Record<FinancePaymentStatus, string> = {
  UNPAID: "غير مدفوعة",
  PARTIAL: "مدفوعة جزئيًا",
  PAID: "مدفوعة"
};

type PendingCommissionPayment =
  | { kind: "driver" }
  | { kind: "order"; row: FinanceOrderRow }
  | { kind: "period" };

function syriaTodayYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Damascus",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function isValidYmd(value: string): boolean {
  return YMD_RE.test(value.trim());
}

function formatMoney(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return new Intl.NumberFormat("ar-SY", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ar", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}

function downloadBlobFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}

export default function EmployeeDetailPage() {
  const router = useRouter();
  const params = useParams<{ userId: string }>();
  const userId = params.userId;
  const today = useMemo(() => syriaTodayYmd(), []);

  const token = useMemo(() => {
    const raw = typeof window !== "undefined" ? localStorage.getItem("taxi_admin_session") : null;
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as { accessToken: string }).accessToken;
    } catch {
      return null;
    }
  }, []);

  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [rows, setRows] = useState<FinanceOrderRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [summary, setSummary] = useState({
    completedOrdersCount: 0,
    completedOrdersAmount: "0.00",
    totalCommissionAmount: "0.00",
    dueCommissionAmount: "0.00",
    compensationAmount: "0.00",
    fineAmount: "0.00"
  });
  const [draftFrom, setDraftFrom] = useState(today);
  const [draftTo, setDraftTo] = useState(today);
  const [draftCoordinatorId, setDraftCoordinatorId] = useState("");
  const [filters, setFilters] = useState({ from: today, to: today, coordinatorId: "" });
  const [driverCoordinators, setDriverCoordinators] = useState<DriverCoordinatorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingReport, setLoadingReport] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [rowLoading, setRowLoading] = useState(false);
  const [settlingOrderId, setSettlingOrderId] = useState<string | null>(null);
  const [settlingAll, setSettlingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [compensationOpen, setCompensationOpen] = useState(false);
  const [compensationAmount, setCompensationAmount] = useState("");
  const [compensationNotes, setCompensationNotes] = useState("");
  const [recordingCompensation, setRecordingCompensation] = useState(false);
  const [fineOpen, setFineOpen] = useState(false);
  const [fineAmount, setFineAmount] = useState("");
  const [fineNotes, setFineNotes] = useState("");
  const [recordingFine, setRecordingFine] = useState(false);
  const [paymentMode, setPaymentMode] = useState<"POSTPAID" | "PREPAID">("POSTPAID");
  const [topupOpen, setTopupOpen] = useState(false);
  const [topupAmount, setTopupAmount] = useState("");
  const [topupNotes, setTopupNotes] = useState("");
  const [topupPaymentMethod, setTopupPaymentMethod] = useState<PrepaidTopupMethod | "">("");
  const [topupSaving, setTopupSaving] = useState(false);
  const [finesLedgerOpen, setFinesLedgerOpen] = useState(false);
  const [compensationsLedgerOpen, setCompensationsLedgerOpen] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [settlingBalance, setSettlingBalance] = useState(false);
  const [settlementInvoice, setSettlementInvoice] = useState<DriverSettlementInvoice | null>(null);
  const [pendingPayment, setPendingPayment] = useState<PendingCommissionPayment | null>(null);

  const canViewOrders = profile?.role === "DRIVER" || profile?.role === "COORDINATOR";
  const driverId = profile?.driver?.id ?? null;
  const coordinatorId = profile?.coordinator?.id ?? null;
  const reportCoordinatorId =
    profile?.role === "DRIVER" ? filters.coordinatorId || null : coordinatorId;

  const handleSessionExpired = useCallback(() => {
    api.clearSession();
    router.replace("/login");
  }, [router]);

  const loadProfile = useCallback(async () => {
    if (!token || !userId) return;
    setLoading(true);
    setError(null);
    try {
      const [data, setting] = await Promise.all([
        api.getEmployeeProfile(token, userId),
        api.getCommissionSettings(token).catch(() => null)
      ]);
      setProfile(data);
      if (setting?.paymentMode === "PREPAID" || setting?.paymentMode === "POSTPAID") {
        setPaymentMode(setting.paymentMode);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تحميل تفاصيل الموظف";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [handleSessionExpired, token, userId]);

  const loadDriverCoordinators = useCallback(async () => {
    if (!token || !userId) return;
    try {
      const rows = await api.listDriverCoordinators(token, userId);
      setDriverCoordinators(rows);
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تحميل قائمة المنسقين";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setDriverCoordinators([]);
    }
  }, [handleSessionExpired, token, userId]);

  const loadReport = useCallback(
    async (opts?: { cursor?: string | null; append?: boolean }) => {
      if (!token || !canViewOrders) return;
      if (!driverId && !coordinatorId) return;

      const append = opts?.append === true;
      if (append) setLoadingMore(true);
      else setLoadingReport(true);
      setError(null);

      try {
        const page = await api.financeReport(token, {
          from: filters.from,
          to: filters.to,
          driverId,
          coordinatorId: reportCoordinatorId,
          cursor: opts?.cursor ?? null,
          limit: REPORT_PAGE_SIZE
        });
        setRows((prev) => (append ? [...prev, ...page.rows] : page.rows));
        setNextCursor(page.nextCursor);
        setSummary({
          completedOrdersCount: page.summary.completedOrdersCount,
          completedOrdersAmount: page.summary.completedOrdersAmount,
          totalCommissionAmount: page.summary.totalCommissionAmount,
          dueCommissionAmount: page.summary.adjustedDueCommissionAmount,
          compensationAmount: page.summary.compensationAmount ?? "0.00",
          fineAmount: page.summary.fineAmount ?? "0.00"
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "تعذر تحميل تقرير الطلبات";
        if (message === "SESSION_EXPIRED") {
          handleSessionExpired();
          return;
        }
        setError(message);
      } finally {
        setLoadingMore(false);
        setLoadingReport(false);
      }
    },
    [canViewOrders, coordinatorId, driverId, filters.coordinatorId, filters.from, filters.to, handleSessionExpired, reportCoordinatorId, token]
  );

  useEffect(() => {
    if (!token) {
      router.replace("/login");
      return;
    }
    void loadProfile();
  }, [loadProfile, router, token]);

  useEffect(() => {
    if (!profile || profile.role !== "DRIVER") return;
    void loadDriverCoordinators();
  }, [loadDriverCoordinators, profile]);

  useEffect(() => {
    if (!profile || !canViewOrders || !showReport) return;
    void loadReport();
  }, [canViewOrders, filters.coordinatorId, filters.from, filters.to, loadReport, profile, showReport]);

  const applyFilters = (event: FormEvent) => {
    event.preventDefault();
    if (!isValidYmd(draftFrom) || !isValidYmd(draftTo)) {
      setError("صيغة التاريخ يجب أن تكون YYYY-MM-DD.");
      return;
    }
    if (draftFrom > draftTo) {
      setError("تاريخ البداية يجب أن يكون قبل أو يساوي تاريخ النهاية.");
      return;
    }
    setError(null);
    setFilters({ from: draftFrom, to: draftTo, coordinatorId: draftCoordinatorId });
  };

  const onToggleStatus = async () => {
    if (!token || !profile) return;
    setRowLoading(true);
    setError(null);
    try {
      await api.toggleEmployeeStatus(token, profile.id, !profile.isActive);
      setNotice(profile.isActive ? "تم تعطيل الحساب." : "تم تفعيل الحساب.");
      await loadProfile();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تحديث الحالة";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setRowLoading(false);
    }
  };

  const onDelete = async () => {
    if (!token || !profile) return;
    if (!confirm(`هل أنت متأكد من حذف ${profile.fullName}؟`)) return;
    setRowLoading(true);
    try {
      await api.deleteEmployee(token, profile.id);
      router.replace("/employees");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل حذف الموظف";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setRowLoading(false);
    }
  };

  const exportReport = async () => {
    if (!token || !canViewOrders) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const file = await api.downloadFinanceExport(token, {
        from: filters.from,
        to: filters.to,
        driverId,
        coordinatorId: reportCoordinatorId
      });
      downloadBlobFile(file.blob, file.filename);
      setNotice("تم تصدير التقرير بصيغة Excel.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تصدير التقرير";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setExporting(false);
    }
  };

  const settleDriverBalance = async () => {
    if (!token || !driverId || !profile) return;
    const copy = remainingBalanceCopy(profile.stats.dueCommissionAmount);
    if (copy.kind !== "owe") {
      setPendingPayment(null);
      return;
    }
    setSettlingBalance(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.settleDriverBalance(token, { driverId });
      setSettlementInvoice(result.invoice);
      setNotice("تم تسديد المبلغ المترتب. يمكنك إرسال الفاتورة الآن.");
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تسديد المبلغ المترتب";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setSettlingBalance(false);
      setPendingPayment(null);
    }
  };

  const submitTopup = async (e: FormEvent) => {
    e.preventDefault();
    if (!token || !driverId) return;
    const amount = Number(topupAmount.replace(",", ".").trim());
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("أدخل مبلغ شحن صالحًا أكبر من صفر.");
      return;
    }
    if (!topupPaymentMethod) {
      setError("اختر طريقة الدفع.");
      return;
    }
    setTopupSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.prepaidTopup(token, {
        driverId,
        amount,
        paymentMethod: topupPaymentMethod,
        notes: topupNotes.trim() || undefined
      });
      setTopupOpen(false);
      setTopupAmount("");
      setTopupNotes("");
      setTopupPaymentMethod("");
      setNotice(`تم شحن رصيد السائق. الرصيد الحالي ${formatMoney(result.prepaidCredit)} ل.س.`);
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل شحن رصيد السائق";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setTopupSaving(false);
    }
  };

  const settleSingleOrder = async (row: FinanceOrderRow) => {
    if (!token || !row.commission || Number(row.commission.remainingAmount) <= 0) {
      setPendingPayment(null);
      return;
    }
    setSettlingOrderId(row.id);
    setError(null);
    try {
      await api.settleOrderCommission(token, { orderId: row.id });
      setNotice("تم تسديد عمولة الطلب.");
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تسديد العمولة";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setSettlingOrderId(null);
      setPendingPayment(null);
    }
  };

  const settleAllInPeriod = async () => {
    if (!token || !driverId) {
      setPendingPayment(null);
      return;
    }
    setSettlingAll(true);
    setError(null);
    try {
      const result = await api.settleFilteredCommissions(token, {
        from: filters.from,
        to: filters.to,
        driverId,
        coordinatorId: reportCoordinatorId || undefined
      });
      const finesPaidCount = result.finesPaidCount ?? 0;
      setNotice(
        `تم تنفيذ التسديد الجماعي للفترة` +
          (finesPaidCount > 0 ? ` (شمل ${finesPaidCount} غرامة)` : "") +
          "."
      );
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر التسديد الجماعي";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setSettlingAll(false);
      setPendingPayment(null);
    }
  };

  const submitCompensation = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || !driverId) return;
    const amount = Number(compensationAmount.replace(",", ".").trim());
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("أدخل قيمة تعويض صالحة.");
      return;
    }
    setRecordingCompensation(true);
    setError(null);
    try {
      await api.recordDriverCompensation(token, {
        driverId,
        amount,
        notes: compensationNotes.trim() || undefined
      });
      setNotice("تم تسجيل التعويض.");
      setCompensationOpen(false);
      setCompensationAmount("");
      setCompensationNotes("");
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تسجيل التعويض";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setRecordingCompensation(false);
    }
  };

  const submitFine = async (event: FormEvent) => {
    event.preventDefault();
    if (!token || !driverId) return;
    const amount = Number(fineAmount.replace(",", ".").trim());
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("أدخل قيمة غرامة صالحة.");
      return;
    }
    setRecordingFine(true);
    setError(null);
    try {
      await api.recordDriverFine(token, {
        driverId,
        amount,
        notes: fineNotes.trim() || undefined
      });
      setNotice("تم تسجيل الغرامة.");
      setFineOpen(false);
      setFineAmount("");
      setFineNotes("");
      await loadProfile();
      if (showReport) await loadReport();
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تسجيل الغرامة";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setRecordingFine(false);
    }
  };

  if (loading && !profile) {
    return (
      <div className="dashboard-page">
        <p className="loading-row">
          <span className="spinner" aria-hidden />
          جاري تحميل تفاصيل الموظف...
        </p>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="dashboard-page">
        <Link href="/employees" className={styles.backLink}>
          <ArrowRight size={18} aria-hidden />
          العودة إلى الموظفين
        </Link>
        <p className="form-error">{error ?? "الموظف غير موجود."}</p>
      </div>
    );
  }

  const vehicleLine =
    profile.role === "DRIVER" && profile.driver
      ? [
          profile.driver.vehicleBrand,
          profile.driver.vehicleCondition === "OLD" ? "قديمة" : "جديدة",
          profile.driver.vehicleKind ? vehicleKindText[profile.driver.vehicleKind] : null,
          profile.driver.vehicleColor,
          profile.driver.vehicleNumber ? `لوحة: ${profile.driver.vehicleNumber}` : null,
          profile.driver.allowTapAccept ? "استلام بالنقر" : "استلام بالسحب"
        ]
          .filter(Boolean)
          .join(" · ") || "—"
      : "—";

  const remainingCopy = remainingBalanceCopy(profile.stats.dueCommissionAmount, paymentMode);
  const paymentConfirm =
    pendingPayment?.kind === "driver"
      ? {
          title: "تأكيد تسديد المبلغ المترتب",
          description: "سيتم تحويل العمولات والغرامات غير المسددة إلى مسددة.",
          details: [
            { label: "السائق", value: profile.fullName },
            { label: "المبلغ المترتب", value: `${remainingCopy.amountText} ل.س` }
          ],
          confirmLabel: "تسديد المبلغ",
          busy: settlingBalance
        }
      : pendingPayment?.kind === "order"
        ? {
            title: "تأكيد تسديد العمولة",
            description: "سيتم تسديد عمولة هذا الطلب وتحويلها إلى مسددة.",
            details: [
              { label: "الطلب", value: pendingPayment.row.id.slice(0, 8) },
              {
                label: "المتبقي",
                value: `${formatMoney(pendingPayment.row.commission?.remainingAmount ?? 0)} ل.س`
              }
            ],
            confirmLabel: "تسديد العمولة",
            busy: settlingOrderId === pendingPayment.row.id
          }
        : pendingPayment?.kind === "period"
          ? {
              title: "تأكيد التسديد الجماعي",
              description: "سيتم تسديد كل العمولات والغرامات المستحقة ضمن الفترة المحددة.",
              details: [{ label: "الفترة", value: `من ${filters.from} إلى ${filters.to}` }],
              confirmLabel: "تسديد الكل",
              busy: settlingAll
            }
          : null;

  return (
    <div className={`dashboard-page ${styles.page}`}>
      <div className={styles.topBar}>
        <Link href="/employees" className={styles.backLink}>
          <ArrowRight size={18} aria-hidden />
          العودة إلى الموظفين
        </Link>
      </div>

      {notice ? <p className={styles.feedback}>{notice}</p> : null}
      {error ? <p className={`${styles.feedback} ${styles.feedbackError}`}>{error}</p> : null}

      <section className={`card ${styles.heroCard}`}>
        <div className={styles.heroHead}>
          <div>
            <h1 className={styles.heroTitle}>{profile.fullName}</h1>
            <div className={styles.heroMeta}>
              <span className={`${styles.badge} ${styles.badgeRole}`}>{roleText[profile.role]}</span>
              <span className={`${styles.badge} ${profile.isActive ? styles.badgeActive : styles.badgeInactive}`}>
                {profile.isActive ? "مفعل" : "معطل"}
              </span>
              {profile.hasPushToken ? (
                <span className={`${styles.badge} ${styles.badgeOnline}`}>
                  <Bell size={14} aria-hidden /> إشعارات مسجّلة
                </span>
              ) : null}
              {profile.driver?.isOnline ? (
                <span className={`${styles.badge} ${styles.badgeOnline}`}>متصل الآن</span>
              ) : null}
              {profile.driver?.isBusy ? <span className={`${styles.badge} ${styles.badgeBusy}`}>مشغول</span> : null}
            </div>
          </div>

          <div className={styles.actionsRow}>
            <button type="button" className="btn btn-sm" disabled={rowLoading} onClick={() => void onToggleStatus()}>
              {profile.isActive ? "تعطيل الحساب" : "تفعيل الحساب"}
            </button>
            <button type="button" className="btn btn-sm" disabled={rowLoading} onClick={() => void onDelete()}>
              حذف
            </button>
            {profile.role === "DRIVER" && driverId ? (
              <>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => setCompensationOpen(true)}>
                  إضافة تعويض
                </button>
                <button type="button" className="btn btn-sm" onClick={() => setFineOpen(true)}>
                  إضافة غرامة
                </button>
                {remainingCopy.kind === "owe" && paymentMode === "POSTPAID" ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={settlingBalance}
                    onClick={() => setPendingPayment({ kind: "driver" })}
                  >
                    {settlingBalance ? "جارٍ التسديد..." : "تسديد المبلغ المترتب عليه"}
                  </button>
                ) : null}
                {paymentMode === "PREPAID" ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      setTopupAmount("");
                      setTopupNotes("");
                      setTopupPaymentMethod("");
                      setTopupOpen(true);
                    }}
                  >
                    شحن رصيد
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        {profile.role === "DRIVER" ? (
          <div
            className={`${styles.debtBanner} ${
              remainingCopy.kind === "owe"
                ? styles.debtBanner_owe
                : remainingCopy.kind === "credit"
                  ? styles.debtBanner_credit
                  : styles.debtBanner_zero
            }`}
          >
            <span className={styles.debtBannerTitle}>{remainingCopy.title}</span>
            <strong className={styles.debtBannerAmount}>({remainingCopy.amountText})</strong>
          </div>
        ) : null}
      </section>

      <div className={styles.grid2}>
        <section className={`card ${styles.infoCard}`}>
          <h2 className={styles.sectionTitle}>البيانات الأساسية</h2>
          <div className={styles.infoList}>
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>البريد</span>
              <span className={styles.infoValue}>{profile.email ?? "—"}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>الهاتف</span>
              <span className={styles.infoValue}>{profile.phone ?? "—"}</span>
            </div>
            <div className={styles.infoRow}>
              <span className={styles.infoLabel}>تاريخ الإنشاء</span>
              <span className={styles.infoValue}>{formatDateTime(profile.createdAt)}</span>
            </div>
            {profile.role === "DRIVER" ? (
              <div className={styles.infoRow}>
                <span className={styles.infoLabel}>المركبة</span>
                <span className={styles.infoValue}>{vehicleLine}</span>
              </div>
            ) : null}
          </div>
        </section>

        <section className={`card ${styles.statsCard}`}>
          <h2 className={styles.sectionTitle}>إحصائيات الطلبات</h2>
          <div className={styles.statsGrid}>
            <div className={styles.statTile}>
              <span className={styles.statValue}>{profile.stats.completedOrders}</span>
              <span className={styles.statLabel}>طلبات مكتملة (الإجمالي)</span>
            </div>
            <div className={styles.statTile}>
              <span className={styles.statValue}>{profile.stats.pendingOrders}</span>
              <span className={styles.statLabel}>طلبات معلقة</span>
            </div>
            <div className={styles.statTile}>
              <span className={styles.statValue}>{profile.stats.inProgressOrders}</span>
              <span className={styles.statLabel}>طلبات قيد التنفيذ</span>
            </div>
            {profile.role === "DRIVER" ? (
              <>
                <div className={styles.statTile}>
                  <span className={styles.statValue}>{remainingCopy.sentence}</span>
                  <span className={styles.statLabel}>المبلغ المترتب (الرصيد الحالي)</span>
                </div>
                <div className={styles.statTile}>
                  <span className={styles.statValue}>{formatMoney(profile.stats.totalPaidCommissions)}</span>
                  <span className={styles.statLabel}>عمولات مسدّدة (الإجمالي)</span>
                </div>
              </>
            ) : null}
          </div>
        </section>
      </div>

      {canViewOrders && (driverId || coordinatorId) ? (
        <section className={`card ${styles.reportCard}`}>
          <div className={styles.reportHead}>
            <h2 className={styles.sectionTitle}>
              {profile.role === "DRIVER" ? "تقرير الطلبات" : "طلبات المنسق المنفذة"}
            </h2>
            <button
              type="button"
              className={showReport ? "btn btn-ghost" : "btn btn-primary"}
              onClick={() => setShowReport((prev) => !prev)}
            >
              {showReport ? "إخفاء التقرير" : "عرض تقرير الطلبات"}
            </button>
          </div>

          {showReport ? (
            <>
          <form className={styles.filtersRow} onSubmit={applyFilters}>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>من</span>
              <input className="input-styled" type="date" value={draftFrom} onChange={(e) => setDraftFrom(e.target.value)} />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>إلى</span>
              <input className="input-styled" type="date" value={draftTo} onChange={(e) => setDraftTo(e.target.value)} />
            </label>
            {profile.role === "DRIVER" && driverCoordinators.length > 0 ? (
              <label className={styles.field}>
                <span className={styles.fieldLabel}>المنسق</span>
                <select
                  className="input-styled"
                  value={draftCoordinatorId}
                  onChange={(e) => setDraftCoordinatorId(e.target.value)}
                >
                  <option value="">جميع المنسقين</option>
                  {driverCoordinators.map((coordinator) => (
                    <option key={coordinator.id} value={coordinator.id}>
                      {coordinator.fullName}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={loadingReport}>
              {loadingReport ? "جاري التحميل..." : "عرض الطلبات"}
            </button>
            <button type="button" className="btn" disabled={exporting} onClick={() => void exportReport()}>
              {exporting ? "جاري التصدير..." : "تصدير Excel"}
            </button>
            {profile.role === "DRIVER" && driverId ? (
              <button type="button" className="btn btn-ghost" disabled={settlingAll} onClick={() => setPendingPayment({ kind: "period" })}>
                {settlingAll ? "جارٍ التسديد..." : "تسديد عمولات الفترة"}
              </button>
            ) : null}
          </form>

          <div className={styles.statsGrid}>
            <div className={styles.statTile}>
              <span className={styles.statValue}>{summary.completedOrdersCount}</span>
              <span className={styles.statLabel}>مكتملة ضمن الفترة</span>
            </div>
            <div className={styles.statTile}>
              <span className={styles.statValue}>{formatMoney(summary.completedOrdersAmount)}</span>
              <span className={styles.statLabel}>قيمة الطلبات</span>
            </div>
            {profile.role === "DRIVER" ? (
              <>
                <div className={styles.statTile}>
                  <span className={styles.statValue}>{formatMoney(summary.totalCommissionAmount)}</span>
                  <span className={styles.statLabel}>إجمالي العمولة</span>
                </div>
                <div className={styles.statTile}>
                  <span className={styles.statValue}>{formatMoney(summary.dueCommissionAmount)}</span>
                  <span className={styles.statLabel}>مبلغ الفترة (حسب الفلتر)</span>
                </div>
                <button
                  type="button"
                  className={`${styles.statTile} ${styles.statTileClickable}`}
                  onClick={() => setCompensationsLedgerOpen(true)}
                  aria-label="عرض سجل التعويضات"
                >
                  <span className={styles.statValue}>{formatMoney(summary.compensationAmount)}</span>
                  <span className={styles.statLabel}>تعويضات الفترة</span>
                </button>
                <button
                  type="button"
                  className={`${styles.statTile} ${styles.statTileClickable}`}
                  onClick={() => setFinesLedgerOpen(true)}
                  aria-label="عرض سجل الغرامات"
                >
                  <span className={styles.statValue}>{formatMoney(summary.fineAmount)}</span>
                  <span className={styles.statLabel}>غرامات الفترة</span>
                  <span className={styles.statHint}>اضغط لعرض السجل</span>
                </button>
              </>
            ) : null}
          </div>

          {loadingReport ? (
            <p className="loading-row">
              <span className="spinner" aria-hidden />
              جاري تحميل الطلبات...
            </p>
          ) : rows.length === 0 ? (
            <p className={styles.emptyState}>لا توجد طلبات ضمن هذه الفترة.</p>
          ) : (
            <>
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>التاريخ</th>
                      <th>الزبون</th>
                      <th>المسار</th>
                      {profile.role === "COORDINATOR" ? <th>السائق</th> : <th>المنسق</th>}
                      <th>حالة الطلب</th>
                      <th>المبلغ</th>
                      {profile.role === "DRIVER" ? <th>العمولة</th> : null}
                      {profile.role === "DRIVER" ? <th>إجراء</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td>{formatDateTime(row.completedAt ?? row.createdAt)}</td>
                        <td>
                          <strong>{row.customerName}</strong>
                          <br />
                          <span>{row.customerPhone ?? "—"}</span>
                        </td>
                        <td>
                          من: {row.pickupAddress}
                          <br />
                          إلى: {row.dropoffAddress}
                        </td>
                        <td>
                          {profile.role === "COORDINATOR"
                            ? row.driver?.fullName ?? "غير مسند"
                            : row.coordinator?.fullName ?? "—"}
                        </td>
                        <td>{ORDER_STATUS_LABELS[row.status] ?? row.status}</td>
                        <td>{formatMoney(row.amount)}</td>
                        {profile.role === "DRIVER" ? (
                          <td>
                            {row.commission ? (
                              <>
                                <div>المتبقي: {formatMoney(row.commission.remainingAmount)}</div>
                                <span>{PAYMENT_STATUS_LABELS[row.commission.paymentStatus]}</span>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                        ) : null}
                        {profile.role === "DRIVER" ? (
                          <td className="cell-actions">
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={
                                !row.commission ||
                                Number(row.commission.remainingAmount) <= 0 ||
                                settlingOrderId === row.id
                              }
                              onClick={() => setPendingPayment({ kind: "order", row })}
                            >
                              {settlingOrderId === row.id ? "جارٍ..." : "تسديد"}
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {nextCursor ? (
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={loadingMore}
                  onClick={() => void loadReport({ cursor: nextCursor, append: true })}
                >
                  {loadingMore ? "جارٍ تحميل المزيد..." : "تحميل المزيد"}
                </button>
              ) : null}
            </>
          )}
            </>
          ) : null}
        </section>
      ) : null}

      {compensationOpen && driverId ? (
        <div className="modal-backdrop" onClick={() => !recordingCompensation && setCompensationOpen(false)} role="presentation">
          <div className="card modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-panel__header">
              <h3>إضافة تعويض للسائق</h3>
              <button type="button" className="btn btn-ghost" onClick={() => setCompensationOpen(false)}>
                إغلاق
              </button>
            </div>
            <form className="modal-form" onSubmit={submitCompensation}>
              <p className="settings-card__hint">يمكن أن يتجاوز التعويض العمولة المستحقة فيصبح المترتب سالباً (للسائق على المنصة).</p>
              <input
                className="input-styled"
                value={compensationAmount}
                onChange={(e) => setCompensationAmount(e.target.value)}
                placeholder="قيمة التعويض"
                inputMode="decimal"
                required
              />
              <textarea
                className="input-styled"
                value={compensationNotes}
                onChange={(e) => setCompensationNotes(e.target.value)}
                placeholder="ملاحظات (اختياري)"
                rows={3}
              />
              <div className="modal-form__actions">
                <button type="submit" className="btn btn-primary" disabled={recordingCompensation}>
                  {recordingCompensation ? "جاري الحفظ..." : "تسجيل التعويض"}
                </button>
                <button type="button" className="btn" onClick={() => setCompensationOpen(false)}>
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {topupOpen && driverId ? (
        <div className="modal-backdrop" onClick={() => !topupSaving && setTopupOpen(false)} role="presentation">
          <div className="card modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-panel__header">
              <h3>شحن رصيد السائق</h3>
              <button type="button" className="btn btn-ghost" onClick={() => setTopupOpen(false)}>
                إغلاق
              </button>
            </div>
            <form className="modal-form" onSubmit={submitTopup}>
              <div className="modal-form__scroll">
                <p className="settings-card__hint">
                  الرصيد الحالي: {remainingCopy.kind === "credit" ? remainingCopy.amountText : "0"} ل.س. الشحن يظهر للسائق
                  كرصيد موجب وينقص مع العمولات حتى 0.
                </p>
                <input
                  className="input-styled"
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value)}
                  placeholder="مبلغ الشحن"
                  inputMode="decimal"
                  required
                />
                <TopupPaymentMethodField
                  name="employee-profile-topup-payment-method"
                  value={topupPaymentMethod}
                  onChange={setTopupPaymentMethod}
                />
                <textarea
                  className="input-styled"
                  value={topupNotes}
                  onChange={(e) => setTopupNotes(e.target.value)}
                  placeholder="ملاحظات (اختياري)"
                  rows={3}
                />
              </div>
              <div className="modal-form__actions">
                <button type="submit" className="btn btn-primary" disabled={topupSaving}>
                  {topupSaving ? "جاري الشحن..." : "شحن الرصيد"}
                </button>
                <button type="button" className="btn" onClick={() => setTopupOpen(false)} disabled={topupSaving}>
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {fineOpen && driverId ? (
        <div className="modal-backdrop" onClick={() => !recordingFine && setFineOpen(false)} role="presentation">
          <div className="card modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <div className="modal-panel__header">
              <h3>إضافة غرامة للسائق</h3>
              <button type="button" className="btn btn-ghost" onClick={() => setFineOpen(false)}>
                إغلاق
              </button>
            </div>
            <form className="modal-form" onSubmit={submitFine}>
              <input
                className="input-styled"
                value={fineAmount}
                onChange={(e) => setFineAmount(e.target.value)}
                placeholder="قيمة الغرامة"
                inputMode="decimal"
                required
              />
              <textarea
                className="input-styled"
                value={fineNotes}
                onChange={(e) => setFineNotes(e.target.value)}
                placeholder="ملاحظات (اختياري)"
                rows={3}
              />
              <div className="modal-form__actions">
                <button type="submit" className="btn btn-primary" disabled={recordingFine}>
                  {recordingFine ? "جاري الحفظ..." : "تسجيل الغرامة"}
                </button>
                <button type="button" className="btn" onClick={() => setFineOpen(false)}>
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {finesLedgerOpen && token && driverId ? (
        <DriverFinesModal
          open={finesLedgerOpen}
          token={token}
          driverId={driverId}
          from={filters.from}
          to={filters.to}
          onClose={() => setFinesLedgerOpen(false)}
          onSessionExpired={handleSessionExpired}
          onSettled={() => void Promise.all([loadProfile(), showReport ? loadReport() : Promise.resolve()])}
        />
      ) : null}

      {compensationsLedgerOpen && token && driverId ? (
        <DriverCompensationsModal
          open={compensationsLedgerOpen}
          token={token}
          driverId={driverId}
          from={filters.from}
          to={filters.to}
          onClose={() => setCompensationsLedgerOpen(false)}
          onSessionExpired={handleSessionExpired}
        />
      ) : null}

      {settlementInvoice ? (
        <DriverSettlementInvoiceModal invoice={settlementInvoice} onClose={() => setSettlementInvoice(null)} />
      ) : null}

      {pendingPayment && paymentConfirm ? (
        <ConfirmModal
          open
          title={paymentConfirm.title}
          description={paymentConfirm.description}
          details={paymentConfirm.details}
          confirmLabel={paymentConfirm.confirmLabel}
          busy={paymentConfirm.busy}
          busyLabel="جارٍ التسديد..."
          onCancel={() => {
            if (!paymentConfirm.busy) setPendingPayment(null);
          }}
          onConfirm={() => {
            if (pendingPayment.kind === "driver") void settleDriverBalance();
            else if (pendingPayment.kind === "order") void settleSingleOrder(pendingPayment.row);
            else void settleAllInPeriod();
          }}
        />
      ) : null}
    </div>
  );
}
