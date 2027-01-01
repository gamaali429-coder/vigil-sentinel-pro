#!/usr/bin/env node
/**
 * Automated PostgreSQL + SQLite Gallery Backup System with SHA-256 Verification & Rotation.
 * Usage:
 *   npm run backup
 *   node scripts/backup-system.mjs --out backups/my-backup
 *
 * Security:
 *   - Omits `sessions` table (never exports live auth tokens).
 *   - Strips `password_hash` from exported `users` rows.
 *   - Generates BACKUP_SHA256.json so restore-backup.mjs detects any corruption or tampering.
 *   - Keeps the latest 10 timestamped backups under backups/.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

const { Client } = pg;
const MAX_BACKUPS = 10;

function readEnvDatabaseUrl() {
  if (process.env.DATABASE_URL?.trim()) return process.env.DATABASE_URL.trim();
  if (process.env.POSTGRES_URL?.trim()) return process.env.POSTGRES_URL.trim();
  const candidates = [
    path.join(process.cwd(), ".env"),
    path.join(process.cwd(), "..", ".env"),
  ];
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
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

function getOutDir() {
  const idx = process.argv.indexOf("--out");
  if (idx !== -1 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return path.join(process.cwd(), "backups", `backup-${stamp}`);
}

function needsSsl(url) {
  return /sslmode=require|neon\.tech|supabase|render\.com|vercel-storage/i.test(url);
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function rotateOldBackups(backupsRoot) {
  if (!fs.existsSync(backupsRoot)) return;
  const entries = fs
    .readdirSync(backupsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("backup-"))
    .map((d) => ({
      name: d.name,
      full: path.join(backupsRoot, d.name),
      mtime: fs.statSync(path.join(backupsRoot, d.name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of entries.slice(MAX_BACKUPS)) {
    fs.rmSync(old.full, { recursive: true, force: true });
    console.log(`[ROTATE] Removed old backup: ${old.name}`);
  }
}

const dbUrl = readEnvDatabaseUrl();
if (!dbUrl) {
  console.error("[ERROR] DATABASE_URL (or POSTGRES_URL) not found in environment or .env.");
  process.exit(1);
}

const outDir = getOutDir();
const tablesDir = path.join(outDir, "tables");
fs.mkdirSync(tablesDir, { recursive: true });

const client = new Client({
  connectionString: dbUrl,
  connectionTimeoutMillis: 10_000,
  ...(needsSsl(dbUrl) ? { ssl: { rejectUnauthorized: false } } : {}),
});

console.log("[BACKUP] Connecting to PostgreSQL...");
await client.connect();

const tableRes = await client.query(`
  SELECT tablename
  FROM pg_tables
  WHERE schemaname = 'public'
  ORDER BY tablename ASC
`);

const manifestFiles = {};
const rowCounts = {};
let totalRows = 0;

for (const row of tableRes.rows) {
  const tableName = row.tablename;
  if (tableName === "sessions") {
    console.log("[SKIP] sessions (live auth tokens are never exported)");
    continue;
  }
  const res = await client.query(`SELECT * FROM public.${quoteIdent(tableName)}`);
  let rows = res.rows;
  if (tableName === "users") {
    rows = rows.map((u) => {
      const copy = { ...u };
      delete copy.password_hash;
      delete copy.totp_secret;
      return copy;
    });
  }
  const rel = `tables/${tableName}.json`;
  const full = path.join(outDir, "tables", `${tableName}.json`);
  fs.writeFileSync(full, JSON.stringify(rows, null, 2), "utf8");
  manifestFiles[rel] = sha256File(full);
  rowCounts[tableName] = rows.length;
  totalRows += rows.length;
}

await client.end();

const gallerySrc = path.join(process.cwd(), "world_sentinel_outputs", "universal_gallery.db");
if (fs.existsSync(gallerySrc)) {
  const galleryDst = path.join(outDir, "universal_gallery.db");
  fs.copyFileSync(gallerySrc, galleryDst);
  manifestFiles["universal_gallery.db"] = sha256File(galleryDst);
  console.log("[OK] Copied universal_gallery.db");
}

const manifest = {
  created_at_utc: new Date().toISOString(),
  tables_exported: Object.keys(rowCounts).length,
  total_rows: totalRows,
  row_counts: rowCounts,
  excluded_secrets: ["sessions", "users.password_hash", "users.totp_secret"],
  files: manifestFiles,
};

const manifestPath = path.join(outDir, "BACKUP_SHA256.json");
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

if (path.basename(path.dirname(outDir)) === "backups") {
  rotateOldBackups(path.dirname(outDir));
}

console.log(`[OK] Backup completed: ${outDir}`);
console.log(`[OK] Exported ${manifest.tables_exported} tables (${totalRows} total rows) with SHA-256 manifest.`);
