/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Section 14 - anti-tamper integrity and hardware-bound activation.
 *
 * Integrity: every protected source file is hashed with SHA-256 and the manifest
 * is stored in PostgreSQL. A verification pass re-hashes and reports drift, so an
 * edited rule engine or auth module is detected rather than trusted.
 *
 * Activation: keys are HMAC-signed over a hardware fingerprint, so a key issued
 * for one machine does not work on a clone. Only the hash of a key is stored.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { activationKeys, featureGates, integrityManifest } from "@/db/schema";
import { writeAudit } from "@/lib/auth";

export const PROTECTED_PATHS = [
  "src/lib/auth.ts",
  "src/lib/rbac.ts",
  "src/lib/totp.ts",
  "src/lib/vault.ts",
  "src/lib/password-reset.ts",
  "src/lib/rules/engine.ts",
  "src/lib/profiling.ts",
  "src/lib/acoustic.ts",
  "src/lib/scene.ts",
  "src/lib/vision-engine.ts",
  "src/lib/integrity.ts",
  "src/db/schema.ts",
  "src/app/api/auth/login/route.ts",
  "src/app/api/auth/reset-password/route.ts",
  "src/app/api/sentinel/rules/route.ts",
  "src/app/api/vault/route.ts",
  "src/app/api/platform/route.ts",
  "src/app/api/platform/integrity/route.ts",
  "src/app/api/platform/activation/route.ts",
];

export function sha256(buffer: Buffer | string): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function activationSecret(): string {
  return (
    process.env.ACTIVATION_SECRET ||
    process.env.WORLD_SENTINEL_SECRET ||
    "world-sentinel-activation-dev-secret"
  );
}

export interface ManifestEntry {
  path: string;
  sha256: string;
  sizeBytes: number;
  status: "ok" | "modified" | "missing";
}

/** Re-hashes every protected file and reports drift. */
export async function verifyIntegrity(root = process.cwd()): Promise<{
  entries: ManifestEntry[];
  tampered: ManifestEntry[];
  missing: ManifestEntry[];
  ok: boolean;
  verifiedAt: string;
}> {
  const entries: ManifestEntry[] = [];

  for (const relative of PROTECTED_PATHS) {
    const absolute = path.join(/*turbopackIgnore: true*/ root, relative);
    try {
      const [contents, info] = await Promise.all([
        readFile(/*turbopackIgnore: true*/ absolute),
        stat(/*turbopackIgnore: true*/ absolute),
      ]);
      entries.push({
        path: relative,
        sha256: sha256(contents),
        sizeBytes: info.size,
        status: "ok",
      });
    } catch {
      entries.push({ path: relative, sha256: "", sizeBytes: 0, status: "missing" });
    }
  }

  const previous = await db.select().from(integrityManifest);
  const byPath = new Map(previous.map((row) => [row.path, row.sha256]));

  for (const entry of entries) {
    if (entry.status === "missing") continue;
    const known = byPath.get(entry.path);
    if (known && known !== entry.sha256) entry.status = "modified";
  }

  const tampered = entries.filter((entry) => entry.status === "modified");
  const missing = entries.filter((entry) => entry.status === "missing");

  return {
    entries,
    tampered,
    missing,
    ok: tampered.length === 0,
    verifiedAt: new Date().toISOString(),
  };
}

/** Stores the current hashes as the trusted baseline (Administration only). */
export async function sealIntegrity(actor: string, root = process.cwd()): Promise<{ sealed: number }> {
  const report = await verifyIntegrity(root);
  for (const entry of report.entries) {
    if (entry.status === "missing") continue;
    const [existing] = await db
      .select()
      .from(integrityManifest)
      .where(eq(integrityManifest.path, entry.path))
      .limit(1);
    if (existing) {
      await db
        .update(integrityManifest)
        .set({ sha256: entry.sha256, sizeBytes: entry.sizeBytes, status: "ok", verifiedAt: new Date() })
        .where(eq(integrityManifest.id, existing.id));
    } else {
      await db.insert(integrityManifest).values({
        path: entry.path,
        sha256: entry.sha256,
        sizeBytes: entry.sizeBytes,
        status: "ok",
      });
    }
  }
  await writeAudit(actor, "security.integrity.sealed", `${report.entries.length} files`, "", "warning");
  return { sealed: report.entries.length };
}

