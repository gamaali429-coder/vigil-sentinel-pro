#!/usr/bin/env node
/**
 * One-command Cloud PostgreSQL (Neon / Supabase / Vercel Postgres / any Postgres) initializer.
 * Usage:
 *   node scripts/init-cloud-db.mjs --url "postgresql://user:pass@host/db?sslmode=require"
 * Or set DATABASE_URL / POSTGRES_URL in .env or environment and run:
 *   node scripts/init-cloud-db.mjs
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import pg from "pg";

const ACCOUNTS = [
  {
    email: "organizer@vigilai.pro",
    name: "Evaluation Supervisor (Control)",
    role: "organizer",
    department: "Operations",
    password: process.env.EVAL_CONTROL_PASSWORD || "VSP-mQxYre7DjRLF",
  },
  {
    email: "viewer@vigilai.pro",
    name: "Evaluation Viewer (Read-Only)",
    role: "viewer",
    department: "Observation",
    password: process.env.EVAL_VIEWER_PASSWORD || "VSP-kR7nP2wX9qLm",
  },
];

function getDatabaseUrl() {
  const idx = process.argv.indexOf("--url");
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  const envUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
  if (envUrl.trim()) {
    return envUrl.trim();
  }
  const envPath = path.join(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith("#") || !s.includes("=")) continue;
      const eq = s.indexOf("=");
      const key = s.slice(0, eq).trim();
      if (key === "DATABASE_URL" || key === "POSTGRES_URL") {
        return s.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  return "";
}

function needsSsl(url) {
  return /sslmode=require|neon\.tech|supabase|render\.com|vercel-storage/i.test(url);
}

const dbUrl = getDatabaseUrl();
if (!dbUrl) {
  console.error('ERROR: Provide your Neon/Postgres connection string via --url "postgresql://..." or DATABASE_URL/POSTGRES_URL in .env');
  process.exit(1);
}

console.log("[1/2] Pushing Drizzle schema to cloud PostgreSQL...");
const env = { ...process.env, DATABASE_URL: dbUrl };
const drizzleBin = path.join(
  process.cwd(),
  "node_modules",
  ".bin",
  process.platform === "win32" ? "drizzle-kit.cmd" : "drizzle-kit",
);
const pushCmd = fs.existsSync(drizzleBin) ? drizzleBin : "npx";
const pushArgs = fs.existsSync(drizzleBin)
  ? ["push", "--force"]
  : ["drizzle-kit", "push", "--force"];

const pushRes = spawnSync(pushCmd, pushArgs, {
  stdio: "inherit",
  env,
  shell: process.platform === "win32",
});
if (pushRes.status !== 0) {
  console.error("[ERROR] drizzle-kit push failed. Double-check your DATABASE_URL.");
  process.exit(pushRes.status || 1);
}

console.log("[2/2] Ensuring Control & View evaluation accounts exist...");
const client = new pg.Client({
  connectionString: dbUrl,
  ...(needsSsl(dbUrl) ? { ssl: { rejectUnauthorized: false } } : {}),
});
await client.connect();

for (const acct of ACCOUNTS) {
  const hash = await bcrypt.hash(acct.password, 10);
  const existing = await client.query("SELECT id FROM users WHERE email = $1", [acct.email]);
  if (existing.rows.length > 0) {
    await client.query(
      "UPDATE users SET password_hash = $1, role = $2, name = $3, department = $4, failed_logins = 0, locked_until = NULL WHERE email = $5",
      [hash, acct.role, acct.name, acct.department, acct.email],
    );
    console.log(`[OK] Updated ${acct.role} account: ${acct.email}`);
  } else {
    await client.query(
      "INSERT INTO users (email, name, role, password_hash, department, failed_logins) VALUES ($1, $2, $3, $4, $5, 0)",
      [acct.email, acct.name, acct.role, hash, acct.department],
    );
    console.log(`[OK] Created ${acct.role} account: ${acct.email}`);
  }
}

await client.end();

console.log("");
console.log("Cloud PostgreSQL is READY (Control & View evaluation accounts active; Admin excluded).");
console.log("  Control Email : organizer@vigilai.pro");
console.log("  View Email    : viewer@vigilai.pro");
