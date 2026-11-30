import path from "node:path";
import { prisma } from "../../shared/prisma";
import {
  getAppVersionSettings,
  isValidAppVersion,
  updateAppVersionSettings,
  type MobileAppKind
} from "../../shared/app-version";
import { AppError } from "../../shared/app-error";
import { deleteAppReleaseFile } from "./app-release-upload";

export type AppReleasePlatform = "android" | "ios";

function publicUrlFor(apiBase: string, filename: string) {
  return `${apiBase.replace(/\/+$/, "")}/public/app-releases/${encodeURIComponent(filename)}`;
}

function serializeRelease(row: {
  id: string;
  app: string;
  platform: string;
  version: string;
  notes: string;
  filename: string;
  fileSize: number;
  createdByUserId: string | null;
  createdAt: Date;
}, apiBase: string) {
  return {
    id: row.id,
    app: row.app,
    platform: row.platform,
    version: row.version,
    notes: row.notes,
    filename: row.filename,
    fileSize: row.fileSize,
    url: publicUrlFor(apiBase, row.filename),
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString()
  };
}

export async function listAppReleases(apiBase: string, opts?: { app?: MobileAppKind; platform?: AppReleasePlatform }) {
  const rows = await prisma.appRelease.findMany({
    where: {
      ...(opts?.app ? { app: opts.app } : {}),
      ...(opts?.platform ? { platform: opts.platform } : {})
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }]
  });
  return rows.map((row) => serializeRelease(row, apiBase));
}

export async function getLatestAppRelease(
  app: MobileAppKind,
  platform: AppReleasePlatform
) {
  return prisma.appRelease.findFirst({
    where: { app, platform },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }]
  });
}

export async function saveUploadedAppRelease(opts: {
  app: MobileAppKind;
  platform: AppReleasePlatform;
  version: string;
  notes?: string;
  filename: string;
  fileSize: number;
  apiBase: string;
  updatedByUserId?: string;
}) {
  const version = opts.version.trim();
  if (!isValidAppVersion(version) || version === "0.0.0") {
    throw new AppError("أدخل رقم إصدار صالح مثل 1.0.28", 400);
  }
  const notes = (opts.notes ?? "").trim().slice(0, 2000);
  const publicUrl = publicUrlFor(opts.apiBase, opts.filename);

  const release = await prisma.appRelease.create({
    data: {
      app: opts.app,
      platform: opts.platform,
      version,
      notes,
      filename: opts.filename,
      fileSize: Math.max(0, Math.round(opts.fileSize || 0)),
      createdByUserId: opts.updatedByUserId
    }
  });

  const patch =
    opts.app === "driver"
      ? opts.platform === "android"
        ? { driverAndroidUrl: publicUrl }
        : { driverIosUrl: publicUrl }
      : opts.platform === "android"
        ? { coordinatorAndroidUrl: publicUrl }
        : { coordinatorIosUrl: publicUrl };

  const settings = await updateAppVersionSettings(patch, opts.updatedByUserId);

  return {
    settings,
    release: serializeRelease(release, opts.apiBase),
    url: publicUrl,
    filename: opts.filename,
    ext: path.extname(opts.filename).toLowerCase()
  };
}

export async function deleteAppRelease(id: string, apiBase: string) {
  const row = await prisma.appRelease.findUnique({ where: { id } });
  if (!row) throw new AppError("النسخة غير موجودة", 404);

  await prisma.appRelease.delete({ where: { id: row.id } });
  try {
    deleteAppReleaseFile(row.filename);
  } catch {
    /* الملف قد يكون محذوفًا مسبقًا */
  }

  // إن كان الرابط الحالي يشير لهذا الملف، أعد توجيهه لآخر نسخة متبقية أو امسحه
  const settings = await getAppVersionSettings();
  const currentUrl =
    row.app === "driver"
      ? row.platform === "android"
        ? settings.driverAndroidUrl
        : settings.driverIosUrl
      : row.platform === "android"
        ? settings.coordinatorAndroidUrl
        : settings.coordinatorIosUrl;

  const deletedUrl = publicUrlFor(apiBase, row.filename);
  if (currentUrl === deletedUrl || currentUrl.endsWith(`/app-releases/${encodeURIComponent(row.filename)}`)) {
    const latest = await getLatestAppRelease(row.app as MobileAppKind, row.platform as AppReleasePlatform);
    const nextUrl = latest ? publicUrlFor(apiBase, latest.filename) : "";
    const patch =
      row.app === "driver"
        ? row.platform === "android"
          ? { driverAndroidUrl: nextUrl }
          : { driverIosUrl: nextUrl }
        : row.platform === "android"
          ? { coordinatorAndroidUrl: nextUrl }
          : { coordinatorIosUrl: nextUrl };
    await updateAppVersionSettings(patch);
  }

  return { ok: true as const, id: row.id };
}

export async function latestReleaseMeta(app: MobileAppKind, platform: AppReleasePlatform) {
  const latest = await getLatestAppRelease(app, platform);
  if (!latest) return { version: "", notes: "", url: "" };
  return {
    version: latest.version,
    notes: latest.notes,
    url: "" // يُملأ من الإعدادات العامة إن لزم
  };
}
