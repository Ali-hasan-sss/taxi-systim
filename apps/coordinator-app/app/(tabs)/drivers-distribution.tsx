import { useTheme, useThemedStyles, KeyboardAvoidingView } from "@taxi/expo-theme";
import { Ionicons } from "@expo/vector-icons";
import { nativeAppSocketAuth } from "@taxi/expo-api-base";
import * as Linking from "expo-linking";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Dimensions,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { io, type Socket } from "socket.io-client";
import { CoordinatorTabScreen } from "../../src/components/CoordinatorScreenBackground";
import { DriversDistributionMap } from "../../src/components/DriversDistributionMap";
import {
  coordinatorAssignOrder,
  coordinatorCreateOrder,
  coordinatorListOrders,
  coordinatorLiveDrivers,
  coordinatorMe,
  getSocketOrigin,
  type CoordinatorOrderRow,
  type LiveDriverDto,
  type LiveDriverSummary,
  type VehicleCondition
} from "../../src/lib/api";
import { feedback } from "../../src/lib/feedback";
import { useOrderDraftSignal } from "../../src/lib/order-draft-signal";
import { clearSession, getSession } from "../../src/lib/session";
import { rtlText } from "../../src/lib/rtl-text";
import { coordinatorTabBarOuterHeight } from "../../src/lib/tab-bar-inset";
import { buildWhatsAppChatUrl } from "../../src/lib/whatsapp";

const DRIVER_PAGE_LIMIT = 100;
const ASSIGN_MODAL_MAX_HEIGHT = Math.round(Dimensions.get("window").height * 0.88);
const EMPTY_SUMMARY: LiveDriverSummary = {
  totalDrivers: 0,
  activeDrivers: 0,
  driversOnMap: 0
};

type SocketUiStatus = "connected" | "connecting" | "disconnected";
type OrderModalMode = "choose" | "new" | "pending";

function isFiniteCoord(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function hasDriverLocation(driver: LiveDriverDto): driver is LiveDriverDto & { lat: number; lng: number } {
  return isFiniteCoord(driver.lat) && isFiniteCoord(driver.lng) && Math.abs(driver.lat) <= 90 && Math.abs(driver.lng) <= 180;
}

function normalizeDriver(driver: LiveDriverDto): LiveDriverDto {
  const isOnline = driver.isOnline !== false;
  const isBusy = isOnline && driver.isBusy === true;
  return {
    ...driver,
    lat: hasDriverLocation(driver) ? driver.lat : null,
    lng: hasDriverLocation(driver) ? driver.lng : null,
    isBusy,
    isOnline,
    status: !isOnline ? "offline" : isBusy ? "busy" : "online",
    vehicleCondition: driver.vehicleCondition === "OLD" ? "OLD" : driver.vehicleCondition === "ANY" ? "ANY" : "NEW"
  };
}

function formatVehicle(driver: LiveDriverDto): string {
  const kind =
    driver.vehicleKind === "PUBLIC"
      ? "عامة"
      : driver.vehicleKind === "PRIVATE"
        ? "خاصة"
        : driver.vehicleKind === "VIP"
          ? "VIP"
          : null;
  const pieces = [driver.vehicleBrand?.trim(), driver.vehicleColor?.trim(), kind].filter(Boolean);
  return pieces.length > 0 ? pieces.join(" - ") : "لا توجد بيانات سيارة";
}

function formatStatus(driver: LiveDriverDto): string {
  if (driver.isOnline === false) return "غير نشط";
  return driver.isBusy ? "مشغول الآن" : "متاح الآن";
}

function formatOrderAmount(amount: string): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return amount;
  return `${new Intl.NumberFormat("ar-SY", { maximumFractionDigits: 0 }).format(n)} ل.س`;
}

function vehicleRequirementLabel(requirement?: string | null): string {
  if (requirement === "PUBLIC") return "عامة";
  if (requirement === "PRIVATE") return "خاصة";
  if (requirement === "VIP") return "VIP";
  return "أي نوع";
}

function vehicleConditionLabel(condition?: string | null): string {
  if (condition === "OLD") return "قديمة";
  if (condition === "NEW") return "جديدة";
  return "غير مهم";
}

function orderMatchesDriver(order: CoordinatorOrderRow, driver: LiveDriverDto): boolean {
  const orderCondition = order.vehicleCondition ?? "ANY";
  if (orderCondition !== "ANY") {
    const driverCondition = driver.vehicleCondition === "OLD" ? "OLD" : "NEW";
    if (orderCondition !== driverCondition) return false;
  }
  const requirement = order.vehicleRequirement ?? "ANY";
  if (requirement === "ANY") return true;
  if (!driver.vehicleKind) return false;
  return driver.vehicleKind === requirement;
}

