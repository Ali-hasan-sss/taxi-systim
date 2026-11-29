import type { NextFunction, Response } from "express";
import type { Server } from "socket.io";
import { OrderStatus, Role } from "@prisma/client";
import {
  notifyCoordinatorNeedsInfoPush,
  notifyCoordinatorOrderCompletedPush,
  notifyDriverOrderAssignedPush,
  notifyDriverOrderResumedPush
} from "../../shared/expo-push";
import { assignOrderDto, cancelOrderDto, createOrderDto, driverAtCustomerDto, driverTripPointDto, updateCompletedOrderAmountDto, updateOrderDetailsDto } from "./orders.dto";
import {
  COORDINATOR_ORDERS_PAGE_DEFAULT,
  COORDINATOR_ORDERS_PAGE_MAX,
  DRIVER_REPORTS_PAGE_DEFAULT,
  DRIVER_REPORTS_PAGE_MAX,
  ordersService
} from "./orders.service";
import type { AuthRequest } from "../../shared/auth";
import { AppError } from "../../shared/app-error";
import { prisma } from "../../shared/prisma";
import { accountingService } from "../accounting/accounting.service";
import { emitChatMessage, emitChatRoomArchived } from "../chat/chat-socket";
import { chatService } from "../chat/chat.service";
import {
  notifyTelegramDriverAccepted,
  notifyTelegramDriverArrived,
  notifyTelegramInvoice
} from "../telegram/telegram-notify";
import { getTelegramFareQuote } from "../telegram/telegram.service";
import {
  DISTANCE_FARE_INCLUDED_METERS,
  DISTANCE_FARE_STEP_METERS
} from "@taxi/config";
import {
  dispatchNewPendingOrderToDrivers,
  emitDriverClaimedOrder,
  emitDriverReleasedFromOrder,
  emitOrderAssigned,
  emitOrderStatusUpdated,
  emitPendingOrderCancelled
} from "../../socket";

