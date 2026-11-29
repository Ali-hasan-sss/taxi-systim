import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

import { Pool } from "pg";
import dotenv from "dotenv";
import path from "node:path";

dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Add it to your environment before starting the API.");
}

/**
 * على KVM بنواة واحدة: كثرة الاتصالات تزيد الانتظار. 12 كافٍ مع كاش live + rate limit.
 * P2028 يظهر عندما تُستهلك كل الاتصالات بمعاملات/استعلامات طويلة.
 */
const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX ?? 12),
  idleTimeoutMillis: 20_000,
  connectionTimeoutMillis: 10_000,
  allowExitOnIdle: false
});
const adapter = new PrismaPg(pool);

/** Prisma client — يُعاد إنشاؤه بعد prisma generate (app versions) */
export const prisma = new PrismaClient({ adapter });