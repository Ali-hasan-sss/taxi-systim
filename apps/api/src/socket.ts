import type { Server, Socket } from "socket.io";
import { OrderBroadcastTarget, OrderStatus, OrderVehicleRequirement, VehicleCondition, VehicleKind, type Order } from "@prisma/client";
import { chatSocketEvents, socketEvents } from "@taxi/config";
import { CHAT_GLOBAL_ROOM, emitChatReceipt } from "./modules/chat/chat-socket";
import { chatService } from "./modules/chat/chat.service";
import { setChatUserConnected } from "./modules/chat/chat-presence";
import { prisma } from "./shared/prisma";
import { AppError } from "./shared/app-error";
import { COORDINATOR_DISABLED_MESSAGE } from "./shared/auth";
import {
  APP_UPDATE_REQUIRED_CODE,
  evaluateMobileAppVersion,
  evaluateUnknownMobileAppVersion,
  type MobileAppKind
} from "./shared/app-version";
import { isNativeMobileUserAgent, readHandshakeAppMeta } from "./shared/mobile-app-version-guard";
import { redis, redisEnabled } from "./shared/redis";
import { orderToSocketPayload } from "./modules/orders/order-socket-payload";
import { driverMatchesOrderAudience, driverWhereMatchesOrderAudience } from "./modules/orders/order-vehicle-filter";
import { recordTelegramTripPoint } from "./modules/telegram/trip-track";
import { isTeleport, isUsableGps } from "./shared/gps-point";
import {
  bindOrderDraftPulseListener,
  orderDraftPulseAllows,
  refreshOrderDraftPulseEnabled
} from "./shared/order-draft-pulse";

const memOnline = new Map<string, boolean>();
const memLocations = new Map<string, { lat: number; lng: number; at: number }>();
const memBusyState = new Map<string, { value: boolean; fetchedAt: number }>();
const memLastLocationAcceptedAt = new Map<string, number>();

/** سائقون أرسلوا driver:online — طلبات «نوع السيارة: غير مهم» تُبث هنا ليصل الطلب للجميع */
export const ROOM_DRIVERS_ONLINE = "drivers-online";
const ROOM_ALL_DRIVERS = "drivers";
const ORDER_DRAFT_TTL_MS = 25_000;
const ORDER_DRAFT_DISCONNECT_GRACE_MS = 45_000;

const orderDraftTimers = new Map<string, ReturnType<typeof setTimeout>>();
const driverSocketIds = new Set<string>();
let lastOrderDraftBroadcast: boolean | null = null;

function emitOrderDraftState(io: Server) {
  const active = orderDraftPulseAllows() && orderDraftTimers.size > 0;
  const payload = { active };
  io.to(ROOM_ALL_DRIVERS).emit(socketEvents.ORDER_DRAFT_TYPING, payload);
  for (const socketId of driverSocketIds) {
    io.to(socketId).emit(socketEvents.ORDER_DRAFT_TYPING, payload);
  }
  if (lastOrderDraftBroadcast !== active) {
    lastOrderDraftBroadcast = active;
    console.log(`[order-draft] active=${active} coordinators=${orderDraftTimers.size} drivers=${driverSocketIds.size}`);
  }
}

function setOrderDraftActive(io: Server, socketId: string, active: boolean) {
  const prev = orderDraftTimers.get(socketId);
  if (prev) clearTimeout(prev);
  if (!active) {
    if (!orderDraftTimers.has(socketId)) return;
    orderDraftTimers.delete(socketId);
    emitOrderDraftState(io);
    return;
  }
  orderDraftTimers.set(
    socketId,
    setTimeout(() => {
      orderDraftTimers.delete(socketId);
      emitOrderDraftState(io);
    }, ORDER_DRAFT_TTL_MS)
  );
  emitOrderDraftState(io);
}

let boundOrderDraftIo: Server | null = null;

function clearOrderDraftPulse(io: Server) {
  for (const timer of orderDraftTimers.values()) clearTimeout(timer);
  orderDraftTimers.clear();
  emitOrderDraftState(io);
}

bindOrderDraftPulseListener((allowed) => {
  const io = boundOrderDraftIo;
  if (!io || allowed) return;
  clearOrderDraftPulse(io);
});

