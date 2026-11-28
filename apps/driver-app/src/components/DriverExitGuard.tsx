import { useRouter, usePathname } from "expo-router";
import { useEffect } from "react";
import { BackHandler, Platform } from "react-native";
import { exitDriverAppAndStopTracking } from "../lib/exit-app";
import { feedback } from "../lib/feedback";
import { getDriverSession } from "../lib/session";

/**
 * عند ضغط رجوع أندرويد في الجذر: تأكيد الخروج وإيقاف التتبع بالخلفية.
 * داخل الشاشات الفرعية: رجوع عادي.
 */
export function DriverExitGuard() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (Platform.OS !== "android") return;

    const onBack = () => {
      if (router.canGoBack()) {
        router.back();
        return true;
      }

      // شاشات المصادقة لا تحتاج تأكيد إنهاء التتبع
      if (pathname.includes("login") || pathname.includes("change-password")) {
        return false;
      }

      void (async () => {
        const session = await getDriverSession();
        if (!session?.accessToken) {
          BackHandler.exitApp();
          return;
        }
        feedback.confirmExitApp(() => {
          void exitDriverAppAndStopTracking().then((result) => {
            if (result === "tracking-stopped") {
              feedback.info(
                "تم إيقاف التتبع في الخلفية. أغلق التطبيق من مبدّل التطبيقات إن رغبت.",
                "تم إيقاف التتبع"
              );
            }
          });
        });
      })();

      return true;
    };

    const sub = BackHandler.addEventListener("hardwareBackPress", onBack);
    return () => sub.remove();
  }, [pathname, router]);

  return null;
}
