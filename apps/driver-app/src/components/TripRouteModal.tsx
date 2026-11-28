import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions
} from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { rtlText } from "../lib/rtl-text";
import { tripRouteMapDocument } from "./trip-route-map-document";

export type TripRoutePoint = { lat: number; lng: number; recordedAt?: string };

export type TripRouteData = {
  pickupAddress: string;
  dropoffAddress: string;
  driverName?: string | null;
  tripDistanceMeters?: number | null;
  points: TripRoutePoint[];
};

type Props = {
  open: boolean;
  onClose: () => void;
  summaryTitle?: string;
  loadRoute: () => Promise<TripRouteData>;
};

export function TripRouteModal({ open, onClose, summaryTitle, loadRoute }: Props) {
  const { theme } = useTheme();
  const { height } = useWindowDimensions();
  const webRef = useRef<WebView>(null);
  const [webReady, setWebReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<TripRouteData | null>(null);
  const html = useMemo(() => tripRouteMapDocument(), []);

  const styles = useThemedStyles((t) => ({
    backdrop: {
      flex: 1,
      backgroundColor: t.colors.overlayLight,
      justifyContent: "center" as const,
      paddingHorizontal: 16,
      paddingVertical: 24
    },
    card: {
      backgroundColor: t.colors.modalBg,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: t.colors.modalBorder,
      overflow: "hidden" as const,
      maxHeight: "100%" as const,
      direction: "rtl" as const
    },
    header: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: 1,
      borderBottomColor: t.colors.border
    },
    title: {
      flex: 1,
      color: t.colors.text,
      fontSize: 18,
      fontWeight: "800" as const,
      ...rtlText
    },
    closeBtn: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 10,
      backgroundColor: t.colors.buttonSecondaryBg
    },
    closeBtnText: {
      color: t.colors.buttonSecondaryText,
      fontWeight: "800" as const,
      fontSize: 14,
      ...rtlText
    },
    summary: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 8,
      color: t.colors.textSecondary,
      fontSize: 13,
      lineHeight: 20,
      ...rtlText
    },
    mapWrap: {
      height: Math.min(420, Math.max(280, height * 0.5)),
      marginHorizontal: 12,
      marginBottom: 12,
      borderRadius: 12,
      overflow: "hidden" as const,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: "#e8f0f7"
    },
    web: { flex: 1, backgroundColor: "transparent" },
    centerBox: {
      minHeight: 180,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      paddingHorizontal: 20,
      paddingVertical: 28
    },
    message: {
      color: t.colors.textSecondary,
      fontSize: 14,
      lineHeight: 22,
      textAlign: "center" as const,
      ...rtlText
    },
    error: {
      color: t.colors.danger,
      fontSize: 14,
      lineHeight: 22,
      textAlign: "center" as const,
      ...rtlText
    }
  }));

  const pushPath = useCallback((points: TripRoutePoint[]) => {
    const script = `window.postMessage(${JSON.stringify(
      JSON.stringify({ type: "setPath", points })
    )}, "*"); true;`;
    webRef.current?.injectJavaScript(script);
  }, []);

  useEffect(() => {
    if (!open) {
      setRoute(null);
      setError(null);
      setLoading(false);
      setWebReady(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loadRoute()
      .then((data) => {
        if (cancelled) return;
        setRoute(data);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : "تعذر تحميل مسار الرحلة");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, loadRoute]);

  useEffect(() => {
    if (!open || !webReady || !route?.points?.length) return;
    pushPath(route.points);
  }, [open, webReady, route, pushPath]);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string };
      if (msg.type === "ready") setWebReady(true);
    } catch {
      /* ignore */
    }
  };

  const distanceText =
    route?.tripDistanceMeters != null && Number.isFinite(route.tripDistanceMeters)
      ? `${(route.tripDistanceMeters / 1000).toFixed(2)} كم`
      : null;

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={styles.card} onPress={(e) => e.stopPropagation()}>
          <View style={styles.header}>
            <Text style={styles.title}>مسار الرحلة</Text>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
              accessibilityLabel="إغلاق"
            >
              <Text style={styles.closeBtnText}>إغلاق</Text>
            </Pressable>
          </View>

          {summaryTitle || route ? (
            <Text style={styles.summary}>
              {summaryTitle
                ? summaryTitle
                : `${route?.pickupAddress ?? ""} ← ${route?.dropoffAddress ?? ""}`}
              {route?.driverName ? ` · السائق: ${route.driverName}` : ""}
              {distanceText ? ` · المسافة: ${distanceText}` : ""}
            </Text>
          ) : null}

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={theme.colors.accent} />
              <Text style={[styles.message, { marginTop: 12 }]}>جاري تحميل المسار...</Text>
            </View>
          ) : error ? (
            <View style={styles.centerBox}>
              <Text style={styles.error}>{error}</Text>
            </View>
          ) : route && route.points.length > 0 ? (
            <View style={styles.mapWrap}>
              <WebView
                ref={webRef}
                originWhitelist={["*"]}
                source={{
                  html,
                  baseUrl: Platform.OS === "android" ? "https://localhost/" : undefined
                }}
                style={styles.web}
                onMessage={onMessage}
                onLoadEnd={() => setWebReady(true)}
                javaScriptEnabled
                domStorageEnabled
                mixedContentMode="always"
                setSupportMultipleWindows={false}
                scrollEnabled={false}
                bounces={false}
                overScrollMode="never"
                setBuiltInZoomControls={false}
                showsHorizontalScrollIndicator={false}
                showsVerticalScrollIndicator={false}
                androidLayerType="hardware"
              />
            </View>
          ) : (
            <View style={styles.centerBox}>
              <Text style={styles.message}>
                لا يوجد مسار مسجّل لهذه الرحلة. يُرسم المسار من حركة السائق بعد استلام الزبون.
              </Text>
            </View>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}
