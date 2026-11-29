import type { NextFunction, Request, Response } from "express";
import { Prisma } from "@prisma/client";
import { ZodError } from "zod";
import { AppError } from "./app-error";

export const errorMiddleware = (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    const first = err.errors[0];
    const message = first?.message ?? "بيانات غير صالحة";
    return res.status(400).json({ message });
  }
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({ message: err.message });
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2028") {
    // eslint-disable-next-line no-console
    console.error("[api] db busy (P2028):", err.message);
    return res.status(503).json({
      message: "الخادم مشغول حالياً، أعد المحاولة بعد لحظات."
    });
  }
  // eslint-disable-next-line no-console
  console.error("[api] unhandled error:", err);
  return res.status(500).json({ message: "Internal server error" });
};
