"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  api,
  type DriverCompensationsLedger,
  type DriverFinesLedger,
  type Employee,
  type PrepaidTopupLedger,
  type PrepaidTopupMethod
} from "../../../../lib/api";
import { isPrepaidTopupMethod, PREPAID_TOPUP_METHOD_OPTIONS, prepaidTopupMethodLabel } from "../../../../lib/prepaid-topup-method";

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
type LogTab = "topups" | "compensations" | "fines";

function isValidYmd(value: string): boolean {
  return YMD_RE.test(value.trim());
}

function formatMoney(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return new Intl.NumberFormat("ar-SY", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(n);
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ar", {
      dateStyle: "short",
      timeStyle: "short"
    });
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

function compensationStatusClass(status: string | undefined, isUsed: boolean | undefined) {
  if (status === "promo") return "finance-compensation-status--promo";
  if (status === "used" || isUsed) return "finance-compensation-status--used";
  return "finance-compensation-status--unused";
}

export default function FinanceLogsPage() {
  const router = useRouter();
  const driverRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<LogTab>("topups");
  const [drivers, setDrivers] = useState<Employee[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [settlingFineId, setSettlingFineId] = useState<string | null>(null);
  const [driverId, setDriverId] = useState("");
  const [driverSearch, setDriverSearch] = useState("");
  const [driverOpen, setDriverOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PrepaidTopupMethod | "">("");
  const [query, setQuery] = useState<{
    driverId: string;
    from: string;
    to: string;
    paymentMethod: PrepaidTopupMethod | "";
  }>({ driverId: "", from: "", to: "", paymentMethod: "" });
  const [topupLedger, setTopupLedger] = useState<PrepaidTopupLedger | null>(null);
  const [compensationsLedger, setCompensationsLedger] = useState<DriverCompensationsLedger | null>(null);
  const [finesLedger, setFinesLedger] = useState<DriverFinesLedger | null>(null);

  const token = useMemo(() => {
    const raw = typeof window !== "undefined" ? localStorage.getItem("taxi_admin_session") : null;
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as { accessToken: string }).accessToken;
    } catch {
      return null;
    }
  }, []);

  const handleSessionExpired = useCallback(() => {
    api.clearSession();
    router.replace("/login");
  }, [router]);

  useEffect(() => {
    if (!token) {
      handleSessionExpired();
      return;
    }
    void api
      .listEmployees(token, { role: "DRIVER" })
      .then((list) => setDrivers(list.filter((item) => item.role === "DRIVER")))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : "تعذر تحميل السائقين";
        if (message === "SESSION_EXPIRED") handleSessionExpired();
        else setError(message);
      });
  }, [handleSessionExpired, token]);

  useEffect(() => {
    if (!driverOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!driverRef.current?.contains(event.target as Node)) setDriverOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [driverOpen]);

  const driverOptions = useMemo(
    () => drivers.filter((item) => item.role === "DRIVER" && item.driver?.id),
    [drivers]
  );

  const filteredDrivers = useMemo(() => {
    const q = driverSearch.trim().toLowerCase();
    if (!q) return driverOptions;
    return driverOptions.filter((item) => {
      const fullName = item.fullName.toLowerCase();
      const phone = (item.phone ?? "").toLowerCase();
      return fullName.includes(q) || phone.includes(q);
    });
  }, [driverOptions, driverSearch]);

  const loadLedger = useCallback(async () => {
    if (!token) {
      handleSessionExpired();
      return;
    }
    setLoading(true);
    setError(null);
    const opts = {
      driverId: query.driverId || undefined,
      from: query.from || undefined,
      to: query.to || undefined
    };
    const topupOpts = {
      ...opts,
      paymentMethod: tab === "topups" && query.paymentMethod ? query.paymentMethod : undefined
    };
    try {
      if (tab === "topups") setTopupLedger(await api.listPrepaidTopups(token, topupOpts));
      else if (tab === "compensations") setCompensationsLedger(await api.listDriverCompensations(token, opts));
      else setFinesLedger(await api.listDriverFines(token, opts));
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تحميل السجل";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [handleSessionExpired, query, tab, token]);

  useEffect(() => {
    void loadLedger();
  }, [loadLedger]);

  const applyFilters = () => {
    if (from && !isValidYmd(from)) {
      setError("صيغة تاريخ البداية يجب أن تكون YYYY-MM-DD.");
      return;
    }
    if (to && !isValidYmd(to)) {
      setError("صيغة تاريخ النهاية يجب أن تكون YYYY-MM-DD.");
      return;
    }
    if (from && to && from > to) {
      setError("تاريخ بداية السجل يجب أن يكون قبل أو يساوي تاريخ النهاية.");
      return;
    }
    setError(null);
    setQuery({ driverId, from, to, paymentMethod });
  };

  const exportLedger = async () => {
    if (!token) {
      handleSessionExpired();
      return;
    }
    setExporting(true);
    setError(null);
    const opts = {
      driverId: query.driverId || undefined,
      from: query.from || undefined,
      to: query.to || undefined
    };
    try {
      const file =
        tab === "topups"
          ? await api.downloadPrepaidTopupsExport(token, {
              ...opts,
              paymentMethod: query.paymentMethod || undefined
            })
          : tab === "compensations"
            ? await api.downloadDriverCompensationsExport(token, opts)
            : await api.downloadDriverFinesExport(token, opts);
      downloadBlobFile(file.blob, file.filename);
      setNotice(
        tab === "topups"
          ? "تم تصدير سجل الشحن بصيغة Excel."
          : tab === "compensations"
            ? "تم تصدير سجل التعويضات بصيغة Excel."
            : "تم تصدير سجل الغرامات بصيغة Excel."
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذر تصدير السجل";
      if (message === "SESSION_EXPIRED") handleSessionExpired();
      else setError(message);
    } finally {
      setExporting(false);
    }
  };

  const settleFine = async (fineId: string) => {
    if (!token) return;
    if (!window.confirm("تسديد هذه الغرامة؟")) return;
    setSettlingFineId(fineId);
    setError(null);
    setNotice(null);
    try {
      const result = await api.settleDriverFine(token, { fineId });
      setNotice(`تم تسديد غرامة بمبلغ ${formatMoney(result.amount)}.`);
      await loadLedger();
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تسديد الغرامة";
      if (message === "SESSION_EXPIRED") handleSessionExpired();
      else setError(message);
    } finally {
      setSettlingFineId(null);
    }
  };

  const title =
    tab === "topups" ? "سجل شحن الرصيد المسبق" : tab === "compensations" ? "سجل التعويضات" : "سجل الغرامات";
  const emptyText =
    tab === "topups"
      ? "لا توجد عمليات شحن ضمن هذه التصفية."
      : tab === "compensations"
        ? "لا توجد تعويضات ضمن هذه التصفية."
        : "لا توجد غرامات ضمن هذه التصفية.";
  const loadingText =
    tab === "topups" ? "جاري تحميل سجل الشحن..." : tab === "compensations" ? "جاري تحميل سجل التعويضات..." : "جاري تحميل سجل الغرامات...";

  const summaryText = (() => {
    if (tab === "topups" && topupLedger) {
      return `${topupLedger.count} عملية · المجموع ${formatMoney(topupLedger.totalAmount)} ل.س${
        topupLedger.count > topupLedger.rows.length
          ? ` · الجدول يعرض آخر ${topupLedger.rows.length}، والتصدير يشمل الكل`
          : ""
      }`;
    }
    if (tab === "compensations" && compensationsLedger) {
      return `${compensationsLedger.count} تعويض · المجموع ${formatMoney(compensationsLedger.totalAmount)} ل.س${
        compensationsLedger.count > compensationsLedger.rows.length
          ? ` · الجدول يعرض آخر ${compensationsLedger.rows.length}، والتصدير يشمل الكل`
          : ""
      }`;
    }
    if (tab === "fines" && finesLedger) {
      return `${finesLedger.count} غرامة · المجموع ${formatMoney(finesLedger.totalAmount)} ل.س${
        finesLedger.count > finesLedger.rows.length
          ? ` · الجدول يعرض آخر ${finesLedger.rows.length}، والتصدير يشمل الكل`
          : ""
      }`;
    }
    return tab === "topups"
      ? "عمليات شحن رصيد السائقين في وضع مسبق الدفع"
      : tab === "compensations"
        ? "تعويضات السائقين مع التصفية حسب التاريخ والسائق"
        : "غرامات السائقين مع التصفية حسب التاريخ والسائق";
  })();

  const rowsEmpty =
    tab === "topups"
      ? !topupLedger || topupLedger.rows.length === 0
      : tab === "compensations"
        ? !compensationsLedger || compensationsLedger.rows.length === 0
        : !finesLedger || finesLedger.rows.length === 0;

  return (
    <div className="dashboard-page finance-page finance-page--topups">
      <section className="card finance-toolbar">
        <div>
          <h2 className="finance-toolbar__title">السجلات</h2>
          <p className="finance-toolbar__hint">سجل الشحن وسجل التعويضات وسجل الغرامات مع التصفية والتصدير.</p>
        </div>
        <div className="finance-export-actions">
          <button type="button" className={tab === "topups" ? "btn btn-primary" : "btn btn-ghost"} onClick={() => setTab("topups")}>
            سجل الشحن
          </button>
          <button
            type="button"
            className={tab === "compensations" ? "btn btn-primary" : "btn btn-ghost"}
            onClick={() => setTab("compensations")}
          >
            سجل التعويضات
          </button>
          <button type="button" className={tab === "fines" ? "btn btn-primary" : "btn btn-ghost"} onClick={() => setTab("fines")}>
            سجل الغرامات
          </button>
        </div>
      </section>

      {error ? <p className="form-error">{error}</p> : null}
      {notice ? <p className="settings-notice">{notice}</p> : null}

      <section className="card employees-table-card finance-table-card finance-topup-card">
        <div className="employees-table-head">
          <h3 className="employees-table-head__title">{title}</h3>
          <p className="finance-period-label">{summaryText}</p>
        </div>
        <form
          className="finance-presets finance-topup-filters"
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
          <label className="finance-export-modal__field">
            <span>من</span>
            <input className="input-styled" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="finance-export-modal__field">
            <span>إلى</span>
            <input className="input-styled" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <div className="finance-export-modal__field finance-topup-search" ref={driverRef}>
            <span>بحث عن سائق</span>
            <input
              className="input-styled"
              value={driverSearch}
              placeholder="الاسم أو الهاتف"
              onFocus={() => setDriverOpen(true)}
              onChange={(event) => {
                const value = event.target.value;
                setDriverSearch(value);
                setDriverOpen(true);
                if (!value.trim() && driverId) {
                  setDriverId("");
                  setQuery((current) => ({ ...current, driverId: "" }));
                }
              }}
            />
            {driverOpen ? (
              <div className="card finance-driver-dropdown__menu">
                <div className="finance-driver-dropdown__options">
                  <button
                    type="button"
                    className={`finance-driver-dropdown__option${driverId ? "" : " finance-driver-dropdown__option--active"}`}
                    onClick={() => {
                      setDriverId("");
                      setDriverSearch("");
                      setDriverOpen(false);
                      setQuery((current) => ({ ...current, driverId: "" }));
                    }}
                  >
                    <span>كل السائقين</span>
                  </button>
                  {filteredDrivers.map((driver) => (
                    <button
                      key={driver.driver?.id}
                      type="button"
                      className={`finance-driver-dropdown__option${
                        driverId === (driver.driver?.id ?? "") ? " finance-driver-dropdown__option--active" : ""
                      }`}
                      onClick={() => {
                        const id = driver.driver?.id ?? "";
                        setDriverId(id);
                        setDriverSearch(driver.fullName);
                        setDriverOpen(false);
                        setQuery((current) => ({ ...current, driverId: id }));
                      }}
                    >
                      <span>{driver.fullName}</span>
                      <small>{driver.phone ?? "—"}</small>
                    </button>
                  ))}
                  {filteredDrivers.length === 0 ? (
                    <div className="finance-driver-dropdown__empty">لا يوجد سائق يطابق البحث.</div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
          {tab === "topups" ? (
            <label className="finance-export-modal__field">
              <span>طريقة الدفع</span>
              <select
                className="input-styled"
                value={paymentMethod}
                onChange={(event) => {
                  const value = event.target.value;
                  const next = isPrepaidTopupMethod(value) ? value : "";
                  setPaymentMethod(next);
                  setQuery((current) => ({ ...current, paymentMethod: next }));
                }}
              >
                <option value="">كل الطرق</option>
                {PREPAID_TOPUP_METHOD_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button type="submit" className="btn btn-ghost" disabled={loading}>
            عرض
          </button>
          <button type="button" className="btn btn-primary" disabled={exporting || loading} onClick={() => void exportLedger()}>
            {exporting ? "جارٍ تجهيز الملف..." : "تصدير Excel"}
          </button>
        </form>

        {loading ? (
          <p className="loading-row">
            <span className="spinner" aria-hidden />
            {loadingText}
          </p>
        ) : rowsEmpty ? (
          <p className="finance-empty">{emptyText}</p>
        ) : tab === "topups" && topupLedger ? (
          <div className="table-scroll finance-topup-scroll">
            <table className="data-table finance-topup-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>السائق</th>
                  <th>الهاتف</th>
                  <th>المبلغ</th>
                  <th>طريقة الدفع</th>
                  <th>الملاحظة</th>
                  <th>سجّله</th>
                </tr>
              </thead>
              <tbody>
                {topupLedger.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDateTime(row.createdAt)}</td>
                    <td>{row.driverName}</td>
                    <td>{row.driverPhone ?? "—"}</td>
                    <td>{formatMoney(row.amount)}</td>
                    <td>{row.paymentMethodLabel || prepaidTopupMethodLabel(row.paymentMethod)}</td>
                    <td>{row.notes || "—"}</td>
                    <td>{row.createdByName ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : tab === "compensations" && compensationsLedger ? (
          <div className="table-scroll finance-topup-scroll">
            <table className="data-table finance-topup-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>السائق</th>
                  <th>الهاتف</th>
                  <th>المبلغ</th>
                  <th>السبب</th>
                  <th>الحالة</th>
                  <th>المصدر</th>
                  <th>سجّله</th>
                </tr>
              </thead>
              <tbody>
                {compensationsLedger.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDateTime(row.createdAt)}</td>
                    <td>{row.driverName ?? "—"}</td>
                    <td>{row.driverPhone ?? "—"}</td>
                    <td>{formatMoney(row.amount)}</td>
                    <td>{row.reason}</td>
                    <td>
                      <span className={compensationStatusClass(row.status, row.isUsed)}>
                        {row.statusLabel ?? (row.isUsed ? "مستخدم في تسديد" : "غير مستخدم")}
                      </span>
                    </td>
                    <td>{row.sourceLabel ?? "—"}</td>
                    <td>{row.createdByName ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : finesLedger ? (
          <div className="table-scroll finance-topup-scroll">
            <table className="data-table finance-topup-table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>السائق</th>
                  <th>الهاتف</th>
                  <th>المبلغ</th>
                  <th>السبب</th>
                  <th>الحالة</th>
                  <th>سجّله</th>
                  <th>إجراء</th>
                </tr>
              </thead>
              <tbody>
                {finesLedger.rows.map((row) => {
                  const paid = Boolean(row.isPaid);
                  return (
                    <tr key={row.id}>
                      <td>{formatDateTime(row.createdAt)}</td>
                      <td>{row.driverName ?? "—"}</td>
                      <td>{row.driverPhone ?? "—"}</td>
                      <td>{formatMoney(row.amount)}</td>
                      <td>{row.reason}</td>
                      <td>
                        <span className={paid ? "finance-fine-status--paid" : "finance-fine-status--unpaid"}>
                          {paid ? "مسدد" : "غير مسدد"}
                        </span>
                      </td>
                      <td>{row.createdByName ?? "—"}</td>
                      <td>
                        {paid ? (
                          "—"
                        ) : (
                          <button
                            type="button"
                            className="btn btn-ghost"
                            disabled={settlingFineId === row.id || loading}
                            onClick={() => void settleFine(row.id)}
                          >
                            {settlingFineId === row.id ? "جارٍ..." : "تسديد"}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  );
}
