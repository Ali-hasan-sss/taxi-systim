import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useEffect, useState } from "react";
import { AppState, Dimensions, Platform, Pressable, Text, View } from "react-native";
import {
  captureBlockMessage,
  openCaptureOverlaySettings,
  readCaptureStatus,
  type CaptureStatus
} from "../lib/capture-guard";
import { rtlText } from "../lib/rtl-text";
import { useDriverStore } from "../store";

/**
 * يمنع العمل مع أي تطبيق مصغّر/عائم فوق الكابتن (واتساب وغيره)،
 * أو تقسيم الشاشة. لا يزول إلا بعد إغلاق التطبيق الآخر فعليًا.
 */
export function DriverForegroundWorkGuard() {
  const { theme } = useTheme();
  const isOnline = useDriverStore((s) => s.isOnline);
  const hasActiveOrder = useDriverStore((s) => s.hasActiveOrder);
  const [blocked, setBlocked] = useState(false);
  const [status, setStatus] = useState<CaptureStatus | null>(null);
  const [opening, setOpening] = useState(false);
  const [reason, setReason] = useState(
    "لا تسمح بتشغيل أي تطبيق مصغّر أو عائم فوق تطبيق الكابتن."
  );

  const styles = useThemedStyles((t) => ({
    overlay: {
      position: "absolute" as const,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex: 10001,
      elevation: 10001,
      backgroundColor: t.colors.background,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      paddingHorizontal: 22
    },
    card: {
      width: "100%" as const,
      maxWidth: 460,
      backgroundColor: t.colors.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.colors.border,
      paddingHorizontal: 18,
      paddingVertical: 22,
      gap: 12
    },
    title: {
      color: t.colors.text,
      fontSize: 20,
      fontWeight: "900" as const,
      ...rtlText
    },
    body: {
      color: t.colors.textMuted,
      fontSize: 15,
      lineHeight: 24,
      ...rtlText
    },
    reason: {
      color: t.colors.warning,
      fontSize: 14,
      lineHeight: 22,
      ...rtlText
    },
    actions: {
      marginTop: 4,
      gap: 8
    },
    action: {
      backgroundColor: t.colors.primary,
      borderRadius: 12,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      minHeight: 44,
      paddingHorizontal: 12
    },
    actionSecondary: {
      backgroundColor: t.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: t.colors.border
    },
    actionDisabled: {
      opacity: 0.7
    },
    actionText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText
    },
    actionSecondaryText: {
      color: t.colors.text,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText
    }
  }));

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const shouldCheck = isOnline || hasActiveOrder;
    if (!shouldCheck) {
      setBlocked(false);
      setStatus(null);
      return;
    }

    let cancelled = false;
    const checkNow = async () => {
      const next = await readCaptureStatus();
      if (cancelled) return;
      setStatus(next);
      setReason(
        captureBlockMessage(next) ??
          "لا تسمح بتشغيل أي تطبيق مصغّر أو عائم فوق تطبيق الكابتن."
      );
      setBlocked(Boolean(next.blocked));
    };

    void checkNow();
    const interval = setInterval(() => {
      void checkNow();
    }, 1500);
    const subApp = AppState.addEventListener("change", (next) => {
      if (next === "active") void checkNow();
    });
    const subDim = Dimensions.addEventListener("change", () => {
      void checkNow();
    });

    return () => {
      cancelled = true;
      clearInterval(interval);
      subApp.remove();
      subDim.remove();
    };
  }, [hasActiveOrder, isOnline]);

  const openOverlay = async () => {
    setOpening(true);
    try {
      await openCaptureOverlaySettings();
    } finally {
      setOpening(false);
    }
  };

  if (!blocked) return null;

  const showOverlayBtn = Boolean(
    status?.overlay || status?.multiWindow || status?.pictureInPicture || status?.splitScreen
  );

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.card}>
        <Text style={styles.title}>الشاشة الكاملة مطلوبة</Text>
        <Text style={styles.body}>
          لا تسمح بتشغيل أي تطبيق مصغّر أو عائم فوق تطبيق الكابتن (مثل واتساب أو نوافذ منبثقة)
          أثناء العمل.
        </Text>
        <Text style={styles.reason}>{reason}</Text>
        <Text style={[styles.body, { color: theme.colors.warning }]}>
          يبقى هذا التحذير حتى تغلق التطبيق الآخر تمامًا وتعود للكابتن بملء الشاشة.
        </Text>
        <View style={styles.actions}>
          {showOverlayBtn ? (
            <Pressable
              style={[styles.action, opening && styles.actionDisabled]}
              disabled={opening}
              onPress={() => void openOverlay()}
            >
              <Text style={styles.actionText}>
                {opening ? "جاري الفتح..." : "فتح إعدادات التطبيقات العائمة"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
