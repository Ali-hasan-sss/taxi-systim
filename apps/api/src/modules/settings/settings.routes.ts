import fs from "node:fs";
import path from "node:path";
import type { NextFunction, Response } from "express";
import { Router } from "express";
import multer from "multer";
import { requireAuth, requireRole } from "../../shared/auth";
import type { AuthRequest } from "../../shared/auth";
import { getAppVersionSettings, updateAppVersionSettings, type MobileAppKind } from "../../shared/app-version";
import { AppError } from "../../shared/app-error";
import { prisma } from "../../shared/prisma";
import { publishOrderDraftPulseEnabled } from "../../shared/order-draft-pulse";
import { syncAllDriversWorkBlockState, syncDriversUsingGlobalDebtLimit } from "../../shared/driver-debt-block";
import { accountingService } from "../accounting/accounting.service";
import { brandingImageUpload } from "./branding-upload";
import { getBranding, replaceBrandingFile, updateAppName, type BrandingSlot } from "./branding.service";
import { appReleaseUpload } from "./app-release-upload";
import {
  deleteAppRelease,
  listAppReleases,
  saveUploadedAppRelease,
  type AppReleasePlatform
} from "./app-release.service";
import { readVersionFromPackageFile } from "./read-package-version";

export const settingsRouter = Router();

/**
 * @openapi
 * /api/settings/commission:
 *   get:
 *     tags: [Settings]
 *     summary: Get commission settings
 *   patch:
 *     tags: [Settings]
 *     summary: Update commission settings
 */
settingsRouter.get("/commission", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  const setting = await prisma.systemSettings.findFirst({ where: { key: "commission" } });
  res.json(setting);
});

