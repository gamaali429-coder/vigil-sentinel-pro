#!/usr/bin/env node
/**
 * One-command Cloud PostgreSQL (Neon / Supabase / any Postgres) initializer.
 * Usage:
 *   node scripts/init-cloud-db.mjs --url "postgresql://user:pass@host/db?sslmode=require"
 * Or set DATABASE_URL in .env / environment and run:
 *   node scripts/init-cloud-db.mjs
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import pg from "pg";

const CONTROL_EMAIL = "organizer@vigilai.pro";
const CONTROL_PASSWORD = process.env.EVAL_CONTROL_PASSWORD || "VSP-mQxYre7DjRLF";

function getDatabaseUrl() {
  const idx = process.argv.indexOf("--url");
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL.trim();
  }
  const envPath = path.join(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith("#") || !s.includes("=")) continue;
      const eq = s.indexOf("=");
      if (s.slice(0, eq).trim() === "DATABASE_URL") {
        return s.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      }
    }
  }
  return "";
}

const dbUrl = getDatabaseUrl();
if (!dbUrl) {
  console.error('ERROR: Provide your Neon/Postgres connection string via --url "postgresql://..." or DATABASE_URL in .env');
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

console.log("[2/2] Ensuring Control evaluation account exists...");
const client = new pg.Client({ connectionString: dbUrl });
await client.connect();
const hash = await bcrypt.hash(CONTROL_PASSWORD, 10);
const existing = await client.query("SELECT id FROM users WHERE email = $1", [CONTROL_EMAIL]);
if (existing.rows.length > 0) {
  await client.query(
    "UPDATE users SET password_hash = $1, role = 'organizer', failed_logins = 0, locked_until = NULL WHERE email = $2",
    [hash, CONTROL_EMAIL],
  );
  console.log(`[OK] Updated existing Control account: ${CONTROL_EMAIL}`);
} else {
  await client.query(
    "INSERT INTO users (email, name, role, password_hash, department, failed_logins) VALUES ($1, $2, 'organizer', $3, $4, 0)",
    [CONTROL_EMAIL, "Evaluation Supervisor (Control)", hash, "Operations"],
  );
  console.log(`[OK] Created Control account: ${CONTROL_EMAIL}`);
}
await client.end();

console.log("");
console.log("Cloud PostgreSQL is 100% READY!");
console.log(`  Control Email   : ${CONTROL_EMAIL}`);
console.log("  Control Password: (set in EVAL_CONTROL_PASSWORD or default evaluation password)");
