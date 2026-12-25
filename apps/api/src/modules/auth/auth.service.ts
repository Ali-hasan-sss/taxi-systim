import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";
import type { Role } from "@prisma/client";
import { Role as RoleEnum } from "@prisma/client";
import { prisma } from "../../shared/prisma";
import { AppError } from "../../shared/app-error";
import { COORDINATOR_DISABLED_MESSAGE } from "../../shared/auth";
import { normalizePhoneDigits } from "../../shared/phone";
import { readTokenVersion, revokeAllUserSessions, SESSION_REVOKED_MESSAGE } from "../../shared/session-revoke";

const FAR_FUTURE = new Date("2099-12-31T23:59:59.999Z");

const parseExpiresIn = (value: string | undefined, fallback: SignOptions["expiresIn"]): SignOptions["expiresIn"] => {
  if (!value) return fallback;
  return /^\d+$/.test(value) ? Number(value) : (value as SignOptions["expiresIn"]);
};

/** الجلسات الدائمة مفعّلة افتراضيًا — عيّن JWT_PERMANENT_SESSIONS=false لإعادة انتهاء الصلاحية. */
const isPermanentSessions = (): boolean => {
  const flag = process.env.JWT_PERMANENT_SESSIONS?.trim().toLowerCase();
  if (flag === "false" || flag === "0" || flag === "no") return false;
  return true;
};

const refreshTokenDbExpiresAt = (): Date => {
  if (isPermanentSessions()) return FAR_FUTURE;
  const days = Number(process.env.JWT_REFRESH_EXPIRES_DAYS ?? "30");
  const safeDays = Number.isFinite(days) && days > 0 ? days : 30;
  return new Date(Date.now() + safeDays * 24 * 60 * 60 * 1000);
};

const signAccess = (userId: string, role: string, tokenVersion: number) => {
  const options: SignOptions = {};
  if (!isPermanentSessions()) {
    options.expiresIn = parseExpiresIn(process.env.JWT_ACCESS_EXPIRES, "15m");
  }
  return jwt.sign({ sub: userId, role, tv: tokenVersion }, process.env.JWT_ACCESS_SECRET ?? "change-me", options);
};

const signRefresh = (userId: string, role: string, tokenVersion: number) => {
  const options: SignOptions = {};
  if (!isPermanentSessions()) {
    options.expiresIn = parseExpiresIn(
      process.env.JWT_REFRESH_EXPIRES_DAYS ? `${process.env.JWT_REFRESH_EXPIRES_DAYS}d` : undefined,
      "30d"
    );
  }
  return jwt.sign({ sub: userId, role, tv: tokenVersion }, process.env.JWT_REFRESH_SECRET ?? "change-me", options);
};

async function issueTokens(userId: string, role: Role, tokenVersion: number) {
  const accessToken = signAccess(userId, role, tokenVersion);
  const refreshToken = signRefresh(userId, role, tokenVersion);
  const tokenHash = await bcrypt.hash(refreshToken, 10);
  await prisma.refreshToken.create({
    data: {
      userId,
      tokenHash,
      expiresAt: refreshTokenDbExpiresAt()
    }
  });
  return { accessToken, refreshToken };
}

type PublicUser = {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: Role;
};

function toPublicUser(u: {
  id: string;
  email: string | null;
  phone: string | null;
  fullName: string;
  role: Role;
}): PublicUser {
  return {
    id: u.id,
    email: u.email,
    phone: u.phone,
    fullName: u.fullName,
    role: u.role
  };
}

