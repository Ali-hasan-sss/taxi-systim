import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useEffect, useState } from "react";
import { Dimensions, Platform, Text, useWindowDimensions, View } from "react-native";
import { rtlText } from "../lib/rtl-text";

/**
 * بعض أجهزة الأندرويد تتجاهل resizeableActivity=false.
 * نكتشف تصغير النافذة عن الشاشة الكاملة ونمنع الاستخدام حتى يعود التطبيق ملء الشاشة.
 */
function isLikelySplitScreen(windowWidth: number, windowHeight: number): boolean {
  if (Platform.OS !== "android") return false;
  const screen = Dimensions.get("screen");
  if (screen.width <= 0 || screen.height <= 0) return false;

  const widthRatio = windowWidth / screen.width;
  const heightRatio = windowHeight / screen.height;
  // تقسيم جانبي: عرض النافذة ينخفض بوضوح.
  // تقسيم عمودي / نافذة عائمة مصغّرة: انخفاض الارتفاع بوضوح.
  // عتبة الارتفاع أعلى قليلاً لالتقاط النوافذ المنبثقة (Pop-up) دون اعتبار لوحة المفاتيح.
  return widthRatio < 0.9 || heightRatio < 0.62;
}

export function BlockSplitScreenOverlay() {
  const { theme } = useTheme();
  const window = useWindowDimensions();
  const [blocked, setBlocked] = useState(false);

  const styles = useThemedStyles((t) => ({
    overlay: {
      ...({
        position: "absolute" as const,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 9999,
        elevation: 9999,
        backgroundColor: t.colors.background,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        paddingHorizontal: 28
      } as const)
    },
    card: {
      width: "100%" as const,
      maxWidth: 420,
      backgroundColor: t.colors.surface,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: t.colors.border,
      paddingVertical: 28,
      paddingHorizontal: 22,
      gap: 12
    },
    title: {
      color: t.colors.text,
      fontSize: 20,
      fontWeight: "800" as const,
      ...rtlText
    },
    body: {
      color: t.colors.textMuted,
      fontSize: 15,
      lineHeight: 24,
      ...rtlText
    }
  }));

  useEffect(() => {
    setBlocked(isLikelySplitScreen(window.width, window.height));
  }, [window.height, window.width]);

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const onChange = () => {
      const win = Dimensions.get("window");
      setBlocked(isLikelySplitScreen(win.width, win.height));
    };
    const sub = Dimensions.addEventListener("change", onChange);
    return () => sub.remove();
  }, []);

  if (!blocked) return null;

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.card}>
        <Text style={styles.title}>الشاشة الكاملة مطلوبة</Text>
        <Text style={styles.body}>
          لا يمكن تشغيل تطبيق الكابتن مع تقسيم الشاشة أو نافذة عائمة مصغّرة. أغلق التطبيق
          الآخر أو وضع التقسيم، ثم أعد فتح الكابتن بملء الشاشة.
        </Text>
        <Text style={[styles.body, { color: theme.colors.warning }]}>
          هذا مطلوب لضمان عمل التتبع والإشعارات بشكل صحيح أثناء الرحلة.
        </Text>
      </View>
    </View>
  );
}
