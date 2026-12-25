import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { Role } from "@prisma/client";
import { AppError } from "./app-error";
import { prisma } from "./prisma";
import { readTokenVersion, SESSION_REVOKED_MESSAGE } from "./session-revoke";

export const COORDINATOR_DISABLED_MESSAGE = "تم تعطيل حسابك. تواصل مع الإدارة.";

export interface AuthRequest extends Request {
  auth?: { userId: string; role: Role };
}

async function assertActiveSession(userId: string, role: Role, tokenVersion: number) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, isActive: true, deletedAt: true, tokenVersion: true }
  });
  if (!user || user.deletedAt || user.tokenVersion !== tokenVersion || user.role !== role) {
    throw new AppError(SESSION_REVOKED_MESSAGE, 401);
  }
  if (!user.isActive) {
    throw new AppError(user.role === Role.COORDINATOR ? COORDINATOR_DISABLED_MESSAGE : SESSION_REVOKED_MESSAGE, user.role === Role.COORDINATOR ? 403 : 401);
  }
}

export const requireAuth = (req: AuthRequest, _res: Response, next: NextFunction) => {
  const token = req.headers.authorization?.replace("Bearer ", "");
  if (!token) {
    next(new AppError("Unauthorized", 401));
    return;
  }
  let payload: { sub: string; role: Role; tv?: unknown };
  try {
    payload = jwt.verify(token, process.env.JWT_ACCESS_SECRET ?? "change-me") as {
      sub: string;
      role: Role;
      tv?: unknown;
    };
  } catch {
    next(new AppError("Unauthorized", 401));
    return;
  }
  req.auth = { userId: payload.sub, role: payload.role };
  void assertActiveSession(payload.sub, payload.role, readTokenVersion(payload.tv))
    .then(() => next())
    .catch(next);
};

export const requireRole =
  (...roles: Role[]) =>
  (req: AuthRequest, _res: Response, next: NextFunction) => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      throw new AppError("Forbidden", 403);
    }
    next();
  };
