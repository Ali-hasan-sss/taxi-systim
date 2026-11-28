import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Platform, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { LiveDriverDto } from "../lib/api";
import { rtlText } from "../lib/rtl-text";
import { driversDistributionMapDocument } from "./drivers-distribution-map-document";

/** نفس مصدر البلاطات المجاني في FlyVan (OpenStreetMap). */
const OSM_TILE = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

type MapDriver = LiveDriverDto & { lat: number; lng: number };

type MapDriverPayload = {
  driverId: string;
  lat: number;
  lng: number;
  fullName: string;
  isBusy: boolean;
  selected: boolean;
};

function hasDriverLocation(driver: LiveDriverDto): driver is MapDriver {
  return (
    typeof driver.lat === "number" &&
    Number.isFinite(driver.lat) &&
    typeof driver.lng === "number" &&
    Number.isFinite(driver.lng) &&
    Math.abs(driver.lat) <= 90 &&
    Math.abs(driver.lng) <= 180
  );
}

function mapTileUrl(): string {
  const fromExtra = Constants.expoConfig?.extra?.mapTileUrlTemplate;
  if (typeof fromExtra === "string" && fromExtra.trim()) return fromExtra.trim();
  return OSM_TILE;
}

export function DriversDistributionMap(props: {
  drivers: LiveDriverDto[];
  selectedDriverId: string | null;
  selectedDriverFocusKey: number;
  onSelectDriver: (driver: LiveDriverDto) => void;
}) {
  const { drivers, selectedDriverId, selectedDriverFocusKey, onSelectDriver } = props;
  const { theme } = useTheme();
  const webRef = useRef<WebView>(null);
  const lastFocusKeyRef = useRef(0);
  const fittedRef = useRef(false);
  const [webReady, setWebReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const mapDrivers = useMemo(() => drivers.filter(hasDriverLocation), [drivers]);
  const tileUrl = useMemo(() => mapTileUrl(), []);
  const html = useMemo(() => driversDistributionMapDocument(tileUrl), [tileUrl]);

  const styles = useThemedStyles((t) => ({
    root: {
      flex: 1,
      overflow: "hidden" as const,
      borderRadius: 14,
      backgroundColor: t.colors.surfaceInset
    },
    web: {
      flex: 1,
      backgroundColor: "transparent"
    },
    loadingOverlay: {
      position: "absolute" as const,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: t.colors.surfaceInset
    },
    emptyHint: {
      position: "absolute" as const,
      left: 16,
      right: 16,
      bottom: 16,
      padding: 12,
      borderRadius: 12,
      backgroundColor: t.colors.surface,
      borderWidth: 1,
      borderColor: t.colors.border
    },
    emptyHintText: {
      color: t.colors.textMuted,
      fontSize: 13,
      textAlign: "center" as const,
      ...rtlText
    }
  }));

  const driversPayload = useMemo<MapDriverPayload[]>(
    () =>
      mapDrivers.map((driver) => ({
        driverId: driver.driverId,
        lat: driver.lat,
        lng: driver.lng,
        fullName: driver.fullName?.trim() || "سائق",
        isBusy: driver.isBusy === true,
        selected: driver.driverId === selectedDriverId
      })),
    [mapDrivers, selectedDriverId]
  );

  const inject = useCallback((script: string) => {
    webRef.current?.injectJavaScript(`${script}; true;`);
  }, []);

  useEffect(() => {
    if (!webReady) return;
    const shouldFit = !fittedRef.current && driversPayload.length > 0;
    if (shouldFit) fittedRef.current = true;
    inject(
      `window.setDrivers && window.setDrivers(${JSON.stringify(driversPayload)}, ${JSON.stringify({ fit: shouldFit })})`
    );
  }, [driversPayload, inject, webReady]);

  useEffect(() => {
    if (!webReady || !selectedDriverId) return;
    if (selectedDriverFocusKey === lastFocusKeyRef.current) return;
    lastFocusKeyRef.current = selectedDriverFocusKey;
    inject(`window.focusDriver && window.focusDriver(${JSON.stringify(selectedDriverId)})`);
  }, [inject, selectedDriverFocusKey, selectedDriverId, webReady]);

  const onMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        payload?: { driverId?: string };
      };
      if (msg.type === "boot" || msg.type === "ready") {
        setWebReady(true);
        setLoading(false);
        return;
      }
      if (msg.type === "select" && msg.payload?.driverId) {
        const driver = mapDrivers.find((item) => item.driverId === msg.payload?.driverId);
        if (driver) onSelectDriver(driver);
      }
    } catch {
      /* ignore */
    }
  };

  return (
    <View style={styles.root}>
      <WebView
        ref={webRef}
        originWhitelist={["*"]}
        source={{
          html,
          baseUrl: Platform.OS === "android" ? "https://localhost/" : undefined
        }}
        style={styles.web}
        onMessage={onMessage}
        onLoadEnd={() => {
          setWebReady(true);
          setLoading(false);
        }}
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
      {loading ? (
        <View style={styles.loadingOverlay} pointerEvents="none">
          <ActivityIndicator size="large" color={theme.colors.accent} />
        </View>
      ) : null}
      {!loading && mapDrivers.length === 0 ? (
        <View style={styles.emptyHint} pointerEvents="none">
          <Text style={styles.emptyHintText}>لا يوجد سائقون بموقع ظاهر على الخريطة حاليًا.</Text>
        </View>
      ) : null}
    </View>
  );
}