export async function recordTamper(actor: string, tampered: ManifestEntry[]): Promise<void> {
  for (const entry of tampered) {
    const [existing] = await db
      .select()
      .from(integrityManifest)
      .where(eq(integrityManifest.path, entry.path))
      .limit(1);
    if (existing) {
      await db
        .update(integrityManifest)
        .set({ status: "modified", verifiedAt: new Date() })
        .where(eq(integrityManifest.id, existing.id));
    }
  }
  await writeAudit(
    actor,
    "security.tamper.detected",
    tampered.map((entry) => entry.path).join(", "),
    "Safe lockdown recommended: protected source files were modified after sealing.",
    "critical",
  );
}

/* ------------------------------------------------------------------ */
/* Activation keys                                                     */
/* ------------------------------------------------------------------ */

export interface ActivationPayload {
  key: string;
  fingerprint: string;
  scopes: string[];
  expiresAt: number | null;
}

export function fingerprintHardware(details: {
  hostname?: string;
  platform?: string;
  cpus?: number;
  totalMemoryMb?: number;
  macAddress?: string;
}): string {
  const canonical = [
    details.hostname ?? "",
    details.platform ?? "",
    String(details.cpus ?? 0),
    // Memory is rounded so a small upgrade does not invalidate a licence.
    String(Math.round((details.totalMemoryMb ?? 0) / 512) * 512),
    details.macAddress ?? "",
  ].join("|");
  return sha256(canonical).slice(0, 32);
}

export function issueActivationKey(options: {
  fingerprint: string;
  scopes?: string[];
  ttlDays?: number | null;
  label?: string;
  issuedTo?: string;
  actor: string;
}): { key: string; keyHash: string; scopes: string[]; expiresAt: Date | null } {
  const scopes = options.scopes ?? ["core"];
  const expiresAt = options.ttlDays
    ? new Date(Date.now() + options.ttlDays * 86_400_000)
    : null;
  const random = randomBytes(12).toString("hex").toUpperCase();
  const body = `WS-${options.fingerprint.slice(0, 8).toUpperCase()}-${random}`;
  const signature = createHmac("sha256", activationSecret())
    .update(`${body}|${options.fingerprint}|${scopes.join(",")}|${expiresAt?.getTime() ?? 0}`)
    .digest("hex")
    .slice(0, 12)
    .toUpperCase();
  const key = `${body}-${signature}`;

  void db;
  void options.label;
  void options.issuedTo;
  void options.actor;

  return { key, keyHash: sha256(key), scopes, expiresAt };
}

export async function storeActivationKey(options: {
  key: string;
  fingerprint: string;
  scopes: string[];
  expiresAt: Date | null;
  label?: string;
  issuedTo?: string;
  actor: string;
}): Promise<number> {
  const [row] = await db
    .insert(activationKeys)
    .values({
      keyHash: sha256(options.key),
      label: options.label ?? "",
      issuedTo: options.issuedTo ?? "",
      hardwareFingerprint: options.fingerprint,
      scopes: options.scopes,
      expiresAt: options.expiresAt,
      createdBy: options.actor,
    })
    .returning();
  await writeAudit(options.actor, "security.activation.issued", options.label ?? options.key.slice(0, 12), "", "warning");
  return row!.id;
}

/**
 * Validates a presented key against the stored hash, the hardware fingerprint
 * and the expiry. Constant-time comparison; a mismatch is audited.
 */
export async function verifyActivationKey(
  key: string,
  fingerprint: string,
): Promise<{ ok: boolean; reason: string; scopes: string[] }> {
  const digest = sha256(key);
  const [row] = await db
    .select()
    .from(activationKeys)
    .where(and(eq(activationKeys.keyHash, digest), isNull(activationKeys.revokedAt)))
    .limit(1);

  if (!row) {
    await writeAudit("activation", "security.activation.rejected", key.slice(0, 12), "Unknown or revoked key", "critical");
    return { ok: false, reason: "Unknown or revoked activation key.", scopes: [] };
  }

  const stored = Buffer.from(row.hardwareFingerprint);
  const presented = Buffer.from(fingerprint);
  if (stored.length !== presented.length || !timingSafeEqual(stored, presented)) {
    await writeAudit("activation", "security.activation.fingerprint_mismatch", row.label,
      "Key presented on different hardware (possible clone)", "critical");
    return { ok: false, reason: "This key is bound to different hardware.", scopes: [] };
  }

  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
    return { ok: false, reason: "Activation key expired.", scopes: [] };
  }

  if (!row.activatedAt) {
    await db.update(activationKeys).set({ activatedAt: new Date() }).where(eq(activationKeys.id, row.id));
  }

  return { ok: true, reason: "activated", scopes: (row.scopes as string[]) ?? [] };
}