function holdOrderDraftAfterDisconnect(io: Server, socketId: string) {
  if (!orderDraftTimers.has(socketId)) return;
  const prev = orderDraftTimers.get(socketId);
  if (prev) clearTimeout(prev);
  orderDraftTimers.set(
    socketId,
    setTimeout(() => {
      orderDraftTimers.delete(socketId);
      emitOrderDraftState(io);
    }, ORDER_DRAFT_DISCONNECT_GRACE_MS)
  );
}
/** غرف قديمة تُغادَر عند إعادة الاتصال حتى لا يصل طلب لنوع السيارة دون حالتها */
const LEGACY_VEHICLE_ROOMS = ["orders:vehicle:public", "orders:vehicle:private", "orders:vehicle:vip"];
const ROOM_CONDITION_NEW = "orders:condition:new";
const ROOM_CONDITION_OLD = "orders:condition:old";
type DriverCarCondition = typeof VehicleCondition.NEW | typeof VehicleCondition.OLD;
const VEHICLE_CONDITION_ROOMS: Record<VehicleKind, Record<DriverCarCondition, string>> = {
  [VehicleKind.PUBLIC]: { [VehicleCondition.NEW]: "orders:vehicle:public:new", [VehicleCondition.OLD]: "orders:vehicle:public:old" },
  [VehicleKind.PRIVATE]: { [VehicleCondition.NEW]: "orders:vehicle:private:new", [VehicleCondition.OLD]: "orders:vehicle:private:old" },
  [VehicleKind.VIP]: { [VehicleCondition.NEW]: "orders:vehicle:vip:new", [VehicleCondition.OLD]: "orders:vehicle:vip:old" }
};
const ORDER_TARGET_ROOMS = [
  ROOM_CONDITION_NEW,
  ROOM_CONDITION_OLD,
  ...Object.values(VEHICLE_CONDITION_ROOMS).flatMap((row) => Object.values(row)),
  ...LEGACY_VEHICLE_ROOMS
];
/** غرفة تطبيقات المنسقين — لاستلام NEW_ORDER دون إرساله لكل السوكيتات */
const ROOM_COORDINATORS = "coordinators";
const DRIVER_LOCATION_MIN_INTERVAL_MS = Math.max(1_000, Number(process.env.DRIVER_LOCATION_MIN_INTERVAL_MS ?? 1_000));
/** موقع أقدم من هذا لا يُرسم على الخريطة حتى لا يبقى مكان سابق بعد انقطاع البث */
const LIVE_LOCATION_MAX_AGE_MS = Math.max(15_000, Number(process.env.LIVE_LOCATION_MAX_AGE_MS ?? 25_000));
const DRIVER_BUSY_CACHE_MS = Math.max(1_000, Number(process.env.DRIVER_BUSY_CACHE_MS ?? 15_000));
const DRIVER_BUSY_STATUSES = new Set<OrderStatus>([
  OrderStatus.ACCEPTED,
  OrderStatus.ARRIVED,
  OrderStatus.EN_ROUTE_TO_CUSTOMER,
  OrderStatus.STARTED
]);

