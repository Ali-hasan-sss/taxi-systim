import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useCallback, useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDriverStore } from "../store";
import { rtlText } from "./rtl-text";

export type FeedbackTone = "success" | "error" | "warning" | "info";

type DialogState =
  | {
      variant: "confirm";
      title: string;
      body: string;
      cancelLabel: string;
      confirmLabel: string;
      destructive: boolean;
      tone?: FeedbackTone;
      onConfirm: () => void;
    }
  | {
      variant: "alert";
      tone: FeedbackTone;
      title: string;
      body: string;
    }
  | {
      variant: "tripFare";
      title: string;
      distanceKm: string | null;
      fareText: string;
    };

type ToastState = { tone: FeedbackTone; title: string; body: string };

let setDialogGlobal: ((d: DialogState | null) => void) | null = null;
let setToastGlobal: ((t: ToastState | null) => void) | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function openDialog(next: DialogState) {
  setDialogGlobal?.(next);
}

function closeDialog() {
  setDialogGlobal?.(null);
}

function showToast(next: ToastState, durationMs = 2000) {
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  setToastGlobal?.(next);
  toastTimer = setTimeout(() => {
    setToastGlobal?.(null);
    toastTimer = null;
  }, durationMs);
}

/**
 * نوافذ موحّدة (تأكيد / تنبيه مع «موافق») — يجب تضمين `<FeedbackHost />` في الجذر.
 */
