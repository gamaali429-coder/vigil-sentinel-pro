/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const globalForDb = globalThis as typeof globalThis & {
  __vigilaiPool?: Pool;
};

export const pool =
  globalForDb.__vigilaiPool ??
  new Pool({
    connectionString: databaseUrl,
    max: Math.max(5, Math.min(50, Number(process.env.DB_POOL_MAX ?? 20))),
    idleTimeoutMillis: 30_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__vigilaiPool = pool;
}

export const db = drizzle(pool, { schema });
export * from "./schema";
