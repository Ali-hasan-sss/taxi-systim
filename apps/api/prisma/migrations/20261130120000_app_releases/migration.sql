-- CreateTable
CREATE TABLE "AppRelease" (
    "id" TEXT NOT NULL,
    "app" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "filename" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL DEFAULT 0,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppRelease_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AppRelease_app_platform_createdAt_idx" ON "AppRelease"("app", "platform", "createdAt");

-- CreateIndex
CREATE INDEX "AppRelease_app_platform_version_idx" ON "AppRelease"("app", "platform", "version");
