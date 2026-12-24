import { Router } from "express";
import { requireAuth, requireRole } from "../../shared/auth";
import { accountingController } from "./accounting.controller";

export const accountingRouter = Router();

/**
 * @openapi
 * /api/accounting/payments:
 *   post:
 *     tags: [Accounting]
 *     summary: Record commission payment (full or partial)
 *     responses:
 *       201:
 *         description: Created
 */
accountingRouter.get("/report", requireAuth, requireRole("ADMIN"), accountingController.report);
accountingRouter.get("/report/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportXlsx);
accountingRouter.get("/compensations/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportDriverCompensationsXlsx);
accountingRouter.get("/compensations", requireAuth, requireRole("ADMIN"), accountingController.listDriverCompensations);
accountingRouter.post("/compensations", requireAuth, requireRole("ADMIN"), accountingController.recordDriverCompensation);
accountingRouter.get("/fines/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportDriverFinesXlsx);
accountingRouter.get("/fines", requireAuth, requireRole("ADMIN"), accountingController.listDriverFines);
accountingRouter.post("/fines", requireAuth, requireRole("ADMIN"), accountingController.recordDriverFine);
accountingRouter.post("/fines/settle", requireAuth, requireRole("ADMIN"), accountingController.settleDriverFine);
accountingRouter.get("/deductions/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportDriverDeductionsXlsx);
accountingRouter.get("/deductions", requireAuth, requireRole("ADMIN"), accountingController.listDriverDeductions);
accountingRouter.post("/deductions", requireAuth, requireRole("ADMIN"), accountingController.recordDriverDeduction);
accountingRouter.post("/payments", requireAuth, requireRole("ADMIN"), accountingController.recordPayment);
accountingRouter.post("/payments/settle-order", requireAuth, requireRole("ADMIN"), accountingController.settleOrderCommission);
accountingRouter.post("/payments/settle-filtered", requireAuth, requireRole("ADMIN"), accountingController.settleFilteredCommissions);
accountingRouter.get("/driver-balances", requireAuth, requireRole("ADMIN"), accountingController.listDriverBalances);
accountingRouter.post("/payments/settle-driver", requireAuth, requireRole("ADMIN"), accountingController.settleDriverBalance);
accountingRouter.get("/prepaid-topups/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportPrepaidTopupsXlsx);
accountingRouter.get("/prepaid-topups", requireAuth, requireRole("ADMIN"), accountingController.listPrepaidTopups);
accountingRouter.post("/prepaid-topup", requireAuth, requireRole("ADMIN"), accountingController.recordPrepaidTopup);
accountingRouter.get("/debts-dues", requireAuth, requireRole("ADMIN"), accountingController.listPaymentModeSettlements);
accountingRouter.get("/debts-dues/export.xlsx", requireAuth, requireRole("ADMIN"), accountingController.exportDebtsDuesXlsx);
accountingRouter.post("/debts-dues/debt", requireAuth, requireRole("ADMIN"), accountingController.recordDriverExtraDebt);
accountingRouter.post("/debts-dues/credit", requireAuth, requireRole("ADMIN"), accountingController.recordDriverDueCredit);
accountingRouter.post("/debts-dues/settle", requireAuth, requireRole("ADMIN"), accountingController.settleDriverDebt);
accountingRouter.post("/debts-dues/payout", requireAuth, requireRole("ADMIN"), accountingController.payoutDriverCredit);
accountingRouter.post(
  "/debts-dues/reconcile-compensations",
  requireAuth,
  requireRole("ADMIN"),
  accountingController.reconcileCoveredLedgersFromCompensations
);
