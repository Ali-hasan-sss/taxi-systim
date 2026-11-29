import { Router } from "express";
import { requireAuth, requireRole } from "../../shared/auth";
import { driversLiveRateLimit } from "../../shared/rate-limit";
import { driversController } from "./drivers.controller";

export const driversRouter = Router();

driversRouter.get("/me", requireAuth, requireRole("DRIVER"), driversController.me);
driversRouter.post("/capture-alert", requireAuth, requireRole("DRIVER"), driversController.reportCapture);
driversRouter.get("/for-assignment", requireAuth, requireRole("COORDINATOR", "ADMIN"), driversController.forAssignment);
driversRouter.get(
  "/live",
  requireAuth,
  requireRole("COORDINATOR", "ADMIN"),
  driversLiveRateLimit,
  driversController.live
);
