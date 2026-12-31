import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const TEXT_EXTS = new Set([
  ".ts", ".tsx", ".js", ".mjs", ".cjs", ".jsx",
  ".py", ".json", ".md", ".txt", ".bat", ".sh",
  ".ps1", ".yml", ".yaml", ".css", ".html",
  ".svg", ".example", ".gitignore", ".gitattributes", ".ipynb",
]);

function isTextFile(relPath) {
  const base = path.basename(relPath).toLowerCase();
  if (
    base === ".gitignore" ||
    base === ".gitattributes" ||
    base === ".env.example" ||
    base.startsWith("dockerfile.")
  ) return true;
  return TEXT_EXTS.has(path.extname(base).toLowerCase());
}

function hashNormalized(fullPath, relPath) {
  let buf = fs.readFileSync(fullPath);
  if (isTextFile(relPath)) {
    buf = Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n").replace(/\r/g, "\n"), "utf8");
  }
  return crypto.createHash("sha256").update(buf).digest("hex");
}

const root = process.cwd();
const manifestPath = path.join(root, "MANIFEST_SHA256.json");
if (!fs.existsSync(manifestPath)) {
  console.error("[BLOCKED] MANIFEST_SHA256.json missing. Package tampered or incomplete.");
  process.exit(2);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const files = manifest.files || {};
const mismatches = [];
for (const [rel, expected] of Object.entries(files)) {
  const full = path.join(root, ...rel.split("/"));
  if (!fs.existsSync(full)) {
    mismatches.push(`MISSING: ${rel}`);
    continue;
  }
  if (hashNormalized(full, rel) !== expected) {
    mismatches.push(`MODIFIED: ${rel}`);
  }
}

if (mismatches.length > 0) {
  console.error(`[BLOCKED] Integrity check failed (${mismatches.length} file(s) changed or missing):`);
  for (const m of mismatches.slice(0, 10)) console.error("  -", m);
  process.exit(5);
}

console.log(`[OK] SHA-256 integrity verified (${Object.keys(files).length} files). Watermark: ${manifest.owner_watermark_id}`);
