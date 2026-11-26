import { NativeModules, Platform } from "react-native";

export type CaptureStatus = {
  blocked: boolean;
  overlay: boolean;
  services: { packageName: string; label: string }[];
};

const empty: CaptureStatus = { blocked: false, overlay: false, services: [] };
const lastReportAt = new Map<string, number>();

export async function readCaptureStatus(): Promise<CaptureStatus> {
  if (Platform.OS !== "android") return empty;
  const mod = NativeModules.CaptureGuard as { getCaptureStatus?: () => Promise<CaptureStatus> } | undefined;
  if (!mod?.getCaptureStatus) return empty;
  try {
    const raw = await mod.getCaptureStatus();
    const services = Array.isArray(raw?.services)
      ? raw.services.filter((item) => item && typeof item.packageName === "string")
      : [];
    const overlay = raw?.overlay === true;
    return { blocked: overlay || services.length > 0, overlay, services };
  } catch {
    return empty;
  }
}

export function captureBlockMessage(status: CaptureStatus): string | null {
  if (!status.blocked) return null;
  if (status.services.length > 0) {
    const names = status.services.map((item) => item.label || item.packageName).slice(0, 3).join("، ");
    return `يوجد تطبيق يقرأ شاشة الطلبات ويضغط زر الاستلام (${names}). أوقفه من إعدادات إمكانية الوصول، ثم أعد المحاولة.`;
  }
  return "تم منع لمسة من تطبيق فوق الشاشة. أغلق تطبيق التقاط الطلبات ثم أعد المحاولة.";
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
