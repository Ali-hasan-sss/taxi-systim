import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";

type TxClient = Prisma.TransactionClient;

const DEFAULT_MAX_WAIT_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 350;

function isTransactionStartTimeout(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2028"
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * معاملة مع انتظار أطول وإعادة محاولة عند امتلاء مجمع الاتصالات (P2028).
 */
export async function withDbTransaction<T>(
  fn: (tx: TxClient) => Promise<T>,
  opts?: { maxWait?: number; timeout?: number; retries?: number }
): Promise<T> {
  const maxWait = opts?.maxWait ?? DEFAULT_MAX_WAIT_MS;
  const timeout = opts?.timeout ?? DEFAULT_TIMEOUT_MS;
  const retries = opts?.retries ?? 3;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await prisma.$transaction(fn, { maxWait, timeout });
    } catch (error) {
      lastError = error;
      if (!isTransactionStartTimeout(error) || attempt === retries) throw error;
      await sleep(RETRY_DELAY_MS * (attempt + 1));
    }
  }
  throw lastError;
}
