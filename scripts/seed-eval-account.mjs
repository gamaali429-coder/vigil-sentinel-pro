#!/usr/bin/env node
/**
 * Seeds or resets ONLY the two authorized evaluation accounts in PostgreSQL:
 *   1. Control (organizer) : organizer@vigilai.pro
 *   2. View    (viewer)    : viewer@vigilai.pro
 * Full-Access Administrator credentials are NEVER seeded by this script.
 */
import fs from "node:fs";
import bcrypt from "bcryptjs";
import pg from "pg";

const { Client } = pg;

function getDatabaseUrl() {
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL || "";
  if (url.trim()) return url.trim();
  if (fs.existsSync(".env")) {
    for (const line of fs.readFileSync(".env", "utf8").split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith("#") || !s.includes("=")) continue;
      const i = s.indexOf("=");
      const key = s.slice(0, i).trim();
      if (key === "DATABASE_URL" || key === "POSTGRES_URL") {
        return s.slice(i + 1).trim().replace(/^["']|["']$/g, "");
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
  console.error("[ERROR] DATABASE_URL (or POSTGRES_URL) is not set in .env or environment.");
  process.exit(1);
}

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

const client = new Client({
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
    console.log(`[OK] Updated ${acct.role} evaluation account: ${acct.email}`);
  } else {
    await client.query(
      "INSERT INTO users (email, name, role, password_hash, department, failed_logins) VALUES ($1, $2, $3, $4, $5, 0)",
      [acct.email, acct.name, acct.role, hash, acct.department],
    );
    console.log(`[OK] Created ${acct.role} evaluation account: ${acct.email}`);
  }
}

await client.end();
console.log("[DONE] Evaluation accounts ready (Control & View only; Admin excluded).");
