import { Dimensions, Linking, NativeModules, Platform } from "react-native";

export type CaptureStatus = {
  blocked: boolean;
  overlay: boolean;
  multiWindow: boolean;
  pictureInPicture: boolean;
  splitScreen: boolean;
  services: { packageName: string; label: string }[];
};

type CaptureGuardNative = {
  getCaptureStatus?: () => Promise<{
    blocked?: boolean;
    overlay?: boolean;
    multiWindow?: boolean;
    pictureInPicture?: boolean;
    services?: { packageName: string; label: string }[];
  }>;
  openAccessibilitySettings?: () => Promise<boolean>;
  openOverlaySettings?: () => Promise<boolean>;
};

const empty: CaptureStatus = {
  blocked: false,
  overlay: false,
  multiWindow: false,
  pictureInPicture: false,
  splitScreen: false,
  services: []
};
const lastReportAt = new Map<string, number>();

function captureGuardModule(): CaptureGuardNative | undefined {
  return NativeModules.CaptureGuard as CaptureGuardNative | undefined;
}

/** تقسيم الشاشة / نافذة مصغّرة تقلّص نافذة الكابتن نفسها. */
export function isLikelySplitScreen(
  windowWidth = Dimensions.get("window").width,
  windowHeight = Dimensions.get("window").height
): boolean {
  if (Platform.OS !== "android") return false;
  const screen = Dimensions.get("screen");
  if (screen.width <= 0 || screen.height <= 0) return false;
  const widthRatio = windowWidth / screen.width;
  const heightRatio = windowHeight / screen.height;
  // تقسيم جانبي واضح فقط؛ عتبة الارتفاع منخفضة لتجنب لوحة المفاتيح/أشرطة النظام
  return widthRatio < 0.88 || heightRatio < 0.55;
}

export async function readCaptureStatus(): Promise<CaptureStatus> {
  if (Platform.OS !== "android") return empty;
  const splitScreen = isLikelySplitScreen();
  const mod = captureGuardModule();
  if (!mod?.getCaptureStatus) {
    return {
      ...empty,
      splitScreen,
      blocked: splitScreen
    };
  }
  try {
    const raw = await mod.getCaptureStatus();
    const services = Array.isArray(raw?.services)
      ? raw.services.filter((item) => item && typeof item.packageName === "string")
      : [];
    const overlay = raw?.overlay === true;
    const multiWindow = raw?.multiWindow === true;
    const pictureInPicture = raw?.pictureInPicture === true;
    // لا نحظر بسبب خدمات الوصول وحدها (كثير منها شرعي ويسبب إنذارًا كاذبًا)
    const blocked = overlay || multiWindow || pictureInPicture || splitScreen;
    return {
      blocked,
      overlay,
      multiWindow,
      pictureInPicture,
      splitScreen,
      services
    };
  } catch {
    return {
      ...empty,
      splitScreen,
      blocked: splitScreen
    };
  }
}

/** يفتح إعدادات إمكانية الوصول. */
export async function openCaptureAccessibilitySettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  const mod = captureGuardModule();
  try {
    if (mod?.openAccessibilitySettings) {
      await mod.openAccessibilitySettings();
      return;
    }
  } catch {
    /* fallback below */
  }
  await Linking.openSettings();
}

/** يفتح إعدادات الظهور فوق التطبيقات الأخرى (فقاعات/نوافذ عائمة). */
export async function openCaptureOverlaySettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  const mod = captureGuardModule();
  try {
    if (mod?.openOverlaySettings) {
      await mod.openOverlaySettings();
      return;
    }
  } catch {
    /* fallback below */
  }
  await Linking.openSettings();
}

export function captureBlockMessage(status: CaptureStatus): string | null {
  if (!status.blocked) return null;
  if (status.splitScreen || status.multiWindow || status.pictureInPicture) {
    return "يوجد تقسيم شاشة أو نافذة مصغّرة. أغلق التطبيق الآخر تمامًا واترك الكابتن بملء الشاشة.";
  }
  if (status.overlay) {
    return "يوجد تطبيق عائم فوق الشاشة (مثل واتساب أو نافذة منبثقة). أغلقه بالكامل ثم عد للكابتن.";
  }
  if (status.services.length > 0) {
    const names = status.services.map((item) => item.label || item.packageName).slice(0, 3).join("، ");
    return `أوقف خدمات إمكانية الوصول غير الضرورية (${names}) من الإعدادات، ثم عد للكابتن.`;
  }
  return "أغلق أي تطبيق مصغّر أو عائم فوق الكابتن ثم عد للعمل.";
}

export async function reportCaptureIfNeeded(
  accessToken: string,
  status: CaptureStatus,
  report: (kind: "overlay" | "accessibility", packages: string[]) => Promise<void>
): Promise<void> {
  const now = Date.now();
  const windowMs = 10 * 60 * 1000;
  if (status.overlay && now - (lastReportAt.get("overlay") ?? 0) > windowMs) {
    lastReportAt.set("overlay", now);
    await report("overlay", []).catch(() => {
      lastReportAt.delete("overlay");
    });
  }
  if (status.services.length > 0 && now - (lastReportAt.get("accessibility") ?? 0) > windowMs) {
    lastReportAt.set("accessibility", now);
    const names = status.services.map((item) => item.label || item.packageName);
    await report("accessibility", names).catch(() => {
      lastReportAt.delete("accessibility");
    });
  }
}
