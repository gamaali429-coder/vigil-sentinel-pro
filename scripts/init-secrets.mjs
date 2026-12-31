#!/usr/bin/env node
/**
 * First-run secret bootstrapper.
 * Ensures `.env` contains strong random 64-hex-char secrets for:
 *   - WORLD_SENTINEL_SECRET
 *   - VISION_SERVICE_SECRET
 *   - VAULT_KEY
 * Preserves any existing strong secret untouched.
 */

import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const envPath = path.join(root, ".env");
const examplePath = path.join(root, ".env.example");

if (!existsSync(envPath)) {
  if (existsSync(examplePath)) {
    copyFileSync(examplePath, envPath);
    console.log("[init-secrets] Created .env from .env.example");
  } else {
    writeFileSync(envPath, "", "utf8");
  }
}

const PLACEHOLDERS = new Set([
  "",
  "change-me",
  "vigil-bridge-change-me",
  "change-me-to-a-long-random-secret",
  "change-me-to-a-random-32byte-hex-secret",
]);

function isWeak(val) {
  const clean = (val || "").trim();
  if (PLACEHOLDERS.has(clean)) return true;
  if (/change[-_]?me/i.test(clean)) return true;
  return clean.length < 32;
}

let content = readFileSync(envPath, "utf8");
const keys = ["WORLD_SENTINEL_SECRET", "VISION_SERVICE_SECRET", "VAULT_KEY"];
const updated = [];

for (const key of keys) {
  const re = new RegExp(`^${key}=(.*)$`, "m");
  const match = re.exec(content);
  const current = match ? match[1].trim() : "";
  if (isWeak(current)) {
    const generated = randomBytes(32).toString("hex");
    if (match) {
      content = content.replace(re, `${key}=${generated}`);
    } else {
      content = `${content.trimEnd()}\n${key}=${generated}\n`;
    }
    updated.push(key);
  }
}

if (updated.length > 0) {
  writeFileSync(envPath, content, "utf8");
  console.log(`[init-secrets] Generated strong random values for: ${updated.join(", ")}`);
} else {
  console.log("[init-secrets] All required secrets already set.");
}