function isFiniteCoord(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function setDriverBusyState(driverId: string, isBusy: boolean) {
  memBusyState.set(driverId, { value: isBusy, fetchedAt: Date.now() });
}

function syncBusyStateFromOrder(order: Order) {
  if (!order.driverId) return;
  setDriverBusyState(order.driverId, DRIVER_BUSY_STATUSES.has(order.status));
}

function shouldAcceptDriverLocationUpdate(driverId: string) {
  const now = Date.now();
  const last = memLastLocationAcceptedAt.get(driverId) ?? 0;
  if (now - last < DRIVER_LOCATION_MIN_INTERVAL_MS) {
    return false;
  }
  memLastLocationAcceptedAt.set(driverId, now);
  return true;
}

async function getDriverBusyState(driverId: string): Promise<boolean> {
  const cached = memBusyState.get(driverId);
  const now = Date.now();
  if (cached && now - cached.fetchedAt < DRIVER_BUSY_CACHE_MS) {
    return cached.value;
  }
  let isBusy = false;
  try {
    const row = await prisma.driver.findUnique({
      where: { id: driverId },
      select: { isBusy: true }
    });
    isBusy = row?.isBusy ?? false;
  } catch {
    /* تجاهل */
  }
  setDriverBusyState(driverId, isBusy);
  return isBusy;
}

/** يعمل مع `Socket` المحلي ومع `RemoteSocket` الناتج عن `fetchSockets` */
function leaveOrderTargetRooms(socket: { leave: (room: string) => void | Promise<void> }) {
  for (const room of ORDER_TARGET_ROOMS) void socket.leave(room);
}

function syncOrderVehicleRooms(
  socket: { leave: (room: string) => void | Promise<void>; join: (room: string) => void | Promise<void> },
  vehicleKind: VehicleKind | null,
  vehicleCondition: VehicleCondition | null
) {
  leaveOrderTargetRooms(socket);
  const condition = vehicleCondition === VehicleCondition.OLD ? VehicleCondition.OLD : VehicleCondition.NEW;
  void socket.join(condition === VehicleCondition.OLD ? ROOM_CONDITION_OLD : ROOM_CONDITION_NEW);
  if (vehicleKind) void socket.join(VEHICLE_CONDITION_ROOMS[vehicleKind][condition]);
}

function orderBroadcastRooms(order: {
  vehicleRequirement: OrderVehicleRequirement;
  vehicleCondition?: VehicleCondition | null;
}): string[] {
  const conditions: DriverCarCondition[] =
    !order.vehicleCondition || order.vehicleCondition === VehicleCondition.ANY
      ? [VehicleCondition.NEW, VehicleCondition.OLD]
      : [order.vehicleCondition === VehicleCondition.OLD ? VehicleCondition.OLD : VehicleCondition.NEW];
  return conditions.map((condition) => {
    if (order.vehicleRequirement === OrderVehicleRequirement.PUBLIC) {
      return VEHICLE_CONDITION_ROOMS[VehicleKind.PUBLIC][condition];
    }
    if (order.vehicleRequirement === OrderVehicleRequirement.PRIVATE) {
      return VEHICLE_CONDITION_ROOMS[VehicleKind.PRIVATE][condition];
    }
    if (order.vehicleRequirement === OrderVehicleRequirement.VIP) {
      return VEHICLE_CONDITION_ROOMS[VehicleKind.VIP][condition];
    }
    return condition === VehicleCondition.OLD ? ROOM_CONDITION_OLD : ROOM_CONDITION_NEW;
  });
}

async function eligibleOnlineDriverDbIdsForOrderVehicle(order: Order): Promise<string[]> {
  const rows = await prisma.driver.findMany({
    where: {
      isOnline: true,
      user: { isActive: true },
      ...driverWhereMatchesOrderAudience(order)
    },
    select: { id: true }
  });
  return rows.map((r) => r.id);
}

/** منطق استهداف طلب جديد: أقرب 3 متصلين بموقع يطابقون نوع السيارة، أو كل المتصلين المطابقين عند «الجميع» أو عند غياب إحداثيات/مواقع. */
async function collectNewOrderTargetDriverDbIds(order: Order): Promise<string[]> {
  if (order.broadcastTarget === OrderBroadcastTarget.ALL) {
    return eligibleOnlineDriverDbIdsForOrderVehicle(order);
  }

  const refLat = order.pickupLat;
  const refLng = order.pickupLng;
  if (refLat == null || refLng == null) {
    return eligibleOnlineDriverDbIdsForOrderVehicle(order);
  }

  const withLoc = await getDriverLocationsForNearest();
  if (withLoc.length === 0) {
    return eligibleOnlineDriverDbIdsForOrderVehicle(order);
  }

  const kindRows = await prisma.driver.findMany({
    where: { id: { in: withLoc.map((d) => d.driverId) } },
    select: { id: true, vehicleKind: true, vehicleCondition: true }
  });
  const kindMap = new Map(kindRows.map((r) => [r.id, r]));
  const ranked = withLoc
    .map((d) => ({
      driverId: d.driverId,
      dKm: haversineKm(refLat, refLng, d.lat, d.lng),
      vehicleKind: kindMap.get(d.driverId)?.vehicleKind ?? null,
      vehicleCondition: kindMap.get(d.driverId)?.vehicleCondition ?? null
    }))
    .filter((d) => driverMatchesOrderAudience(order, d))
    .sort((a, b) => a.dKm - b.dKm);
  const top = ranked.slice(0, 3).map((d) => d.driverId);
  if (top.length === 0) {
    return eligibleOnlineDriverDbIdsForOrderVehicle(order);
  }
  return top;
}

export const socketWrite = async (cb: () => Promise<unknown>) => {
  if (!redisEnabled) return;
  try {
    await cb();
  } catch {
    // Redis is optional in local dev mode.
  }
};

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

async function isDriverOnline(driverId: string): Promise<boolean> {
  if (memOnline.get(driverId)) return true;
  if (redisEnabled) {
    try {
      const v = await redis.hexists("drivers:online", driverId);
      return v === 1;
    } catch {
      return false;
    }
  }
  return false;
}

/** آخر موقع حديث فقط. نقاط Redis بلا وقت أو الأقدم من نافذة البث تُهمل حتى لا تُرسم أماكن سابقة. */
export async function getDriverLocationsForNearest(): Promise<
  Array<{ driverId: string; lat: number; lng: number; at: number }>
> {
  const now = Date.now();
  const merged = new Map<string, { lat: number; lng: number; at: number }>();
  const accept = (driverId: string, lat: number, lng: number, at: number) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(at)) return;
    if (now - at > LIVE_LOCATION_MAX_AGE_MS) return;
    const current = merged.get(driverId);
    if (!current || at >= current.at) merged.set(driverId, { lat, lng, at });
  };
  if (redisEnabled) {
    try {
      const raw = await redis.hgetall("drivers:locations");
      for (const [driverId, json] of Object.entries(raw)) {
        try {
          const p = JSON.parse(json) as { lat?: number; lng?: number; at?: number };
          if (typeof p.lat === "number" && typeof p.lng === "number" && typeof p.at === "number") {
            accept(driverId, p.lat, p.lng, p.at);
          }
        } catch {
          /* skip */
        }
      }
    } catch {
      /* ignore */
    }
  }
  for (const [id, loc] of memLocations) {
    accept(id, loc.lat, loc.lng, loc.at);
  }
  const out: Array<{ driverId: string; lat: number; lng: number; at: number }> = [];
  for (const [driverId, loc] of merged) {
    // eslint-disable-next-line no-await-in-loop
    if (await isDriverOnline(driverId)) {
      out.push({ driverId, ...loc });
    }
  }
  return out;
}

