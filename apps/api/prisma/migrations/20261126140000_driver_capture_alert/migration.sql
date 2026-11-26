CREATE TABLE "DriverCaptureAlert" (
    "id" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "detail" TEXT NOT NULL DEFAULT '',
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DriverCaptureAlert_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DriverCaptureAlert_driverId_createdAt_idx" ON "DriverCaptureAlert"("driverId", "createdAt");

CREATE INDEX "DriverCaptureAlert_seenAt_createdAt_idx" ON "DriverCaptureAlert"("seenAt", "createdAt");

ALTER TABLE "DriverCaptureAlert" ADD CONSTRAINT "DriverCaptureAlert_driverId_fkey" FOREIGN KEY ("driverId") REFERENCES "Driver"("id") ON DELETE CASCADE ON UPDATE CASCADE;
