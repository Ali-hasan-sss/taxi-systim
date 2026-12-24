-- CreateEnum
CREATE TYPE "PrepaidTopupMethod" AS ENUM ('OFFICE', 'SHAM_CASH', 'DEBT');

-- AlterTable
ALTER TABLE "FinancialTransaction" ADD COLUMN "paymentMethod" "PrepaidTopupMethod";
