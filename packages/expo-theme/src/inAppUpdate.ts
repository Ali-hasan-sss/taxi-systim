import { AppState, Linking, Platform } from "react-native";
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
  /** مسار ملف APK المحلي بعد اكتمال التحميل — لإعادة فتح التثبيت بدون إعادة تنزيل */
  localApkUri?: string | null;
};

export type InAppUpdateHandlers = {
  onProgress?: (progress: InAppUpdateProgress) => void;
};

export type InAppUpdateResult = {
  localApkUri: string;
  installedUiOpened: boolean;
};

const FLAG_GRANT_READ_URI_PERMISSION = 0x00000001;
const FLAG_ACTIVITY_CLEAR_TOP = 0x04000000;
const APK_MIME = "application/vnd.android.package-archive";

function report(onProgress: InAppUpdateHandlers["onProgress"], partial: InAppUpdateProgress) {
  onProgress?.(partial);
}

function androidPackageName(): string {
  return (
    Application.applicationId ||
    Constants.expoConfig?.android?.package ||
    Constants.easConfig?.projectId ||
    ""
  ).trim();
}

async function tryStart(action: string, params: IntentLauncher.IntentLauncherParams): Promise<boolean> {
  try {
    await IntentLauncher.startActivityAsync(action, params);
    return true;
  } catch {
    return false;
  }
}

/**
 * يفتح شاشة النظام للسماح لهذا التطبيق بتثبيت تطبيقات غير معروفة.
 * يجرّب عدة مسارات لأن بعض الأجهزة تتجاهل المسار الأول.
 */
export async function openUnknownSourcesSettings(): Promise<void> {
  if (Platform.OS !== "android") return;
  const pkg = androidPackageName();
  const packageData = pkg ? `package:${pkg}` : undefined;

  const opened =
    (await tryStart(IntentLauncher.ActivityAction.MANAGE_UNKNOWN_APP_SOURCES, {
      data: packageData
    })) ||
    (await tryStart("android.settings.MANAGE_UNKNOWN_APP_SOURCES", {
      data: packageData
    })) ||
    (await tryStart(IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS, {
      data: packageData
    })) ||
    (await tryStart(IntentLauncher.ActivityAction.SECURITY_SETTINGS, {}));

  if (opened) return;

  try {
    await Linking.openSettings();
  } catch {
    throw new Error(
      "تعذر فتح إعدادات التثبيت. من إعدادات الهاتف: التطبيقات ← هذا التطبيق ← تثبيت التطبيقات غير المعروفة ← السماح."
    );
  }
}

async function toContentUri(fileUri: string): Promise<string> {
  const { getContentUriAsync } = await import("expo-file-system/legacy");
  return getContentUriAsync(fileUri);
}

async function launchInstallIntent(contentUri: string): Promise<void> {
  const attempts: Array<{ action: string; params: IntentLauncher.IntentLauncherParams }> = [
    {
      action: "android.intent.action.VIEW",
      params: {
        data: contentUri,
        type: APK_MIME,
        flags: FLAG_GRANT_READ_URI_PERMISSION,
        category: "android.intent.category.DEFAULT"
      }
    },
    {
      action: "android.intent.action.INSTALL_PACKAGE",
      params: {
        data: contentUri,
        type: APK_MIME,
        flags: FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_CLEAR_TOP
      }
    },
    {
      action: "android.intent.action.VIEW",
      params: {
        data: contentUri,
        type: APK_MIME,
        flags: FLAG_GRANT_READ_URI_PERMISSION
      }
    }
  ];

  let lastError: unknown = null;
  for (const attempt of attempts) {
    try {
      await IntentLauncher.startActivityAsync(attempt.action, attempt.params);
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("تعذر فتح مثبّت النظام");
}

/**
 * يفتح مثبّت النظام لملف APK محلي.
 * يعيد false إذا لم تظهر شاشة التثبيت (غالباً بسبب منع «تثبيت تطبيقات غير معروفة»).
 */
export async function openAndroidApkInstaller(localApkUri: string): Promise<boolean> {
  if (Platform.OS !== "android") {
    throw new Error("التثبيت داخل التطبيق متاح على أندرويد فقط");
  }
  const fileUri = localApkUri.trim();
  if (!fileUri) throw new Error("ملف التحديث غير موجود");

  const { getInfoAsync } = await import("expo-file-system/legacy");
  const info = await getInfoAsync(fileUri);
  if (!info.exists) {
    throw new Error("ملف التحديث غير موجود — أعد التحميل");
  }

  const contentUri = await toContentUri(fileUri);

  let leftApp = false;
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "inactive" || state === "background") {
      leftApp = true;
    }
  });

  const startedAt = Date.now();
  try {
    await launchInstallIntent(contentUri);
  } finally {
    sub.remove();
  }

  const elapsed = Date.now() - startedAt;
  return leftApp || elapsed >= 900;
}

