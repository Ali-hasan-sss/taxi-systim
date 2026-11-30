import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Application from "expo-application";
import * as IntentLauncher from "expo-intent-launcher";

export type InAppUpdatePhase = "idle" | "downloading" | "installing" | "done" | "error";

export type InAppUpdateProgress = {
  phase: InAppUpdatePhase;
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  message: string;
};

export type InAppUpdateHandlers = {
  onProgress?: (progress: InAppUpdateProgress) => void;
};

function report(
  onProgress: InAppUpdateHandlers["onProgress"],
  partial: InAppUpdateProgress
) {
  onProgress?.(partial);
}

function androidPackageName(): string {
  return Application.applicationId || Constants.expoConfig?.android?.package || "";
}

/** يفتح إعداد السماح بتثبيت التطبيقات من هذا المصدر */
export async function openUnknownSourcesSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  const pkg = androidPackageName();
  try {
    await IntentLauncher.startActivityAsync("android.settings.MANAGE_UNKNOWN_APP_SOURCES", {
      data: pkg ? `package:${pkg}` : undefined
    });
  } catch {
    try {
      await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, {
        data: pkg ? `package:${pkg}` : undefined
      });
    } catch {
      /* ignore */
    }
  }
}

/**
 * تنزيل APK داخل التطبيق ثم فتح مثبّت النظام تلقائيًا.
 * ملاحظة: أندرويد يتطلب موافقة المستخدم مرة في شاشة التثبيت النظامية.
 */
export async function downloadAndInstallAndroidApk(
  downloadUrl: string,
  handlers: InAppUpdateHandlers = {}
): Promise<void> {
  if (Platform.OS !== "android") {
    throw new Error("التثبيت داخل التطبيق متاح على أندرويد فقط");
  }
  const url = downloadUrl.trim();
  if (!url) throw new Error("رابط التحديث غير متوفر");

  const {
    createDownloadResumable,
    documentDirectory,
    getContentUriAsync,
    deleteAsync
  } = await import("expo-file-system/legacy");

  if (!documentDirectory) {
    throw new Error("تعذر الوصول لمجلد التخزين");
  }

  const target = `${documentDirectory}app-update.apk`;
  try {
    await deleteAsync(target, { idempotent: true });
  } catch {
    /* ignore */
  }

  report(handlers.onProgress, {
    phase: "downloading",
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    message: "جارٍ تحميل التحديث..."
  });

  const resumable = createDownloadResumable(
    url,
    target,
    { cache: false },
    ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
      const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : 0;
      const percent =
        total > 0 ? Math.min(99, Math.round((totalBytesWritten / total) * 100)) : 0;
      report(handlers.onProgress, {
        phase: "downloading",
        percent,
        loadedBytes: totalBytesWritten,
        totalBytes: total,
        message: total > 0 ? `جارٍ التحميل ${percent}%` : "جارٍ التحميل..."
      });
    }
  );

  const result = await resumable.downloadAsync();
  if (!result?.uri) {
    throw new Error("فشل تنزيل ملف التحديث");
  }

  report(handlers.onProgress, {
    phase: "installing",
    percent: 100,
    loadedBytes: result.headers ? Number(result.headers["Content-Length"] ?? 0) || 0 : 0,
    totalBytes: 0,
    message: "اكتمل التحميل — جارٍ فتح التثبيت..."
  });

  const contentUri = await getContentUriAsync(result.uri);
  try {
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
      data: contentUri,
      flags: 1,
      type: "application/vnd.android.package-archive"
    });
  } catch {
    // بعض الأجهزة تفضّل INSTALL_PACKAGE
    await IntentLauncher.startActivityAsync("android.intent.action.INSTALL_PACKAGE", {
      data: contentUri,
      flags: 1
    });
  }

  report(handlers.onProgress, {
    phase: "done",
    percent: 100,
    loadedBytes: 0,
    totalBytes: 0,
    message: "اتبع شاشة النظام لإكمال التثبيت"
  });
}

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}