/** السائقون الموجودون فعليًا الآن في غرفة «متصل» على السوكيت */
export async function getConnectedOnlineDriverIds(io: Server): Promise<string[]> {
  const sockets = await io.in(ROOM_DRIVERS_ONLINE).fetchSockets();
  const ids = new Set<string>();
  for (const socket of sockets) {
    for (const room of socket.rooms) {
      if (room.startsWith("driver:")) {
        ids.add(room.slice("driver:".length));
      }
    }
  }
  return [...ids];
}

/**
 * بعد تعديل نوع السيارة من الأدمن: إعادة إلحاق سوكيتات السائق بغرف `orders:vehicle:*`
 * دون الحاجة لإعادة تشغيل «متصل».
 */
export async function resyncDriverOrderVehicleRooms(io: Server, driverDbId: string): Promise<void> {
  const row = await prisma.driver.findUnique({
    where: { id: driverDbId },
    select: { vehicleKind: true, vehicleCondition: true }
  });
  const vehicleKind = row?.vehicleKind ?? null;
  const vehicleCondition = row?.vehicleCondition ?? VehicleCondition.NEW;
  const sockets = await io.in(`driver:${driverDbId}`).fetchSockets();
  for (const s of sockets) {
    syncOrderVehicleRooms(s, vehicleKind, vehicleCondition);
  }
}

async function coordinatorNameForOrder(order: Order): Promise<string> {
  const fromRelation = (order as Order & { coordinator?: { user?: { fullName?: string | null } | null } | null })
    .coordinator?.user?.fullName?.trim();
  if (fromRelation) return fromRelation;
  const row = await prisma.coordinator.findUnique({
    where: { id: order.coordinatorId },
    select: { user: { select: { fullName: true } } }
  });
  return row?.user.fullName?.trim() || "—";
}

function isAssignedAwayFromDriverPool(order: { driverId: string | null; status: OrderStatus }): boolean {
  return Boolean(order.driverId) || order.status !== OrderStatus.PENDING;
}

export async function broadcastNewOrder(io: Server, order: Order) {
  if (isAssignedAwayFromDriverPool(order)) return;

  const payload = orderToSocketPayload({
    ...order,
    coordinatorName: await coordinatorNameForOrder(order)
  });
  io.to(ROOM_COORDINATORS).emit(socketEvents.NEW_ORDER, payload);

  if (order.broadcastTarget === OrderBroadcastTarget.ALL) {
    for (const room of orderBroadcastRooms(order)) {
      io.to(room).emit(socketEvents.NEW_ORDER, payload);
    }
    return;
  }

  const targetIds = await collectNewOrderTargetDriverDbIds(order);
  for (const id of targetIds) {
    io.to(`driver:${id}`).emit(socketEvents.NEW_ORDER, payload);
  }
}

/** نفس منطق استهداف طلب جديد (سوكيت) لإرسال إشعار دفع للسائقين المعنيين */
export async function getPushTargetDriverUserIdsForNewOrder(
  order: Order,
  io?: Server
): Promise<string[]> {
  if (isAssignedAwayFromDriverPool(order)) return [];

  const driverIds = new Set(await collectNewOrderTargetDriverDbIds(order));

  if (io && order.broadcastTarget === OrderBroadcastTarget.ALL) {
    const connected = await getConnectedOnlineDriverIds(io);
    if (connected.length > 0) {
      const rows = await prisma.driver.findMany({
        where: { id: { in: connected }, user: { isActive: true } },
        select: { id: true, vehicleKind: true, vehicleCondition: true }
      });
      for (const row of rows) {
        if (driverMatchesOrderAudience(order, row)) {
          driverIds.add(row.id);
        }
      }
    }
  }

  if (driverIds.size === 0) return [];
  const drivers = await prisma.driver.findMany({
    where: { id: { in: [...driverIds] }, user: { isActive: true } },
    select: { userId: true }
  });
  return [...new Set(drivers.map((d) => d.userId))];
}

