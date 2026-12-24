-- Default: captains must slide to accept. Admin can enable tap per driver.
ALTER TABLE "Driver" ADD COLUMN "allowTapAccept" BOOLEAN NOT NULL DEFAULT false;
