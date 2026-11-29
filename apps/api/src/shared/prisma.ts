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

/** حد اتصالات أعلى قليلاً لتقليل تحذير pg عند الاستعلامات المتزامنة تحت الضغط */
const pool = new Pool({
  connectionString,
  max: Number(process.env.PG_POOL_MAX ?? 20),
  idleTimeoutMillis: 30_000
});
const adapter = new PrismaPg(pool);

/** Prisma client — يُعاد إنشاؤه بعد prisma generate (app versions) */
export const prisma = new PrismaClient({ adapter });