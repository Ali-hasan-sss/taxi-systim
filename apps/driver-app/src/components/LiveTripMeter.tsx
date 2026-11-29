import {
  DISTANCE_FARE_DEFAULT_MIN,
  DISTANCE_FARE_DEFAULT_PER_100M,
  distanceTripFare
} from "@taxi/config";
import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { fetchDriverDistanceFareQuote } from "../lib/api";
import { rtlText } from "../lib/rtl-text";
import { getDriverSession } from "../lib/session";
import {
  readTripMeters,
  readTripPath,
  subscribeTripOdometer,
  type TripPathPoint
} from "../lib/trip-odometer";
import { tripRouteMapDocument } from "./trip-route-map-document";

type Props = {
  orderId: string;
};

function formatKm(meters: number): string {
  return (Math.max(0, meters) / 1000).toFixed(2);
}

function formatFare(amount: number): string {
  return new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 0 }).format(Math.round(amount));
}

/** كيلومتراج حي + أجرة تقديرية + خريطة مسار صغيرة أثناء الرحلة. */
export function LiveTripMeter({ orderId }: Props) {
  const { theme } = useTheme();
  const webRef = useRef<WebView>(null);
  const lastInjectedLenRef = useRef(0);
  const [webReady, setWebReady] = useState(false);
  const [meters, setMeters] = useState(0);
  const [points, setPoints] = useState<TripPathPoint[]>([]);
  const [minFare, setMinFare] = useState(DISTANCE_FARE_DEFAULT_MIN);
  const [per100m, setPer100m] = useState(DISTANCE_FARE_DEFAULT_PER_100M);
  const html = useMemo(() => tripRouteMapDocument(), []);

  const styles = useThemedStyles((t) => ({
    wrap: {
      marginTop: 4,
      marginBottom: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceCard,
      overflow: "hidden" as const
    },
    meterRow: {
      flexDirection: "row-reverse" as const,
      alignItems: "stretch" as const,
      gap: 1,
      backgroundColor: t.colors.border
    },
    meterCell: {
      flex: 1,
      backgroundColor: t.colors.surfaceCard,
      paddingVertical: 12,
      paddingHorizontal: 10,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 4
    },
    meterLabel: {
      color: t.colors.textMuted,
      fontSize: 12,
      fontWeight: "700" as const,
      ...rtlText
    },
    meterValue: {
      color: t.colors.text,
      fontSize: 26,
      fontWeight: "900" as const,
      fontVariant: ["tabular-nums"] as const,
      ...rtlText
    },
    meterUnit: {
      color: t.colors.primary,
      fontSize: 13,
      fontWeight: "800" as const,
      ...rtlText
    },
    fareValue: {
      color: t.colors.warning,
      fontSize: 26,
      fontWeight: "900" as const,
      fontVariant: ["tabular-nums"] as const,
      ...rtlText
    },
    hint: {
      paddingHorizontal: 12,
      paddingBottom: 8,
      color: t.colors.textMuted,
      fontSize: 11,
      lineHeight: 16,
      ...rtlText
    },
    mapWrap: {
      height: 168,
      borderTopWidth: 1,
      borderTopColor: t.colors.border,
      backgroundColor: "#e8f0f7"
    },
    web: { flex: 1, backgroundColor: "transparent" }
  }));

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const session = await getDriverSession();
        if (!session?.accessToken || cancelled) return;
        const quote = await fetchDriverDistanceFareQuote(session.accessToken);
        if (cancelled) return;
        if (Number.isFinite(quote.minFare) && quote.minFare > 0) setMinFare(quote.minFare);
        if (Number.isFinite(quote.per100mFare) && quote.per100mFare >= 0) {
          setPer100m(quote.per100mFare);
        }
      } catch {
        /* الإبقاء على الافتراضي */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    lastInjectedLenRef.current = 0;
    setMeters(0);
    setPoints([]);

    const apply = (nextMeters: number, nextPoints: TripPathPoint[]) => {
      setMeters(nextMeters);
      setPoints(nextPoints);
    };

    const unsub = subscribeTripOdometer((snapshot) => {
      if (!snapshot || snapshot.orderId !== orderId) {
        apply(0, []);
        return;
      }
      apply(snapshot.meters, snapshot.points);
    });

    // احتياط بعد العودة من الخلفية إن فاتت أحداث الاشتراك
    const poll = setInterval(() => {
      void Promise.all([readTripMeters(orderId), readTripPath(orderId)]).then(([m, p]) => {
        apply(m, p);
      });
    }, 2500);

    return () => {
      unsub();
      clearInterval(poll);
    };
  }, [orderId]);

  const pushPath = useCallback((nextPoints: TripPathPoint[]) => {
    const script = `window.postMessage(${JSON.stringify(
      JSON.stringify({ type: "setPath", points: nextPoints })
    )}, "*"); true;`;
    webRef.current?.injectJavaScript(script);
  }, []);

  useEffect(() => {
    if (!webReady || points.length === 0) return;
    // حدّث الخريطة عند تقدّم المسار (كل نقطتين على الأقل بعد البداية)
    if (
      lastInjectedLenRef.current > 0 &&
      points.length === lastInjectedLenRef.current
    ) {
      return;
    }
    if (
      lastInjectedLenRef.current > 1 &&
      points.length - lastInjectedLenRef.current < 2
    ) {
      return;
    }
    lastInjectedLenRef.current = points.length;
    pushPath(points);
  }, [points, pushPath, webReady]);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string };
      if (msg.type === "ready") setWebReady(true);
    } catch {
      /* ignore */
    }
  };

  const fare = distanceTripFare(meters, minFare, per100m);

  return (
    <View style={styles.wrap} accessibilityLabel="كيلومتراج الرحلة">
      <View style={styles.meterRow}>
        <View style={styles.meterCell}>
          <Text style={styles.meterLabel}>المسافة</Text>
          <Text style={styles.meterValue}>{formatKm(meters)}</Text>
          <Text style={styles.meterUnit}>كم</Text>
        </View>
        <View style={styles.meterCell}>
          <Text style={styles.meterLabel}>الأجرة الآن</Text>
          <Text style={[styles.fareValue, { color: theme.colors.warning }]}>{formatFare(fare)}</Text>
          <Text style={styles.meterUnit}>ل.س</Text>
        </View>
      </View>
      <Text style={styles.hint}>
        تحديث مباشر مثل عدّاد السيارة — الأجرة تقديرية وتُثبَّت عند إنهاء التوصيل
      </Text>
      <View style={styles.mapWrap}>
        <WebView
          ref={webRef}
          originWhitelist={["*"]}
          source={{ html }}
          style={styles.web}
          onMessage={onMessage}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="always"
          setSupportMultipleWindows={false}
          androidLayerType={Platform.OS === "android" ? "hardware" : undefined}
          allowsInlineMediaPlayback
        />
      </View>
    </View>
  );
}
