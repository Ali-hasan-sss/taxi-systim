"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { BrandingSettingsCard } from "../../../components/branding-settings-card";
import { ConfirmModal } from "../../../components/confirm-modal";
import {
  api,
  CommissionSettingsConflictError,
  type BrandingSettings,
  type CommissionPaymentMode,
  type CommissionType,
  type PaymentModeSwitchPreview
} from "../../../lib/api";

const commissionTypeLabels: Record<CommissionType, string> = {
  PERCENTAGE: "نسبة مئوية",
  FIXED: "مبلغ ثابت لكل طلب"
};

const paymentModeLabels: Record<CommissionPaymentMode, string> = {
  POSTPAID: "ملحق الدفع",
  PREPAID: "مسبق الدفع"
};

function formatSyrianMoney(value: string | number): string {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return new Intl.NumberFormat("ar-SY", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);
}

export default function SettingsPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [commissionSaving, setCommissionSaving] = useState(false);
  const [versionsSaving, setVersionsSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [telegramSaving, setTelegramSaving] = useState(false);
  const [orderDraftPulseEnabled, setOrderDraftPulseEnabled] = useState(true);
  const [orderDraftPulseSaving, setOrderDraftPulseSaving] = useState(false);
  const [driverCancelFine, setDriverCancelFine] = useState("100");
  const [driverCancelFineSaving, setDriverCancelFineSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");

  const [commissionType, setCommissionType] = useState<CommissionType>("PERCENTAGE");
  const [commissionValue, setCommissionValue] = useState("0");
  const [commissionDebtLimit, setCommissionDebtLimit] = useState("2000");
  const [telegramMinFare, setTelegramMinFare] = useState("150");
  const [telegramPer100mFare, setTelegramPer100mFare] = useState("10");
  const [telegramBotEnabled, setTelegramBotEnabled] = useState(true);
  const [paymentMode, setPaymentMode] = useState<CommissionPaymentMode>("POSTPAID");
  const [savedPaymentMode, setSavedPaymentMode] = useState<CommissionPaymentMode>("POSTPAID");
  const [modeSwitchPreview, setModeSwitchPreview] = useState<PaymentModeSwitchPreview | null>(null);

  const [branding, setBranding] = useState<BrandingSettings | null>(null);
  const [driverMinVersion, setDriverMinVersion] = useState("0.0.0");
  const [driverAndroidUrl, setDriverAndroidUrl] = useState("");
  const [driverIosUrl, setDriverIosUrl] = useState("");
  const [coordinatorMinVersion, setCoordinatorMinVersion] = useState("0.0.0");
  const [coordinatorAndroidUrl, setCoordinatorAndroidUrl] = useState("");
  const [coordinatorIosUrl, setCoordinatorIosUrl] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const token = useMemo(() => {
    const raw = typeof window !== "undefined" ? localStorage.getItem("taxi_admin_session") : null;
    if (!raw) return null;
    try {
      return (JSON.parse(raw) as { accessToken: string }).accessToken;
    } catch {
      return null;
    }
  }, []);

  const handleSessionExpired = () => {
    api.clearSession();
    router.replace("/login");
  };

  useEffect(() => {
    const load = async () => {
      if (!token) {
        router.replace("/login");
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const [setting, versions, me, brand] = await Promise.all([
          api.getCommissionSettings(token),
          api.getAppVersionSettings(token),
          api.me(token),
          api.getBrandingSettings(token)
        ]);
        if (setting) {
          setCommissionType(setting.commissionType);
          setCommissionValue(String(setting.commissionValue ?? "0"));
          setCommissionDebtLimit(String(setting.commissionDebtLimit ?? "2000"));
          setTelegramMinFare(String(setting.telegramMinFare ?? "150"));
          setTelegramPer100mFare(String(setting.telegramPer100mFare ?? "10"));
          setTelegramBotEnabled(setting.telegramBotEnabled !== false);
          setOrderDraftPulseEnabled(setting.orderDraftPulseEnabled !== false);
          setDriverCancelFine(String(setting.driverCancelFine ?? "100"));
          const mode = setting.paymentMode === "PREPAID" ? "PREPAID" : "POSTPAID";
          setPaymentMode(mode);
          setSavedPaymentMode(mode);
        }
        setDriverMinVersion(versions.driverMinVersion || "0.0.0");
        setDriverAndroidUrl(versions.driverAndroidUrl || "");
        setDriverIosUrl(versions.driverIosUrl || "");
        setCoordinatorMinVersion(versions.coordinatorMinVersion || "0.0.0");
        setCoordinatorAndroidUrl(versions.coordinatorAndroidUrl || "");
        setCoordinatorIosUrl(versions.coordinatorIosUrl || "");
        setAdminName(me.fullName);
        setAdminEmail(me.email ?? "");
        setBranding(brand);
      } catch (err) {
        const message = err instanceof Error ? err.message : "تعذر تحميل الإعدادات";
        if (message === "SESSION_EXPIRED") {
          handleSessionExpired();
          return;
        }
        setError(message);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [router, token]);

  const submitProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const trimmedName = adminName.trim();
    if (trimmedName.length < 2) {
      setError("الاسم يجب أن يكون حرفين على الأقل.");
      return;
    }

    setProfileSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateAdminProfile(token, { fullName: trimmedName });
      setAdminName(updated.fullName);
      setNotice("تم تحديث اسم حساب الأدمن بنجاح.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تحديث الاسم";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setProfileSaving(false);
    }
  };

  const saveCommission = async (confirmZeroBalances = false) => {
    if (!token) return;
    const parsedValue = Number(commissionValue.trim().replace(",", "."));
    if (!Number.isFinite(parsedValue) || parsedValue < 0) {
      setError("قيمة العمولة يجب أن تكون رقمًا صالحًا غير سالب.");
      return;
    }
    const parsedDebtLimit = Number(commissionDebtLimit.trim().replace(",", "."));
    if (!Number.isFinite(parsedDebtLimit) || parsedDebtLimit < 0) {
      setError("الحد الأعلى للمبلغ المترتب يجب أن يكون رقمًا صالحًا غير سالب.");
      return;
    }
    setCommissionSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateCommissionSettings(token, {
        commissionType,
        commissionValue: parsedValue,
        commissionDebtLimit: parsedDebtLimit,
        paymentMode,
        confirmZeroBalances
      });
      const previousMode = savedPaymentMode;
      setCommissionType(updated.commissionType);
      setCommissionValue(String(updated.commissionValue ?? parsedValue));
      setCommissionDebtLimit(String(updated.commissionDebtLimit ?? parsedDebtLimit));
      const mode = updated.paymentMode === "PREPAID" ? "PREPAID" : "POSTPAID";
      setPaymentMode(mode);
      setSavedPaymentMode(mode);
      setModeSwitchPreview(null);
      setNotice(
        mode !== previousMode
          ? `تم تحديث إعدادات العمولة وتغيير وضع العمل إلى ${paymentModeLabels[mode]}.`
          : "تم تحديث إعدادات العمولة بنجاح."
      );
    } catch (err) {
      if (err instanceof CommissionSettingsConflictError) {
        setModeSwitchPreview(err.preview);
        setError(err.message);
        setCommissionSaving(false);
        return;
      }
      const message = err instanceof Error ? err.message : "فشل تحديث العمولة";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setCommissionSaving(false);
    }
  };

  const submitCommission = async (e: FormEvent) => {
    e.preventDefault();
    await saveCommission(false);
  };

  const submitDriverCancelFine = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const parsed = Number(driverCancelFine.trim().replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("غرامة الإلغاء يجب أن تكون رقمًا غير سالب.");
      return;
    }
    setDriverCancelFineSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateDriverCancelFine(token, parsed);
      setDriverCancelFine(String(updated.driverCancelFine ?? parsed));
      setNotice(parsed === 0 ? "تم إلغاء غرامة إلغاء الطلب." : "تم حفظ غرامة إلغاء الطلب.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تحديث غرامة الإلغاء";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setDriverCancelFineSaving(false);
    }
  };

  const toggleOrderDraftPulse = async () => {
    if (!token || orderDraftPulseSaving) return;
    const next = !orderDraftPulseEnabled;
    setOrderDraftPulseEnabled(next);
    setOrderDraftPulseSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateOrderDraftPulse(token, next);
      const enabled = updated.orderDraftPulseEnabled !== false;
      setOrderDraftPulseEnabled(enabled);
      setNotice(enabled ? "تم تفعيل وميض تجهيز الطلب عند السائقين." : "تم إيقاف وميض تجهيز الطلب.");
    } catch (err) {
      setOrderDraftPulseEnabled(!next);
      const message = err instanceof Error ? err.message : "فشل تحديث وميض تجهيز الطلب";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setOrderDraftPulseSaving(false);
    }
  };

  const submitTelegram = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    const parsedTelegramFare = Number(telegramMinFare.trim().replace(",", "."));
    if (!Number.isFinite(parsedTelegramFare) || parsedTelegramFare <= 0) {
      setError("أجرة أول 2 كم يجب أن تكون رقمًا أكبر من صفر.");
      return;
    }
    const parsedPer100m = Number(telegramPer100mFare.trim().replace(",", "."));
    if (!Number.isFinite(parsedPer100m) || parsedPer100m < 0) {
      setError("سعر كل 100 متر يجب أن يكون رقمًا غير سالب.");
      return;
    }
    setTelegramSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateTelegramSettings(token, {
        telegramMinFare: parsedTelegramFare,
        telegramPer100mFare: parsedPer100m,
        telegramBotEnabled
      });
      setTelegramMinFare(String(updated.telegramMinFare ?? parsedTelegramFare));
      setTelegramPer100mFare(String(updated.telegramPer100mFare ?? parsedPer100m));
      setTelegramBotEnabled(updated.telegramBotEnabled !== false);
      setNotice(updated.telegramBotEnabled === false ? "تم إيقاف البوت. الزبون يرى رسالة الصيانة." : "تم حفظ إعدادات بوت تيليغرام.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تحديث إعدادات البوت";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setTelegramSaving(false);
    }
  };

  const submitAppVersions = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setVersionsSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await api.updateAppVersionSettings(token, {
        driverMinVersion: driverMinVersion.trim() || "0.0.0",
        driverAndroidUrl: driverAndroidUrl.trim(),
        driverIosUrl: driverIosUrl.trim(),
        coordinatorMinVersion: coordinatorMinVersion.trim() || "0.0.0",
        coordinatorAndroidUrl: coordinatorAndroidUrl.trim(),
        coordinatorIosUrl: coordinatorIosUrl.trim()
      });
      setDriverMinVersion(updated.driverMinVersion);
      setDriverAndroidUrl(updated.driverAndroidUrl);
      setDriverIosUrl(updated.driverIosUrl);
      setCoordinatorMinVersion(updated.coordinatorMinVersion);
      setCoordinatorAndroidUrl(updated.coordinatorAndroidUrl);
      setCoordinatorIosUrl(updated.coordinatorIosUrl);
      setNotice("تم تحديث إعدادات نسخ التطبيقات. أي نسخة أقل من الحد الأدنى ستُوقف حتى التحديث.");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تحديث إعدادات النسخ";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setVersionsSaving(false);
    }
  };

  const submitPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (newPassword.length < 6) {
      setError("كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("تأكيد كلمة المرور غير مطابق.");
      return;
    }

    setPasswordSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.changePassword(token, { currentPassword, newPassword });
      api.clearSession();
      window.alert("تم تغيير كلمة المرور بنجاح. سجّل الدخول مجددًا.");
      router.replace("/login");
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل تغيير كلمة المرور";
      if (message === "SESSION_EXPIRED") {
        handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setPasswordSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="dashboard-page-loading">
        <span className="spinner-inline" aria-hidden />
        جاري تحميل الإعدادات...
      </div>
    );
  }

  return (
    <div className="dashboard-page">
      <section className="card settings-hero">
        <h2 className="settings-hero__title">إعدادات النظام</h2>
        <p className="settings-hero__text">
          من هنا يمكن للأدمن تعديل اسم حسابه، اسم التطبيق واللوجو وخلفيات التطبيقات، إعدادات العمولة، الحد الأدنى لنسخ التطبيقات، وتغيير كلمة المرور بشكل آمن.
        </p>
      </section>

      {error ? <p className="form-error">{error}</p> : null}
      {notice ? <p className="settings-notice">{notice}</p> : null}

      <section className="settings-grid">
        {token && branding ? (
          <BrandingSettingsCard
            token={token}
            branding={branding}
            onChange={setBranding}
            onNotice={(message) => {
              setError(null);
              setNotice(message);
            }}
            onError={(message) => {
              setNotice(null);
              setError(message || null);
            }}
            onSessionExpired={handleSessionExpired}
          />
        ) : null}

        <article className="card settings-card">
          <h3 className="settings-card__title">حساب الأدمن</h3>
          <p className="settings-card__hint">يظهر هذا الاسم في لوحة التحكم وعند تسجيل الدخول.</p>

          <form className="settings-form" onSubmit={submitProfile}>
            <label className="settings-field">
              <span>البريد الإلكتروني</span>
              <input className="input-styled" type="email" value={adminEmail} disabled />
            </label>

            <label className="settings-field">
              <span>الاسم الكامل</span>
              <input
                className="input-styled"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="اسم الأدمن"
                required
                minLength={2}
              />
            </label>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={profileSaving}>
                {profileSaving ? "جارٍ الحفظ..." : "حفظ الاسم"}
              </button>
            </div>
          </form>
        </article>

        <article className="card settings-card">
          <h3 className="settings-card__title">إعدادات العمولة</h3>
          <p className="settings-card__hint">
            تُستخدم هذه الإعدادات في حساب عمولة السائق عند إكمال الطلب، سواء كانت نسبة مئوية أو مبلغًا ثابتًا.
          </p>

          <form className="settings-form" onSubmit={submitCommission}>
            <label className="settings-field">
              <span>وضع عمل السائقين</span>
              <div className="select-wrap">
                <select
                  className="select-styled"
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as CommissionPaymentMode)}
                >
                  <option value="POSTPAID">{paymentModeLabels.POSTPAID}</option>
                  <option value="PREPAID">{paymentModeLabels.PREPAID}</option>
                </select>
                <span className="select-wrap__chevron">▼</span>
              </div>
            </label>

            <label className="settings-field">
              <span>نوع العمولة</span>
              <div className="select-wrap">
                <select
                  className="select-styled"
                  value={commissionType}
                  onChange={(e) => setCommissionType(e.target.value as CommissionType)}
                >
                  <option value="PERCENTAGE">{commissionTypeLabels.PERCENTAGE}</option>
                  <option value="FIXED">{commissionTypeLabels.FIXED}</option>
                </select>
                <span className="select-wrap__chevron">▼</span>
              </div>
            </label>

            <label className="settings-field">
              <span>{commissionType === "PERCENTAGE" ? "قيمة النسبة" : "قيمة المبلغ الثابت"}</span>
              <input
                className="input-styled"
                type="number"
                min="0"
                step="0.01"
                value={commissionValue}
                onChange={(e) => setCommissionValue(e.target.value)}
                placeholder={commissionType === "PERCENTAGE" ? "مثال: 10" : "مثال: 5000"}
              />
            </label>

            <label className="settings-field">
              <span>الحد الأعلى للمبلغ المترتب قبل إيقاف السائق</span>
              <input
                className="input-styled"
                type="number"
                min="0"
                step="0.01"
                value={commissionDebtLimit}
                onChange={(e) => setCommissionDebtLimit(e.target.value)}
                placeholder="مثال: 2000"
              />
            </label>

            <div className="settings-inline-note">
              {paymentMode === "PREPAID"
                ? "في وضع مسبق الدفع يُوقف السائق عن العمل عندما يصبح رصيده 0، ويجب شحن رصيده من صفحة الموظفين لمتابعة العمل. الرصيد يُخزَّن كعمولة سالبة لكن يُعرض للسائق كرصيد موجب."
                : "إذا تجاوز المبلغ المترتب على السائق هذا الحد يُوقف عن العمل فورًا، ويعود للعمل مباشرة بعد تسديد ما يُنزّله إلى الحد أو دونه. يمكن رفع أو خفض الحد لسائق معيّن من نموذج تعديل السائق، ومن لم يُحدَّد له حد خاص يُعامل بهذا الحد العام."}{" "}
              الوضع الحالي: <strong>{paymentModeLabels[savedPaymentMode]}</strong> ·{" "}
              <strong>{commissionTypeLabels[commissionType]}</strong>
              {paymentMode !== savedPaymentMode
                ? ` — سيتم التحويل إلى ${paymentModeLabels[paymentMode]} عند الحفظ.`
                : null}
            </div>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={commissionSaving}>
                {commissionSaving ? "جارٍ الحفظ..." : "حفظ العمولة"}
              </button>
            </div>
          </form>
        </article>

        <article className="card settings-card">
          <h3 className="settings-card__title">غرامة إلغاء الطلب</h3>
          <p className="settings-card__hint">
            تُسجَّل على السائق عندما يلغي طلباً بعد استلامه. ضع 0 لإلغاء الغرامة. إلغاء المنسق أو الأدمن لا يغرّم السائق.
          </p>
          <form className="settings-form" onSubmit={submitDriverCancelFine}>
            <label className="settings-field">
              <span>قيمة الغرامة (ل.س)</span>
              <input
                className="input-styled"
                type="number"
                min="0"
                step="1"
                value={driverCancelFine}
                onChange={(e) => setDriverCancelFine(e.target.value)}
                placeholder="مثال: 100"
              />
            </label>
            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={driverCancelFineSaving}>
                {driverCancelFineSaving ? "جارٍ الحفظ..." : "حفظ الغرامة"}
              </button>
            </div>
          </form>
        </article>

        <article className="card settings-card">
          <h3 className="settings-card__title">وميض تجهيز الطلب</h3>
          <p className="settings-card__hint">
            عند التفعيل يظهر وميض حول شعار تطبيق السائق بينما يجهّز أي منسق طلباً. عند الإيقاف يتوقف الوميض فوراً.
          </p>
          <div className="settings-field">
            <span>حالة الوميض</span>
            <label className="switch-row">
              <button
                type="button"
                className={`switch ${orderDraftPulseEnabled ? "switch--on" : ""}`}
                onClick={() => void toggleOrderDraftPulse()}
                disabled={orderDraftPulseSaving}
                aria-pressed={orderDraftPulseEnabled}
              >
                <span className="switch__thumb" />
              </button>
              <span>{orderDraftPulseSaving ? "جارٍ الحفظ..." : orderDraftPulseEnabled ? "مفعّل" : "متوقف"}</span>
            </label>
          </div>
        </article>

        <article className="card settings-card">
          <h3 className="settings-card__title">بوت تيليغرام</h3>
          <p className="settings-card__hint">
            تشغيل البوت وتسعير طلباته. عند الإيقاف يرى الزبون أن البوت في حالة صيانة، ويعود له تنبيه حين يُشغَّل من جديد.
          </p>

          <form className="settings-form" onSubmit={submitTelegram}>
            <div className="settings-field">
              <span>حالة البوت</span>
              <label className="switch-row">
                <button
                  type="button"
                  className={`switch ${telegramBotEnabled ? "switch--on" : ""}`}
                  onClick={() => setTelegramBotEnabled((value) => !value)}
                  aria-pressed={telegramBotEnabled}
                >
                  <span className="switch__thumb" />
                </button>
                <span>{telegramBotEnabled ? "يعمل" : "متوقف للصيانة"}</span>
              </label>
            </div>

            <label className="settings-field">
              <span>أجرة أول 2 كم</span>
              <small>أجرة الرحلة كاملة إذا كانت المسافة من استلام الزبون حتى التوصيل 2 كم أو أقل.</small>
              <input
                className="input-styled"
                type="number"
                min="1"
                step="1"
                value={telegramMinFare}
                onChange={(e) => setTelegramMinFare(e.target.value)}
                placeholder="مثال: 150"
              />
            </label>

            <label className="settings-field">
              <span>سعر كل 100 متر بعد 2 كم</span>
              <small>يُضاف لكل 100 متر تبدأ بعد أول 2 كم. مثال: 500 متر بسعر 10 تصبح 50، والمجموع مع 150 هو 200.</small>
              <input
                className="input-styled"
                type="number"
                min="0"
                step="1"
                value={telegramPer100mFare}
                onChange={(e) => setTelegramPer100mFare(e.target.value)}
                placeholder="مثال: 10"
              />
            </label>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={telegramSaving}>
                {telegramSaving ? "جارٍ الحفظ..." : "حفظ إعدادات البوت"}
              </button>
            </div>
          </form>
        </article>

        <article className="card settings-card settings-card--wide">
          <h3 className="settings-card__title">إيقاف التطبيق عند عدم التحديث</h3>
          <p className="settings-card__hint">
            إذا كانت نسخة تطبيق السائق أو المنسق أقل من الرقم أدناه يُوقف التطبيق بالكامل حتى يحدّث. استخدم{" "}
            <strong>0.0.0</strong> لتعطيل الإيقاف الإجباري لتطبيق معيّن. ضع رابط متجر بلاي أو ملف التحميل حتى يعمل زر
            «تحديث الآن».
          </p>

          <form className="settings-form" onSubmit={submitAppVersions}>
            <div className="settings-versions-grid">
              <div className="settings-versions-col">
                <h4 className="settings-versions-col__title">تطبيق السائق</h4>
                <label className="settings-field">
                  <span>الحد الأدنى للنسخة</span>
                  <input
                    className="input-styled"
                    value={driverMinVersion}
                    onChange={(e) => setDriverMinVersion(e.target.value)}
                    placeholder="مثال: 1.0.11"
                    dir="ltr"
                  />
                </label>
                <label className="settings-field">
                  <span>رابط أندرويد</span>
                  <input
                    className="input-styled"
                    value={driverAndroidUrl}
                    onChange={(e) => setDriverAndroidUrl(e.target.value)}
                    placeholder="https://play.google.com/store/apps/details?id=..."
                    dir="ltr"
                  />
                </label>
                <label className="settings-field">
                  <span>رابط آيفون</span>
                  <input
                    className="input-styled"
                    value={driverIosUrl}
                    onChange={(e) => setDriverIosUrl(e.target.value)}
                    placeholder="https://apps.apple.com/..."
                    dir="ltr"
                  />
                </label>
              </div>

              <div className="settings-versions-col">
                <h4 className="settings-versions-col__title">تطبيق المنسق</h4>
                <label className="settings-field">
                  <span>الحد الأدنى للنسخة</span>
                  <input
                    className="input-styled"
                    value={coordinatorMinVersion}
                    onChange={(e) => setCoordinatorMinVersion(e.target.value)}
                    placeholder="مثال: 1.0.15"
                    dir="ltr"
                  />
                </label>
                <label className="settings-field">
                  <span>رابط أندرويد</span>
                  <input
                    className="input-styled"
                    value={coordinatorAndroidUrl}
                    onChange={(e) => setCoordinatorAndroidUrl(e.target.value)}
                    placeholder="https://play.google.com/store/apps/details?id=..."
                    dir="ltr"
                  />
                </label>
                <label className="settings-field">
                  <span>رابط آيفون</span>
                  <input
                    className="input-styled"
                    value={coordinatorIosUrl}
                    onChange={(e) => setCoordinatorIosUrl(e.target.value)}
                    placeholder="https://apps.apple.com/..."
                    dir="ltr"
                  />
                </label>
              </div>
            </div>

            <div className="settings-inline-note">
              النسخة الحالية في المشروع: السائق <strong>1.0.11</strong> — المنسق <strong>1.0.15</strong>. ارفع الحد الأدنى
              بعد نشر نسخة جديدة لإيقاف النسخ القديمة.
            </div>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={versionsSaving}>
                {versionsSaving ? "جارٍ الحفظ..." : "حفظ إعدادات النسخ"}
              </button>
            </div>
          </form>
        </article>

        <article className="card settings-card">
          <h3 className="settings-card__title">تغيير كلمة المرور</h3>
          <p className="settings-card__hint">
            بعد تغيير كلمة المرور سيتم إنهاء الجلسة الحالية، وستحتاج إلى تسجيل الدخول مجددًا بكلمة المرور الجديدة.
          </p>

          <form className="settings-form" onSubmit={submitPassword}>
            <label className="settings-field">
              <span>كلمة المرور الحالية</span>
              <input
                className="input-styled"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="أدخل كلمة المرور الحالية"
                autoComplete="current-password"
              />
            </label>

            <label className="settings-field">
              <span>كلمة المرور الجديدة</span>
              <input
                className="input-styled"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="6 أحرف على الأقل"
                autoComplete="new-password"
              />
            </label>

            <label className="settings-field">
              <span>تأكيد كلمة المرور الجديدة</span>
              <input
                className="input-styled"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="أعد إدخال كلمة المرور الجديدة"
                autoComplete="new-password"
              />
            </label>

            <div className="settings-actions">
              <button type="submit" className="btn btn-primary" disabled={passwordSaving}>
                {passwordSaving ? "جارٍ التحديث..." : "تغيير كلمة المرور"}
              </button>
            </div>
          </form>
        </article>
      </section>

      <ConfirmModal
        open={Boolean(modeSwitchPreview)}
        title="تصفير أرصدة السائقين"
        description="سيتم تصفير جميع أرصدة السائقين مع تخزين جميع المستحقات والديون والتعويضات غير المستفادة في صفحة الديون والمستحقات."
        details={
          modeSwitchPreview
            ? [
                { label: "سائقون بأرصدة غير صفرية", value: String(modeSwitchPreview.nonzeroDriverCount) },
                { label: "إجمالي الديون", value: `${formatSyrianMoney(modeSwitchPreview.totalDebt)} ل.س` },
                {
                  label: "أرصدة مسبقة متبقية",
                  value: `${formatSyrianMoney(modeSwitchPreview.totalPrepaidCredit)} ل.س`
                },
                {
                  label: "تعويضات غير مستفادة",
                  value: `${formatSyrianMoney(modeSwitchPreview.unusedCompensationTotal)} ل.س`
                }
              ]
            : undefined
        }
        confirmLabel="تصفير الأرصدة وتغيير الوضع"
        cancelLabel="إلغاء"
        busy={commissionSaving}
        onConfirm={() => void saveCommission(true)}
        onCancel={() => {
          setModeSwitchPreview(null);
          setPaymentMode(savedPaymentMode);
          setError(null);
        }}
      />
    </div>
  );
}
