import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import { socketEvents } from "@taxi/config";
import { nativeAppSocketAuth } from "@taxi/expo-api-base";
import { router } from "expo-router";
import { io, type Socket } from "socket.io-client";
import { fetchDriverOrderRoom, fetchDriverProfile, getSocketOrigin } from "./lib/api";
import {
  setDriverBackgroundLocationEmitter,
  startDriverBackgroundLocation,
  stopDriverBackgroundLocation
} from "./lib/background-location";
import { registerDriverExitHelpers } from "./lib/exit-app";
import { gpsFixFromLocation, readGpsFix, type GpsFix } from "./lib/gps-fix";
import { noteTripMovement } from "./lib/trip-odometer";
import { getDriverLocationAccessState, isDriverLocationReady } from "./lib/location-access";
import { bumpRoomPendingOnce, notifyNewOrderLocally } from "./lib/local-order-notification";
import { playNewPendingOrderSound } from "./lib/pending-order-sound";
import { playDriverOrderPushSound } from "./lib/order-push-sound";
import { clearDriverSession, getDriverSession } from "./lib/session";
import { feedback } from "./lib/feedback";
import { tryStartDriverWork } from "./lib/start-work";
import { useDriverStore } from "./store";

type DriverSocketContextValue = {
  socket: Socket | null;
  myDriverId: string | null;
  /** اتصال السوكيت بالخادم (لا يعني «متصل» للعمل — انظر isOnline في الـ store) */
  socketConnected: boolean;
  /** منسق يكتب طلبًا الآن */
  orderDraftActive: boolean;
};

const DriverSocketContext = createContext<DriverSocketContextValue>({
  socket: null,
  myDriverId: null,
  socketConnected: false,
  orderDraftActive: false
});

/** فاصل بث موقع GPS. أقصر من السابق حتى تبقى الخريطة قريبة من مكان السائق. */
export const DRIVER_LOCATION_BROADCAST_INTERVAL_MS = 2_000;

