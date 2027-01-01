/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";

function needsSsl(url: string): boolean {
  return /sslmode=require|neon\.tech|supabase|render\.com|vercel-storage/i.test(url);
}

const globalForDb = globalThis as typeof globalThis & {
  __vigilaiPool?: Pool;
};

function createPool(): Pool {
  const pool = new Pool({
    connectionString:
      databaseUrl || "postgresql://unconfigured:unconfigured@127.0.0.1:5432/app_db",
    max: Math.max(5, Math.min(50, Number(process.env.DB_POOL_MAX ?? 20))),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...(databaseUrl && needsSsl(databaseUrl)
      ? { ssl: { rejectUnauthorized: false } }
      : {}),
  });
  pool.on("error", (err) => {
    console.error("[DB Pool Error]", err.message);
  });
  return pool;
}

export const pool = globalForDb.__vigilaiPool ?? createPool();

if (process.env.NODE_ENV !== "production") {
  globalForDb.__vigilaiPool = pool;
}

export const isDatabaseConfigured = Boolean(databaseUrl);

export async function withDbRetry<T>(
  fn: () => Promise<T>,
  retries = 2,
): Promise<T> {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured. Add DATABASE_URL or POSTGRES_URL to your environment.");
  }
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = /ECONNRESET|ETIMEDOUT|Connection terminated|57P01|08006|08003/i.test(msg);
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
    }
  }
  throw lastError;
}

export const db = drizzle(pool, { schema });
export * from "./schema";
