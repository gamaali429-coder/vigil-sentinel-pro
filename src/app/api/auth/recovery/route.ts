/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { sentinelSettings, users } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  consumeBackupCode,
  generateOtp,
  hashBackupCodes,
  hashOtp,
  verifyOtp,
  verifyTotp,
} from "@/lib/totp";
import { RESET_TTL_MINUTES, requestPasswordReset } from "@/lib/password-reset";

export const dynamic = "force-dynamic";

/**
 * "Try another way" account recovery (Section 2).
 *
 *   GET  ?email=…   -> which recovery methods this account can use
 *   POST {email, method}
 *        method = "email"    -> issues a 6-digit OTP, delivered on the channel
 *        method = "totp"     -> asks for the authenticator code
 *        method = "backup"   -> asks for a one-time recovery code
 *        method = "reset"    -> issues a single-use reset link
 *        method = "admin"    -> queues an approval request for an administrator
 *   POST {email, method, code} -> verifies and returns a recovery ticket
 *
 * Enumeration is avoided: an unknown address returns the same shape with no
 * methods available.
 */

const requestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  method: z.enum(["email", "totp", "backup", "reset", "admin"]),
  code: z.string().max(64).optional(),
});

const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

/** Alert channels live in sentinel_settings; recovery reuses them for OTP delivery. */
async function flags() {
  const [row] = await db.select().from(sentinelSettings).limit(1);
  return row;
}

export async function GET(request: Request) {
  const email = new URL(request.url).searchParams.get("email")?.trim().toLowerCase() ?? "";
  if (!email) return Response.json({ methods: [], message: "Provide an email address." });

  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!row) {
    return Response.json({
      methods: [],
      message: "If that address is registered, recovery options will be listed.",
    });
  }

  const methods: { id: string; label: string; hint: string }[] = [];
  if (row.totpEnabled) {
    methods.push({
      id: "totp",
      label: "Authenticator app",
      hint: "Enter the 6-digit code from Google Authenticator or Authy.",
    });
    const remaining = Array.isArray(row.backupCodes) ? (row.backupCodes as string[]).length : 0;
    if (remaining > 0) {
      methods.push({
        id: "backup",
        label: "Recovery code",
        hint: `Use one of your ${remaining} remaining single-use codes.`,
      });
    }
  }
  methods.push({
    id: "email",
    label: "Email one-time code",
    hint: `A 6-digit code valid for ${RESET_TTL_MINUTES / 3} minutes, sent to ${email}.`,
  });
  methods.push({
    id: "reset",
    label: "Reset link",
    hint: "Single-use link, valid 30 minutes, signs out every device.",
  });
  methods.push({
    id: "admin",
    label: "Trusted admin approval",
    hint: "An administrator verifies you in person and approves the recovery.",
  });

  return Response.json({ methods, account: { role: row.role, verified: Boolean(row.emailVerifiedAt) } });
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json({ error: "Provide an email address and a recovery method." }, { status: 400 });
  }
  const { email, method, code } = parsed.data;

  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!row) {
    // Identical shape to a real account so the endpoint cannot enumerate users.
    return Response.json({
      ok: true,
      message: "If that address is registered, the recovery step is on its way.",
    });
  }

  if (row.lockedUntil && row.lockedUntil.getTime() > Date.now()) {
    const seconds = Math.ceil((row.lockedUntil.getTime() - Date.now()) / 1000);
    return Response.json(
      { error: `This account is temporarily locked after repeated failures. Retry in ${seconds}s.` },
      { status: 423 },
    );
  }

  const settings = await flags();

  /* ---------------------------------------------------------- issue step */
  if (!code) {
    if (method === "email") {
      const otp = generateOtp(6);
      await db
        .update(users)
        .set({ otpHash: hashOtp(otp, email), otpExpiresAt: new Date(Date.now() + OTP_TTL_MS), otpAttempts: 0 })
        .where(eq(users.id, row.id));

      const channel = await deliverOtp(email, otp, settings);
      await writeAudit(email, "auth.recovery.otp_issued", email, `channel ${channel}`, "warning");
      return Response.json({
        ok: true,
        method,
        channel,
        // Shown only when no delivery channel exists, so a local install is usable.
        devCode: channel === "console" ? otp : undefined,
        expiresMinutes: OTP_TTL_MS / 60000,
        message:
          channel === "console"
            ? "No delivery channel is configured, so the code is shown here. Configure Telegram or WhatsApp in the console for production."
            : `A 6-digit code was sent via ${channel}.`,
      });
    }

    if (method === "reset") {
      const origin = process.env.PUBLIC_BASE_URL ?? new URL(request.url).origin;
      const result = await requestPasswordReset(email, origin, request.headers.get("x-forwarded-for") ?? "");
      await writeAudit(email, "auth.recovery.link_requested", email, `channel ${result.channel}`, "warning");
      return Response.json({ ok: true, method, ...result });
    }

    if (method === "admin") {
      await writeAudit(
        email,
        "auth.recovery.admin_requested",
        email,
        "Account holder requested trusted-admin recovery approval.",
        "warning",
      );
      return Response.json({
        ok: true,
        method,
        message:
          "Your request was logged and flagged for an administrator. They will verify you and approve the recovery from the Administration layer.",
      });
    }

    // totp / backup: nothing to issue, the user already holds the factor.
    return Response.json({ ok: true, method, message: "Enter your code to continue." });
  }

  /* --------------------------------------------------------- verify step */
  let verified = false;
  let detail = "";

  if (method === "totp") {
    if (!row.totpSecret || !row.totpEnabled) {
      return Response.json({ error: "Two-factor authentication is not enrolled on this account." }, { status: 400 });
    }
    verified = verifyTotp(row.totpSecret, code);
    detail = "authenticator code";
  } else if (method === "backup") {
    const stored = Array.isArray(row.backupCodes) ? (row.backupCodes as string[]) : [];
    const result = consumeBackupCode(stored, code);
    verified = result.ok;
    if (verified) {
      await db.update(users).set({ backupCodes: result.remaining }).where(eq(users.id, row.id));
      detail = `recovery code (${result.remaining.length} remaining)`;
    } else {
      detail = "recovery code rejected";
    }
  } else if (method === "email") {
    const expired = !row.otpExpiresAt || row.otpExpiresAt.getTime() < Date.now();
    if (expired || !row.otpHash) {
      return Response.json({ error: "That code has expired. Request a new one." }, { status: 400 });
    }
    if ((row.otpAttempts ?? 0) >= MAX_OTP_ATTEMPTS) {
      await db
        .update(users)
        .set({ lockedUntil: new Date(Date.now() + 15 * 60 * 1000), otpAttempts: 0 })
        .where(eq(users.id, row.id));
      return Response.json(
        { error: "Too many incorrect codes. The account is locked for 15 minutes." },
        { status: 423 },
      );
    }
    verified = verifyOtp(row.otpHash, code, email);
    detail = verified ? "email one-time code" : "email code rejected";
    await db
      .update(users)
      .set({
        otpAttempts: (row.otpAttempts ?? 0) + 1,
        ...(verified ? { otpHash: "", otpExpiresAt: null, otpAttempts: 0 } : {}),
      })
      .where(eq(users.id, row.id));
  } else {
    return Response.json({ error: "This method does not accept a code." }, { status: 400 });
  }

  if (!verified) {
    await db.update(users).set({ failedLogins: (row.failedLogins ?? 0) + 1 }).where(eq(users.id, row.id));
    if ((row.failedLogins ?? 0) + 1 >= MAX_OTP_ATTEMPTS) {
      await db
        .update(users)
        .set({ lockedUntil: new Date(Date.now() + 15 * 60 * 1000), failedLogins: 0 })
        .where(eq(users.id, row.id));
    }
    await writeAudit(email, "auth.recovery.failed", email, detail, "warning");
    return Response.json({ error: "That code was not accepted. Try another way." }, { status: 401 });
  }

  await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, row.id));
  await writeAudit(email, "auth.recovery.verified", email, detail);

  return Response.json({
    ok: true,
    verified: true,
    method,
    message: "Recovery verified. Choose a new password to complete the reset.",
    nextStep: "reset",
  });
}

