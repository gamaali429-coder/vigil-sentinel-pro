#!/usr/bin/env node
/**
 * Verifies integrity of a Vigil Sentinel Pro backup created by scripts/backup-system.mjs.
 * Usage:
 *   node scripts/restore-backup.mjs --from backups/backup-YYYYMMDD-HHMMSS --verify-only
 *   npm run backup:verify   (verifies the most recent backup under backups/)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function getBackupDir() {
  const idx = process.argv.indexOf("--from");
  if (idx !== -1 && process.argv[idx + 1]) {
    return path.resolve(process.argv[idx + 1]);
  }
  const backupsRoot = path.join(process.cwd(), "backups");
  if (!fs.existsSync(backupsRoot)) {
    return "";
  }
  const entries = fs
    .readdirSync(backupsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("backup-"))
    .map((d) => ({
      full: path.join(backupsRoot, d.name),
      mtime: fs.statSync(path.join(backupsRoot, d.name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);
  return entries[0]?.full || "";
}

const backupDir = getBackupDir();
if (!backupDir || !fs.existsSync(backupDir)) {
  console.error('[ERROR] No backup directory found. Pass --from <backup-dir> or run "npm run backup" first.');
  process.exit(1);
}

const manifestPath = path.join(backupDir, "BACKUP_SHA256.json");
if (!fs.existsSync(manifestPath)) {
  console.error(`[BLOCKED] BACKUP_SHA256.json missing in ${backupDir}.`);
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const files = manifest.files || {};
const mismatches = [];

for (const [rel, expectedHash] of Object.entries(files)) {
  const full = path.join(backupDir, ...rel.split("/"));
  if (!fs.existsSync(full)) {
    mismatches.push(`MISSING: ${rel}`);
    continue;
  }
  const actualHash = sha256File(full);
  if (actualHash !== expectedHash) {
    mismatches.push(`CORRUPTED: ${rel}`);
  }
}

if (mismatches.length > 0) {
  console.error(`[BLOCKED] Backup integrity FAILED (${mismatches.length} issue(s)):`);
  for (const m of mismatches.slice(0, 10)) console.error("  -", m);
  process.exit(5);
}

console.log(`[OK] Backup integrity VERIFIED: ${backupDir}`);
console.log(
  `[OK] ${Object.keys(files).length} file(s) matched SHA-256 | ${manifest.tables_exported ?? 0} tables | ${manifest.total_rows ?? 0} rows | created ${manifest.created_at_utc}`,
);

if (!process.argv.includes("--verify-only")) {
  console.log("");
  console.log("Safe Restore Note:");
  console.log("  All JSON table exports in tables/ are verified intact.");
  console.log("  To inspect or restore safely, import the needed table JSON files into a fresh PostgreSQL database");
  console.log('  after running "npx drizzle-kit push --force && node scripts/seed-eval-account.mjs".');
}
