import { socketEvents } from "@taxi/config";
import { prisma } from "../../shared/prisma";
import { AppError } from "../../shared/app-error";

const REPEAT_WINDOW_MS = 30 * 60 * 1000;

export type CaptureAlertKind = "overlay" | "accessibility";

function cleanDetail(packages: string[]): string {
  return packages
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 8)
    .join("، ")
    .slice(0, 400);
}

export const captureAlertService = {
  async report(userId: string, kind: CaptureAlertKind, packages: string[]) {
    const driver = await prisma.driver.findUnique({
      where: { userId },
      select: { id: true, user: { select: { fullName: true, phone: true } } }
    });
    if (!driver) throw new AppError("ملف السائق غير موجود", 404);

    const detail = cleanDetail(packages);
    const since = new Date(Date.now() - REPEAT_WINDOW_MS);
    const recent = await prisma.driverCaptureAlert.findFirst({
      where: { driverId: driver.id, kind, createdAt: { gte: since } },
      select: { id: true }
    });

    if (!recent) {
      const row = await prisma.driverCaptureAlert.create({
        data: { driverId: driver.id, kind, detail }
      });
      const payload = {
        id: row.id,
        driverId: driver.id,
        driverName: driver.user.fullName?.trim() || "سائق",
        driverPhone: driver.user.phone,
        kind,
        detail,
        createdAt: row.createdAt.toISOString()
      };
      const { getSocketServer } = await import("../../socket");
      getSocketServer()?.to("coordinators").emit(socketEvents.DRIVER_CAPTURE_ALERT, payload);
    }

    return { blocked: true as const };
  },

  async listRecent() {
    const rows = await prisma.driverCaptureAlert.findMany({
      where: { seenAt: null },
      orderBy: { createdAt: "desc" },
      take: 20,
      select: {
        id: true,
        kind: true,
        detail: true,
        createdAt: true,
        driver: { select: { id: true, user: { select: { fullName: true, phone: true } } } }
      }
    });
    return rows.map((row) => ({
      id: row.id,
      driverId: row.driver.id,
      driverName: row.driver.user.fullName?.trim() || "سائق",
      driverPhone: row.driver.user.phone,
      kind: row.kind,
      detail: row.detail,
      createdAt: row.createdAt.toISOString()
    }));
  },

  async markSeen(id: string) {
    await prisma.driverCaptureAlert.updateMany({
      where: { id, seenAt: null },
      data: { seenAt: new Date() }
    });
    return { ok: true as const };
  }
};