/* ------------------------------------------------------------------ */
/* Feature gates (future-feature permission prompt)                    */
/* ------------------------------------------------------------------ */

export const KNOWN_GATES: { key: string; label: string; section: string; requiresActivation: boolean }[] = [
  { key: "neural_super_resolution", label: "Neural super-resolution (Real-ESRGAN)", section: "15", requiresActivation: false },
  { key: "deepfilternet_audio", label: "DeepFilterNet / RNNoise audio isolation", section: "15", requiresActivation: false },
  { key: "birdnet_species", label: "BirdNET species identification", section: "7/8", requiresActivation: false },
  { key: "whisper_transcription", label: "Whisper live transcription", section: "7/11", requiresActivation: false },
  { key: "speciesnet_taxa", label: "SpeciesNet 2000+ taxa classifier", section: "8", requiresActivation: true },
  { key: "marine_ai", label: "Deep-ocean / marine AI", section: "8", requiresActivation: true },
  { key: "face_attributes", label: "Face attribute model (age, gender, eye colour)", section: "5", requiresActivation: true },
  { key: "biometric_identity", label: "Biometric identity matching (ArcFace embeddings)", section: "5", requiresActivation: true },
  { key: "forensic_pose", label: "Forensic pose/action model (MediaPipe)", section: "6", requiresActivation: false },
  { key: "multilingual_translation", label: "MarianMT / NLLB live translation", section: "11", requiresActivation: false },
  { key: "vector_rule_engine", label: "pgvector rule index (>1M rules)", section: "4", requiresActivation: true },
];

export async function listGates(): Promise<{ key: string; label: string; section: string; enabled: boolean; requiresActivation: boolean; approvedBy: string; notes: string }[]> {
  const rows = await db.select().from(featureGates);
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return KNOWN_GATES.map((gate) => {
    const row = byKey.get(gate.key);
    return {
      key: gate.key,
      label: gate.label,
      section: gate.section,
      requiresActivation: gate.requiresActivation,
      enabled: Boolean(row?.enabled),
      approvedBy: row?.approvedBy ?? "",
      notes: row?.notes ?? "",
    };
  });
}

/**
 * Approving a gate is the "Allow & Install" prompt from Section 14: nothing
 * activates until an administrator explicitly approves it, and the approval is
 * attributed and audited.
 */
export async function setGate(
  key: string,
  enabled: boolean,
  actor: string,
  notes = "",
): Promise<{ ok: boolean; error?: string }> {
  const known = KNOWN_GATES.find((gate) => gate.key === key);
  if (!known) return { ok: false, error: `Unknown feature gate: ${key}` };

  if (enabled && known.requiresActivation) {
    const [active] = await db
      .select()
      .from(activationKeys)
      .where(and(isNull(activationKeys.revokedAt)))
      .limit(1);
    if (!active?.activatedAt) {
      return {
        ok: false,
        error: `"${known.label}" requires a hardware-bound activation key. Issue one first.`,
      };
    }
  }

  const [existing] = await db.select().from(featureGates).where(eq(featureGates.key, key)).limit(1);
  if (existing) {
    await db
      .update(featureGates)
      .set({ enabled, approvedBy: actor, approvedAt: new Date(), notes })
      .where(eq(featureGates.id, existing.id));
  } else {
    await db.insert(featureGates).values({
      key,
      label: known.label,
      section: known.section,
      enabled,
      requiresActivation: known.requiresActivation,
      approvedBy: actor,
      approvedAt: new Date(),
      notes,
    });
  }

  await writeAudit(actor, enabled ? "feature.gate.approved" : "feature.gate.denied", known.label, notes, "warning");
  return { ok: true };
}