export function FeedbackHost() {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const cardMaxWidth = Math.min(400, width - 48);
  const styles = useThemedStyles((t) => ({
    backdrop: {
      flex: 1,
      backgroundColor: t.colors.overlayLight,
      justifyContent: "center" as const,
      alignItems: "center" as const,
      paddingHorizontal: 24
    },
    toastOverlay: {
      flex: 1,
      justifyContent: "flex-start" as const,
      alignItems: "center" as const,
      paddingHorizontal: 12,
      backgroundColor: "transparent"
    },
    toastBanner: {
      width: "100%",
      maxWidth: 520,
      backgroundColor: t.colors.modalBg,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderWidth: 1,
      borderColor: t.colors.modalBorder,
      borderTopWidth: 3,
      direction: "rtl" as const,
      shadowColor: t.colors.shadow,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.18,
      shadowRadius: 8,
      elevation: 6
    },
    toastTitle: {
      fontSize: 13,
      fontWeight: "800" as const,
      color: t.colors.text,
      ...rtlText,
      lineHeight: 18
    },
    toastBody: {
      marginTop: 2,
      fontSize: 12,
      lineHeight: 17,
      color: t.colors.textSecondary,
      ...rtlText
    },
    card: {
      width: "100%",
      backgroundColor: t.colors.modalBg,
      borderRadius: 16,
      paddingVertical: 22,
      paddingHorizontal: 20,
      borderWidth: 1,
      borderColor: t.colors.modalBorder,
      borderLeftWidth: 4,
      direction: "rtl" as const,
      alignItems: "stretch" as const,
      shadowColor: t.colors.shadow,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.4,
      shadowRadius: 16,
      elevation: 12
    },
    title: {
      fontSize: 18,
      fontWeight: "800" as const,
      color: t.colors.text,
      ...rtlText,
      marginBottom: 12,
      lineHeight: 26
    },
    body: {
      fontSize: 15,
      lineHeight: 24,
      color: t.colors.textSecondary,
      ...rtlText,
      marginBottom: 22
    },
    actionsRow: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      gap: 10,
      justifyContent: "flex-start" as const,
      marginTop: 4
    },
    btnSecondary: {
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 12,
      backgroundColor: t.colors.buttonSecondaryBg,
      minWidth: 108,
      alignItems: "flex-start" as const
    },
    btnSecondaryText: {
      color: t.colors.buttonSecondaryText,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText
    },
    btnDanger: {
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 12,
      backgroundColor: t.colors.dangerBg,
      minWidth: 128,
      alignItems: "flex-start" as const
    },
    btnDangerText: {
      color: t.colors.dangerText,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText
    },
    btnPrimary: {
      paddingVertical: 12,
      paddingHorizontal: 18,
      borderRadius: 12,
      backgroundColor: t.colors.primary,
      minWidth: 108,
      alignItems: "flex-start" as const
    },
    btnPrimaryFull: {
      marginTop: 4,
      paddingVertical: 14,
      paddingHorizontal: 20,
      borderRadius: 12,
      backgroundColor: t.colors.primary,
      alignItems: "flex-start" as const
    },
    btnPrimaryText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 16,
      ...rtlText
    },
    tripFareIntro: {
      fontSize: 15,
      lineHeight: 24,
      color: t.colors.textSecondary,
      ...rtlText,
      marginBottom: 16
    },
    tripFareStats: {
      flexDirection: "row" as const,
      gap: 10,
      marginBottom: 22
    },
    tripFareStat: {
      flex: 1,
      backgroundColor: t.colors.buttonSecondaryBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.colors.borderStrong,
      paddingVertical: 14,
      paddingHorizontal: 10,
      alignItems: "center" as const
    },
    tripFareStatLabel: {
      fontSize: 13,
      fontWeight: "700" as const,
      color: t.colors.textSecondary,
      ...rtlText,
      marginBottom: 8
    },
    tripFareStatValue: {
      fontSize: 22,
      fontWeight: "900" as const,
      color: t.colors.text,
      ...rtlText,
      textAlign: "center" as const
    },
    tripFareStatValueAccent: {
      color: t.colors.success
    },
    pressed: {
      opacity: 0.88
    }
  }));

  useEffect(() => {
    setDialogGlobal = setDialog;
    setToastGlobal = setToast;
    return () => {
      setDialogGlobal = null;
      setToastGlobal = null;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
    };
  }, []);

  const onBackdropPress = useCallback(() => {
    closeDialog();
  }, []);

  const handleConfirm = useCallback(() => {
    if (dialog?.variant !== "confirm") return;
    const fn = dialog.onConfirm;
    closeDialog();
    fn();
  }, [dialog]);

  const handleAlertOk = useCallback(() => {
    closeDialog();
  }, []);

  const toneAccent: Record<FeedbackTone, string> = {
    success: theme.colors.success,
    error: theme.colors.danger,
    warning: theme.colors.warning,
    info: theme.colors.info
  };

  const toastNode = toast ? (
    <Modal visible transparent animationType="fade" statusBarTranslucent>
      <View
        style={[styles.toastOverlay, { paddingTop: Math.max(insets.top, 8) + 8 }]}
        pointerEvents="box-none"
      >
        <View style={[styles.toastBanner, { borderTopColor: toneAccent[toast.tone] }]}>
          <Text style={styles.toastTitle}>{toast.title}</Text>
          {toast.body ? (
            <Text style={styles.toastBody} numberOfLines={3}>
              {toast.body}
            </Text>
          ) : null}
        </View>
      </View>
    </Modal>
  ) : null;

  if (!dialog) return toastNode;

  const accent =
    dialog.variant === "alert"
      ? toneAccent[dialog.tone]
      : dialog.variant === "tripFare"
        ? toneAccent.success
        : dialog.tone
          ? toneAccent[dialog.tone]
          : dialog.destructive
            ? theme.colors.danger
            : theme.colors.primary;

  return (
    <>
      {toastNode}
      <Modal
        visible
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeDialog}
      >
        <Pressable
          style={styles.backdrop}
          onPress={onBackdropPress}
          accessibilityLabel="إغلاق"
        >
          <Pressable
            style={[styles.card, { maxWidth: cardMaxWidth, borderLeftColor: accent }]}
            onPress={(e) => e.stopPropagation()}
          >
            <Text style={styles.title}>{dialog.title}</Text>
            {dialog.variant === "tripFare" ? (
              <>
                <Text style={styles.tripFareIntro}>تم احتساب الأجرة تلقائياً حسب المسافة المقطوعة</Text>
                <View style={styles.tripFareStats}>
                  <View style={styles.tripFareStat}>
                    <Text style={styles.tripFareStatLabel}>المسافة</Text>
                    <Text style={styles.tripFareStatValue}>
                      {dialog.distanceKm ?? "—"}
                    </Text>
                  </View>
                  <View style={styles.tripFareStat}>
                    <Text style={styles.tripFareStatLabel}>الأجرة</Text>
                    <Text style={[styles.tripFareStatValue, styles.tripFareStatValueAccent]}>
                      {dialog.fareText}
                    </Text>
                  </View>
                </View>
              </>
            ) : (
              <Text style={styles.body}>{dialog.body}</Text>
            )}

            {dialog.variant === "confirm" ? (
              <View style={styles.actionsRow}>
                <Pressable
                  onPress={closeDialog}
                  style={({ pressed }) => [styles.btnSecondary, pressed && styles.pressed]}
                  accessibilityRole="button"
                >
                  <Text style={styles.btnSecondaryText}>{dialog.cancelLabel}</Text>
                </Pressable>
                <Pressable
                  onPress={handleConfirm}
                  style={({ pressed }) => [
                    dialog.destructive ? styles.btnDanger : styles.btnPrimary,
                    pressed && styles.pressed
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={dialog.destructive ? styles.btnDangerText : styles.btnPrimaryText}>
                    {dialog.confirmLabel}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                onPress={handleAlertOk}
                style={({ pressed }) => [styles.btnPrimaryFull, pressed && styles.pressed]}
                accessibilityRole="button"
              >
                <Text style={styles.btnPrimaryText}>موافق</Text>
              </Pressable>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

export const feedback = {
  success(message: string, title = "تم") {
    openDialog({ variant: "alert", tone: "success", title, body: message });
  },
  error(message: string, title = "خطأ") {
    openDialog({ variant: "alert", tone: "error", title, body: message });
  },
  warning(message: string, title = "تنبيه") {
    openDialog({ variant: "alert", tone: "warning", title, body: message });
  },
  info(message: string, title: string) {
    openDialog({ variant: "alert", tone: "info", title, body: message });
  },

  /** إشعار رفيع أعلى الشاشة يختفي تلقائياً */
  toast(message: string, title = "تم", tone: FeedbackTone = "success") {
    showToast({ tone, title, body: message }, 2000);
  },

  /** ملخص بارز للمسافة والأجرة بعد إكمال طلب مسعر آلياً */
  tripFareSummary(opts: { distanceKm: string | null; fareText: string }) {
    openDialog({
      variant: "tripFare",
      title: "انتهت الرحلة — التسعير الآلي",
      distanceKm: opts.distanceKm,
      fareText: opts.fareText
    });
  },

  /** تأكيد إلغاء الطلب من السائق مع الغرامة التي حددها الأدمن */
  confirmDriverCancelOrder(fineAmount: number, onConfirm: () => void) {
    const fine = Number.isFinite(fineAmount) && fineAmount > 0 ? fineAmount : 0;
    openDialog({
      variant: "confirm",
      title: "تأكيد إلغاء الطلب",
      body:
        fine > 0
          ? `سيتم تغريمك بمبلغ ${fine} ل.س في حال إلغاء الطلب`
          : "سيتم إلغاء الطلب وإعادته إلى غرفة الطلبات دون غرامة",
      cancelLabel: "تراجع",
      confirmLabel: "إلغاء الطلب",
      destructive: true,
      tone: "warning",
      onConfirm
    });
  },

  confirmArchiveChat(onConfirm: () => void) {
    openDialog({
      variant: "confirm",
      title: "أرشفة المحادثة",
      body:
        "ستختفي المحادثة من قائمتك ومن قوائم السائقين والمنسقين، وستُحفظ في أرشيف المحادثات لدى الأدمن للمراجعة فقط.\n\nلن تتمكن من إرسال رسائل جديدة فيها. هل تريد المتابعة؟",
      cancelLabel: "إلغاء",
      confirmLabel: "أرشفة",
      destructive: true,
      tone: "warning",
      onConfirm
    });
  },

  /** خروج من التطبيق مع إنهاء التتبع في الخلفية */
  confirmExitApp(onConfirm: () => void) {
    const hasActiveOrder = useDriverStore.getState().hasActiveOrder === true;
    openDialog({
      variant: "confirm",
      title: "الخروج من التطبيق",
      body: hasActiveOrder
        ? "لديك طلب نشط حاليًا. بالخروج سيتم إيقاف التتبع في الخلفية ولن يظهر موقعك للمنسق. هل تريد الخروج وإنهاء التتبع؟"
        : "هل تريد الخروج من التطبيق؟\n\nسيتم إيقاف التتبع في الخلفية ولن يظهر موقعك للمنسق حتى تعيد فتح التطبيق وبدء العمل.",
      cancelLabel: "البقاء",
      confirmLabel: "خروج وإنهاء التتبع",
      destructive: true,
      tone: "warning",
      onConfirm
    });
  }
};
