import { prisma } from "./prisma";

export const SESSION_REVOKED_MESSAGE = "انتهت صلاحية الجلسة. سجّل الدخول من جديد.";

export function readTokenVersion(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** يبطل كل جلسات الحساب: يزيد إصدار الرمز، يلغي refresh tokens، ويمسح رمز الإشعارات. */
export async function revokeAllUserSessions(userId: string) {
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: {
        tokenVersion: { increment: 1 },
        expoPushToken: null
      }
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() }
    })
  ]);
  const { disconnectSocketsForUser } = await import("../socket");
  await disconnectSocketsForUser(userId);
}