settingsRouter.patch("/commission", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const {
      commissionType,
      commissionValue,
      commissionDebtLimit,
      paymentMode,
      confirmZeroBalances,
      telegramMinFare,
      telegramPer100mFare
    } = req.body as {
      commissionType: "PERCENTAGE" | "FIXED";
      commissionValue: number;
      commissionDebtLimit?: number;
      paymentMode?: "POSTPAID" | "PREPAID";
      confirmZeroBalances?: boolean;
      telegramMinFare?: number;
      telegramPer100mFare?: number;
    };
    if (commissionType !== "PERCENTAGE" && commissionType !== "FIXED") {
      res.status(400).json({ message: "نوع العمولة غير صالح" });
      return;
    }
    if (!Number.isFinite(commissionValue) || commissionValue < 0) {
      res.status(400).json({ message: "قيمة العمولة يجب أن تكون رقمًا صالحًا غير سالب" });
      return;
    }
    if (paymentMode != null && paymentMode !== "POSTPAID" && paymentMode !== "PREPAID") {
      res.status(400).json({ message: "وضع الدفع غير صالح" });
      return;
    }
    const current = await prisma.systemSettings.findUnique({ where: { key: "commission" } });
    const nextLimit =
      commissionDebtLimit === undefined ? Number(current?.commissionDebtLimit ?? 2000) : Number(commissionDebtLimit);
    if (!Number.isFinite(nextLimit) || nextLimit < 0 || nextLimit > 99_999_999.99) {
      res.status(400).json({ message: "الحد الأعلى للمبلغ المترتب يجب أن يكون رقمًا صالحًا غير سالب" });
      return;
    }
    const nextMinFare =
      telegramMinFare === undefined ? Number(current?.telegramMinFare ?? 150) : Number(telegramMinFare);
    if (!Number.isFinite(nextMinFare) || nextMinFare <= 0 || nextMinFare > 99_999_999.99) {
      res.status(400).json({ message: "السعر الابتدائي لطلبات تيليغرام يجب أن يكون رقمًا أكبر من صفر" });
      return;
    }
    const nextPer100m =
      telegramPer100mFare === undefined ? Number(current?.telegramPer100mFare ?? 10) : Number(telegramPer100mFare);
    if (!Number.isFinite(nextPer100m) || nextPer100m < 0 || nextPer100m > 99_999_999.99) {
      res.status(400).json({ message: "سعر كل 100 متر لطلبات تيليغرام يجب أن يكون رقمًا غير سالب" });
      return;
    }
    const previousMode = current?.paymentMode === "PREPAID" ? "PREPAID" : "POSTPAID";
    const nextMode = paymentMode ?? previousMode;
    const modeChanged = nextMode !== previousMode;

    if (modeChanged) {
      const preview = await accountingService.previewPaymentModeSwitch();
      if (preview.needsZeroing && !confirmZeroBalances) {
        res.status(409).json({
          code: "BALANCES_REQUIRE_ZEROING",
          message: preview.message,
          preview
        });
        return;
      }
      const switched = await accountingService.archiveAndZeroDriverBalancesForModeSwitch({
        fromMode: previousMode,
        toMode: nextMode,
        adminUserId: req.auth!.userId,
        commissionType,
        commissionValue,
        commissionDebtLimit: nextLimit
      });
      const setting = await prisma.systemSettings.update({
        where: { id: switched.id },
        data: { telegramMinFare: nextMinFare, telegramPer100mFare: nextPer100m }
      });
      void syncAllDriversWorkBlockState();
      res.json(setting);
      return;
    }

    const setting = await prisma.systemSettings.upsert({
      where: { key: "commission" },
      update: {
        commissionType,
        commissionValue,
        commissionDebtLimit: nextLimit,
        paymentMode: nextMode,
        telegramMinFare: nextMinFare,
        telegramPer100mFare: nextPer100m
      },
      create: {
        key: "commission",
        commissionType,
        commissionValue,
        commissionDebtLimit: nextLimit,
        paymentMode: nextMode,
        telegramMinFare: nextMinFare,
        telegramPer100mFare: nextPer100m
      }
    });
    const previousLimit = current ? Number(current.commissionDebtLimit) : null;
    if (previousLimit !== nextLimit) {
      void syncDriversUsingGlobalDebtLimit();
    }
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch("/telegram", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const { telegramMinFare, telegramPer100mFare, telegramBotEnabled } = req.body as {
      telegramMinFare?: number;
      telegramPer100mFare?: number;
      telegramBotEnabled?: boolean;
    };
    const current = await prisma.systemSettings.findUnique({ where: { key: "commission" } });
    if (!current) {
      res.status(400).json({ message: "احفظ إعدادات العمولة أولًا" });
      return;
    }
    const nextMinFare = telegramMinFare === undefined ? Number(current.telegramMinFare) : Number(telegramMinFare);
    if (!Number.isFinite(nextMinFare) || nextMinFare <= 0 || nextMinFare > 99_999_999.99) {
      res.status(400).json({ message: "أجرة أول 2 كم يجب أن تكون رقمًا أكبر من صفر" });
      return;
    }
    const nextPer100m =
      telegramPer100mFare === undefined ? Number(current.telegramPer100mFare) : Number(telegramPer100mFare);
    if (!Number.isFinite(nextPer100m) || nextPer100m < 0 || nextPer100m > 99_999_999.99) {
      res.status(400).json({ message: "سعر كل 100 متر يجب أن يكون رقمًا غير سالب" });
      return;
    }
    const enabled = typeof telegramBotEnabled === "boolean" ? telegramBotEnabled : current.telegramBotEnabled;
    const setting = await prisma.systemSettings.update({
      where: { id: current.id },
      data: {
        telegramMinFare: nextMinFare,
        telegramPer100mFare: nextPer100m,
        telegramBotEnabled: enabled
      }
    });
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch("/driver-cancel-fine", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const raw = (req.body as { amount?: number })?.amount;
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0 || amount > 99_999_999.99) {
      res.status(400).json({ message: "غرامة الإلغاء يجب أن تكون رقمًا غير سالب" });
      return;
    }
    const current = await prisma.systemSettings.findUnique({ where: { key: "commission" } });
    if (!current) {
      res.status(400).json({ message: "احفظ إعدادات العمولة أولًا" });
      return;
    }
    const setting = await prisma.systemSettings.update({
      where: { id: current.id },
      data: { driverCancelFine: Math.round(amount * 100) / 100 }
    });
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch("/order-draft-pulse", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const enabled = (req.body as { enabled?: boolean })?.enabled;
    if (typeof enabled !== "boolean") {
      res.status(400).json({ message: "حدد حالة وميض تجهيز الطلب" });
      return;
    }
    const current = await prisma.systemSettings.findUnique({ where: { key: "commission" } });
    if (!current) {
      res.status(400).json({ message: "احفظ إعدادات العمولة أولًا" });
      return;
    }
    const setting = await prisma.systemSettings.update({
      where: { id: current.id },
      data: { orderDraftPulseEnabled: enabled }
    });
    publishOrderDraftPulseEnabled(enabled);
    res.json(setting);
  } catch (err) {
    next(err);
  }
});

