/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db, moduleToggles } from "@/db";
import { ensureSeeded } from "@/db/seed";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB chunked upload limit
export const MAX_DIRECT_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB non-chunked fallback limit

export const ALLOWED_IMAGE_EXTENSIONS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff",
]);

export const ALLOWED_VIDEO_EXTENSIONS = new Set([
  ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".ts",
]);

export const ALLOWED_TRAINING_EXTENSIONS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff",
  ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v",
  ".docx", ".pdf",
  ".csv", ".xlsx", ".xls", ".txt", ".md", ".json",
  ".zip",
]);

export const ALLOWED_ROSTER_EXTENSIONS = new Set([
  ".docx", ".pdf", ".csv", ".xlsx", ".xls", ".txt", ".json",
  ".zip", ".jpg", ".jpeg", ".png", ".webp", ".bmp",
]);

export const ALLOWED_RULE_EXTENSIONS = new Set([
  ".docx", ".pdf", ".csv", ".xlsx", ".xls", ".txt", ".md", ".json",
  ".zip", ".jpg", ".jpeg", ".png", ".webp", ".bmp",
]);

export const ALLOWED_MEDIA_EXTENSIONS = new Set([
  ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif",
  ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v",
  ".zip",
]);

export const ALLOWED_ALL_UPLOAD_EXTENSIONS = new Set([
  ...ALLOWED_TRAINING_EXTENSIONS,
  ...ALLOWED_ROSTER_EXTENSIONS,
  ...ALLOWED_RULE_EXTENSIONS,
  ...ALLOWED_MEDIA_EXTENSIONS,
]);

export function formatBytesHuman(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/** Validates uploaded filename extension against strict allowlist (blocks executables/scripts). */
export function validateUploadFile(
  filename: string,
  sizeBytes: number,
  allowedExtensions: Set<string> = ALLOWED_TRAINING_EXTENSIONS,
  maxBytes: number = MAX_UPLOAD_BYTES,
): { ok: true; ext: string; safeName: string } | { ok: false; error: string } {
  if (!filename || !filename.trim()) {
    return { ok: false, error: "Filename is missing. Select a valid file to upload." };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: `File "${path.basename(filename)}" is empty (0 bytes). Choose a non-empty file.` };
  }
  if (sizeBytes > maxBytes) {
    return {
      ok: false,
      error: `File "${path.basename(filename)}" is ${formatBytesHuman(sizeBytes)}, exceeding the ${formatBytesHuman(maxBytes)} upload limit.`,
    };
  }
  const base = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, "_");
  const ext = path.extname(base).toLowerCase();
  if (!ext || !allowedExtensions.has(ext)) {
    return {
      ok: false,
      error: `Unsupported or blocked file type "${ext || "no extension"}" for "${path.basename(filename)}". Allowed types: ${Array.from(allowedExtensions).sort().join(", ")}`,
    };
  }
  return { ok: true, ext, safeName: base };
}

export function sha256Buffer(buf: Buffer | Uint8Array): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Builds HMAC-SHA256 timestamped anti-replay headers for Next.js -> Python bridge calls. */
export function buildSignedBridgeHeaders(method: string, urlPath: string): Record<string, string> {
  const secret = (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
  if (!secret) return {};
  const ts = (Date.now() / 1000).toFixed(3);
  const nonce = randomBytes(12).toString("hex");
  const normalizedPath = urlPath.startsWith("/") ? urlPath : `/${urlPath}`;
  const canonical = `${ts}.${nonce}.${method.toUpperCase()}.${normalizedPath}`;
  const sig = createHmac("sha256", secret).update(canonical, "utf8").digest("hex");
  return {
    "X-Service-Secret": secret,
    "X-Vigil-Timestamp": ts,
    "X-Vigil-Nonce": nonce,
    "X-Vigil-Signature": sig,
  };
}

/** Verifies shared X-Service-Secret header for Python Vision Bridge internal calls. */
export function hasValidVisionServiceSecret(request: Request): boolean {
  const expected = (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
  if (!expected) return false;
  const provided = (
    request.headers.get("x-service-secret") ||
    request.headers.get("x-bridge-key") ||
    ""
  ).trim();
  if (!provided || provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

/**
 * Neutralize spreadsheet CSV formula injection (Excel/Sheets).
 * Prefixes dangerous leading characters (=, +, -, @, tab, CR) with a single quote.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Allowed camera probe ports for TCP connectivity checks (covers CCTV, IP Webcam, DroidCam, ONVIF, RTMP, HLS, MediaMTX). */
export const ALLOWED_PROBE_PORTS = new Set([
  80, 443, 322, 554, 1935, 4747, 5000, 8000, 8080, 8081, 8088, 8443, 8554, 8888, 8889, 8899, 37777,
]);

/**
 * Basic SSRF protection for server-side TCP probes.
 * Blocks loopback, link-local / cloud metadata, and unspecified addresses.
 */
export function isBlockedProbeHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local")
  ) {
    return true;
  }
  if (/^127\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^0\./.test(host)) return true;
  if (/^fc00:|^fd[0-9a-f]{2}:|^fe80:/i.test(host)) return true;
  return false;
}

/** Constant-time validation for headless CCTV/bridge workers using x-bridge-key. */
export function hasValidBridgeKey(request: Request): boolean {
  const expected = process.env.BRIDGE_KEY?.trim();
  if (!expected) return false;
  const provided = request.headers.get("x-bridge-key")?.trim() ?? "";
  if (!provided || provided.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(provided), Buffer.from(expected));
}

/** Server-side enforcement of Admin dynamic feature toggles. */
export async function isModuleEnabled(
  key: "studentAttendance" | "ppeSafety" | "yoloWorldEnabled" | "geminiAnalysisEnabled",
): Promise<boolean> {
  await ensureSeeded();
  const [row] = await db.select().from(moduleToggles).where(eq(moduleToggles.id, 1)).limit(1);
  if (!row) return true;
  return Boolean(row[key]);
}