export default function DriversDistributionScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const requestSeq = useRef(0);
  const coordinatorIdRef = useRef<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const debouncedSearchRef = useRef("");
  const driversRef = useRef<LiveDriverDto[]>([]);
  const lastUnknownDriverRefreshAtRef = useRef(0);
  const lastPresenceRefreshAtRef = useRef(0);
  const lastDriversFetchAtRef = useRef(0);
  const driversRefreshInFlightRef = useRef(false);

  const [drivers, setDrivers] = useState<LiveDriverDto[]>([]);
  const [, setSummary] = useState<LiveDriverSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [socketStatus, setSocketStatus] = useState<SocketUiStatus>("connecting");
  const [coordinatorId, setCoordinatorId] = useState<string | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [selectedDriverFocusKey, setSelectedDriverFocusKey] = useState(0);
  const [sheetDriver, setSheetDriver] = useState<LiveDriverDto | null>(null);

  const [modalDriver, setModalDriver] = useState<LiveDriverDto | null>(null);
  const [orderModalMode, setOrderModalMode] = useState<OrderModalMode>("choose");
  const [pendingOrders, setPendingOrders] = useState<CoordinatorOrderRow[]>([]);
  const [loadingPendingOrders, setLoadingPendingOrders] = useState(false);
  const [selectedPendingOrderId, setSelectedPendingOrderId] = useState<string | null>(null);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [quickFrom, setQuickFrom] = useState("");
  const [quickTo, setQuickTo] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickAmount, setQuickAmount] = useState("");
  const [quickPricingMode, setQuickPricingMode] = useState<"auto" | "manual">("manual");
  const [quickCondition, setQuickCondition] = useState<VehicleCondition>("NEW");
  const [quickName, setQuickName] = useState("");
  const [quickNotes, setQuickNotes] = useState("");

  const [androidKeyboardPad, setAndroidKeyboardPad] = useState(0);
  const assignScrollRef = useRef<ScrollView>(null);

  const drafting =
    !!modalDriver &&
    orderModalMode === "new" &&
    [quickFrom, quickTo, quickPhone, quickAmount, quickName, quickNotes].some((v) => v.trim().length > 0);
  useOrderDraftSignal(drafting);

  useEffect(() => {
    if (!modalDriver) {
      setAndroidKeyboardPad(0);
      return;
    }
    if (Platform.OS !== "android") return;
    const onShow = Keyboard.addListener("keyboardDidShow", (event) => {
      setAndroidKeyboardPad(event.endCoordinates.height);
    });
    const onHide = Keyboard.addListener("keyboardDidHide", () => {
      setAndroidKeyboardPad(0);
    });
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [modalDriver]);

  const styles = useThemedStyles((t) => ({
    root: { flex: 1, direction: "rtl" as const },
    toolbar: {
      paddingHorizontal: 12,
      paddingBottom: 6,
      gap: 6
    },
    titleRow: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 8
    },
    titleBlock: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      gap: 8
    },
    title: {
      color: t.colors.text,
      fontSize: 18,
      fontWeight: "800" as const,
      ...rtlText
    },
    toolbarActions: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 4
    },
    softIconBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center" as const,
      justifyContent: "center" as const
    },
    softIconBtnDisabled: {
      opacity: 0.45
    },
    socketDot: {
      width: 10,
      height: 10,
      borderRadius: 5
    },
    searchWrap: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      gap: 8,
      backgroundColor: t.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: Platform.OS === "ios" ? 10 : 8
    },
    searchInput: {
      flex: 1,
      color: t.colors.text,
      fontSize: 15,
      padding: 0,
      ...rtlText
    },
    refreshBtn: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: t.colors.buttonSecondaryBg
    },
    refreshBtnText: {
      color: t.colors.buttonSecondaryText,
      fontWeight: "800" as const,
      fontSize: 13,
      ...rtlText
    },
    mapWrap: {
      flex: 1,
      marginHorizontal: 6,
      marginBottom: 2,
      minHeight: 0
    },
    errorText: {
      color: t.colors.dangerText,
      fontSize: 13,
      ...rtlText
    },
    loadingOverlay: {
      ...({
        position: "absolute" as const,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        backgroundColor: "rgba(0,0,0,0.18)",
        borderRadius: 16
      } as const)
    },
    sheetBackdrop: {
      flex: 1,
      backgroundColor: t.colors.overlay,
      justifyContent: "flex-end" as const
    },
    sheetCard: {
      backgroundColor: t.colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderWidth: 1,
      borderColor: t.colors.border,
      paddingHorizontal: 18,
      paddingTop: 16,
      gap: 12,
      maxHeight: "78%"
    },
    sheetHandle: {
      alignSelf: "center" as const,
      width: 42,
      height: 4,
      borderRadius: 2,
      backgroundColor: t.colors.border,
      marginBottom: 4
    },
    sheetTitle: {
      color: t.colors.text,
      fontSize: 18,
      fontWeight: "800" as const,
      ...rtlText
    },
    sheetMeta: {
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      ...rtlText
    },
    statusPill: {
      alignSelf: "flex-start" as const,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999
    },
    statusPillOnline: { backgroundColor: t.colors.successBg },
    statusPillBusy: { backgroundColor: t.colors.warningBg },
    statusPillOffline: { backgroundColor: t.colors.surfaceMuted },
    statusPillText: {
      color: t.colors.textSecondary,
      fontSize: 12,
      fontWeight: "800" as const,
      ...rtlText
    },
    sheetActions: {
      flexDirection: "row" as const,
      gap: 10,
      marginTop: 4
    },
    sheetBtn: {
      flex: 1,
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 6,
      paddingVertical: 13,
      borderRadius: 12
    },
    sheetBtnPrimary: { backgroundColor: t.colors.primary },
    sheetBtnSecondary: { backgroundColor: t.colors.buttonSecondaryBg },
    sheetBtnPrimaryText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      fontSize: 14,
      ...rtlText
    },
    sheetBtnSecondaryText: {
      color: t.colors.buttonSecondaryText,
      fontWeight: "800" as const,
      fontSize: 14,
      ...rtlText
    },
    modalRoot: { flex: 1, justifyContent: "flex-end" as const },
    modalBackdrop: {
      ...({ position: "absolute" as const, top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.colors.overlay } as const)
    },
    modalCard: {
      backgroundColor: t.colors.surface,
      borderTopLeftRadius: 22,
      borderTopRightRadius: 22,
      borderWidth: 1,
      borderColor: t.colors.border,
      paddingHorizontal: 18,
      paddingTop: 16,
      overflow: "hidden" as const
    },
    modalScroll: { flex: 1 },
    modalScrollContent: {
      paddingBottom: 16,
      alignItems: "stretch" as const
    },
    modalTitle: {
      color: t.colors.text,
      fontSize: 18,
      fontWeight: "800" as const,
      ...rtlText
    },
    modalSubtitle: {
      marginTop: 4,
      marginBottom: 12,
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      ...rtlText
    },
    modeChoices: { gap: 10, marginBottom: 12 },
    modeChoiceCard: {
      backgroundColor: t.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 14,
      padding: 14,
      gap: 6
    },
    modeChoiceTitle: {
      color: t.colors.text,
      fontSize: 16,
      fontWeight: "800" as const,
      ...rtlText
    },
    modeChoiceHint: {
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      ...rtlText
    },
    fieldLabel: {
      color: t.colors.textSecondary,
      fontSize: 13,
      fontWeight: "700" as const,
      marginBottom: 6,
      marginTop: 10,
      ...rtlText
    },
    input: {
      backgroundColor: t.colors.surfaceMuted,
      borderWidth: 1,
      borderColor: t.colors.border,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: Platform.OS === "ios" ? 12 : 10,
      color: t.colors.text,
      fontSize: 15,
      ...rtlText
    },
    choiceRow: {
      flexDirection: "row" as const,
      gap: 8
    },
    choice: {
      flex: 1,
      paddingVertical: 11,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceMuted,
      alignItems: "center" as const
    },
    choiceOn: {
      borderColor: t.colors.primary,
      backgroundColor: t.colors.successBg
    },
    choiceText: {
      color: t.colors.textSecondary,
      fontWeight: "700" as const,
      ...rtlText
    },
    choiceTextOn: {
      color: t.colors.primary,
      fontWeight: "800" as const
    },
    autoFareHint: {
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 20,
      marginTop: 8,
      ...rtlText
    },
    pendingToolbar: {
      flexDirection: "row-reverse" as const,
      alignItems: "center" as const,
      justifyContent: "space-between" as const,
      gap: 10,
      marginBottom: 10
    },
    pendingHint: {
      flex: 1,
      color: t.colors.textMuted,
      fontSize: 13,
      lineHeight: 18,
      ...rtlText
    },
    pendingList: { gap: 8, paddingBottom: 8 },
    pendingItem: {
      borderWidth: 1,
      borderColor: t.colors.border,
      backgroundColor: t.colors.surfaceMuted,
      borderRadius: 14,
      padding: 12,
      gap: 6
    },
    pendingItemSelected: {
      borderColor: t.colors.primary,
      backgroundColor: t.colors.successBg
    },
    pendingItemDisabled: { opacity: 0.5 },
    pendingItemHead: {
      flexDirection: "row-reverse" as const,
      justifyContent: "space-between" as const,
      gap: 8
    },
    pendingItemCustomer: {
      color: t.colors.text,
      fontWeight: "800" as const,
      fontSize: 14,
      ...rtlText
    },
    pendingItemAmount: {
      color: t.colors.textSecondary,
      fontWeight: "700" as const,
      fontSize: 13,
      ...rtlText
    },
    pendingItemRoute: {
      color: t.colors.textMuted,
      fontSize: 12,
      lineHeight: 18,
      ...rtlText
    },
    pendingItemMeta: {
      color: t.colors.textSubtle,
      fontSize: 11,
      ...rtlText
    },
    pendingItemWarning: {
      color: t.colors.warning,
      fontSize: 12,
      fontWeight: "700" as const,
      ...rtlText
    },
    modalActions: {
      flexDirection: "row" as const,
      gap: 10,
      marginTop: 14,
      marginBottom: 4,
      flexShrink: 0
    },
    cancelBtn: {
      flex: 1,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: t.colors.buttonSecondaryBg,
      alignItems: "center" as const
    },
    cancelBtnText: {
      color: t.colors.buttonSecondaryText,
      fontWeight: "800" as const,
      ...rtlText
    },
    submitBtn: {
      flex: 1.2,
      paddingVertical: 13,
      borderRadius: 12,
      backgroundColor: t.colors.primary,
      alignItems: "center" as const
    },
    submitBtnText: {
      color: t.colors.textInverse,
      fontWeight: "800" as const,
      ...rtlText
    },
    btnDisabled: { opacity: 0.45 },
    emptyState: {
      color: t.colors.textMuted,
      fontSize: 13,
      textAlign: "center" as const,
      paddingVertical: 18,
      ...rtlText
    }
  }));

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    debouncedSearchRef.current = debouncedSearch;
  }, [debouncedSearch]);

  useEffect(() => {
    driversRef.current = drivers;
  }, [drivers]);

  useEffect(() => {
    coordinatorIdRef.current = coordinatorId;
  }, [coordinatorId]);

  const loadDrivers = useCallback(
    async (mode: "initial" | "refresh" = "initial") => {
      if (driversRefreshInFlightRef.current) return;
      const now = Date.now();
      // خنق صارم: حتى مع أخطاء React لا نسمح بقصف /drivers/live
      if (mode === "refresh" && now - lastDriversFetchAtRef.current < 5_000) return;
      if (mode === "initial" && now - lastDriversFetchAtRef.current < 1_500) return;
      lastDriversFetchAtRef.current = now;
      driversRefreshInFlightRef.current = true;
      const currentRequest = ++requestSeq.current;
      const session = await getSession();
      if (!session?.accessToken) {
        driversRefreshInFlightRef.current = false;
        router.replace("/login");
        return;
      }

      if (mode === "initial") setLoading(true);
      else setRefreshing(true);
      setError(null);

      try {
        if (!coordinatorIdRef.current) {
          const me = await coordinatorMe(session.accessToken);
          if (me.coordinatorId) {
            setCoordinatorId(me.coordinatorId);
            coordinatorIdRef.current = me.coordinatorId;
          }
        }

        const page = await coordinatorLiveDrivers(session.accessToken, {
          q: debouncedSearch,
          limit: DRIVER_PAGE_LIMIT,
          offset: 0
        });
        if (currentRequest !== requestSeq.current) return;

        setDrivers((current) => {
          const previousById = new Map(current.map((driver) => [driver.driverId, driver]));
          return page.drivers.map((driver) => {
            const normalized = normalizeDriver(driver);
            const previous = previousById.get(normalized.driverId);
            const previousAt = previous?.locationAt ?? 0;
            const nextAt = normalized.locationAt ?? 0;
            if (
              previous &&
              previousAt > nextAt &&
              typeof previous.lat === "number" &&
              typeof previous.lng === "number"
            ) {
              return {
                ...normalized,
                lat: previous.lat,
                lng: previous.lng,
                locationAt: previous.locationAt
              };
            }
            return normalized;
          });
        });
        setSummary(page.summary ?? EMPTY_SUMMARY);
        setSelectedDriverId((current) =>
          current && page.drivers.some((driver) => driver.driverId === current) ? current : null
        );
      } catch (e) {
        if (currentRequest !== requestSeq.current) return;
        const msg = e instanceof Error ? e.message : "تعذر تحميل مواقع السائقين";
        setError(msg);
        if (msg.includes("Unauthorized") || msg.includes("غير مصرح") || msg.includes("Forbidden")) {
          await clearSession();
          router.replace("/login");
        }
      } finally {
        driversRefreshInFlightRef.current = false;
        if (currentRequest === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [debouncedSearch]
  );

  useFocusEffect(
    useCallback(() => {
      void loadDrivers("initial");
    }, [loadDrivers])
  );

  useEffect(() => {
    setSelectedDriverId(null);
    setSelectedDriverFocusKey(0);
    setSheetDriver(null);
  }, [debouncedSearch]);

  useEffect(() => {
    if (!sheetDriver) return;
    const current = drivers.find((driver) => driver.driverId === sheetDriver.driverId);
    if (!current) {
      setSheetDriver(null);
      return;
    }
    setSheetDriver(current);
  }, [drivers, sheetDriver]);

  useEffect(() => {
    if (!modalDriver) return;
    const current = drivers.find((driver) => driver.driverId === modalDriver.driverId);
    if (!current) {
      setModalDriver(null);
      return;
    }
    setModalDriver(current);
  }, [drivers, modalDriver]);

  useEffect(() => {
    setSocketStatus("connecting");
    const socket: Socket = io(getSocketOrigin(), {
      transports: ["websocket"],
      auth: nativeAppSocketAuth("coordinator")
    });
    socketRef.current = socket;

    const registerCoordinator = () => {
      const id = coordinatorIdRef.current;
      if (id && socket.connected) {
        socket.emit("coordinator:register", id);
      }
    };

    const onConnect = () => {
      setSocketStatus("connected");
      registerCoordinator();
    };
    const onDisconnect = (reason: string) => {
      if (reason === "io client disconnect") {
        setSocketStatus("disconnected");
        return;
      }
      setSocketStatus(reason === "io server disconnect" ? "disconnected" : "connecting");
    };
    const onReconnectAttempt = () => setSocketStatus("connecting");
    const onReconnectFailed = () => setSocketStatus("disconnected");

    const onDriverLocationUpdated = (payload: {
      driverId?: string;
      lat?: number;
      lng?: number;
      at?: number;
      isBusy?: boolean;
    }) => {
      if (typeof payload.driverId !== "string" || !payload.driverId) return;

      // مهم: لا تعتمد على found داخل setState — في React 19 قد يُنفَّذ لاحقاً فيُستدعى refresh دائماً
      const existing = driversRef.current.find((driver) => driver.driverId === payload.driverId);
      if (!existing) {
        if (debouncedSearchRef.current) return;
        const now = Date.now();
        if (now - lastUnknownDriverRefreshAtRef.current < 15_000) return;
        lastUnknownDriverRefreshAtRef.current = now;
        void loadDrivers("refresh");
        return;
      }

      const locationAt = typeof payload.at === "number" && Number.isFinite(payload.at) ? payload.at : Date.now();
      let mapCountDelta = 0;

      setDrivers((current) =>
        current.map((driver) => {
          if (driver.driverId !== payload.driverId) return driver;
          if ((driver.locationAt ?? 0) > locationAt) return driver;

          const nextLat =
            typeof payload.lat === "number" && Number.isFinite(payload.lat) && Math.abs(payload.lat) <= 90
              ? payload.lat
              : driver.lat;
          const nextLng =
            typeof payload.lng === "number" && Number.isFinite(payload.lng) && Math.abs(payload.lng) <= 180
              ? payload.lng
              : driver.lng;

          if (!hasDriverLocation(driver) && typeof nextLat === "number" && typeof nextLng === "number") {
            mapCountDelta = 1;
          }

          const busy = typeof payload.isBusy === "boolean" ? payload.isBusy : driver.isBusy;
          return {
            ...driver,
            lat: nextLat,
            lng: nextLng,
            locationAt,
            isOnline: true,
            isBusy: busy,
            status: busy ? "busy" : "online"
          };
        })
      );

      if (mapCountDelta > 0) {
        setSummary((current) => ({ ...current, driversOnMap: current.driversOnMap + mapCountDelta }));
      }
    };

    const refreshOnPresenceChange = () => {
      const now = Date.now();
      if (now - lastPresenceRefreshAtRef.current < 4_000) return;
      lastPresenceRefreshAtRef.current = now;
      void loadDrivers("refresh");
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.io.on("reconnect_attempt", onReconnectAttempt);
    socket.io.on("reconnect_failed", onReconnectFailed);
    socket.on("DRIVER_LOCATION_UPDATED", onDriverLocationUpdated);
    socket.on("DRIVER_ONLINE", refreshOnPresenceChange);
    socket.on("DRIVER_OFFLINE", refreshOnPresenceChange);
    if (socket.connected) onConnect();

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.io.off("reconnect_attempt", onReconnectAttempt);
      socket.io.off("reconnect_failed", onReconnectFailed);
      socket.off("DRIVER_LOCATION_UPDATED", onDriverLocationUpdated);
      socket.off("DRIVER_ONLINE", refreshOnPresenceChange);
      socket.off("DRIVER_OFFLINE", refreshOnPresenceChange);
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = null;
    };
  }, [loadDrivers]);

  useEffect(() => {
    const id = coordinatorId;
    const socket = socketRef.current;
    if (id && socket?.connected) {
      socket.emit("coordinator:register", id);
    }
  }, [coordinatorId]);

  const socketDotColor =
    socketStatus === "connected"
      ? theme.colors.online
      : socketStatus === "connecting"
        ? theme.colors.warning
        : theme.colors.offline;
  const socketLabel =
    socketStatus === "connected"
      ? "التتبع المباشر متصل"
      : socketStatus === "connecting"
        ? "جاري الاتصال…"
        : "التتبع متوقف";

  const focusDriver = (driver: LiveDriverDto) => {
    setSelectedDriverId(driver.driverId);
    setSelectedDriverFocusKey((current) => current + 1);
    setSheetDriver(driver);
  };

  const openOrderModal = (driver: LiveDriverDto) => {
    if (driver.isOnline === false) {
      feedback.warning("لا يمكن إسناد طلب لسائق غير نشط حاليًا.");
      return;
    }
    if (driver.isBusy) {
      feedback.warning("السائق مشغول الآن. انتظر حتى يصبح متاحًا.");
      return;
    }
    setSheetDriver(null);
    setModalDriver(driver);
    setOrderModalMode("choose");
    setPendingOrders([]);
    setSelectedPendingOrderId(null);
    setQuickFrom("");
    setQuickTo("");
    setQuickPhone("");
    setQuickAmount("");
    setQuickPricingMode("manual");
    setQuickName("");
    setQuickNotes("");
    setQuickCondition(driver.vehicleCondition === "OLD" ? "OLD" : "NEW");
  };

  const closeOrderModal = () => {
    if (submittingOrder) return;
    setModalDriver(null);
    setOrderModalMode("choose");
    setPendingOrders([]);
    setSelectedPendingOrderId(null);
  };

  const loadPendingOrders = useCallback(async () => {
    const session = await getSession();
    if (!session?.accessToken) {
      router.replace("/login");
      return;
    }
    setLoadingPendingOrders(true);
    try {
      const result = await coordinatorListOrders(session.accessToken, "active", {
        segment: "pending",
        limit: 80
      });
      setPendingOrders(result.orders);
      setSelectedPendingOrderId(null);
    } catch (e) {
      feedback.error(e instanceof Error ? e.message : "تعذر تحميل الطلبات المعلقة");
    } finally {
      setLoadingPendingOrders(false);
    }
  }, [router]);

  const openPendingOrdersForm = () => {
    setOrderModalMode("pending");
    void loadPendingOrders();
  };

  const assignPendingOrder = async () => {
    if (!modalDriver || !selectedPendingOrderId) return;
    const order = pendingOrders.find((item) => item.id === selectedPendingOrderId);
    if (!order) {
      feedback.warning("اختر طلبًا معلقًا أولًا.");
      return;
    }
    if (!orderMatchesDriver(order, modalDriver)) {
      feedback.warning("نوع سيارة السائق لا يطابق متطلب هذا الطلب.");
      return;
    }

    const session = await getSession();
    if (!session?.accessToken) {
      router.replace("/login");
      return;
    }

    setSubmittingOrder(true);
    try {
      await coordinatorAssignOrder(session.accessToken, selectedPendingOrderId, modalDriver.driverId);
      feedback.success(`تم إسناد الطلب المعلق إلى ${modalDriver.fullName}.`, "تم الإسناد");
      closeOrderModal();
      await loadDrivers("refresh");
    } catch (e) {
      feedback.error(e instanceof Error ? e.message : "تعذر إسناد الطلب المعلق");
    } finally {
      setSubmittingOrder(false);
    }
  };

  const submitNewOrder = async () => {
    if (!modalDriver) return;
    if (modalDriver.isBusy) {
      feedback.warning("السائق مشغول برحلة حاليًا.");
      return;
    }

    const session = await getSession();
    if (!session?.accessToken) {
      router.replace("/login");
      return;
    }

    const autoFare = quickPricingMode === "auto";
    const amount = Number(quickAmount.replace(",", ".").trim());
    if (!autoFare && (!Number.isFinite(amount) || amount <= 0)) {
      feedback.warning("أدخل مبلغًا صالحًا أكبر من صفر.");
      return;
    }
    if (!quickFrom.trim() || !quickTo.trim()) {
      feedback.warning("أدخل موقع الانطلاق والوجهة.");
      return;
    }
    if (!quickName.trim() && quickPhone.trim().length < 3) {
      feedback.warning("أدخل اسم الزبون أو رقم هاتف لا يقل عن 3 خانات.");
      return;
    }

    setSubmittingOrder(true);
    try {
      await coordinatorCreateOrder(session.accessToken, {
        customerName: quickName.trim() || undefined,
        customerPhone: quickPhone.trim() || undefined,
        pickupAddress: quickFrom.trim(),
        dropoffAddress: quickTo.trim(),
        ...(autoFare ? { distanceFare: true } : { amount }),
        notes: quickNotes.trim() || undefined,
        broadcastTarget: "ALL",
        vehicleCondition: quickCondition,
        assignToDriverId: modalDriver.driverId
      });
      feedback.success(`تم إنشاء الطلب وإسناده إلى ${modalDriver.fullName}.`, "تم الإسناد");
      closeOrderModal();
      await loadDrivers("refresh");
    } catch (e) {
      feedback.error(e instanceof Error ? e.message : "تعذر إنشاء الطلب وإسناده");
    } finally {
      setSubmittingOrder(false);
    }
  };

  const openWhatsApp = async (driver: LiveDriverDto) => {
    const url = buildWhatsAppChatUrl(driver.phone);
    if (!url) {
      feedback.info("لا يوجد رقم هاتف مسجّل لهذا السائق.", "واتساب");
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      feedback.error("تعذر فتح واتساب.");
    }
  };

  const bottomPad = coordinatorTabBarOuterHeight(insets.bottom) + 2;

  return (
    <CoordinatorTabScreen>
      <View style={[styles.root, { paddingBottom: bottomPad }]}>
        <View style={styles.toolbar}>
          <View style={styles.titleRow}>
            <View style={styles.titleBlock}>
              <View
                style={[styles.socketDot, { backgroundColor: socketDotColor }]}
                accessibilityLabel={socketLabel}
              />
              <Text style={styles.title}>السائقون</Text>
            </View>
            <View style={styles.toolbarActions}>
              <Pressable
                onPress={() => void loadDrivers("refresh")}
                style={[styles.softIconBtn, refreshing && styles.softIconBtnDisabled]}
                disabled={refreshing}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="تحديث المواقع"
              >
                {refreshing ? (
                  <ActivityIndicator size="small" color={theme.colors.textMuted} />
                ) : (
                  <Ionicons name="refresh-outline" size={20} color={theme.colors.textMuted} />
                )}
              </Pressable>
            </View>
          </View>

          <View style={styles.searchWrap}>
            <Ionicons name="search" size={18} color={theme.colors.textSubtle} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="ابحث عن سائق بالاسم أو الهاتف"
              placeholderTextColor={theme.colors.placeholder}
              style={styles.searchInput}
              returnKeyType="search"
            />
            {search ? (
              <Pressable onPress={() => setSearch("")} hitSlop={8}>
                <Ionicons name="close-circle" size={18} color={theme.colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

          {error ? <Text style={styles.errorText}>{error}</Text> : null}
        </View>

        <View style={styles.mapWrap}>
          <DriversDistributionMap
            drivers={drivers.filter((driver) => driver.isOnline !== false)}
            selectedDriverId={selectedDriverId}
            selectedDriverFocusKey={selectedDriverFocusKey}
            onSelectDriver={focusDriver}
          />
          {loading && drivers.length === 0 ? (
            <View style={styles.loadingOverlay}>
              <ActivityIndicator size="large" color={theme.colors.accent} />
            </View>
          ) : null}
        </View>
      </View>

      <Modal visible={!!sheetDriver} transparent animationType="slide" onRequestClose={() => setSheetDriver(null)}>
        <View style={styles.sheetBackdrop}>
          <Pressable style={{ flex: 1 }} onPress={() => setSheetDriver(null)} />
          {sheetDriver ? (
            <View style={[styles.sheetCard, { paddingBottom: Math.max(insets.bottom, 16) + 12 }]}>
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>{sheetDriver.fullName}</Text>
              <View
                style={[
                  styles.statusPill,
                  sheetDriver.isOnline === false
                    ? styles.statusPillOffline
                    : sheetDriver.isBusy
                      ? styles.statusPillBusy
                      : styles.statusPillOnline
                ]}
              >
                <Text style={styles.statusPillText}>{formatStatus(sheetDriver)}</Text>
              </View>
              <Text style={styles.sheetMeta}>
                {formatVehicle(sheetDriver)}
                {"\n"}
                {sheetDriver.phone?.trim() || "لا يوجد رقم هاتف"}
                {"\n"}
                {hasDriverLocation(sheetDriver) ? "له موقع ظاهر على الخريطة" : "لا يوجد موقع مباشر بعد"}
              </Text>
              <View style={styles.sheetActions}>
                <Pressable
                  style={[styles.sheetBtn, styles.sheetBtnSecondary]}
                  onPress={() => void openWhatsApp(sheetDriver)}
                >
                  <Ionicons name="logo-whatsapp" size={16} color={theme.colors.buttonSecondaryText} />
                  <Text style={styles.sheetBtnSecondaryText}>واتساب</Text>
                </Pressable>
                <Pressable
                  style={[styles.sheetBtn, styles.sheetBtnPrimary]}
                  onPress={() => openOrderModal(sheetDriver)}
                >
                  <Ionicons name="add-circle-outline" size={16} color={theme.colors.textInverse} />
                  <Text style={styles.sheetBtnPrimaryText}>إسناد طلب</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      <Modal visible={!!modalDriver} transparent animationType="slide" onRequestClose={closeOrderModal}>
        <KeyboardAvoidingView
          inModal
          behavior="padding"
          keyboardVerticalOffset={Platform.OS === "ios" ? -20 : 0}
          style={styles.modalRoot}
        >
          <Pressable style={styles.modalBackdrop} onPress={closeOrderModal} />
          <View
            style={[
              styles.modalCard,
              {
                height: ASSIGN_MODAL_MAX_HEIGHT,
                maxHeight: ASSIGN_MODAL_MAX_HEIGHT,
                paddingBottom: Math.max(insets.bottom, 16) + 12
              }
            ]}
          >
            <Text style={styles.modalTitle}>
              {orderModalMode === "choose"
                ? "إسناد طلب للسائق"
                : orderModalMode === "new"
                  ? "طلب جديد وإسناده مباشرة"
                  : "إسناد طلب معلق"}
            </Text>
            {modalDriver ? (
              <Text style={styles.modalSubtitle}>
                السائق المحدد: {modalDriver.fullName} — {formatVehicle(modalDriver)}
              </Text>
            ) : null}

            {orderModalMode === "choose" ? (
              <>
                <View style={styles.modeChoices}>
                  <Pressable style={styles.modeChoiceCard} onPress={() => setOrderModalMode("new")}>
                    <Text style={styles.modeChoiceTitle}>طلب جديد</Text>
                    <Text style={styles.modeChoiceHint}>إنشاء طلب جديد وإسناده مباشرة لهذا السائق.</Text>
                  </Pressable>
                  <Pressable style={styles.modeChoiceCard} onPress={openPendingOrdersForm}>
                    <Text style={styles.modeChoiceTitle}>طلب معلق</Text>
                    <Text style={styles.modeChoiceHint}>اختيار طلب معلق من قائمة طلباتك وإسناده للسائق.</Text>
                  </Pressable>
                </View>
                <View style={styles.modalActions}>
                  <Pressable style={styles.cancelBtn} onPress={closeOrderModal}>
                    <Text style={styles.cancelBtnText}>إلغاء</Text>
                  </Pressable>
                </View>
              </>
            ) : orderModalMode === "new" ? (
              <>
                <ScrollView
                  ref={assignScrollRef}
                  style={styles.modalScroll}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                  automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={[
                    styles.modalScrollContent,
                    { paddingBottom: 24 + androidKeyboardPad }
                  ]}
                >
                  <Text style={styles.fieldLabel}>اسم الزبون</Text>
                  <TextInput
                    value={quickName}
                    onChangeText={setQuickName}
                    placeholder="اختياري إذا كان رقم الهاتف موجودًا"
                    placeholderTextColor={theme.colors.placeholder}
                    style={styles.input}
                    editable={!submittingOrder}
                    onFocus={() => {
                      setTimeout(() => assignScrollRef.current?.scrollTo({ y: 0, animated: true }), 120);
                    }}
                  />
                  <Text style={styles.fieldLabel}>هاتف الزبون</Text>
                  <TextInput
                    value={quickPhone}
                    onChangeText={setQuickPhone}
                    placeholder="مثال: 0944xxxxxx"
                    placeholderTextColor={theme.colors.placeholder}
                    style={styles.input}
                    keyboardType="phone-pad"
                    editable={!submittingOrder}
                  />
                  <Text style={styles.fieldLabel}>عنوان الانطلاق</Text>
                  <TextInput
                    value={quickFrom}
                    onChangeText={setQuickFrom}
                    placeholder="أدخل موقع الانطلاق"
                    placeholderTextColor={theme.colors.placeholder}
                    style={styles.input}
                    editable={!submittingOrder}
                  />
                  <Text style={styles.fieldLabel}>الوجهة</Text>
                  <TextInput
                    value={quickTo}
                    onChangeText={setQuickTo}
                    placeholder="أدخل الوجهة"
                    placeholderTextColor={theme.colors.placeholder}
                    style={styles.input}
                    editable={!submittingOrder}
                  />
                  <Text style={styles.fieldLabel}>حالة السيارة</Text>
                  <View style={styles.choiceRow}>
                    <Pressable
                      onPress={() => setQuickCondition("NEW")}
                      style={[styles.choice, quickCondition === "NEW" && styles.choiceOn]}
                    >
                      <Text style={[styles.choiceText, quickCondition === "NEW" && styles.choiceTextOn]}>جديدة</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setQuickCondition("OLD")}
                      style={[styles.choice, quickCondition === "OLD" && styles.choiceOn]}
                    >
                      <Text style={[styles.choiceText, quickCondition === "OLD" && styles.choiceTextOn]}>قديمة</Text>
                    </Pressable>
                  </View>
                  <Text style={styles.fieldLabel}>تسعير الطلب</Text>
                  <View style={styles.choiceRow}>
                    <Pressable
                      onPress={() => setQuickPricingMode("auto")}
                      style={[styles.choice, quickPricingMode === "auto" && styles.choiceOn]}
                      disabled={submittingOrder}
                    >
                      <Text style={[styles.choiceText, quickPricingMode === "auto" && styles.choiceTextOn]}>
                        تسعير آلي
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setQuickPricingMode("manual")}
                      style={[styles.choice, quickPricingMode === "manual" && styles.choiceOn]}
                      disabled={submittingOrder}
                    >
                      <Text style={[styles.choiceText, quickPricingMode === "manual" && styles.choiceTextOn]}>
                        تسعير يدوي
                      </Text>
                    </Pressable>
                  </View>
                  {quickPricingMode === "manual" ? (
                    <>
                      <Text style={styles.fieldLabel}>الأجرة</Text>
                      <TextInput
                        value={quickAmount}
                        onChangeText={setQuickAmount}
                        placeholder="0"
                        placeholderTextColor={theme.colors.placeholder}
                        style={styles.input}
                        keyboardType="decimal-pad"
                        editable={!submittingOrder}
                        onFocus={() => {
                          setTimeout(
                            () => assignScrollRef.current?.scrollToEnd({ animated: true }),
                            Platform.OS === "android" ? 280 : 120
                          );
                        }}
                      />
                    </>
                  ) : (
                    <Text style={styles.autoFareHint}>
                      تُحسب الأجرة تلقائيًا حسب المسافة عند انتهاء الرحلة (نفس تسعيرة تيليجرام).
                    </Text>
                  )}
                  <Text style={styles.fieldLabel}>ملاحظات</Text>
                  <TextInput
                    value={quickNotes}
                    onChangeText={setQuickNotes}
                    placeholder="ملاحظات إضافية للسائق أو للطلب"
                    placeholderTextColor={theme.colors.placeholder}
                    style={[styles.input, { minHeight: 72, textAlignVertical: "top" }]}
                    multiline
                    editable={!submittingOrder}
                    onFocus={() => {
                      setTimeout(
                        () => assignScrollRef.current?.scrollToEnd({ animated: true }),
                        Platform.OS === "android" ? 280 : 120
                      );
                    }}
                  />
                </ScrollView>
                <View style={styles.modalActions}>
                  <Pressable
                    style={[styles.cancelBtn, submittingOrder && styles.btnDisabled]}
                    disabled={submittingOrder}
                    onPress={() => setOrderModalMode("choose")}
                  >
                    <Text style={styles.cancelBtnText}>رجوع</Text>
                  </Pressable>
                  <Pressable
                    style={[styles.submitBtn, submittingOrder && styles.btnDisabled]}
                    disabled={submittingOrder}
                    onPress={() => void submitNewOrder()}
                  >
                    {submittingOrder ? (
                      <ActivityIndicator color={theme.colors.textInverse} />
                    ) : (
                      <Text style={styles.submitBtnText}>إنشاء وإسناد</Text>
                    )}
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                <View style={styles.pendingToolbar}>
                  <Text style={styles.pendingHint}>اختر طلبًا معلقًا من قائمتك لإسناده إلى السائق.</Text>
                  <Pressable
                    onPress={() => void loadPendingOrders()}
                    style={[styles.refreshBtn, loadingPendingOrders && styles.btnDisabled]}
                    disabled={loadingPendingOrders}
                  >
                    <Text style={styles.refreshBtnText}>
                      {loadingPendingOrders ? "…" : "تحديث"}
                    </Text>
                  </Pressable>
                </View>
                <ScrollView
                  style={styles.modalScroll}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.pendingList}
                >
                  {loadingPendingOrders ? (
                    <Text style={styles.emptyState}>جاري تحميل الطلبات المعلقة…</Text>
                  ) : pendingOrders.length === 0 ? (
                    <Text style={styles.emptyState}>لا توجد طلبات معلقة حاليًا.</Text>
                  ) : (
                    pendingOrders.map((order) => {
                      const compatible = modalDriver ? orderMatchesDriver(order, modalDriver) : false;
                      const selected = order.id === selectedPendingOrderId;
                      return (
                        <Pressable
                          key={order.id}
                          style={[
                            styles.pendingItem,
                            selected && styles.pendingItemSelected,
                            !compatible && styles.pendingItemDisabled
                          ]}
                          disabled={!compatible || submittingOrder}
                          onPress={() => setSelectedPendingOrderId(order.id)}
                        >
                          <View style={styles.pendingItemHead}>
                            <Text style={styles.pendingItemCustomer}>
                              {order.customerName?.trim() || "زبون"}
                            </Text>
                            <Text style={styles.pendingItemAmount}>{formatOrderAmount(order.amount)}</Text>
                          </View>
                          <Text style={styles.pendingItemRoute}>
                            من: {order.pickupAddress}
                            {"\n"}
                            إلى: {order.dropoffAddress}
                          </Text>
                          <Text style={styles.pendingItemMeta}>
                            السيارة: {vehicleRequirementLabel(order.vehicleRequirement)} ·{" "}
                            {vehicleConditionLabel(order.vehicleCondition)}
                          </Text>
                          {!compatible ? (
                            <Text style={styles.pendingItemWarning}>لا يطابق حالة السيارة أو نوعها</Text>
                          ) : null}
                        </Pressable>
                      );
                    })
                  )}
                </ScrollView>
                <View style={styles.modalActions}>
                  <Pressable
                    style={[styles.cancelBtn, submittingOrder && styles.btnDisabled]}
                    disabled={submittingOrder}
                    onPress={() => setOrderModalMode("choose")}
                  >
                    <Text style={styles.cancelBtnText}>رجوع</Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.submitBtn,
                      (submittingOrder || !selectedPendingOrderId) && styles.btnDisabled
                    ]}
                    disabled={submittingOrder || !selectedPendingOrderId}
                    onPress={() => void assignPendingOrder()}
                  >
                    {submittingOrder ? (
                      <ActivityIndicator color={theme.colors.textInverse} />
                    ) : (
                      <Text style={styles.submitBtnText}>إسناد المحدد</Text>
                    )}
                  </Pressable>
                </View>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </CoordinatorTabScreen>
  );
}