/**
 * @openapi
 * /api/settings/app-versions:
 *   get:
 *     tags: [Settings]
 *     summary: Get required mobile app versions
 *   patch:
 *     tags: [Settings]
 *     summary: Update required mobile app versions
 */
settingsRouter.get("/app-versions", requireAuth, requireRole("ADMIN"), async (_req, res) => {
  const setting = await getAppVersionSettings();
  res.json(setting);
});

settingsRouter.patch("/app-versions", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res) => {
  try {
    const setting = await updateAppVersionSettings(req.body ?? {}, req.auth?.userId);
    res.json(setting);
  } catch (err) {
    const message = err instanceof Error ? err.message : "فشل تحديث إعدادات النسخ";
    res.status(400).json({ message });
  }
});

function uploadAppRelease(req: AuthRequest, res: Response, next: NextFunction) {
  appReleaseUpload.single("file")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    const message =
      err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "حجم الملف أكبر من المسموح (حتى 300 ميغابايت)"
        : err instanceof Error
          ? err.message
          : "تعذر رفع ملف التطبيق";
    res.status(400).json({ message });
  });
}

settingsRouter.get("/app-versions/releases", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const appRaw = typeof req.query.app === "string" ? req.query.app.trim() : "";
    const platformRaw = typeof req.query.platform === "string" ? req.query.platform.trim() : "";
    const app = appRaw === "driver" || appRaw === "coordinator" ? (appRaw as MobileAppKind) : undefined;
    const platform =
      platformRaw === "android" || platformRaw === "ios" ? (platformRaw as AppReleasePlatform) : undefined;
    res.json({ releases: await listAppReleases(apiBaseFromRequest(req), { app, platform }) });
  } catch (err) {
    next(err);
  }
});

settingsRouter.delete(
  "/app-versions/releases/:id",
  requireAuth,
  requireRole("ADMIN"),
  async (req: AuthRequest, res, next) => {
    try {
      res.json(await deleteAppRelease(req.params.id, apiBaseFromRequest(req)));
    } catch (err) {
      next(err);
    }
  }
);

/**
 * @openapi
 * /api/settings/app-versions/upload:
 *   post:
 *     tags: [Settings]
 *     summary: Upload Android APK or iOS IPA with version + notes
 */