/** بث سوكيت + إشعار دفع لطلب معلّق جديد — منسق أو طلب ويب بعد النشر */
export async function dispatchNewPendingOrderToDrivers(io: Server, order: Order): Promise<void> {
  if (isAssignedAwayFromDriverPool(order)) return;
  await broadcastNewOrder(io, order);
  const { notifyDriversNewOrderPush } = await import("./shared/expo-push");
  await notifyDriversNewOrderPush(order, io);
}

/** إسناد من المنسق/المدير: للسائق المختار والمنسقين فقط — دون إظهار الطلب لبقية السائقين */
export function emitOrderAssigned(io: Server, order: Order) {
  syncBusyStateFromOrder(order);
  const payload = orderToSocketPayload(order);
  if (order.driverId) {
    io.to(`driver:${order.driverId}`).emit(socketEvents.ORDER_ASSIGNED, payload);
  }
  io.to(ROOM_COORDINATORS).emit(socketEvents.ORDER_ASSIGNED, payload);
}

/** إخراج سائق من غرف البث (تعطيل الحساب أو تجاوز حد المترتب) */
export async function forceDriverOffline(
  io: Server,
  driverDbId: string,
  opts?: { notifyDriver?: boolean; reason?: "disabled" | "debt"; message?: string }
) {
  if (!driverDbId) return;
  memOnline.delete(driverDbId);
  memLocations.delete(driverDbId);
  memBusyState.delete(driverDbId);
  memLastLocationAcceptedAt.delete(driverDbId);
  await socketWrite(() => redis.hdel("drivers:online", driverDbId));
  await socketWrite(() => redis.hdel("drivers:locations", driverDbId));
  try {
    await prisma.driver.update({ where: { id: driverDbId }, data: { isOnline: false } });
  } catch {
    /* تجاهل */
  }
  const sockets = await io.in(`driver:${driverDbId}`).fetchSockets();
  for (const s of sockets) {
    void s.leave(ROOM_DRIVERS_ONLINE);
    leaveOrderTargetRooms(s);
    if (opts?.notifyDriver !== false) {
      s.emit(socketEvents.DRIVER_FORCE_OFFLINE, {
        driverId: driverDbId,
        reason: opts?.reason ?? "disabled",
        message: opts?.message
      });
    }
  }
  io.to(ROOM_COORDINATORS).emit(socketEvents.DRIVER_OFFLINE, { driverId: driverDbId });
}

export function emitDriverDebtCleared(io: Server, driverDbId: string, remainingDebt: number) {
  io.to(`driver:${driverDbId}`).emit(socketEvents.DRIVER_DEBT_CLEARED, {
    driverId: driverDbId,
    remainingDebt
  });
}

export function emitDriverFinanceUpdated(io: Server, driverDbId: string, remainingDebt: number) {
  io.to(`driver:${driverDbId}`).emit(socketEvents.DRIVER_FINANCE_UPDATED, {
    driverId: driverDbId,
    remainingDebt
  });
}

export function emitDriverNotification(
  io: Server,
  driverDbId: string,
  payload: { id: string; type: string; title: string; body: string; readAt: string | null; createdAt: string }
) {
  io.to(`driver:${driverDbId}`).emit(socketEvents.DRIVER_NOTIFICATION, payload);
}

/** بعد قبول سائق لطلب معلق — نفس حمولة الإسناد ليزيل الطلب من قوائم البقية */
export function emitDriverClaimedOrder(io: Server, order: Order) {
  syncBusyStateFromOrder(order);
  const payload = orderToSocketPayload(order);
  io.emit(socketEvents.ORDER_ASSIGNED, payload);
}

export function emitPendingOrderCancelled(io: Server, orderId: string) {
  io.emit(socketEvents.ORDER_PENDING_CANCELLED, { orderId });
}

export function emitOrderStatusUpdated(io: Server, order: Order) {
  syncBusyStateFromOrder(order);
  const payload = orderToSocketPayload(order);
  io.to(ROOM_COORDINATORS).emit(socketEvents.ORDER_STATUS_UPDATED, payload);
  if (order.driverId) {
    io.to(`driver:${order.driverId}`).emit(socketEvents.ORDER_STATUS_UPDATED, payload);
  }
}

