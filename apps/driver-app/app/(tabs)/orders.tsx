import { themedRefreshProps, useTheme, useThemedStyles } from "@taxi/expo-theme";
import Ionicons from "@expo/vector-icons/Ionicons";
import * as Location from "expo-location";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  Text,
  View
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { DriverOrdersSkeleton } from "../../src/components/driver-skeletons";
import { DriverTabScreen } from "../../src/components/DriverScreenBackground";
import { DriverOrderCard } from "../../src/components/DriverOrderCard";
import { SlideToAccept } from "../../src/components/SlideToAccept";
import { LiveTripMeter } from "../../src/components/LiveTripMeter";
import { useDriverSocket } from "../../src/driver-socket-context";
import {
  type DriverOrderRow,
  type DriverSocketOrderPayload,
  driverAcceptOrder,
  driverReportCaptureAlert,
  driverCompleteOrder,
  driverCancelOrder,
  driverMarkCustomerBoarded,
  driverNotifyAtCustomer,
  fetchDriverOrderRoom,
  fetchDriverProfile,
  socketPayloadToDriverOrderRow
} from "../../src/lib/api";
import { SOCKET_EVENTS } from "../../src/lib/socket-events";
import { clearDriverSession, getDriverSession } from "../../src/lib/session";
import { isDriverLocationReady, requestDriverLocationAccess } from "../../src/lib/location-access";
import { tryStartDriverWork } from "../../src/lib/start-work";
import { useDriverStore } from "../../src/store";
import { rtlText } from "../../src/lib/rtl-text";
import { driverTabBarOuterHeight } from "../../src/lib/tab-bar-inset";
import { playDriverOrderPushSound } from "../../src/lib/order-push-sound";
import { playOrderResumedSound } from "../../src/lib/order-resumed-sound";
import { chatRoomHref, getOrderChatRoom } from "../../src/lib/chat";
import { feedback } from "../../src/lib/feedback";
import { readGpsFix } from "../../src/lib/gps-fix";
import { beginTripOdometer, clearTripOdometer, noteTripMovement, readTripMeters, readTripPath } from "../../src/lib/trip-odometer";
import { captureBlockMessage, readCaptureStatus, reportCaptureIfNeeded } from "../../src/lib/capture-guard";

function authFailureMessage(msg: string): boolean {
  return /Unauthorized|غير مصرح|Forbidden|401|403|تجديد الجلسة|انتهت صلاحية الجلسة|Invalid refresh/i.test(msg);
}

function isEnRouteToCustomer(status: string): boolean {
  return status === "EN_ROUTE_TO_CUSTOMER" || status === "ACCEPTED" || status === "ARRIVED";
}

const DELIVER_WAIT_MS = 3 * 60 * 1000;

function remainingDeliverWaitMs(startedAt: string | null | undefined, nowMs: number): number {
  if (!startedAt) return 0;
  const started = Date.parse(startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, DELIVER_WAIT_MS - (nowMs - started));
}

function formatWaitClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatDistanceAr(meters: number): string {
  const safe = Math.max(0, Math.round(meters));
  if (safe < 1000) return `${safe} متر`;
  const km = Math.floor(safe / 1000);
  const rem = safe % 1000;
  if (rem === 0) return `${km} كم`;
  return `${km} كم و ${rem} متر`;
}

function cleanPlacePart(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, " ").trim() ?? "";
  if (text.length < 2 || /^[\d\s\-/]+$/.test(text)) return null;
  return text;
}

/** اسم المكان أو أقرب شارع/حي من مزوّد خرائط الجهاز. */
async function describeDriverPlace(lat: number, lng: number): Promise<string | null> {
  try {
    const [place] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
    if (!place) return null;
    const seen = new Set<string>();
    const parts: string[] = [];
    for (const raw of [place.name, place.street, place.district, place.subregion, place.city, place.region]) {
      const text = cleanPlacePart(raw);
      if (!text) continue;
      const key = text.toLocaleLowerCase("ar");
      if (seen.has(key)) continue;
      seen.add(key);
      parts.push(text);
    }
    return parts.length > 0 ? parts.join("، ").slice(0, 180) : null;
  } catch {
    return null;
  }
}

