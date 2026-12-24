import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme, useThemedStyles } from "@taxi/expo-theme";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, I18nManager, PanResponder, Text, View } from "react-native";
import { rtlText } from "../lib/rtl-text";

const HANDLE = 52;
const PAD = 4;
const COMPLETE_RATIO = 0.88;

export function SlideToAccept({
  disabled = false,
  busy = false,
  taken = false,
  onAccept
}: {
  disabled?: boolean;
  busy?: boolean;
  taken?: boolean;
  onAccept: () => void;
}) {
  const { theme } = useTheme();
  const rtl = I18nManager.isRTL;
  const [trackW, setTrackW] = useState(0);
  const drag = useRef(new Animated.Value(0)).current;
  const dragValue = useRef(0);
  const doneRef = useRef(false);
  const onAcceptRef = useRef(onAccept);
  onAcceptRef.current = onAccept;
  const disabledRef = useRef(disabled || busy || taken);
  disabledRef.current = disabled || busy || taken;

  const maxTravel = Math.max(0, trackW - HANDLE - PAD * 2);

  useEffect(() => {
    const id = drag.addListener(({ value }) => {
      dragValue.current = value;
    });
    return () => drag.removeListener(id);
  }, [drag]);

  useEffect(() => {
    if (!busy) {
      doneRef.current = false;
      Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 4, speed: 18 }).start();
    }
  }, [busy, drag]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabledRef.current && !doneRef.current,
        onMoveShouldSetPanResponder: (_e, g) =>
          !disabledRef.current && !doneRef.current && Math.abs(g.dx) > 3,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          drag.stopAnimation();
        },
        onPanResponderMove: (_e, g) => {
          if (disabledRef.current || doneRef.current || maxTravel <= 0) return;
          const raw = rtl ? -g.dx : g.dx;
          const next = Math.max(0, Math.min(maxTravel, raw));
          drag.setValue(next);
        },
        onPanResponderRelease: (_e, g) => {
          if (disabledRef.current || doneRef.current || maxTravel <= 0) return;
          const raw = rtl ? -g.dx : g.dx;
          const next = Math.max(0, Math.min(maxTravel, Math.max(dragValue.current, raw)));
          if (next >= maxTravel * COMPLETE_RATIO) {
            doneRef.current = true;
            Animated.timing(drag, {
              toValue: maxTravel,
              duration: 120,
              useNativeDriver: false
            }).start(() => {
              onAcceptRef.current();
            });
            return;
          }
          Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 6, speed: 16 }).start();
        }
      }),
    [drag, maxTravel, rtl]
  );

  const styles = useThemedStyles((t) => ({
    track: {
      width: "100%" as const,
      minHeight: 58,
      borderRadius: 29,
      backgroundColor: t.colors.primary,
      justifyContent: "center" as const,
      overflow: "hidden" as const,
      direction: "ltr" as const
    },
    trackTaken: {
      backgroundColor: t.colors.warning,
      alignItems: "center" as const
    },
    trackDisabled: {
      opacity: 0.65
    },
    label: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 15,
      textAlign: "center" as const,
      paddingHorizontal: HANDLE + 8,
      ...rtlText
    },
    hint: {
      position: "absolute" as const,
      top: 0,
      bottom: 0,
      left: rtl ? 12 : HANDLE + 10,
      right: rtl ? HANDLE + 10 : 12,
      justifyContent: "center" as const
    },
    handle: {
      position: "absolute" as const,
      top: PAD,
      width: HANDLE,
      height: HANDLE,
      borderRadius: HANDLE / 2,
      backgroundColor: t.colors.textInverse,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      shadowColor: t.colors.shadow,
      shadowOpacity: 0.2,
      shadowRadius: 6,
      shadowOffset: { width: 0, height: 2 },
      elevation: 4
    }
  }));

  if (taken) {
    return (
      <View style={[styles.track, styles.trackTaken, disabled && styles.trackDisabled]}>
        <Text style={styles.label}>تم استلامه من سائق آخر</Text>
      </View>
    );
  }

  const handleLeft = rtl
    ? Animated.subtract(trackW - HANDLE - PAD, drag)
    : Animated.add(PAD, drag);

  return (
    <View
      style={[styles.track, (disabled || busy) && styles.trackDisabled]}
      onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
      accessibilityRole="adjustable"
      accessibilityLabel="اسحب لاستلام الطلب"
    >
      <View style={styles.hint} pointerEvents="none">
        <Text style={styles.label}>{busy ? "جارٍ الاستلام..." : "اسحب للاستلام  ›"}</Text>
      </View>
      {trackW > 0 ? (
        <Animated.View
          {...pan.panHandlers}
          style={[
            styles.handle,
            rtl ? { right: undefined, left: handleLeft } : { left: handleLeft }
          ]}
        >
          {busy ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={28}
              color={theme.colors.primary}
            />
          )}
        </Animated.View>
      ) : null}
    </View>
  );
}