/**
 * تنزيل APK داخل التطبيق ثم فتح مثبّت النظام.
 * إن لم تظهر شاشة التثبيت يُرمى خطأ توضيحي مع الإبقاء على الملف محلياً عبر onProgress.localApkUri.
 */
export async function downloadAndInstallAndroidApk(
  downloadUrl: string,
  handlers: InAppUpdateHandlers = {}
): Promise<InAppUpdateResult> {
  if (Platform.OS !== "android") {
    throw new Error("التثبيت داخل التطبيق متاح على أندرويد فقط");
  }
  const url = downloadUrl.trim();
  if (!url) throw new Error("رابط التحديث غير متوفر");

  const { createDownloadResumable, documentDirectory, deleteAsync, getInfoAsync } = await import(
    "expo-file-system/legacy"
  );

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
    message: "جارٍ تحميل التحديث...",
    localApkUri: null
  });

  const resumable = createDownloadResumable(
    url,
    target,
    { cache: false },
    ({ totalBytesWritten, totalBytesExpectedToWrite }) => {
      const total = totalBytesExpectedToWrite > 0 ? totalBytesExpectedToWrite : 0;
      const percent = total > 0 ? Math.min(99, Math.round((totalBytesWritten / total) * 100)) : 0;
      report(handlers.onProgress, {
        phase: "downloading",
        percent,
        loadedBytes: totalBytesWritten,
        totalBytes: total,
        message: total > 0 ? `جارٍ التحميل ${percent}%` : "جارٍ التحميل...",
        localApkUri: null
      });
    }
  );

  const result = await resumable.downloadAsync();
  if (!result?.uri) {
    throw new Error("فشل تنزيل ملف التحديث");
  }

  const info = await getInfoAsync(result.uri);
  const size = info.exists && "size" in info ? Number(info.size) || 0 : 0;
  if (size > 0 && size < 50_000) {
    throw new Error("ملف التحديث تالف أو غير مكتمل — أعد المحاولة");
  }

  report(handlers.onProgress, {
    phase: "installing",
    percent: 100,
    loadedBytes: size,
    totalBytes: size,
    message: "اكتمل التحميل — جارٍ فتح التثبيت...",
    localApkUri: result.uri
  });

  const opened = await openAndroidApkInstaller(result.uri);
  if (!opened) {
    // افتح إعداد الإذن تلقائياً حتى لا يضيع المستخدم
    try {
      await openUnknownSourcesSettings();
    } catch {
      /* ignore — الرسالة أدناه كافية */
    }
    report(handlers.onProgress, {
      phase: "error",
      percent: 100,
      loadedBytes: size,
      totalBytes: size,
      message:
        "فعّل «السماح بتثبيت التطبيقات» لهذا التطبيق من الشاشة التي فُتحت، ثم ارجع واضغط «فتح التثبيت».",
      localApkUri: result.uri
    });
    throw new Error(
      "يلزم السماح بتثبيت التطبيقات من هذا المصدر ثم إعادة فتح التثبيت."
    );
  }

  report(handlers.onProgress, {
    phase: "done",
    percent: 100,
    loadedBytes: size,
    totalBytes: size,
    message: "اتبع شاشة النظام لإكمال التثبيت. إن لم تظهر، اضغط «السماح بالتثبيت» ثم «فتح التثبيت».",
    localApkUri: result.uri
  });

  return { localApkUri: result.uri, installedUiOpened: opened };
}

export function formatUpdateBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`;
}