export function DriverSocketProvider({ children }: { children: ReactNode }) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [myDriverId, setMyDriverId] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [orderDraftActive, setOrderDraftActive] = useState(false);
  const myDriverIdRef = useRef<string | null>(null);
  const isOnline = useDriverStore((s) => s.isOnline);
  const tripTracking = useDriverStore((s) => s.telegramTripTracking);
  const setOnline = useDriverStore((s) => s.setOnline);
  const setWorkBlocked = useDriverStore((s) => s.setWorkBlocked);
  const isOnlineRef = useRef(isOnline);
  isOnlineRef.current = isOnline;

  useEffect(() => {
    let cancelled = false;
    let sock: Socket | null = null;

    registerDriverExitHelpers({
      getSocket: () => sock,
      getDriverId: () => myDriverIdRef.current
    });

    void (async () => {
      const session = await getDriverSession();
      if (!session?.accessToken || cancelled) return;

      try {
        const profile = await fetchDriverProfile(session.accessToken);
        if (cancelled) return;
        myDriverIdRef.current = profile.id;
        setMyDriverId(profile.id);
      } catch (e) {
        const msg = e instanceof Error ? e.message : "";
        if (/ملف السائق غير موجود|Unauthorized|غير مصرح|401|403|معطّل/i.test(msg)) {
          await clearDriverSession();
          if (!cancelled) router.replace("/login");
        }
        return;
      }

      const origin = getSocketOrigin();
      sock = io(origin, { transports: ["websocket"], autoConnect: false, auth: nativeAppSocketAuth("driver") });
      if (cancelled) {
        sock.disconnect();
        return;
      }

      setSocket(sock);

      const onSockConnect = () => {
        setSocketConnected(true);
        const id = myDriverIdRef.current;
        if (!id || !sock) return;
        sock.emit("driver:register", id);
        if (isOnlineRef.current) sock.emit("driver:online", id);
        else sock.emit("driver:offline", id);
      };
      const onSockDisconnect = () => {
        setSocketConnected(false);
      };
      const onOrderDraft = (raw: unknown) => {
        const active =
          typeof raw === "object" && raw !== null && (raw as { active?: boolean }).active === true;
        setOrderDraftActive(active);
      };

      sock.on("connect", onSockConnect);
      sock.on("disconnect", onSockDisconnect);
      sock.on(socketEvents.ORDER_DRAFT_TYPING, onOrderDraft);
      setSocketConnected(sock.connected);
      sock.connect();
    })();

    return () => {
      cancelled = true;
      registerDriverExitHelpers(null);
      sock?.removeAllListeners();
      sock?.disconnect();
      setSocket(null);
      setMyDriverId(null);
      myDriverIdRef.current = null;
      setSocketConnected(false);
      setOrderDraftActive(false);
    };
  }, []);

  useEffect(() => {
    const s = socket;
    const id = myDriverId;
    if (!s || !id) return;

    if (!s.connected) {
      s.connect();
    }
    if (isOnline) {
      s.emit("driver:online", id);
      return;
    }
    s.emit("driver:offline", id);
  }, [isOnline, socket, myDriverId]);

  useEffect(() => {
    const s = socket;
    if (!s || !myDriverId) return;

    const onNewOrder = (raw: unknown) => {
      if (!isOnlineRef.current) return;
      const p = raw as {
        orderId?: string;
        driverId?: string | null;
        status?: string;
        pickupAddress?: string;
      };
      if (!p?.orderId) return;
      if (p.driverId) return;
      if (p.status && p.status !== "PENDING") return;
      if (useDriverStore.getState().hasActiveOrder) return;
      if (AppState.currentState === "active") {
        void playNewPendingOrderSound();
        return;
      }
      // التطبيق مصغّر/في الخلفية: صوت + إشعار شريط الحالة (احتياط للـ push)
      if (bumpRoomPendingOnce(p.orderId)) {
        useDriverStore.getState().incrementRoomPendingCount();
      }
      void playDriverOrderPushSound("NEW_ORDER");
      void notifyNewOrderLocally({
        orderId: p.orderId,
        pickupAddress: p.pickupAddress
      });
    };

    const bumpFinance = () => {
      useDriverStore.getState().bumpFinanceRevision();
    };

    const onForceOffline = (payload?: { reason?: string; message?: string }) => {
      if (payload?.reason === "debt") {
        const message =
          payload.message?.trim() ||
          "تم إيقافك عن العمل لأن المبلغ المترتب عليك تجاوز الحد المسموح. سدّد المستحق لتعود للعمل تلقائياً.";
        setWorkBlocked(true, message);
        setOnline(false);
        feedback.warning(message, "إيقاف عن العمل");
        bumpFinance();
        return;
      }
      setWorkBlocked(false);
      setOnline(false);
      if (s.connected) {
        s.emit("driver:offline", myDriverId);
      }
    };

    const onDebtCleared = () => {
      bumpFinance();
      if (!useDriverStore.getState().workBlocked) return;
      void tryStartDriverWork({ silent: true });
    };

    const onFinanceUpdated = () => {
      bumpFinance();
    };

    const onNotification = (raw: unknown) => {
      const p = raw as {
        id?: string;
        type?: string;
        title?: string;
        body?: string;
        readAt?: string | null;
        createdAt?: string;
      };
      if (!p?.id || !p.title || !p.body || !p.createdAt) return;
      useDriverStore.getState().prependNotification({
        id: p.id,
        type: typeof p.type === "string" ? p.type : "GENERAL",
        title: p.title,
        body: p.body,
        readAt: typeof p.readAt === "string" ? p.readAt : null,
        createdAt: p.createdAt
      });
      if (
        p.type === "FINE" ||
        p.type === "DEDUCTION" ||
        p.type === "COMPENSATION" ||
        p.type === "DEBT" ||
        p.type === "CREDIT_PAYOUT" ||
        p.type === "COMMISSION_PAID" ||
        p.type === "PREPAID_TOPUP" ||
        p.type === "DEBT_CLEARED" ||
        p.type === "DEBT_LIMIT_RAISED"
      ) {
        bumpFinance();
      }
    };

    s.on(socketEvents.NEW_ORDER, onNewOrder);
    s.on(socketEvents.DRIVER_FORCE_OFFLINE, onForceOffline);
    s.on(socketEvents.DRIVER_DEBT_CLEARED, onDebtCleared);
    s.on(socketEvents.DRIVER_FINANCE_UPDATED, onFinanceUpdated);
    s.on(socketEvents.DRIVER_NOTIFICATION, onNotification);
    return () => {
      s.off(socketEvents.NEW_ORDER, onNewOrder);
      s.off(socketEvents.DRIVER_FORCE_OFFLINE, onForceOffline);
      s.off(socketEvents.DRIVER_DEBT_CLEARED, onDebtCleared);
      s.off(socketEvents.DRIVER_FINANCE_UPDATED, onFinanceUpdated);
      s.off(socketEvents.DRIVER_NOTIFICATION, onNotification);
    };
  }, [socket, myDriverId, setOnline, setWorkBlocked]);

  useEffect(() => {
    // أثناء الرحلة نستمر بتسجيل المسار محليًا حتى لو انقطع السوكيت أو الشبكة.
    const shouldTrack = Boolean(myDriverId) && (isOnline || tripTracking);
    if (!shouldTrack) return;

    let cancelled = false;
    let sub: Location.LocationSubscription | null = null;

    const emitLoc = (fix: GpsFix, at = Date.now()) => {
      const orderId = useDriverStore.getState().telegramTripOrderId;
      if (orderId) void noteTripMovement(orderId, fix.lat, fix.lng, at, { accuracy: fix.accuracy, speed: fix.speed });

      if (!myDriverId || !socket) return;
      if (!isOnlineRef.current) return;
      if (!socket.connected) {
        socket.connect();
        return;
      }
      socket.emit("driver:location", {
        driverId: myDriverId,
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy,
        speed: fix.speed
      });
    };

    const tryEmitCurrent = async () => {
      const fix = await readGpsFix();
      if (!cancelled && fix) emitLoc(fix);
    };

    const onSocketConnect = () => {
      void tryEmitCurrent();
    };

    setDriverBackgroundLocationEmitter(emitLoc);
    socket?.on("connect", onSocketConnect);
    if (socket?.connected) void tryEmitCurrent();
    else void tryEmitCurrent();

    void (async () => {
      const background = await startDriverBackgroundLocation(tripTracking);
      if (cancelled) {
        void stopDriverBackgroundLocation();
        return;
      }
      if (background) return;

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== Location.PermissionStatus.GRANTED || cancelled) return;

      sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          // أثناء الرحلة عينات كل ثانية؛ التصفية المحلية تسقط الوقوف والاهتزاز
          distanceInterval: tripTracking ? 0 : 8,
          timeInterval: tripTracking ? 1_000 : 2_000
        },
        (loc) => {
          const fix = gpsFixFromLocation(loc);
          if (fix) emitLoc(fix, loc.timestamp || Date.now());
        }
      );
    })();

    return () => {
      cancelled = true;
      setDriverBackgroundLocationEmitter(null);
      socket?.off("connect", onSocketConnect);
      void stopDriverBackgroundLocation();
      void sub?.remove();
    };
  }, [isOnline, myDriverId, socket, tripTracking]);

  useEffect(() => {
    if (!isOnline) {
      useDriverStore.getState().setHasActiveOrder(false);
      return;
    }
    const revision = useDriverStore.getState().activeOrderRevision;
    let cancelled = false;
    void (async () => {
      const session = await getDriverSession();
      if (!session?.accessToken || cancelled) return;
      try {
        const room = await fetchDriverOrderRoom(session.accessToken);
        if (cancelled) return;
        if (useDriverStore.getState().activeOrderRevision !== revision) return;
        useDriverStore.getState().setHasActiveOrder(room.inProgress != null);
      } catch {
        /* شاشة الطلبات تحدّث الحالة عند التحميل */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOnline]);

  useEffect(() => {
    if (!isOnline) return;

    let cancelled = false;

    const enforceLocationRequirement = async () => {
      const access = await getDriverLocationAccessState();
      if (cancelled || isDriverLocationReady(access)) return;
      setOnline(false);
      if (socket?.connected) {
        socket.disconnect();
      }
      setSocketConnected(false);
    };

    void enforceLocationRequirement();
    const interval = setInterval(() => {
      void enforceLocationRequirement();
    }, 5000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void enforceLocationRequirement();
      }
      if ((state === "active" || state === "background") && isOnlineRef.current && socket && !socket.connected) {
        socket.connect();
      }
    });

    return () => {
      cancelled = true;
      clearInterval(interval);
      sub.remove();
    };
  }, [isOnline, setOnline, socket]);

  return (
    <DriverSocketContext.Provider value={{ socket, myDriverId, socketConnected, orderDraftActive }}>
      {children}
    </DriverSocketContext.Provider>
  );
}

export function useDriverSocket(): DriverSocketContextValue {
  return useContext(DriverSocketContext);
}
