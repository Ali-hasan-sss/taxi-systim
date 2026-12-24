import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { Linking, Modal, Platform, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { isAppVersionBelowMin } from "./ForceUpdateGate";
import {
  downloadAndInstallAndroidApk,
  openAndroidApkInstaller,
  openUnknownSourcesSettings,
  type InAppUpdateProgress
} from "./inAppUpdate";
import { UpdateProgressBar } from "./UpdateProgressBar";
import { useTheme, useThemedStyles } from "./ThemeProvider";
import { rtlText } from "./rtl";

type AppKind = "driver" | "coordinator";

type AppVersionPolicy = {
  minVersion: string;
  androidUrl: string;
  iosUrl: string;
  latestAndroidVersion?: string;
  latestAndroidNotes?: string;
  latestIosVersion?: string;
  latestIosNotes?: string;
};

type CheckStatus = "idle" | "checking" | "upToDate" | "available" | "error";

function dismissKey(app: AppKind, version: string) {
  return `optional-update-dismissed:${app}:${Platform.OS}:${version}`;
}

function pickLatest(policy: AppVersionPolicy) {
  if (Platform.OS === "ios") {
    return {
      version: (policy.latestIosVersion ?? "").trim(),
      notes: (policy.latestIosNotes ?? "").trim(),
      url: policy.iosUrl.trim() || policy.androidUrl.trim()
    };
  }
  return {
    version: (policy.latestAndroidVersion ?? "").trim(),
    notes: (policy.latestAndroidNotes ?? "").trim(),
    url: policy.androidUrl.trim() || policy.iosUrl.trim()
  };
}

async function fetchAppPolicy(apiBase: string, app: AppKind): Promise<AppVersionPolicy | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${apiBase.replace(/\/+$/, "")}/public/app-config`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<Record<AppKind, AppVersionPolicy>>;
    const policy = json[app];
    if (!policy || typeof policy.minVersion !== "string") return null;
    return policy;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** نافذة تحقق يدوي من التحديثات (من قائمة الحساب) — تتجاهل «لاحقًا» السابق */
export function ManualUpdateModal({
  visible,
  onClose,
  apiBase,
  app,
  currentVersion
}: {
  visible: boolean;
  onClose: () => void;
  apiBase: string;
  app: AppKind;
  currentVersion: string;
}) {
  const { theme } = useTheme();
  const [status, setStatus] = useState<CheckStatus>("idle");
  const [latestVersion, setLatestVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<InAppUpdateProgress | null>(null);
  const [localApkUri, setLocalApkUri] = useState<string | null>(null);

  const styles = useThemedStyles((t) => ({
    overlay: {
      flex: 1,
      backgroundColor: t.colors.overlay,
      justifyContent: "center" as const,
      paddingHorizontal: 20,
      direction: "rtl" as const
    },
    card: {
      backgroundColor: t.colors.surfaceGlass,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: t.colors.border,
      padding: 20
    },
    iconWrap: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: t.colors.surfaceMuted,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      alignSelf: "center" as const,
      marginBottom: 12
    },
    title: {
      fontSize: 20,
      fontWeight: "800" as const,
      color: t.colors.text,
      ...rtlText,
      textAlign: "center" as const
    },
    body: {
      marginTop: 8,
      fontSize: 14,
      lineHeight: 22,
      color: t.colors.textMuted,
      ...rtlText,
      textAlign: "center" as const
    },
    versions: {
      marginTop: 14,
      backgroundColor: t.colors.surfaceInset,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 14,
      padding: 12,
      gap: 8
    },
    versionRow: {
      flexDirection: "row-reverse" as const,
      justifyContent: "space-between" as const,
      gap: 12
    },
    versionLabel: {
      color: t.colors.textSubtle,
      fontSize: 13,
      fontWeight: "700" as const,
      ...rtlText
    },
    versionValue: {
      color: t.colors.text,
      fontSize: 13,
      fontWeight: "800" as const
    },
    primaryBtn: {
      marginTop: 16,
      backgroundColor: t.colors.primary,
      borderRadius: 14,
      paddingVertical: 14,
      alignItems: "center" as const
    },
    primaryBtnText: {
      color: t.colors.textInverse,
      fontSize: 15,
      fontWeight: "800" as const,
      ...rtlText
    },
    ghostBtn: {
      marginTop: 10,
      borderRadius: 14,
      paddingVertical: 12,
      alignItems: "center" as const,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceMuted
    },
    ghostBtnText: {
      color: t.colors.text,
      fontSize: 14,
      fontWeight: "700" as const,
      ...rtlText
    },
    linkBtn: {
      marginTop: 10,
      alignSelf: "center" as const
    },
    linkText: {
      color: t.colors.primary,
      fontSize: 13,
      fontWeight: "700" as const,
      ...rtlText
    }
  }));

  const resetTransient = useCallback(() => {
    setStatus("idle");
    setLatestVersion("");
    setNotes("");
    setDownloadUrl("");
    setErrorMessage("");
    setBusy(false);
    setProgress(null);
    setLocalApkUri(null);
  }, []);

  const runCheck = useCallback(async () => {
    setStatus("checking");
    setErrorMessage("");
    setProgress(null);
    setLocalApkUri(null);
    const policy = await fetchAppPolicy(apiBase, app);
    if (!policy) {
      setStatus("error");
      setErrorMessage("تعذر التحقق من التحديثات. تحقق من الاتصال وحاول مجددًا.");
      return;
    }

    const latest = pickLatest(policy);
    const candidateVersion = latest.version || policy.minVersion;
    const candidateUrl = latest.url || (Platform.OS === "ios" ? policy.iosUrl : policy.androidUrl).trim();

    if (!candidateVersion || candidateVersion === "0.0.0") {
      setStatus("upToDate");
      setLatestVersion(currentVersion);
      return;
    }

    if (!isAppVersionBelowMin(currentVersion, candidateVersion)) {
      setStatus("upToDate");
      setLatestVersion(candidateVersion);
      return;
    }

    if (!candidateUrl) {
      setStatus("error");
      setErrorMessage("يوجد تحديث لكن رابط التنزيل غير متوفر. تواصل مع الإدارة.");
      setLatestVersion(candidateVersion);
      return;
    }

    // إلغاء «لاحقًا» حتى يظهر الإشعار مرة أخرى إن أغلق النافذة
    try {
      await AsyncStorage.removeItem(dismissKey(app, candidateVersion));
    } catch {
      /* ignore */
    }

    setLatestVersion(candidateVersion);
    setNotes(latest.notes);
    setDownloadUrl(candidateUrl);
    setStatus("available");
  }, [apiBase, app, currentVersion]);

  useEffect(() => {
    if (!visible) {
      resetTransient();
      return;
    }
    void runCheck();
  }, [visible, resetTransient, runCheck]);

  const apkReady = Boolean(localApkUri || progress?.localApkUri);

  const startUpdate = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (Platform.OS === "android") {
        const existing = localApkUri || progress?.localApkUri || null;
        if (existing) {
          setProgress({
            phase: "installing",
            percent: 100,
            loadedBytes: 0,
            totalBytes: 0,
            message: "جارٍ فتح شاشة التثبيت...",
            localApkUri: existing
          });
          const opened = await openAndroidApkInstaller(existing);
          if (!opened) {
            try {
              await openUnknownSourcesSettings();
            } catch {
              /* ignore */
            }
            setProgress({
              phase: "error",
              percent: 100,
              loadedBytes: 0,
              totalBytes: 0,
              message:
                "فعّل «السماح» من شاشة الإعدادات التي فُتحت، ثم ارجع واضغط «فتح التثبيت».",
              localApkUri: existing
            });
            return;
          }
          setProgress({
            phase: "done",
            percent: 100,
            loadedBytes: 0,
            totalBytes: 0,
            message: "اتبع شاشة النظام لإكمال التثبيت",
            localApkUri: existing
          });
          return;
        }
        if (!downloadUrl) return;
        setProgress({
          phase: "downloading",
          percent: 0,
          loadedBytes: 0,
          totalBytes: 0,
          message: "جارٍ بدء التحميل..."
        });
        const result = await downloadAndInstallAndroidApk(downloadUrl, {
          onProgress: (p) => {
            setProgress(p);
            if (p.localApkUri) setLocalApkUri(p.localApkUri);
          }
        });
        setLocalApkUri(result.localApkUri);
      } else {
        if (!downloadUrl) return;
        await Linking.openURL(downloadUrl);
        setProgress({
          phase: "done",
          percent: 100,
          loadedBytes: 0,
          totalBytes: 0,
          message: "تم فتح رابط التحديث"
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "فشل التحديث";
      setProgress((prev) => ({
        phase: "error",
        percent: prev?.percent ?? 0,
        loadedBytes: prev?.loadedBytes ?? 0,
        totalBytes: prev?.totalBytes ?? 0,
        message,
        localApkUri: prev?.localApkUri ?? localApkUri
      }));
    } finally {
      setBusy(false);
    }
  };

  const iconName =
    status === "checking"
      ? "cloud-download-outline"
      : status === "upToDate"
        ? "checkmark-circle-outline"
        : status === "available"
          ? "cloud-upload-outline"
          : status === "error"
            ? "warning-outline"
            : "cloud-outline";

  const iconColor =
    status === "upToDate"
      ? theme.colors.success
      : status === "error"
        ? theme.colors.warning
        : theme.colors.primary;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.overlay} edges={["top", "bottom", "left", "right"]}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name={iconName} size={30} color={iconColor} />
          </View>
          <Text style={styles.title}>التحقق من التحديثات</Text>
          <Text style={styles.body}>
            {status === "checking"
              ? "جارٍ التحقق من وجود نسخة أحدث..."
              : status === "upToDate"
                ? "أنت على أحدث نسخة متاحة."
                : status === "available"
                  ? notes || "تتوفر نسخة أحدث. يمكنك تنزيلها وتثبيتها الآن."
                  : status === "error"
                    ? errorMessage || "حدث خطأ أثناء التحقق."
                    : ""}
          </Text>

          {status === "available" || status === "upToDate" ? (
            <View style={styles.versions}>
              <View style={styles.versionRow}>
                <Text style={styles.versionLabel}>نسختك الحالية</Text>
                <Text style={styles.versionValue}>{currentVersion || "—"}</Text>
              </View>
              <View style={styles.versionRow}>
                <Text style={styles.versionLabel}>
                  {status === "available" ? "النسخة المتاحة" : "أحدث نسخة"}
                </Text>
                <Text style={styles.versionValue}>{latestVersion || "—"}</Text>
              </View>
            </View>
          ) : null}

          {progress ? <UpdateProgressBar progress={progress} /> : null}

          {Platform.OS === "android" && status === "available" ? (
            <Pressable
              style={styles.ghostBtn}
              onPress={() => void openUnknownSourcesSettings()}
              disabled={busy}
            >
              <Text style={styles.ghostBtnText}>١) السماح بتثبيت التطبيقات (مطلوب)</Text>
            </Pressable>
          ) : null}

          {status === "available" ? (
            <Pressable
              style={[styles.primaryBtn, busy ? { opacity: 0.75 } : null]}
              onPress={() => void startUpdate()}
              disabled={busy}
            >
              <Text style={styles.primaryBtnText}>
                {busy
                  ? progress?.phase === "installing"
                    ? "جارٍ فتح التثبيت..."
                    : `جارٍ التحميل ${progress?.percent ?? 0}%`
                  : Platform.OS === "android"
                    ? apkReady
                      ? "٢) فتح التثبيت"
                      : "٢) تنزيل وتثبيت التحديث"
                    : "فتح رابط التحديث"}
              </Text>
            </Pressable>
          ) : null}

          {status === "error" ? (
            <Pressable
              style={[styles.primaryBtn, busy ? { opacity: 0.75 } : null]}
              onPress={() => void runCheck()}
              disabled={busy}
            >
              <Text style={styles.primaryBtnText}>إعادة المحاولة</Text>
            </Pressable>
          ) : null}

          <Pressable style={styles.ghostBtn} onPress={onClose} disabled={busy && status === "available"}>
            <Text style={styles.ghostBtnText}>{status === "available" && busy ? "جارٍ التحديث..." : "إغلاق"}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}
