CREATE TYPE "VehicleCondition" AS ENUM ('NEW', 'OLD');

ALTER TABLE "Driver" ADD COLUMN "vehicleCondition" "VehicleCondition" NOT NULL DEFAULT 'NEW';

ALTER TABLE "Order" ADD COLUMN "vehicleCondition" "VehicleCondition" NOT NULL DEFAULT 'NEW';