export default function DriverOrdersTab() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const isOnline = useDriverStore((s) => s.isOnline);
  const workBlocked = useDriverStore((s) => s.workBlocked);
  const workBlockMessage = useDriverStore((s) => s.workBlockMessage);
  const setRoomPendingCount = useDriverStore((s) => s.setRoomPendingCount);
  const setTelegramTripOrderId = useDriverStore((s) => s.setTelegramTripOrderId);
  const setHasActiveOrder = useDriverStore((s) => s.setHasActiveOrder);
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

  const [inProgress, setInProgress] = useState<DriverOrderRow | null>(null);
  const [pending, setPending] = useState<DriverOrderRow[]>([]);
  const [takenHighlightIds, setTakenHighlightIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionOrderId, setActionOrderId] = useState<string | null>(null);
  const [arriving, setArriving] = useState(false);
  const [expandedPendingIds, setExpandedPendingIds] = useState<Set<string>>(() => new Set());
  const [cancelFine, setCancelFine] = useState(100);
  const [allowTapAccept, setAllowTapAccept] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const { socket, myDriverId, socketConnected } = useDriverSocket();

  const inProgressRef = useRef<DriverOrderRow | null>(null);
  const myDriverIdRef = useRef<string | null>(null);
  const pendingRef = useRef<DriverOrderRow[]>([]);
  const takenTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  inProgressRef.current = inProgress;
  myDriverIdRef.current = myDriverId;
  pendingRef.current = pending;

  const goToLogin = useCallback(async () => {
    await clearDriverSession();
    router.replace("/login");
  }, [router]);

  const clearTakenTimer = useCallback((orderId: string) => {
    const timer = takenTimersRef.current.get(orderId);
    if (timer) {
      clearTimeout(timer);
      takenTimersRef.current.delete(orderId);
    }
  }, []);

  const scheduleTakenRemoval = useCallback((orderId: string) => {
    if (!pendingRef.current.some((o) => o.id === orderId)) return;

    setTakenHighlightIds((prev) => {
      if (prev.has(orderId)) return prev;
      const next = new Set(prev);
      next.add(orderId);
      return next;
    });

    clearTakenTimer(orderId);
    const timer = setTimeout(() => {
      setPending((prev) => prev.filter((o) => o.id !== orderId));
      setTakenHighlightIds((prev) => {
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      setExpandedPendingIds((prev) => {
        if (!prev.has(orderId)) return prev;
        const next = new Set(prev);
        next.delete(orderId);
        return next;
      });
      takenTimersRef.current.delete(orderId);
    }, 2000);
    takenTimersRef.current.set(orderId, timer);
  }, [clearTakenTimer]);

  useEffect(() => {
    return () => {
      for (const timer of takenTimersRef.current.values()) clearTimeout(timer);
      takenTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (inProgress?.status !== "STARTED") return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [inProgress?.id, inProgress?.status, inProgress?.startedAt]);

  useEffect(() => {
    const tracking = inProgress?.status === "STARTED" ? inProgress.id : null;
    setTelegramTripOrderId(tracking);
  }, [inProgress?.id, inProgress?.status, setTelegramTripOrderId]);

  useEffect(() => {
    if (loading && !inProgress) return;
    setHasActiveOrder(inProgress != null);
  }, [inProgress, loading, setHasActiveOrder]);

  const loadRoom = useCallback(async (isPull = false) => {
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    if (isPull) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const [room, profile] = await Promise.all([
        fetchDriverOrderRoom(session.accessToken),
        fetchDriverProfile(session.accessToken).catch(() => null)
      ]);
      if (profile) setAllowTapAccept(Boolean(profile.allowTapAccept));
      for (const timer of takenTimersRef.current.values()) clearTimeout(timer);
      takenTimersRef.current.clear();
      setTakenHighlightIds(new Set());
      setInProgress(room.inProgress);
      setPending(room.pending);
      if (typeof room.cancelFine === "number" && Number.isFinite(room.cancelFine) && room.cancelFine >= 0) {
        setCancelFine(room.cancelFine);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "حدث خطأ";
      setError(msg);
      if (authFailureMessage(msg)) await goToLogin();
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [goToLogin]);

  const loadRoomRef = useRef(loadRoom);
  loadRoomRef.current = loadRoom;

  useFocusEffect(
    useCallback(() => {
      void loadRoom(false);
    }, [loadRoom])
  );

  useEffect(() => {
    setRoomPendingCount(pending.length);
  }, [pending.length, setRoomPendingCount]);

  useEffect(() => {
    if (!isOnline) {
      for (const timer of takenTimersRef.current.values()) clearTimeout(timer);
      takenTimersRef.current.clear();
      setTakenHighlightIds(new Set());
      setPending([]);
    }
  }, [isOnline]);

  const wasOnlineRef = useRef(isOnline);
  useEffect(() => {
    if (!wasOnlineRef.current && isOnline) {
      void loadRoomRef.current(false);
    }
    wasOnlineRef.current = isOnline;
  }, [isOnline]);

  useEffect(() => {
    if (!socket || !myDriverId) return;

    const onNewOrder = (raw: unknown) => {
      if (!isOnlineRef.current) return;
      if (inProgressRef.current) return;
      const p = raw as DriverSocketOrderPayload;
      if (!p?.orderId) return;
      if (p.driverId) return;
      if (p.status && p.status !== "PENDING") return;
      const row = socketPayloadToDriverOrderRow(p);
      setPending((prev) => {
        if (prev.some((o) => o.id === row.id)) return prev;
        // الطلبات الجديدة في الأسفل حتى لا تزيح القائمة وتسبب استلام طلب خاطئ
        return [...prev, row];
      });
    };

    const onAssigned = (raw: unknown) => {
      const p = raw as DriverSocketOrderPayload;
      if (!p?.orderId) return;
      if (myDriverIdRef.current && p.driverId === myDriverIdRef.current) {
        void playDriverOrderPushSound("ORDER_ASSIGNED");
        for (const timer of takenTimersRef.current.values()) clearTimeout(timer);
        takenTimersRef.current.clear();
        setTakenHighlightIds(new Set());
        setPending([]);
        void loadRoomRef.current(false);
        return;
      }
      // سائق آخر استلم الطلب — أبقِ البطاقة ثانيتين بإطار برتقالي ثم أزلها
      scheduleTakenRemoval(p.orderId);
    };

    const onPendingCancelled = (raw: unknown) => {
      const id = typeof raw === "object" && raw !== null && "orderId" in raw ? (raw as { orderId: string }).orderId : null;
      if (typeof id === "string") {
        clearTakenTimer(id);
        setPending((prev) => prev.filter((o) => o.id !== id));
        setTakenHighlightIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    };

    const onOrderStatusUpdated = (raw: unknown) => {
      const p = raw as { orderId?: string; driverId?: string | null; status?: string };
      const mine = Boolean(myDriverIdRef.current && p?.driverId === myDriverIdRef.current);
      const wasMine = Boolean(p?.orderId && inProgressRef.current?.id === p.orderId);
      if (!mine && !wasMine) return;
      if (p.status === "EN_ROUTE_TO_CUSTOMER") {
        void playOrderResumedSound();
      }
      void loadRoomRef.current(false);
    };

    socket.on(SOCKET_EVENTS.NEW_ORDER, onNewOrder);
    socket.on(SOCKET_EVENTS.ORDER_ASSIGNED, onAssigned);
    socket.on(SOCKET_EVENTS.ORDER_PENDING_CANCELLED, onPendingCancelled);
    socket.on(SOCKET_EVENTS.ORDER_STATUS_UPDATED, onOrderStatusUpdated);

    return () => {
      socket.off(SOCKET_EVENTS.NEW_ORDER, onNewOrder);
      socket.off(SOCKET_EVENTS.ORDER_ASSIGNED, onAssigned);
      socket.off(SOCKET_EVENTS.ORDER_PENDING_CANCELLED, onPendingCancelled);
      socket.off(SOCKET_EVENTS.ORDER_STATUS_UPDATED, onOrderStatusUpdated);
    };
  }, [socket, myDriverId, scheduleTakenRemoval, clearTakenTimer]);

  useEffect(() => {
    let stopped = false;
    const scan = async () => {
      const session = await getDriverSession();
      if (!session?.accessToken || stopped) return;
      const capture = await readCaptureStatus();
      if (!capture.blocked || stopped) return;
      void reportCaptureIfNeeded(session.accessToken, capture, (kind, packages) =>
        driverReportCaptureAlert(session.accessToken, kind, packages)
      );
    };
    void scan();
    const timer = setInterval(() => void scan(), 25_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  const togglePendingExpanded = (orderId: string) => {
    setExpandedPendingIds((prev) => {
      const next = new Set(prev);
      if (next.has(orderId)) next.delete(orderId);
      else next.add(orderId);
      return next;
    });
  };

  const onAccept = async (orderId: string) => {
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    const capture = await readCaptureStatus();
    const captureMessage = captureBlockMessage(capture);
    if (captureMessage) {
      void reportCaptureIfNeeded(session.accessToken, capture, (kind, packages) =>
        driverReportCaptureAlert(session.accessToken, kind, packages)
      );
      Alert.alert("تم منع الاستلام", captureMessage);
      return;
    }
    setActionOrderId(orderId);
    setError(null);
    try {
      const row = await driverAcceptOrder(session.accessToken, orderId);
      for (const timer of takenTimersRef.current.values()) clearTimeout(timer);
      takenTimersRef.current.clear();
      setTakenHighlightIds(new Set());
      setInProgress(row);
      setPending([]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "تعذر استلام الطلب";
      const takenByOther =
        /تم استلام الطلب من سائق آخر|قبِلَه سائق آخر|غير متاح|409/i.test(msg);
      if (takenByOther) {
        Alert.alert("تنبيه", "لقد تم استلام الطلب من سائق آخر");
        scheduleTakenRemoval(orderId);
      } else {
        setError(msg);
        Alert.alert("تعذر القبول", msg);
        if (authFailureMessage(msg)) await goToLogin();
        else void loadRoom(false);
      }
    } finally {
      setActionOrderId(null);
    }
  };

  const onArriveAtCustomer = async (orderId: string) => {
    const access = await requestDriverLocationAccess();
    if (!isDriverLocationReady(access)) {
      Alert.alert("الموقع مطلوب", "فعّل الموقع حتى نُبلغ المنسق بمكانك الحقيقي.");
      return;
    }
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    setArriving(true);
    setError(null);
    try {
      const fix = await readGpsFix();
      if (!fix) {
        throw new Error("تعذر قراءة موقع GPS. عطّل الـ VPN وفعّل الموقع بدقة عالية ثم أعد المحاولة.");
      }
      const placeName = await describeDriverPlace(fix.lat, fix.lng);
      const row = await driverNotifyAtCustomer(
        session.accessToken,
        orderId,
        fix.lat,
        fix.lng,
        placeName
      );
      setInProgress(row);
      feedback.toast("تم إبلاغ المنسق بوصولك.", "تم");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "تعذر إبلاغ المنسق بالوصول";
      setError(msg);
      Alert.alert("تعذر الإبلاغ", msg);
      if (authFailureMessage(msg)) await goToLogin();
    } finally {
      setArriving(false);
    }
  };

  const onBoard = async (orderId: string) => {
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    setActionOrderId(orderId);
    setError(null);
    try {
      const point = await readGpsFix();
      const row = await driverMarkCustomerBoarded(session.accessToken, orderId, point);
      await beginTripOdometer(row.id, point);
      setInProgress(row);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "تعذر تأكيد الركوب";
      setError(msg);
      Alert.alert("تعذر التأكيد", msg);
      if (authFailureMessage(msg)) await goToLogin();
      else void loadRoom(false);
    } finally {
      setActionOrderId(null);
    }
  };

  const runCancelOrder = async (orderId: string) => {
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    setActionOrderId(orderId);
    setError(null);
    try {
      const cancelled = await driverCancelOrder(session.accessToken, orderId);
      await clearTripOdometer(orderId);
      setInProgress(null);
      const fine =
        typeof cancelled.cancelFine === "number" && Number.isFinite(cancelled.cancelFine)
          ? cancelled.cancelFine
          : cancelFine;
      feedback.success(
        fine > 0
          ? `تم إلغاء الطلب وإعادة بثّه لغرفة الطلبات، وتسجيل غرامة ${fine} ل.س.`
          : "تم إلغاء الطلب وإعادة بثّه لغرفة الطلبات.",
        "تم الإلغاء"
      );
      await loadRoom(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "تعذر إلغاء الطلب";
      setError(msg);
      feedback.error(msg, "تعذر الإلغاء");
      if (authFailureMessage(msg)) await goToLogin();
    } finally {
      setActionOrderId(null);
    }
  };

  const onCancelOrder = (orderId: string) => {
    feedback.confirmDriverCancelOrder(cancelFine, () => void runCancelOrder(orderId));
  };

  const onComplete = async (orderId: string) => {
    const waitLeft = remainingDeliverWaitMs(inProgress?.id === orderId ? inProgress.startedAt : null, Date.now());
    if (waitLeft > 0) {
      Alert.alert("انتظر قليلاً", `يمكن تأكيد التوصيل بعد ${formatWaitClock(waitLeft)}.`);
      return;
    }
    const session = await getDriverSession();
    if (!session?.accessToken) {
      await goToLogin();
      return;
    }
    setActionOrderId(orderId);
    setError(null);
    try {
      const point = await readGpsFix();
      if (point) await noteTripMovement(orderId, point.lat, point.lng, Date.now(), { accuracy: point.accuracy, speed: point.speed });
      const pathMeters = await readTripMeters(orderId);
      const pathPoints = await readTripPath(orderId);
      const row = await driverCompleteOrder(session.accessToken, orderId, point, pathMeters, pathPoints);
      await clearTripOdometer(orderId);
      setInProgress(null);
      if (row.source === "TELEGRAM" || row.distanceFare) {
        const km =
          row.tripDistanceMeters != null && Number.isFinite(row.tripDistanceMeters)
            ? formatDistanceAr(row.tripDistanceMeters)
            : null;
        const fare = Number(row.amount);
        const fareText = Number.isFinite(fare)
          ? `${new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 0 }).format(fare)} ل.س`
          : `${row.amount} ل.س`;
        feedback.tripFareSummary({ distanceKm: km, fareText });
      }
      await loadRoom(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "تعذر إكمال التوصيل";
      setError(msg);
      Alert.alert("تعذر الإكمال", msg);
      if (authFailureMessage(msg)) await goToLogin();
    } finally {
      setActionOrderId(null);
    }
  };

  const onStartWork = async () => {
    const result = await tryStartDriverWork();
    if (result === "need-location") {
      router.replace("/location-access");
    }
  };

  const listBottomPad = driverTabBarOuterHeight(insets.bottom) + 24;

  const styles = useThemedStyles((t) => ({
    safe: {
      flex: 1,
      backgroundColor: "transparent",
      direction: "rtl" as const
    },
    header: {
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 8,
      direction: "rtl" as const
    },
    headerLoading: {
      paddingHorizontal: 20,
      paddingTop: 8,
      paddingBottom: 4,
      direction: "rtl" as const
    },
    topBar: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      marginBottom: 10,
      gap: 12
    },
    topBarStatus: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      flex: 1,
      gap: 8
    },
    statusDot: {
      width: 10,
      height: 10,
      borderRadius: 5
    },
    statusDotOk: {
      backgroundColor: t.colors.online
    },
    statusDotBad: {
      backgroundColor: t.colors.offline
    },
    topBarStatusText: {
      fontSize: 13,
      color: t.colors.textSubtle,
      ...rtlText,
      flex: 1,
      textAlign: "right" as const
    },
    refreshBtn: {
      backgroundColor: t.colors.buttonSecondaryBg,
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderRadius: 10
    },
    refreshBtnPressed: {
      opacity: 0.85
    },
    refreshBtnText: {
      fontSize: 14,
      fontWeight: "700" as const,
      color: t.colors.text,
      ...rtlText
    },
    centered: {
      flex: 1,
      justifyContent: "center" as const,
      alignItems: "center" as const,
      paddingHorizontal: 24
    },
    loadingText: {
      marginTop: 12,
      color: t.colors.textMuted,
      fontSize: 15,
      ...rtlText,
      width: "100%",
      textAlign: "center" as const
    },
    title: {
      fontSize: 22,
      fontWeight: "800" as const,
      color: t.colors.text,
      ...rtlText,
      marginBottom: 8,
      textAlign: "right" as const
    },
    subtitle: {
      fontSize: 13,
      color: t.colors.textMuted,
      ...rtlText,
      lineHeight: 20,
      marginBottom: 8,
      textAlign: "right" as const
    },
    offlineHint: {
      fontSize: 13,
      color: t.colors.warning,
      ...rtlText,
      lineHeight: 20,
      marginBottom: 6,
      textAlign: "right" as const
    },
    error: {
      color: t.colors.danger,
      ...rtlText,
      marginTop: 8,
      textAlign: "right" as const
    },
    list: {
      paddingHorizontal: 20,
      alignItems: "stretch" as const
    },
    /** طلب نشط: ملء الشاشة بدون عنوان الغرفة وزر التحديث */
    listActive: {
      flexGrow: 1,
      paddingHorizontal: 12,
      paddingTop: 6,
      alignItems: "stretch" as const
    },
    emptyList: {
      flexGrow: 1,
      paddingHorizontal: 20,
      alignItems: "stretch" as const
    },
    activeErrorBanner: {
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 2
    },
    empty: {
      color: t.colors.textMuted,
      ...rtlText,
      marginTop: 40,
      fontSize: 15,
      lineHeight: 24,
      textAlign: "right" as const
    },
    offlineCenterCard: {
      marginTop: 48,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: t.colors.surfaceCard,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 20,
      paddingHorizontal: 18,
      paddingVertical: 24,
      shadowColor: t.colors.shadow,
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.08,
      shadowRadius: 14,
      elevation: 4
    },
    offlineCenterTitle: {
      marginTop: 10,
      color: t.colors.text,
      fontSize: 18,
      fontWeight: "800" as const,
      ...rtlText,
      textAlign: "center" as const
    },
    offlineCenterText: {
      marginTop: 8,
      color: t.colors.textMuted,
      fontSize: 14,
      lineHeight: 22,
      ...rtlText,
      textAlign: "center" as const
    },
    offlineCenterBtn: {
      marginTop: 16,
      backgroundColor: t.colors.success,
      borderRadius: 14,
      paddingVertical: 14,
      paddingHorizontal: 24,
      minWidth: 170,
      alignItems: "center" as const
    },
    offlineCenterBtnText: {
      color: t.colors.textInverse,
      fontSize: 15,
      fontWeight: "800" as const,
      ...rtlText
    },
    footerRow: {
      flexDirection: "row-reverse" as const,
      flexWrap: "wrap" as const,
      gap: 10,
      marginTop: 12,
      justifyContent: "flex-end" as const
    },
    btnPrimary: {
      flex: 1,
      minWidth: 140,
      backgroundColor: t.colors.success,
      paddingVertical: 14,
      paddingHorizontal: 12,
      borderRadius: 12,
      alignItems: "stretch" as const,
      justifyContent: "center" as const,
      overflow: "hidden" as const
    },
    btnPrimaryText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 16,
      width: "100%" as const,
      textAlign: "center" as const,
      ...rtlText
    },
    btnDeliverTextWait: {
      fontSize: 13
    },
    btnWarning: {
      flex: 1,
      minWidth: 140,
      backgroundColor: t.colors.danger,
      paddingVertical: 14,
      borderRadius: 12,
      alignItems: "center" as const
    },
    btnWarningText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText
    },
    pendingActions: {
      marginTop: 6,
      alignItems: "stretch" as const
    },
    btnAccept: {
      width: "100%" as const,
      alignSelf: "stretch" as const,
      minHeight: 42,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      backgroundColor: t.colors.primary,
      alignItems: "center" as const,
      justifyContent: "center" as const
    },
    btnAcceptText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 16,
      ...rtlText,
      textAlign: "center" as const
    },
    detailsLink: {
      alignSelf: "center" as const,
      height: 16,
      marginTop: 2,
      justifyContent: "center" as const
    },
    detailsLinkText: {
      color: t.colors.textMuted,
      fontWeight: "400" as const,
      fontSize: 12,
      lineHeight: 16,
      textDecorationLine: "underline" as const,
      ...rtlText,
      textAlign: "center" as const
    },
    btnDisabled: {
      opacity: 0.6
    },
    btnChat: {
      flex: 1,
      minWidth: 100,
      backgroundColor: t.colors.infoBg,
      paddingVertical: 12,
      paddingHorizontal: 12,
      borderRadius: 12,
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 6,
      borderWidth: 1,
      borderColor: t.colors.info
    },
    btnChatText: {
      color: t.colors.infoText,
      fontWeight: "800" as const,
      fontSize: 14,
      ...rtlText
    },
    btnArrive: {
      backgroundColor: t.colors.success,
      paddingVertical: 12,
      borderRadius: 12,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      minHeight: 46
    },
    btnArriveText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 15,
      ...rtlText,
      textAlign: "center" as const
    },
    btnArriveDone: {
      backgroundColor: t.colors.buttonSecondaryBg,
      borderWidth: 1,
      borderColor: t.colors.borderStrong
    },
    btnArriveDoneText: {
      color: t.colors.buttonSecondaryText
    },
    inProgressActions: {
      gap: 8,
      marginTop: 12
    }
  }));

  const openOrderChat = async (orderId: string) => {
    try {
      const room = await getOrderChatRoom(orderId);
      router.push(chatRoomHref(room) as `/chat/${string}`);
    } catch (e) {
      Alert.alert("خطأ", e instanceof Error ? e.message : "تعذر فتح المحادثة");
    }
  };

  const chatBtn = (orderId: string) => (
    <Pressable style={styles.btnChat} onPress={() => void openOrderChat(orderId)} accessibilityLabel="محادثة الطلب">
      <Ionicons name="chatbubble-outline" size={16} color={theme.colors.infoText} />
      <Text style={styles.btnChatText}>محادثة</Text>
    </Pressable>
  );

  const connectionStatusRow = (
    <View style={styles.topBar}>
      <View style={styles.topBarStatus}>
        <View style={[styles.statusDot, socketConnected ? styles.statusDotOk : styles.statusDotBad]} />
        <Text style={styles.topBarStatusText}>
          {socketConnected ? " متصل " : " غير متصل"}
        </Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.refreshBtn, pressed && styles.refreshBtnPressed]}
        onPress={() => void loadRoom(true)}
        disabled={refreshing}
      >
        <Text style={styles.refreshBtnText}>{refreshing ? "…" : "تحديث"}</Text>
      </Pressable>
    </View>
  );

  if (loading && !inProgress && pending.length === 0 && !error) {
    return (
      <DriverTabScreen>
      <SafeAreaView style={styles.safe} edges={["left", "right"]}>
          <View style={styles.headerLoading}>
            {connectionStatusRow}
            <Text style={styles.title}>غرفة الطلبات</Text>
          </View>
          <View style={{ flex: 1 }}>
            <DriverOrdersSkeleton />
          </View>
      </SafeAreaView>
      </DriverTabScreen>
    );
  }

  const data = inProgress ? [inProgress] : pending;
  const activeOrderMode = !!inProgress;

  return (
    <DriverTabScreen>
    <SafeAreaView style={styles.safe} edges={["left", "right"]}>
        {activeOrderMode ? (
          error ? (
            <View style={styles.activeErrorBanner}>
              <Text style={styles.error}>{error}</Text>
            </View>
          ) : null
        ) : (
          <View style={styles.header}>
            {connectionStatusRow}
            <Text style={styles.title}>غرفة الطلبات</Text>
            {!isOnline ? (
              <Text style={styles.offlineHint}>
                {workBlocked
                  ? workBlockMessage ?? "تم إيقافك عن العمل بسبب تجاوز المبلغ المترتب. سدّد لتعود للعمل."
                  : "فعّل بدء العمل من القائمة لاستلام الطلبات."}
              </Text>
            ) : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}
          </View>
        )}

        <FlatList
          data={data}
          keyExtractor={(item) => item.id}
          extraData={{ inProgress: !!inProgress, actionOrderId, arriving, expandedPendingIds, takenHighlightIds }}
          renderItem={({ item }) => {
          const busy = actionOrderId === item.id;
          const pendingExpanded = expandedPendingIds.has(item.id);
          const takenHighlight = takenHighlightIds.has(item.id);
          if (inProgress) {
            if (isEnRouteToCustomer(item.status)) {
              const arrived = !!item.driverAtCustomerNotifiedAt;
              const rowBusy = !!busy || arriving;
              return (
                <DriverOrderCard
                  item={item}
                  fillScreen
                  revealCustomerPhone={arrived}
                  footer={
                    <View style={styles.inProgressActions}>
                      {!arrived ? (
                        <Pressable
                          style={[styles.btnArrive, rowBusy && styles.btnDisabled]}
                          disabled={rowBusy}
                          onPress={() => void onArriveAtCustomer(item.id)}
                        >
                          {arriving ? (
                            <ActivityIndicator color={theme.colors.textInverse} />
                          ) : (
                            <Text style={styles.btnArriveText}>أنا في موقع الزبون</Text>
                          )}
                        </Pressable>
                      ) : null}
                      <View style={[styles.footerRow, { marginTop: 0 }]}>
                        {chatBtn(item.id)}
                        <Pressable
                          style={[styles.btnWarning, rowBusy && styles.btnDisabled]}
                          disabled={rowBusy}
                          onPress={() => onCancelOrder(item.id)}
                        >
                          {busy ? (
                            <ActivityIndicator color={theme.colors.textInverse} />
                          ) : (
                            <Text style={styles.btnWarningText}>إلغاء الطلب</Text>
                          )}
                        </Pressable>
                        {arrived ? (
                          <Pressable
                            style={[styles.btnPrimary, rowBusy && styles.btnDisabled]}
                            disabled={rowBusy}
                            onPress={() => void onBoard(item.id)}
                          >
                            {busy ? (
                              <ActivityIndicator color={theme.colors.textInverse} />
                            ) : (
                              <Text style={styles.btnPrimaryText}>تم استلام الزبون</Text>
                            )}
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  }
                />
              );
            }
            if (item.status === "STARTED") {
              const showLiveMeter = item.source === "TELEGRAM" || item.distanceFare === true;
              const waitLeft = remainingDeliverWaitMs(item.startedAt, nowMs);
              const deliverLocked = waitLeft > 0;
              return (
                <DriverOrderCard
                  item={item}
                  fillScreen
                  revealCustomerPhone={!!item.driverAtCustomerNotifiedAt}
                  afterAmountRow={showLiveMeter ? <LiveTripMeter orderId={item.id} /> : null}
                  footer={
                    <View style={styles.footerRow}>
                      {chatBtn(item.id)}
                      <Pressable
                        style={[styles.btnPrimary, (busy || deliverLocked) && styles.btnDisabled]}
                        disabled={!!busy || deliverLocked}
                        onPress={() => void onComplete(item.id)}
                      >
                      {busy ? (
                        <ActivityIndicator color={theme.colors.textInverse} />
                      ) : (
                        <Text
                          style={[styles.btnPrimaryText, deliverLocked && styles.btnDeliverTextWait]}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={deliverLocked ? 0.62 : 0.8}
                        >
                          {deliverLocked
                            ? `تم توصيل الزبون بعد ${formatWaitClock(waitLeft)}`
                            : "تم توصيل الزبون"}
                        </Text>
                      )}
                      </Pressable>
                    </View>
                  }
                />
              );
            }
            return <DriverOrderCard item={item} fillScreen />;
          }
          return (
            <DriverOrderCard
              item={item}
              layout={pendingExpanded ? "full" : "compact"}
              takenHighlight={takenHighlight}
              footer={
                <View style={styles.pendingActions}>
                  {allowTapAccept ? (
                    <Pressable
                      style={[styles.btnAccept, (busy || takenHighlight) && styles.btnDisabled]}
                      disabled={!!busy || takenHighlight}
                      onPress={() => void onAccept(item.id)}
                    >
                      {busy ? (
                        <ActivityIndicator color={theme.colors.textInverse} />
                      ) : (
                        <Text style={styles.btnAcceptText}>
                          {takenHighlight ? "تم استلامه من سائق آخر" : "استلام الطلب"}
                        </Text>
                      )}
                    </Pressable>
                  ) : (
                    <SlideToAccept
                      disabled={takenHighlight}
                      busy={busy}
                      taken={takenHighlight}
                      onAccept={() => void onAccept(item.id)}
                    />
                  )}
                  <Pressable
                    hitSlop={8}
                    style={({ pressed }) => [styles.detailsLink, pressed && styles.refreshBtnPressed]}
                    onPress={() => togglePendingExpanded(item.id)}
                    accessibilityRole="link"
                    accessibilityLabel={pendingExpanded ? "إخفاء التفاصيل" : "عرض التفاصيل"}
                  >
                    <Text style={styles.detailsLinkText}>
                      {pendingExpanded ? "إخفاء التفاصيل" : "عرض التفاصيل"}
                    </Text>
                  </Pressable>
                </View>
              }
            />
          );
          }}
          contentContainerStyle={
            data.length === 0
              ? [styles.emptyList, { paddingBottom: listBottomPad }]
              : activeOrderMode
                ? [styles.listActive, { paddingBottom: listBottomPad }]
                : [styles.list, { paddingBottom: listBottomPad }]
          }
          refreshControl={
            activeOrderMode ? undefined : (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => void loadRoom(true)}
                {...themedRefreshProps(theme)}
              />
            )
          }
          ListEmptyComponent={
            isOnline ? (
              <Text style={styles.empty}>لا توجد طلبات معلقة حاليًا. انتظر إشعار طلب جديد.</Text>
            ) : (
              <View style={styles.offlineCenterCard}>
                <Ionicons
                  name={workBlocked ? "alert-circle-outline" : "play-circle-outline"}
                  size={42}
                  color={workBlocked ? theme.colors.danger : theme.colors.success}
                />
                <Text style={styles.offlineCenterTitle}>
                  {workBlocked ? "موقوف عن العمل" : "أنت متوقف عن العمل"}
                </Text>
                <Text style={styles.offlineCenterText}>
                  {workBlocked
                    ? workBlockMessage ?? "سدّد العمولات والغرامات لتعود للعمل تلقائياً."
                    : "اضغط الزر أدناه لبدء العمل مباشرة واستلام الطلبات الجديدة."}
                </Text>
                {workBlocked ? null : (
                  <Pressable style={styles.offlineCenterBtn} onPress={() => void onStartWork()}>
                    <Text style={styles.offlineCenterBtnText}>بدء العمل</Text>
                  </Pressable>
                )}
              </View>
            )
          }
        />
    </SafeAreaView>
    </DriverTabScreen>
  );
}

