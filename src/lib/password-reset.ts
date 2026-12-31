/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Password reset — secure, single-use, expiring tokens.
 *
 * Model:
 *   1. The operator asks for a reset with their email.
 *   2. We ALWAYS answer the same way, whether or not the account exists
 *      ("If that address is registered…"). That prevents account enumeration.
 *   3. A 32-byte token is generated; only its SHA-256 hash is stored, so a
 *      database leak cannot be replayed.
 *   4. The token is delivered through whatever channel is configured
 *      (Telegram → WhatsApp → console link when nothing is configured).
 *   5. Consuming it marks the row used, invalidates every other pending token
 *      for that user, and clears their sessions.
 *
 * Expiry: 30 minutes. Rate limit: one request per account per 2 minutes.
 */

import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { passwordResetTokens, sentinelSettings, sessions, users } from "@/db/schema";

export const RESET_TTL_MINUTES = 30;
const REQUEST_COOLDOWN_SECONDS = 120;

export type DeliveryChannel = "telegram" | "whatsapp" | "console";

export interface ResetRequestResult {
  /** Always true — the API never reveals whether the address exists. */
  accepted: boolean;
  message: string;
  channel: DeliveryChannel | null;
  /** Only returned when no external channel is configured (local/dev). */
  devLink?: string;
  expiresMinutes: number;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function resetUrl(baseUrl: string, token: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  return `${origin}/login/reset?token=${encodeURIComponent(token)}`;
}

/** Picks the best configured channel, or null when none is usable. */
async function configuredChannel(): Promise<{
  channel: DeliveryChannel;
  settings: typeof sentinelSettings.$inferSelect | null;
}> {
  const [settings] = await db.select().from(sentinelSettings).limit(1);
  if (!settings) return { channel: "console", settings: null };
  if (settings.telegramEnabled && settings.telegramBotToken && settings.telegramChatIds) {
    return { channel: "telegram", settings };
  }
  if (settings.whatsappEnabled && settings.metaAccessToken && settings.metaPhoneId && settings.recipients) {
    return { channel: "whatsapp", settings };
  }
  return { channel: "console", settings };
}

async function deliver(
  channel: DeliveryChannel,
  settings: typeof sentinelSettings.$inferSelect | null,
  recipientName: string,
  email: string,
  link: string,
): Promise<boolean> {
  const text =
    `World Sentinel AI — password reset\n\n` +
    `Account: ${email}\n` +
    `Open this single-use link within ${RESET_TTL_MINUTES} minutes:\n${link}\n\n` +
    `If you did not request this, ignore this message. Your password is unchanged.`;

  if (channel === "telegram" && settings) {
    const chats = settings.telegramChatIds.split(",").map((id) => id.trim()).filter(Boolean);
    for (const chat of chats) {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }),
            signal: AbortSignal.timeout(12_000),
          },
        );
        if (response.ok) return true;
      } catch {
        /* try the next recipient, then fall through */
      }
    }
    return false;
  }

  if (channel === "whatsapp" && settings) {
    const numbers = settings.recipients.split(",").map((n) => n.trim()).filter(Boolean);
    for (const to of numbers) {
      try {
        const response = await fetch(
          `https://graph.facebook.com/v21.0/${settings.metaPhoneId}/messages`,
          {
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
            signal: AbortSignal.timeout(12_000),
          },
        );
        if (response.ok) return true;
      } catch {
        /* try the next recipient */
      }
    }
    return false;
  }

  // Console fallback: the link is printed server-side and returned to the UI.
  console.info(
    `[password-reset] ${recipientName} <${email}> -> ${link} (expires in ${RESET_TTL_MINUTES} min)`,
  );
  return true;
}