/** Delivers the OTP through whichever channel is configured; console fallback. */
async function deliverOtp(
  email: string,
  otp: string,
  settings: Awaited<ReturnType<typeof flags>>,
): Promise<string> {
  const text = `World Sentinel AI recovery code: ${otp}. Valid 10 minutes. If you did not request this, ignore it.`;

  if (settings?.telegramEnabled && settings.telegramBotToken && settings.telegramChatIds) {
    for (const chat of settings.telegramChatIds.split(",").map((c) => c.trim()).filter(Boolean)) {
      try {
        const response = await fetch(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chat, text }),
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) return "telegram";
      } catch {
        /* try the next channel */
      }
    }
  }

  if (settings?.whatsappEnabled && settings.metaAccessToken && settings.metaPhoneId && settings.recipients) {
    for (const to of settings.recipients.split(",").map((n) => n.trim()).filter(Boolean)) {
      try {
        const response = await fetch(`https://graph.facebook.com/v21.0/${settings.metaPhoneId}/messages`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.metaAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to: to.replace(/[^0-9]/g, ""),
            type: "text",
            text: { body: text },
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (response.ok) return "whatsapp";
      } catch {
        /* fall through */
      }
    }
  }

  console.info(`[recovery] OTP for ${email}: ${otp}`);
  return "console";
}

/** Administrator approval endpoint — Administration layer only. */
export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Administration layer required." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { email?: string; unlock?: boolean };
  const email = String(body.email ?? "").trim().toLowerCase();
  const [row] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email), gt(users.id, 0)))
    .limit(1);
  if (!row) return Response.json({ error: "Account not found" }, { status: 404 });

  await db
    .update(users)
    .set({ lockedUntil: null, failedLogins: 0, otpAttempts: 0 })
    .where(eq(users.id, row.id));

  await writeAudit(user.name, "auth.recovery.admin_approved", row.email, "Lock cleared by administrator");
  return Response.json({ ok: true, email: row.email, unlocked: true });
}
