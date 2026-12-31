/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { users } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  generateBackupCodes,
  generateSecret,
  hashBackupCodes,
  otpauthUri,
  secondsUntilNextCode,
  totpCodeAt,
  verifyTotp,
} from "@/lib/totp";

export const dynamic = "force-dynamic";

const verifySchema = z.object({ code: z.string().min(6).max(8) });

/**
 * POST — begin enrolment: returns a fresh secret, the otpauth:// URI and the
 * current code so the operator can confirm their authenticator app agrees.
 * The secret is stored but NOT enabled until step 2 verifies a real code.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const [row] = await db.select().from(users).where(eq(users.email, user.email)).limit(1);
  if (!row) return Response.json({ error: "Account not found" }, { status: 404 });

  const secret = generateSecret();
  await db.update(users).set({ totpSecret: secret }).where(eq(users.id, row.id));

  await writeAudit(user.name, "security.2fa.enrol_started", user.email, "TOTP secret issued");

  return Response.json({
    secret,
    otpauthUri: otpauthUri(secret, row.email),
    manualKey: secret.replace(/(.{4})/g, "$1 ").trim(),
    currentCode: totpCodeAt(secret),
    secondsUntilNext: secondsUntilNextCode(),
    issuer: "World Sentinel AI",
    note: "Add this key in Google Authenticator or Authy, then confirm with the 6-digit code.",
  });
}

/**
 * PUT — confirm enrolment with a real code, then enable 2FA and issue recovery
 * codes. The plaintext codes are returned exactly once; only hashes are stored.
 */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const parsed = verifySchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return Response.json({ error: "Enter the 6-digit code." }, { status: 400 });

  const [row] = await db.select().from(users).where(eq(users.email, user.email)).limit(1);
  if (!row) return Response.json({ error: "Account not found" }, { status: 404 });

  if (!row.totpSecret) {
    return Response.json({ error: "Start enrolment first (POST)." }, { status: 400 });
  }
  if (!verifyTotp(row.totpSecret, parsed.data.code)) {
    return Response.json(
      { error: "That code did not match. Check your device clock and try the next code." },
      { status: 400 },
    );
  }

  const codes = generateBackupCodes(10);
  await db
    .update(users)
    .set({ totpEnabled: true, backupCodes: hashBackupCodes(codes) })
    .where(eq(users.id, row.id));

  await writeAudit(user.name, "security.2fa.enabled", user.email, "TOTP verified; 10 recovery codes issued");

  return Response.json({
    enabled: true,
    recoveryCodes: codes,
    warning:
      "Store these recovery codes now. They are shown once and cannot be retrieved later — only regenerated.",
  });
}

/** GET — current 2FA state for the signed-in account. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const [row] = await db.select().from(users).where(eq(users.email, user.email)).limit(1);
  if (!row) return Response.json({ error: "Account not found" }, { status: 404 });

  return Response.json({
    enabled: row.totpEnabled,
    enrolled: Boolean(row.totpSecret),
    remainingRecoveryCodes: Array.isArray(row.backupCodes) ? (row.backupCodes as string[]).length : 0,
    secondsUntilNext: secondsUntilNextCode(),
    layer: can(user.role, "admin.security") ? "Administration" : "restricted",
  });
}

/** DELETE — disable 2FA, or regenerate recovery codes. Admin only for others. */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const action = new URL(request.url).searchParams.get("action") ?? "disable";
  const targetEmail = new URL(request.url).searchParams.get("email") ?? user.email;

  if (targetEmail !== user.email && !can(user.role, "admin.security")) {
    return Response.json({ error: "Only the Administration layer can change another account." }, { status: 403 });
  }

  const [row] = await db.select().from(users).where(eq(users.email, targetEmail)).limit(1);
  if (!row) return Response.json({ error: "Account not found" }, { status: 404 });

  if (action === "regenerate") {
    const codes = generateBackupCodes(10);
    await db.update(users).set({ backupCodes: hashBackupCodes(codes) }).where(eq(users.id, row.id));
    await writeAudit(user.name, "security.2fa.codes_regenerated", row.email, "10 new recovery codes");
    return Response.json({ recoveryCodes: codes });
  }

  await db
    .update(users)
    .set({ totpEnabled: false, totpSecret: "", backupCodes: [] })
    .where(eq(users.id, row.id));
  await writeAudit(user.name, "security.2fa.disabled", row.email, "Two-factor authentication removed");
  return Response.json({ enabled: false });
}