export const authService = {
  async loginByEmail(email: string, password: string) {
    const user = await prisma.user.findFirst({
      where: { email: email.trim().toLowerCase(), deletedAt: null }
    });
    if (!user) throw new AppError("Invalid credentials", 401);
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new AppError("Invalid credentials", 401);
    if (!user.isActive) throw new AppError("User is inactive", 403);

    const tokens = await issueTokens(user.id, user.role, user.tokenVersion);
    return { ...tokens, user: toPublicUser(user) };
  },

  async loginByPhone(phoneRaw: string, password: string) {
    const phone = normalizePhoneDigits(phoneRaw);
    if (!phone) throw new AppError("Invalid credentials", 401);
    const user = await prisma.user.findFirst({ where: { phone, deletedAt: null } });
    if (!user) throw new AppError("Invalid credentials", 401);
    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) throw new AppError("Invalid credentials", 401);
    if (!user.isActive) throw new AppError("User is inactive", 403);

    const tokens = await issueTokens(user.id, user.role, user.tokenVersion);
    return { ...tokens, user: toPublicUser(user) };
  },

  async adminLogin(identifier: { email?: string; phone?: string }, password: string) {
    const result = identifier.email
      ? await this.loginByEmail(identifier.email, password)
      : await this.loginByPhone(identifier.phone ?? "", password);
    if (result.user.role !== RoleEnum.ADMIN) {
      throw new AppError("Admin access only", 403);
    }
    return result;
  },

  async coordinatorLogin(phoneRaw: string, password: string) {
    const result = await this.loginByPhone(phoneRaw, password);
    if (result.user.role !== RoleEnum.COORDINATOR) {
      throw new AppError("Coordinator access only", 403);
    }
    return result;
  },

  /** تسجيل دخول السائق عبر POST /auth/login */
  async login(phoneRaw: string, password: string) {
    return this.loginByPhone(phoneRaw, password);
  },

  async refresh(refreshToken: string) {
    const payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET ?? "change-me") as {
      sub: string;
      role: Role;
      tv?: unknown;
    };
    const tokens = await prisma.refreshToken.findMany({
      where: {
        userId: payload.sub,
        revokedAt: null,
        ...(isPermanentSessions() ? {} : { expiresAt: { gt: new Date() } })
      }
    });

    let matchedTokenId: string | null = null;
    for (const token of tokens) {
      // eslint-disable-next-line no-await-in-loop
      const ok = await bcrypt.compare(refreshToken, token.tokenHash);
      if (ok) {
        matchedTokenId = token.id;
        break;
      }
    }
    if (!matchedTokenId) throw new AppError("Invalid refresh token", 401);

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true, isActive: true, deletedAt: true, tokenVersion: true }
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new AppError(
        user?.role === RoleEnum.COORDINATOR ? COORDINATOR_DISABLED_MESSAGE : "User is inactive",
        403
      );
    }
    if (user.tokenVersion !== readTokenVersion(payload.tv)) {
      throw new AppError(SESSION_REVOKED_MESSAGE, 401);
    }

    if (isPermanentSessions()) {
      await prisma.refreshToken.update({
        where: { id: matchedTokenId },
        data: { expiresAt: FAR_FUTURE }
      });
    }

    const accessToken = signAccess(user.id, user.role, user.tokenVersion);
    return { accessToken };
  },

  async me(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true, fullName: true, role: true, isActive: true }
    });
    if (!user) throw new AppError("User not found", 404);
    return user;
  },

  async coordinatorMe(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true, fullName: true, role: true, isActive: true }
    });
    if (!user) throw new AppError("User not found", 404);
    const coordinator = await prisma.coordinator.findUnique({
      where: { userId },
      select: { id: true }
    });
    return { ...user, coordinatorId: coordinator?.id ?? null };
  },

  async updateProfile(userId: string, payload: { fullName: string }) {
    const user = await prisma.user.update({
      where: { id: userId },
      data: { fullName: payload.fullName.trim() },
      select: { id: true, email: true, phone: true, fullName: true, role: true, isActive: true }
    });
    return user;
  },

  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, passwordHash: true }
    });
    if (!user) throw new AppError("User not found", 404);

    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) throw new AppError("كلمة المرور الحالية غير صحيحة", 400);

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: userId },
      data: { passwordHash }
    });
    await revokeAllUserSessions(userId);
  },

  async setExpoPushToken(userId: string, token: string) {
    const t = token.trim();
    if (!t) throw new AppError("رمز الإشعار غير صالح", 400);
    await prisma.user.update({ where: { id: userId }, data: { expoPushToken: t } });
  },

  async clearExpoPushToken(userId: string) {
    await prisma.user.update({ where: { id: userId }, data: { expoPushToken: null } });
  },

  /** يمدّد صلاحية refresh tokens الحالية في DB عند تفعيل الجلسات الدائمة. */
  async extendExistingRefreshTokensForPermanentSessions() {
    if (!isPermanentSessions()) return;
    await prisma.refreshToken.updateMany({
      where: { revokedAt: null },
      data: { expiresAt: FAR_FUTURE }
    });
  }
};