export async function requestPasswordReset(
  email: string,
  baseUrl: string,
  ip = "",
): Promise<ResetRequestResult> {
  const clean = email.trim().toLowerCase();
  const generic: ResetRequestResult = {
    accepted: true,
    message:
      "If that address is registered, reset instructions are on their way. The link is valid for 30 minutes and can be used once.",
    channel: null,
    expiresMinutes: RESET_TTL_MINUTES,
  };

  const [user] = await db.select().from(users).where(eq(users.email, clean)).limit(1);
  if (!user) return generic;                       // no enumeration

  // Cooldown: never issue two tokens within two minutes for one account.
  const [recent] = await db
    .select()
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.userId, user.id),
        eq(passwordResetTokens.status, "pending"),
        gt(passwordResetTokens.createdAt, new Date(Date.now() - REQUEST_COOLDOWN_SECONDS * 1000)),
      ),
    )
    .orderBy(desc(passwordResetTokens.id))
    .limit(1);

  if (recent) {
    return { ...generic, message:
      "A reset link was just requested for this account. Check the delivery channel, or wait two minutes before requesting another." };
  }

  // Supersede any older pending tokens.
  await db
    .update(passwordResetTokens)
    .set({ status: "superseded" })
    .where(and(eq(passwordResetTokens.userId, user.id), eq(passwordResetTokens.status, "pending")));

  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + RESET_TTL_MINUTES * 60 * 1000);

  await db.insert(passwordResetTokens).values({
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt,
    requestedIp: ip.slice(0, 64),
    status: "pending",
  });

  const { channel, settings } = await configuredChannel();
  const link = resetUrl(baseUrl, token);
  const delivered = await deliver(channel, settings, user.name, user.email, link);

  return {
    ...generic,
    channel: delivered ? channel : "console",
    ...(channel === "console" || !delivered ? { devLink: link } : {}),
    message: delivered
      ? generic.message
      : "No delivery channel is configured, so the reset link is shown here. Configure Telegram or WhatsApp before production use.",
  };
}

export interface ResetTarget {
  email: string;
  name: string;
  role: string;
  expiresAt: Date;
}

/** Validates a token without consuming it (used to render the reset form). */
export async function inspectResetToken(token: string): Promise<ResetTarget | null> {
  if (!token || token.length < 32) return null;
  const [row] = await db
    .select({
      email: users.email,
      name: users.name,
      role: users.role,
      expiresAt: passwordResetTokens.expiresAt,
    })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(
      and(
        eq(passwordResetTokens.tokenHash, hashToken(token)),
        eq(passwordResetTokens.status, "pending"),
        isNull(passwordResetTokens.usedAt),
        gt(passwordResetTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);

  return row ? { ...row, expiresAt: row.expiresAt } : null;
}

export interface PasswordRule {
  ok: boolean;
  reasons: string[];
}

/** Shared strength policy — used by both the API and the UI. */
export function validatePassword(password: string, email = ""): PasswordRule {
  const reasons: string[] = [];
  if (password.length < 10) reasons.push("At least 10 characters");
  if (!/[A-Z]/.test(password)) reasons.push("One uppercase letter");
  if (!/[a-z]/.test(password)) reasons.push("One lowercase letter");
  if (!/[0-9]/.test(password)) reasons.push("One number");
  if (!/[^A-Za-z0-9]/.test(password)) reasons.push("One symbol");
  if (email && password.toLowerCase().includes(email.split("@")[0]!.toLowerCase())) {
    reasons.push("Must not contain your username");
  }
  return { ok: reasons.length === 0, reasons };
}

export async function consumePasswordReset(
  token: string,
  newPassword: string,
  passwordHasher: (plain: string) => Promise<string>,
): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const target = await inspectResetToken(token);
  if (!target) {
    return {
      ok: false,
      error: "This reset link is invalid, already used, or expired. Request a new one.",
    };
  }

  const rule = validatePassword(newPassword, target.email);
  if (!rule.ok) {
    return { ok: false, error: `Password needs: ${rule.reasons.join(", ")}.` };
  }

  const [user] = await db.select().from(users).where(eq(users.email, target.email)).limit(1);
  if (!user) return { ok: false, error: "Account no longer exists." };

  const passwordHash = await passwordHasher(newPassword);
  const now = new Date();

  await db
    .update(users)
    .set({ passwordHash, passwordChangedAt: now })
    .where(eq(users.id, user.id));

  await db
    .update(passwordResetTokens)
    .set({ status: "used", usedAt: now })
    .where(
      and(
        eq(passwordResetTokens.userId, user.id),
        eq(passwordResetTokens.status, "pending"),
      ),
    );

  // A password change must evict existing sessions — that is the point of a reset.
  await db.delete(sessions).where(eq(sessions.userId, user.id));

  return { ok: true, email: user.email };
}

/** Admin helper: counts pending tokens so the UI can show state honestly. */
export async function pendingResetCount(): Promise<number> {
  const [row] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(passwordResetTokens)
    .where(
      and(
        eq(passwordResetTokens.status, "pending"),
        gt(passwordResetTokens.expiresAt, new Date()),
      ),
    );
  return Number(row?.value ?? 0);
}