export const ordersController = {
  async report(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const limitRaw = req.query.limit;
      const limitStr = Array.isArray(limitRaw) ? limitRaw[0] : limitRaw;
      let limit = COORDINATOR_ORDERS_PAGE_DEFAULT;
      if (typeof limitStr === "string") {
        const n = parseInt(limitStr, 10);
        if (!Number.isNaN(n)) {
          limit = Math.max(1, n);
        }
      }
      const cursorRaw = req.query.cursor;
      const cursorSingle =
        typeof cursorRaw === "string"
          ? cursorRaw
          : Array.isArray(cursorRaw) && typeof cursorRaw[0] === "string"
            ? cursorRaw[0]
            : undefined;
      const fromRaw = req.query.from;
      const from =
        typeof fromRaw === "string"
          ? fromRaw
          : Array.isArray(fromRaw) && typeof fromRaw[0] === "string"
            ? fromRaw[0]
            : undefined;
      const toRaw = req.query.to;
      const to =
        typeof toRaw === "string"
          ? toRaw
          : Array.isArray(toRaw) && typeof toRaw[0] === "string"
            ? toRaw[0]
            : undefined;
      const driverRaw = req.query.driverId;
      const driverId =
        typeof driverRaw === "string"
          ? driverRaw
          : Array.isArray(driverRaw) && typeof driverRaw[0] === "string"
            ? driverRaw[0]
            : undefined;

      const page = await ordersService.reportForCoordinator(req.auth!.userId, {
        from,
        to,
        driverId,
        cursor: cursorSingle,
        limit
      });
      res.json({
        orders: page.orders.map((o) => ordersService.serializeCoordinatorOrderRow(o)),
        nextCursor: page.nextCursor,
        summary: page.summary
      });
    } catch (e) {
      next(e);
    }
  },

  async listMine(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const raw = req.query.scope;
      const scope = raw === "archive" ? "archive" : "active";
      const limitRaw = req.query.limit;
      const limitStr = Array.isArray(limitRaw) ? limitRaw[0] : limitRaw;
      let limit = COORDINATOR_ORDERS_PAGE_DEFAULT;
      if (typeof limitStr === "string") {
        const n = parseInt(limitStr, 10);
        if (!Number.isNaN(n)) {
          limit = Math.min(COORDINATOR_ORDERS_PAGE_MAX, Math.max(1, n));
        }
      }
      const cursorRaw = req.query.cursor;
      const cursorSingle =
        typeof cursorRaw === "string"
          ? cursorRaw
          : Array.isArray(cursorRaw) && typeof cursorRaw[0] === "string"
            ? cursorRaw[0]
            : undefined;
      const cursor = cursorSingle && cursorSingle.length > 0 ? cursorSingle : undefined;
      const segRaw = req.query.segment;
      const segStr = Array.isArray(segRaw) ? segRaw[0] : segRaw;
      let activeSegment:
        | "pending"
        | "in_progress"
        | "stuck"
        | "needs_info"
        | "needs_invoice"
        | "completed"
        | undefined;
      let archiveSegment: "completed" | "cancelled" | undefined;
      if (scope === "active" && typeof segStr === "string") {
        if (
          segStr === "pending" ||
          segStr === "in_progress" ||
          segStr === "stuck" ||
          segStr === "needs_info" ||
          segStr === "needs_invoice" ||
          segStr === "completed"
        ) {
          activeSegment = segStr;
        }
      } else if (scope === "archive" && typeof segStr === "string") {
        if (segStr === "completed" || segStr === "cancelled") {
          archiveSegment = segStr;
        }
      }
      const { orders, nextCursor } = await ordersService.listForCoordinator(req.auth!.userId, scope, {
        limit,
        cursor,
        activeSegment,
        archiveSegment
      });
      res.json({
        orders: orders.map((o) => ordersService.serializeCoordinatorOrderRow(o)),
        nextCursor
      });
    } catch (e) {
      next(e);
    }
  },

  async driverOrderStats(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const stats = await ordersService.orderStatsForDriver(req.auth!.userId);
      res.json(stats);
    } catch (e) {
      next(e);
    }
  },

  /** تسعيرة المسافة للكيلومتراج الحي عند الكابتن */
  async driverDistanceFareQuote(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const quote = await getTelegramFareQuote();
      res.json({
        minFare: quote.minFare,
        per100mFare: quote.per100mFare,
        includedMeters: DISTANCE_FARE_INCLUDED_METERS,
        stepMeters: DISTANCE_FARE_STEP_METERS
      });
    } catch (e) {
      next(e);
    }
  },

  async driverFines(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const driver = await prisma.driver.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true }
      });
      if (!driver) throw new AppError("ملف السائق غير موجود", 404);
      const data = await accountingService.listDriverFines({ driverId: driver.id });
      res.json(data);
    } catch (e) {
      next(e);
    }
  },

  async driverDeductions(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const driver = await prisma.driver.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true }
      });
      if (!driver) throw new AppError("ملف السائق غير موجود", 404);
      const data = await accountingService.listDriverDeductions({ driverId: driver.id });
      res.json(data);
    } catch (e) {
      next(e);
    }
  },

  async driverDebts(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const driver = await prisma.driver.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true }
      });
      if (!driver) throw new AppError("ملف السائق غير موجود", 404);
      const data = await accountingService.listDriverExtraDebts({ driverId: driver.id });
      res.json(data);
    } catch (e) {
      next(e);
    }
  },

  async driverCompensations(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const driver = await prisma.driver.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true }
      });
      if (!driver) throw new AppError("ملف السائق غير موجود", 404);
      const data = await accountingService.listDriverCompensations({ driverId: driver.id });
      res.json(data);
    } catch (e) {
      next(e);
    }
  },

  async driverCommissions(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const driver = await prisma.driver.findUnique({
        where: { userId: req.auth!.userId },
        select: { id: true }
      });
      if (!driver) throw new AppError("ملف السائق غير موجود", 404);
      const data = await accountingService.listDriverCommissions({ driverId: driver.id });
      res.json(data);
    } catch (e) {
      next(e);
    }
  },

  async driverReport(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const limitRaw = req.query.limit;
      const limitStr = Array.isArray(limitRaw) ? limitRaw[0] : limitRaw;
      let limit = DRIVER_REPORTS_PAGE_DEFAULT;
      if (typeof limitStr === "string") {
        const n = parseInt(limitStr, 10);
        if (!Number.isNaN(n)) {
          limit = Math.min(DRIVER_REPORTS_PAGE_MAX, Math.max(1, n));
        }
      }
      const cursorRaw = req.query.cursor;
      const cursorSingle =
        typeof cursorRaw === "string"
          ? cursorRaw
          : Array.isArray(cursorRaw) && typeof cursorRaw[0] === "string"
            ? cursorRaw[0]
            : undefined;
      const fromRaw = req.query.from;
      const from =
        typeof fromRaw === "string"
          ? fromRaw
          : Array.isArray(fromRaw) && typeof fromRaw[0] === "string"
            ? fromRaw[0]
            : undefined;
      const toRaw = req.query.to;
      const to =
        typeof toRaw === "string"
          ? toRaw
          : Array.isArray(toRaw) && typeof toRaw[0] === "string"
            ? toRaw[0]
            : undefined;

      const page = await ordersService.reportForDriver(req.auth!.userId, {
        from,
        to,
        cursor: cursorSingle,
        limit
      });
      res.json(page);
    } catch (e) {
      next(e);
    }
  },

  async driverOrderRoom(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { inProgress, pending, cancelFine } = await ordersService.driverOrderRoom(req.auth!.userId);
      res.json({
        inProgress: inProgress ? ordersService.serializeDriverOrderRow(inProgress) : null,
        pending: pending.map((o) => ordersService.serializeDriverOrderRow(o)),
        cancelFine
      });
    } catch (e) {
      next(e);
    }
  },

  async acceptByDriver(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const order = await ordersService.acceptOrderByDriver(req.auth!.userId, req.params.orderId);
      const io = req.app.get("io") as Server | undefined;
      if (io) {
        emitDriverClaimedOrder(io, order);
        emitOrderStatusUpdated(io, order);
      }
      void notifyCoordinatorNeedsInfoPush(order.id);
      void notifyTelegramDriverAccepted(order).catch((error) => console.error("[telegram] driver", error));
      res.json(ordersService.serializeDriverOrderRow(order));
    } catch (e) {
      next(e);
    }
  },

  async listDriverOrders(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const raw = req.query.scope;
      const scope = raw === "archive" ? "archive" : "active";
      const limitRaw = req.query.limit;
      const limitStr = Array.isArray(limitRaw) ? limitRaw[0] : limitRaw;
      let limit = COORDINATOR_ORDERS_PAGE_DEFAULT;
      if (typeof limitStr === "string") {
        const n = parseInt(limitStr, 10);
        if (!Number.isNaN(n)) {
          limit = Math.min(COORDINATOR_ORDERS_PAGE_MAX, Math.max(1, n));
        }
      }
      const cursorRaw = req.query.cursor;
      const cursorSingle =
        typeof cursorRaw === "string"
          ? cursorRaw
          : Array.isArray(cursorRaw) && typeof cursorRaw[0] === "string"
            ? cursorRaw[0]
            : undefined;
      const cursor = cursorSingle && cursorSingle.length > 0 ? cursorSingle : undefined;
      const segRaw = req.query.archiveSegment;
      const segStr = Array.isArray(segRaw) ? segRaw[0] : segRaw;
      let archiveSegment: "completed" | "cancelled" | "stuck" | undefined;
      if (scope === "archive" && typeof segStr === "string") {
        if (segStr === "completed" || segStr === "cancelled" || segStr === "stuck") {
          archiveSegment = segStr;
        }
      }
      const { orders, nextCursor } = await ordersService.listForDriver(req.auth!.userId, scope, {
        limit,
        cursor,
        archiveSegment
      });
      res.json({
        orders: orders.map((o) => ordersService.serializeDriverOrderRow(o)),
        nextCursor
      });
    } catch (e) {
      next(e);
    }
  },

  async coordinatorOrderStats(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const stats = await ordersService.orderStatsForCoordinator(req.auth!.userId);
      res.json(stats);
    } catch (e) {
      next(e);
    }
  },

  async create(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const dto = createOrderDto.parse(req.body);
      const order = await ordersService.createOrder(req.auth!.userId, dto);
      const io = req.app.get("io") as Server | undefined;
      if (io) {
        if (order.driverId) {
          emitOrderAssigned(io, order);
          void notifyDriverOrderAssignedPush(order);
        } else {
          await dispatchNewPendingOrderToDrivers(io, order);
        }
      }
      res.status(201).json(order);
    } catch (e) {
      next(e);
    }
  },
  async notifyAtCustomer(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const dto = driverAtCustomerDto.parse(req.body);
      const result = await ordersService.notifyDriverArrivedAtCustomer(
        req.auth!.userId,
        req.params.orderId,
        dto.lat,
        dto.lng,
        dto.placeName
      );
      if (result.chat) {
        const proto = req.get("x-forwarded-proto") ?? req.protocol;
        const host = req.get("x-forwarded-host") ?? req.get("host") ?? "localhost:4000";
        const message = chatService.clientMessage(result.chat.message, `${proto}://${host}/api`);
        const io = req.app.get("io") as Server | undefined;
        if (io) await emitChatMessage(io, result.chat.roomId, message, req.auth!.userId);
        void notifyTelegramDriverArrived(result.order, dto.placeName).catch((error) =>
          console.error("[telegram] arrived", error)
        );
      }
      res.json(ordersService.serializeDriverOrderRow(result.order));
    } catch (e) {
      next(e);
    }
  },

  async boardCustomer(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const point = driverTripPointDto.parse(req.body ?? {});
      const order = await ordersService.markCustomerBoardedByDriver(req.auth!.userId, req.params.orderId, point);
      const io = req.app.get("io") as Server | undefined;
      if (io) emitOrderStatusUpdated(io, order);
      res.json(ordersService.serializeDriverOrderRow(order));
    } catch (e) {
      next(e);
    }
  },

  async cancelByDriver(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { order, previousDriverId, fineAmount } = await ordersService.cancelByDriver(
        req.auth!.userId,
        req.params.orderId
      );
      const io = req.app.get("io") as Server | undefined;
      if (io) {
        emitDriverReleasedFromOrder(io, order, previousDriverId);
        await dispatchNewPendingOrderToDrivers(io, order);
      }
      res.json({ ...ordersService.serializeDriverOrderRow(order), cancelFine: fineAmount });
    } catch (e) {
      next(e);
    }
  },

  async complete(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const point = driverTripPointDto.parse(req.body ?? {});
      const order = await ordersService.completeOrder(req.params.orderId, req.auth!.userId, point);
      const io = req.app.get("io") as Server | undefined;
      if (io) emitOrderStatusUpdated(io, order);
      if (order.status === OrderStatus.COMPLETED) {
        void notifyCoordinatorOrderCompletedPush(order.id);
        void notifyTelegramInvoice(order).catch((error) => console.error("[telegram] invoice", error));
        void chatService.clearUnreadForOrderRoom(order.id).then((cleared) => {
          if (io && cleared) {
            emitChatRoomArchived(io, {
              roomId: cleared.roomId,
              orderId: order.id,
              coordinatorUserId: cleared.coordinatorUserId
            });
          }
        });
      }
      res.json(ordersService.serializeDriverOrderRow(order));
    } catch (e) {
      next(e);
    }
  },

  async cancel(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const dto = cancelOrderDto.parse(req.body ?? {});
      const order =
        req.auth!.role === Role.ADMIN
          ? await ordersService.cancelByAdmin(req.params.orderId, dto.reason)
          : await ordersService.cancelByCoordinator(req.auth!.userId, req.params.orderId, dto.reason ?? "");
      const io = req.app.get("io") as Server | undefined;
      if (io) {
        if (order.driverId) {
          emitOrderStatusUpdated(io, order);
        } else {
          emitPendingOrderCancelled(io, order.id);
        }
      }
      if (order.status === OrderStatus.CANCELLED) {
        void chatService.clearUnreadForOrderRoom(order.id).then((cleared) => {
          if (io && cleared) {
            emitChatRoomArchived(io, {
              roomId: cleared.roomId,
              orderId: order.id,
              coordinatorUserId: cleared.coordinatorUserId
            });
          }
        });
      }
      res.json(ordersService.serializeCoordinatorOrderRow(order));
    } catch (e) {
      next(e);
    }
  },

  async resumeStuck(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const order =
        req.auth!.role === Role.ADMIN
          ? await ordersService.resumeStuckByAdmin(req.params.orderId)
          : await ordersService.resumeStuckOrderByCoordinator(req.auth!.userId, req.params.orderId);
      const io = req.app.get("io") as Server | undefined;
      if (io) emitOrderStatusUpdated(io, order);
      void notifyDriverOrderResumedPush(order);
      void notifyCoordinatorNeedsInfoPush(order.id);
      res.json(order);
    } catch (e) {
      next(e);
    }
  },

  async assign(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const body = assignOrderDto.parse(req.body);
      const order =
        req.auth!.role === Role.ADMIN
          ? await ordersService.assignByAdmin(req.params.orderId, body.driverId)
          : await ordersService.assignByCoordinator(req.auth!.userId, req.params.orderId, body.driverId);
      const io = req.app.get("io") as Server | undefined;
      if (io) {
        emitPendingOrderCancelled(io, order.id);
        emitOrderAssigned(io, order);
      }
      void notifyDriverOrderAssignedPush(order);
      res.json(order);
    } catch (e) {
      next(e);
    }
  },

  async updateCompletedAmount(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const body = updateCompletedOrderAmountDto.parse(req.body);
      const row = await ordersService.updateOrderAmountByCoordinator(
        req.auth!.userId,
        req.params.orderId,
        body.amount
      );
      const io = req.app.get("io") as Server | undefined;
      if (io) emitOrderStatusUpdated(io, row);
      res.json(ordersService.serializeCoordinatorOrderRow(row));
    } catch (e) {
      next(e);
    }
  },

  async markCustomerInfoSent(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const row = await ordersService.markCustomerInfoSentByCoordinator(
        req.auth!.userId,
        req.params.orderId
      );
      res.json(ordersService.serializeCoordinatorOrderRow(row));
    } catch (e) {
      next(e);
    }
  },

  async markInvoiceSent(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const row = await ordersService.markInvoiceSentByCoordinator(req.auth!.userId, req.params.orderId);
      res.json(ordersService.serializeCoordinatorOrderRow(row));
    } catch (e) {
      next(e);
    }
  },

  async orderRoute(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const orderId = req.params.orderId;
      if (!orderId) {
        res.status(400).json({ message: "معرّف الطلب مطلوب" });
        return;
      }
      const role = req.auth!.role;
      if (role === Role.ADMIN) {
        res.json(await ordersService.getOrderRouteForAdmin(orderId));
        return;
      }
      if (role === Role.COORDINATOR) {
        res.json(await ordersService.getOrderRouteForCoordinator(orderId, req.auth!.userId));
        return;
      }
      if (role === Role.DRIVER) {
        res.json(await ordersService.getOrderRouteForDriver(orderId, req.auth!.userId));
        return;
      }
      res.status(403).json({ message: "غير مصرح" });
    } catch (e) {
      next(e);
    }
  }
};