settingsRouter.post(
  "/app-versions/upload",
  requireAuth,
  requireRole("ADMIN"),
  uploadAppRelease,
  async (req: AuthRequest, res, next) => {
    try {
      const appRaw = typeof req.body?.app === "string" ? req.body.app.trim() : "";
      const platformRaw = typeof req.body?.platform === "string" ? req.body.platform.trim() : "";
      const versionRaw = typeof req.body?.version === "string" ? req.body.version.trim() : "";
      const notesRaw = typeof req.body?.notes === "string" ? req.body.notes : "";
      if (appRaw !== "driver" && appRaw !== "coordinator") {
        throw new AppError("حدّد التطبيق: driver أو coordinator", 400);
      }
      if (platformRaw !== "android" && platformRaw !== "ios") {
        throw new AppError("حدّد المنصة: android أو ios", 400);
      }
      if (!req.file?.filename) {
        throw new AppError("لم يُرفَع ملف التطبيق", 400);
      }
      const ext = path.extname(req.file.filename).toLowerCase();
      if (platformRaw === "android" && ext !== ".apk") {
        throw new AppError("ملف أندرويد يجب أن يكون بصيغة .apk", 400);
      }
      if (platformRaw === "ios" && ext !== ".ipa") {
        throw new AppError("ملف آيفون يجب أن يكون بصيغة .ipa", 400);
      }

      const filePath = path.join(req.file.destination, req.file.filename);
      const packageVersion = await readVersionFromPackageFile(filePath);
      const version = packageVersion || versionRaw;
      if (!packageVersion && !versionRaw) {
        throw new AppError("تعذر قراءة رقم الإصدار من الملف. أدخل الرقم يدويًا.", 400);
      }

      const result = await saveUploadedAppRelease({
        app: appRaw as MobileAppKind,
        platform: platformRaw as AppReleasePlatform,
        version,
        notes: notesRaw,
        filename: req.file.filename,
        fileSize: req.file.size,
        apiBase: apiBaseFromRequest(req),
        updatedByUserId: req.auth?.userId
      });
      res.json({ ...result, versionFromPackage: Boolean(packageVersion) });
    } catch (err) {
      if (req.file?.filename) {
        try {
          fs.unlinkSync(path.join(req.file.destination, req.file.filename));
        } catch {
          /* ignore */
        }
      }
      next(err);
    }
  }
);

function apiBaseFromRequest(req: AuthRequest) {
  const proto = req.get("x-forwarded-proto") ?? req.protocol;
  const host = req.get("x-forwarded-host") ?? req.get("host") ?? "localhost:4000";
  return `${proto}://${host}/api`;
}

function uploadBrandingImage(req: AuthRequest, res: Response, next: NextFunction) {
  brandingImageUpload.single("image")(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    const message =
      err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE"
        ? "حجم الصورة أكبر من المسموح (6 ميغابايت)"
        : err instanceof Error
          ? err.message
          : "تعذر رفع الصورة";
    res.status(400).json({ message });
  });
}

async function handleBrandingUpload(slot: BrandingSlot, req: AuthRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file?.filename) {
      throw new AppError("لم يُرفَع ملف صورة", 400);
    }
    const branding = await replaceBrandingFile(
      slot,
      req.file.filename,
      req.file.size,
      req.auth?.userId,
      apiBaseFromRequest(req)
    );
    res.json(branding);
  } catch (err) {
    if (req.file?.filename) {
      try {
        fs.unlinkSync(path.join(req.file.destination, req.file.filename));
      } catch {
        /* ignore */
      }
    }
    next(err);
  }
}

/**
 * @openapi
 * /api/settings/branding:
 *   get:
 *     tags: [Settings]
 *     summary: Get platform logo and app backgrounds
 */
settingsRouter.get("/branding", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    res.json(await getBranding(apiBaseFromRequest(req)));
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch("/branding", requireAuth, requireRole("ADMIN"), async (req: AuthRequest, res, next) => {
  try {
    const appName = typeof req.body?.appName === "string" ? req.body.appName : "";
    res.json(await updateAppName(appName, req.auth?.userId, apiBaseFromRequest(req)));
  } catch (err) {
    next(err);
  }
});

settingsRouter.post("/branding/logo", requireAuth, requireRole("ADMIN"), uploadBrandingImage, (req: AuthRequest, res, next) => {
  void handleBrandingUpload("logo", req, res, next);
});

settingsRouter.post(
  "/branding/coordinator-background",
  requireAuth,
  requireRole("ADMIN"),
  uploadBrandingImage,
  (req: AuthRequest, res, next) => {
    void handleBrandingUpload("coordinator-background", req, res, next);
  }
);

settingsRouter.post(
  "/branding/driver-background",
  requireAuth,
  requireRole("ADMIN"),
  uploadBrandingImage,
  (req: AuthRequest, res, next) => {
    void handleBrandingUpload("driver-background", req, res, next);
  }
);