/** تحرير السائق السابق بعد إلغائه الطلب ثم إبقاء المنسقين على اطّلاع بالحالة الجديدة. */
export function emitDriverReleasedFromOrder(io: Server, order: Order, previousDriverId: string) {
  setDriverBusyState(previousDriverId, false);
  const payload = orderToSocketPayload(order);
  io.to(`driver:${previousDriverId}`).emit(socketEvents.ORDER_STATUS_UPDATED, payload);
  io.to(ROOM_COORDINATORS).emit(socketEvents.ORDER_STATUS_UPDATED, payload);
}

let socketServer: Server | null = null;

export function getSocketServer(): Server | null {
  return socketServer;
}

export async function disconnectSocketsForUser(userId: string) {
  const io = socketServer;
  if (!io) return;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { driver: { select: { id: true } } }
  });
  const sockets = await io.fetchSockets();
  const driverRoom = user?.driver?.id ? `driver:${user.driver.id}` : null;
  await Promise.all(
    sockets
      .filter((remote) => {
        if (remote.data.coordinatorUserId === userId || remote.data.chatUserId === userId) return true;
        return driverRoom ? remote.rooms.has(driverRoom) : false;
      })
      .map((remote) => remote.disconnect(true))
  );
}

export async function disconnectCoordinatorByUserId(io: Server, userId: string) {
  const sockets = await io.fetchSockets();
  await Promise.all(
    sockets
      .filter((remote) => remote.data.coordinatorUserId === userId || remote.data.chatUserId === userId)
      .map((remote) => remote.disconnect(true))
  );
}

async function rejectOutdatedSocket(socket: Socket, kind: MobileAppKind): Promise<boolean> {
  if (socket.data.appVersionOk === true) return false;
  const meta = readHandshakeAppMeta(socket.handshake);
  const result = await evaluateMobileAppVersion(kind, meta.version);
  if (result.ok) {
    socket.data.appVersionOk = true;
    return false;
  }
  socket.emit("app:update-required", { message: result.message, code: APP_UPDATE_REQUIRED_CODE });
  socket.disconnect(true);
  return true;
}

