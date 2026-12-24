import Ionicons from "@expo/vector-icons/Ionicons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useState } from "react";
import { AppState, Linking, Platform, Pressable, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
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

/**
 * بانر تحديث اختياري: تنزيل وتثبيت داخل التطبيق على أندرويد مع شريط تقدم.
 */
export function OptionalUpdateBanner({
  apiBase,
  app,
  currentVersion
}: {
  apiBase: string;
  app: AppKind;
  currentVersion: string;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(false);
  const [latestVersion, setLatestVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [downloadUrl, setDownloadUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<InAppUpdateProgress | null>(null);
  const [localApkUri, setLocalApkUri] = useState<string | null>(null);

  const styles = useThemedStyles((t) => ({
    wrap: {
      position: "absolute" as const,
      left: 12,
      right: 12,
      zIndex: 1200,
      elevation: 1200
    },
    card: {
      backgroundColor: t.colors.surfaceGlass,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderTopColor: t.colors.primary,
      borderTopWidth: 3,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8,
      shadowColor: t.colors.shadow,
      shadowOpacity: 0.12,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 }
    },
    head: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 10
    },
    titleRow: {
      flex: 1,
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      gap: 8
    },
    title: {
      flex: 1,
      color: t.colors.text,
      fontSize: 14,
      fontWeight: "800" as const,
      ...rtlText
    },
    body: {
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      ...rtlText
    },
    actions: {
      flexDirection: "row-reverse" as const,
      gap: 8,
      marginTop: 2
    },
    primary: {
      flex: 1,
      backgroundColor: t.colors.primary,
      borderRadius: 12,
      minHeight: 40,
      alignItems: "center" as const,
      justifyContent: "center" as const
    },
    primaryText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 13,
      ...rtlText
    },
    ghost: {
      paddingHorizontal: 12,
      borderRadius: 12,
      minHeight: 40,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceMuted
    },
    ghostText: {
      color: t.colors.text,
      fontWeight: "700" as const,
      fontSize: 13,
      ...rtlText
    },
    linkBtn: {
      alignSelf: "flex-start" as const,
      paddingVertical: 4
    },
    linkText: {
      color: t.colors.primary,
      fontSize: 12,
      fontWeight: "700" as const,
      ...rtlText
    }
  }));

  const check = useCallback(async () => {
    if (busy) return;
    const policy = await fetchAppPolicy(apiBase, app);
    if (!policy) {
      setVisible(false);
      return;
    }
    if (isAppVersionBelowMin(currentVersion, policy.minVersion)) {
      setVisible(false);
      return;
    }
    const latest = pickLatest(policy);
    if (!latest.version || !latest.url) {
      setVisible(false);
      return;
    }
    if (!isAppVersionBelowMin(currentVersion, latest.version)) {
      setVisible(false);
      return;
    }
    try {
      const dismissed = await AsyncStorage.getItem(dismissKey(app, latest.version));
      if (dismissed === "1") {
        setVisible(false);
        return;
      }
    } catch {
      /* ignore */
    }
    setLatestVersion(latest.version);
    setNotes(latest.notes);
    setDownloadUrl(latest.url);
    setVisible(true);
  }, [apiBase, app, currentVersion, busy]);

  useEffect(() => {
    void check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    const interval = setInterval(() => {
      void check();
    }, 60_000);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [check]);

  const dismiss = async () => {
    if (busy) return;
    if (latestVersion) {
      try {
        await AsyncStorage.setItem(dismissKey(app, latestVersion), "1");
      } catch {
        /* ignore */
      }
    }
    setVisible(false);
    setProgress(null);
  };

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

  const apkReady = Boolean(localApkUri || progress?.localApkUri);

  if (!visible) return null;

  return (
    <View style={[styles.wrap, { top: Math.max(insets.top, 8) + 6 }]} pointerEvents="box-none">
      <View style={styles.card}>
        <View style={styles.head}>
          <View style={styles.titleRow}>
            <Ionicons name="cloud-download-outline" size={20} color={theme.colors.primary} />
            <Text style={styles.title}>يتوفر تحديث جديد {latestVersion}</Text>
          </View>
          {!busy ? (
            <Pressable onPress={() => void dismiss()} hitSlop={10} accessibilityLabel="إخفاء">
              <Ionicons name="close" size={20} color={theme.colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <Text style={styles.body}>
          {notes ||
            (Platform.OS === "android"
              ? "سيتم تنزيل التحديث وتثبيتُه من داخل التطبيق. قد يطلب النظام موافقتك مرة واحدة."
              : "نسخة أحدث متاحة. على آيفون يتم فتح رابط التحديث المعتمد.")}
        </Text>
        {progress ? <UpdateProgressBar progress={progress} /> : null}
        {Platform.OS === "android" && (progress?.phase === "error" || apkReady || visible) ? (
          <Pressable style={styles.linkBtn} onPress={() => void openUnknownSourcesSettings()}>
            <Text style={styles.linkText}>السماح بتثبيت التطبيقات (إعداد مطلوب)</Text>
          </Pressable>
        ) : null}
        <View style={styles.actions}>
          <Pressable
            style={[styles.primary, busy ? { opacity: 0.75 } : null]}
            onPress={() => void startUpdate()}
            disabled={busy}
          >
            <Text style={styles.primaryText}>
              {busy
                ? progress?.phase === "installing"
                  ? "جارٍ فتح التثبيت..."
                  : `تحميل ${progress?.percent ?? 0}%`
                : Platform.OS === "android"
                  ? apkReady
                    ? "فتح التثبيت"
                    : "تحديث الآن"
                  : "فتح رابط التحديث"}
            </Text>
          </Pressable>
          {!busy ? (
            <Pressable style={styles.ghost} onPress={() => void dismiss()}>
              <Text style={styles.ghostText}>لاحقًا</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
