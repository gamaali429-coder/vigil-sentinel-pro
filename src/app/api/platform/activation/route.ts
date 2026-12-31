/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { activationKeys } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  fingerprintHardware,
  issueActivationKey,
  listGates,
  setGate,
  storeActivationKey,
  verifyActivationKey,
} from "@/lib/integrity";

export const dynamic = "force-dynamic";

/**
 * Hardware-bound activation + future-feature permission gates (Section 14).
 *
 *   GET  -> gates, issued keys (hashes only), this host's fingerprint
 *   POST -> issue a key (admin) or verify a presented key (installer)
 *   PUT  -> approve or deny a feature gate ("Allow & Install" vs "Deny")
 */

const issueSchema = z.object({
  action: z.literal("issue"),
  label: z.string().max(120).default(""),
  issuedTo: z.string().max(160).default(""),
  fingerprint: z.string().min(8).max(64),
  scopes: z.array(z.string().max(48)).max(24).default(["core"]),
  ttlDays: z.number().int().min(1).max(3650).nullable().optional(),
});

const verifySchema = z.object({
  action: z.literal("verify"),
  key: z.string().min(12).max(200),
  fingerprint: z.string().min(8).max(64).optional(),
});

const hardwareSchema = z.object({
  hostname: z.string().max(120).optional(),
  platform: z.string().max(40).optional(),
  cpus: z.number().int().min(0).max(4096).optional(),
  totalMemoryMb: z.number().min(0).max(10_000_000).optional(),
  macAddress: z.string().max(40).optional(),
});

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const url = new URL(request.url);
  const hardware = hardwareSchema.safeParse({
    hostname: url.searchParams.get("hostname") ?? undefined,
    platform: url.searchParams.get("platform") ?? undefined,
    cpus: url.searchParams.get("cpus") ? Number(url.searchParams.get("cpus")) : undefined,
    totalMemoryMb: url.searchParams.get("memoryMb") ? Number(url.searchParams.get("memoryMb")) : undefined,
    macAddress: url.searchParams.get("mac") ?? undefined,
  });

  // The gate catalogue itself is Administration-only: an unapproved module
  // should not even be advertised to lower layers.
  if (!can(user.role, "admin.activation") && !can(user.role, "admin.featureGates")) {
    return Response.json({ gates: [], keys: [], fingerprint: null, restricted: true });
  }
  const gates = await listGates();

  const keys = await db
    .select({
      id: activationKeys.id,
      label: activationKeys.label,
      issuedTo: activationKeys.issuedTo,
      hardwareFingerprint: activationKeys.hardwareFingerprint,
      scopes: activationKeys.scopes,
      activatedAt: activationKeys.activatedAt,
      expiresAt: activationKeys.expiresAt,
      revokedAt: activationKeys.revokedAt,
      createdBy: activationKeys.createdBy,
      createdAt: activationKeys.createdAt,
    })
    .from(activationKeys)
    .where(isNull(activationKeys.revokedAt))
    .orderBy(desc(activationKeys.id))
    .limit(100);

  return Response.json({
    gates,
    keys,
    fingerprint: hardware.success ? fingerprintHardware(hardware.data) : null,
  });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const user = await getCurrentUser();

  const issued = issueSchema.safeParse(body);
  if (issued.success) {
    if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
    if (!can(user.role, "admin.activation")) {
      return Response.json({ error: "Only the Owner/Installer (Administration layer) can issue keys." }, { status: 403 });
    }
    const payload = issued.data;
    const result = issueActivationKey({
      fingerprint: payload.fingerprint,
      scopes: payload.scopes,
      ttlDays: payload.ttlDays ?? null,
      label: payload.label,
      issuedTo: payload.issuedTo,
      actor: user.name,
    });
    const id = await storeActivationKey({
      key: result.key,
      fingerprint: payload.fingerprint,
      scopes: result.scopes,
      expiresAt: result.expiresAt,
      label: payload.label,
      issuedTo: payload.issuedTo,
      actor: user.name,
    });
    // The plaintext key is returned exactly once; only its hash is stored.
    return Response.json({
      id,
      key: result.key,
      keyHash: result.keyHash,
      scopes: result.scopes,
      fingerprint: payload.fingerprint,
      expiresAt: result.expiresAt?.toISOString() ?? null,
      warning: "Store this key now. Only its SHA-256 hash is retained.",
    }, { status: 201 });
  }

  const verified = verifySchema.safeParse(body);
  if (verified.success) {
    const payload = verified.data;
    const fingerprint =
      payload.fingerprint ??
      fingerprintHardware({ hostname: "unspecified", platform: "unspecified", cpus: 0, totalMemoryMb: 0 });
    const result = await verifyActivationKey(payload.key, fingerprint);
    if (result.ok) {
      await writeAudit(user?.name ?? "installer", "security.activation.verified",
        payload.key.slice(0, 12), `scopes ${result.scopes.join(",")}`);
    }
    return result.ok
      ? Response.json(result)
      : Response.json(result, { status: 403 });
  }

  return Response.json({ error: "Send action:'issue' or action:'verify'." }, { status: 400 });
}

/** PUT — the explicit "Allow & Install" / "Deny" decision for a feature gate. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.featureGates")) {
    return Response.json(
      { error: "Future features require explicit Administration approval." },
      { status: 403 },
    );
  }

  const body = (await request.json().catch(() => ({}))) as {
    key?: string;
    enabled?: boolean;
    notes?: string;
  };
  if (!body.key || typeof body.enabled !== "boolean") {
    return Response.json({ error: "Provide key and enabled." }, { status: 400 });
  }

  const result = await setGate(body.key, body.enabled, user.name, String(body.notes ?? ""));
  if (!result.ok) return Response.json({ error: result.error }, { status: 400 });

  return Response.json({ ok: true, gates: await listGates() });
}