export const initSocket = (io: Server) => {
  socketServer = io;
  boundOrderDraftIo = io;
  io.use(async (socket, next) => {
    const meta = readHandshakeAppMeta(socket.handshake);
    const ua = String(socket.handshake.headers["user-agent"] ?? "");
    if (meta.kind) {
      const result = await evaluateMobileAppVersion(meta.kind, meta.version);
      if (!result.ok) {
        next(new Error(result.message));
        return;
      }
      socket.data.appVersionOk = true;
      next();
      return;
    }
    if (isNativeMobileUserAgent(ua)) {
      const result = await evaluateUnknownMobileAppVersion(meta.version);
      if (!result.ok) {
        next(new Error(result.message));
        return;
      }
    }
    next();
  });
  io.on("connection", (socket) => {
    socket.on("driver:register", async (driverId: string) => {
      if (typeof driverId !== "string" || !driverId) return;
      if (await rejectOutdatedSocket(socket, "driver")) return;
      driverSocketIds.add(socket.id);
      void socket.join(`driver:${driverId}`);
      void socket.join(ROOM_ALL_DRIVERS);
      const pulseAllowed = await refreshOrderDraftPulseEnabled();
      socket.emit(socketEvents.ORDER_DRAFT_TYPING, {
        active: pulseAllowed && orderDraftTimers.size > 0
      });
    });

    socket.on("coordinator:register", async (coordinatorId: string) => {
      if (typeof coordinatorId !== "string" || !coordinatorId) return;
      if (await rejectOutdatedSocket(socket, "coordinator")) return;
      try {
        const row = await prisma.coordinator.findUnique({
          where: { id: coordinatorId },
          select: {
            userId: true,
            user: { select: { role: true, isActive: true, deletedAt: true } }
          }
        });
        if (!row || row.user.role !== "COORDINATOR" || !row.user.isActive || row.user.deletedAt) {
          socket.emit("coordinator:disabled", { message: COORDINATOR_DISABLED_MESSAGE });
          socket.disconnect(true);
          return;
        }
        socket.data.coordinatorUserId = row.userId;
        void socket.join(ROOM_COORDINATORS);
      } catch {
        socket.disconnect(true);
      }
    });

    socket.on("admin:register", () => {
      void socket.join(ROOM_COORDINATORS);
    });

    socket.on(chatSocketEvents.REGISTER, async (userId: string) => {
      if (typeof userId !== "string" || !userId) return;
      try {
        const user = await prisma.user.findUnique({
          where: { id: userId },
          select: { role: true, isActive: true, deletedAt: true }
        });
        if (user?.role === "COORDINATOR" && (!user.isActive || user.deletedAt)) {
          socket.emit("coordinator:disabled", { message: COORDINATOR_DISABLED_MESSAGE });
          socket.disconnect(true);
          return;
        }
        if (user?.role === "DRIVER" && (await rejectOutdatedSocket(socket, "driver"))) return;
        if (user?.role === "COORDINATOR" && (await rejectOutdatedSocket(socket, "coordinator"))) return;
        if (user?.role) socket.data.appRole = user.role;
      } catch {
        socket.disconnect(true);
        return;
      }
      socket.data.chatUserId = userId;
      if (socket.data.appRole === "COORDINATOR" && typeof socket.data.pendingOrderDraft === "boolean") {
        const pulseAllowed = await refreshOrderDraftPulseEnabled();
        setOrderDraftActive(io, socket.id, pulseAllowed && socket.data.pendingOrderDraft);
        delete socket.data.pendingOrderDraft;
      }
      void socket.join(`user:${userId}`);
      void socket.join(CHAT_GLOBAL_ROOM);
      const becameOnline = setChatUserConnected(userId, true);
      if (becameOnline === true) {
        io.emit(socketEvents.CHAT_USER_PRESENCE, { userId, online: true });
      }
    });

    const ignoreChatSocketErr = (e: unknown) => {
      if (e instanceof AppError && (e.statusCode === 404 || e.statusCode === 403)) return;
      console.error("[chat-socket]", e);
    };

    socket.on(chatSocketEvents.JOIN_ROOM, (roomId: string) => {
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId || typeof roomId !== "string" || !roomId) return;
      void chatService.assertUserCanJoinRoom(roomId, userId).then(() => {
        void socket.join(`chat:${roomId}`);
      }).catch(ignoreChatSocketErr);
    });

    socket.on(chatSocketEvents.LEAVE_ROOM, (roomId: string) => {
      if (typeof roomId !== "string" || !roomId) return;
      void socket.leave(`chat:${roomId}`);
    });

    socket.on(chatSocketEvents.TYPING, (payload: { roomId?: string; fullName?: string }) => {
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId || typeof payload?.roomId !== "string") return;
      socket.to(`chat:${payload.roomId}`).emit(socketEvents.CHAT_TYPING, {
        roomId: payload.roomId,
        userId,
        fullName: typeof payload.fullName === "string" ? payload.fullName : ""
      });
    });

    socket.on(chatSocketEvents.TYPING_STOP, (payload: { roomId?: string }) => {
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId || typeof payload?.roomId !== "string") return;
      socket.to(`chat:${payload.roomId}`).emit(socketEvents.CHAT_TYPING_STOP, {
        roomId: payload.roomId,
        userId
      });
    });

    socket.on(chatSocketEvents.DELIVERED, (payload: { messageId?: string }) => {
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId || typeof payload?.messageId !== "string") return;
      void chatService.markDelivered(payload.messageId, userId).then((result) => {
        if (!result) return;
        emitChatReceipt(io, result.senderUserId, payload.messageId!, result.status);
      }).catch(ignoreChatSocketErr);
    });

    socket.on(chatSocketEvents.READ, (payload: { roomId?: string }) => {
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId || typeof payload?.roomId !== "string") return;
      void chatService.markRoomReadByUserId(payload.roomId, userId).then((updates) => {
        for (const row of updates) {
          emitChatReceipt(io, row.senderUserId, row.messageId, row.status);
        }
      }).catch(ignoreChatSocketErr);
    });

    socket.on("driver:online", async (driverId: string) => {
      if (typeof driverId !== "string" || !driverId) return;
      if (await rejectOutdatedSocket(socket, "driver")) return;
      let vehicleKind: VehicleKind | null = null;
      let vehicleCondition: VehicleCondition | null = null;
      let isBusy = false;
      let isActive = false;
      try {
        const row = await prisma.driver.findUnique({
          where: { id: driverId },
          select: {
            vehicleKind: true,
            vehicleCondition: true,
            isBusy: true,
            user: { select: { isActive: true } }
          }
        });
        if (!row?.user.isActive) {
          await forceDriverOffline(io, driverId, { notifyDriver: true, reason: "disabled" });
          return;
        }
        const { readDriverWorkBlockState, rememberDriverDebtSuspended } = await import("./shared/driver-debt-block");
        const state = await readDriverWorkBlockState(prisma, driverId);
        if (state.blocked) {
          rememberDriverDebtSuspended(driverId);
          await forceDriverOffline(io, driverId, {
            notifyDriver: true,
            reason: "debt",
            message: state.message
          });
          return;
        }
        isActive = true;
        vehicleKind = row.vehicleKind ?? null;
        vehicleCondition = row.vehicleCondition ?? VehicleCondition.NEW;
        isBusy = row.isBusy ?? false;
      } catch {
        return;
      }
      if (!isActive) return;
      memOnline.set(driverId, true);
      void socket.join(ROOM_DRIVERS_ONLINE);
      setDriverBusyState(driverId, isBusy);
      syncOrderVehicleRooms(socket, vehicleKind, vehicleCondition);
      await socketWrite(() => redis.hset("drivers:online", driverId, "1"));
      try {
        await prisma.driver.update({ where: { id: driverId }, data: { isOnline: true } });
      } catch {
        /* تجاهل */
      }
      io.to(ROOM_COORDINATORS).emit(socketEvents.DRIVER_ONLINE, { driverId });
    });

    socket.on(
      "driver:location",
      async (payload: { driverId: string; lat: number; lng: number; accuracy?: number; speed?: number | null; mocked?: boolean }) => {
      if (await rejectOutdatedSocket(socket, "driver")) return;
      if (
        typeof payload?.driverId !== "string" ||
        !payload.driverId ||
        !isFiniteCoord(payload.lat) ||
        !isFiniteCoord(payload.lng)
      ) {
        return;
      }
      const accuracy = typeof payload.accuracy === "number" ? payload.accuracy : null;
      const speed = typeof payload.speed === "number" ? payload.speed : null;
      if (payload.mocked === true || !isUsableGps(payload.lat, payload.lng, accuracy)) {
        return;
      }
      const now = Date.now();
      const previous = memLocations.get(payload.driverId);
      if (previous && now - previous.at < 90_000 && isTeleport(previous, { lat: payload.lat, lng: payload.lng, at: now })) {
        return;
      }
      void recordTelegramTripPoint(payload.driverId, payload.lat, payload.lng, { accuracy, speed }).catch((error) => {
        console.error("[telegram] trip point", error);
      });
      if (!shouldAcceptDriverLocationUpdate(payload.driverId)) {
        return;
      }
      memLocations.set(payload.driverId, { lat: payload.lat, lng: payload.lng, at: now });
      const cachedBusy = memBusyState.get(payload.driverId)?.value;
      io.to(ROOM_COORDINATORS).emit(socketEvents.DRIVER_LOCATION_UPDATED, {
        driverId: payload.driverId,
        lat: payload.lat,
        lng: payload.lng,
        accuracy,
        at: now,
        ...(typeof cachedBusy === "boolean" ? { isBusy: cachedBusy } : {})
      });
      void socketWrite(() =>
        redis.hset(
          "drivers:locations",
          payload.driverId,
          JSON.stringify({ lat: payload.lat, lng: payload.lng, accuracy, at: now })
        )
      );
      void getDriverBusyState(payload.driverId);
    });

    socket.on("driver:offline", async (driverId: string) => {
      if (typeof driverId === "string" && driverId) {
        memOnline.delete(driverId);
        memLocations.delete(driverId);
        memBusyState.delete(driverId);
        memLastLocationAcceptedAt.delete(driverId);
      }
      void socket.leave(ROOM_DRIVERS_ONLINE);
      leaveOrderTargetRooms(socket);
      await socketWrite(() => redis.hdel("drivers:online", driverId));
      try {
        if (typeof driverId === "string" && driverId) {
          await prisma.driver.update({ where: { id: driverId }, data: { isOnline: false } });
        }
      } catch {
        /* تجاهل */
      }
      io.to(ROOM_COORDINATORS).emit(socketEvents.DRIVER_OFFLINE, { driverId });
    });

    socket.on("order:draft-typing", async (payload: { active?: boolean }) => {
      const active = payload?.active === true;
      if (socket.data.appRole !== "COORDINATOR") {
        const handshakeKind = readHandshakeAppMeta(socket.handshake).kind;
        if (handshakeKind === "coordinator") {
          socket.data.appRole = "COORDINATOR";
        } else {
          const userId = socket.data.chatUserId as string | undefined;
          if (!userId) {
            socket.data.pendingOrderDraft = active;
            return;
          }
          const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { role: true, isActive: true, deletedAt: true }
          });
          if (!user || user.role !== "COORDINATOR" || !user.isActive || user.deletedAt) return;
          socket.data.appRole = user.role;
        }
      }
      const pulseAllowed = await refreshOrderDraftPulseEnabled();
      setOrderDraftActive(io, socket.id, pulseAllowed && active);
    });

    socket.on("disconnect", () => {
      driverSocketIds.delete(socket.id);
      holdOrderDraftAfterDisconnect(io, socket.id);
      const userId = socket.data.chatUserId as string | undefined;
      if (!userId) return;
      const becameOffline = setChatUserConnected(userId, false);
      if (becameOffline === false) {
        io.emit(socketEvents.CHAT_USER_PRESENCE, { userId, online: false });
      }
    });
  });
};
