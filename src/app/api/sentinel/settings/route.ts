/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { sentinelSettings } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { open as openSecret, seal as sealSecret } from "@/lib/vault";

export const dynamic = "force-dynamic";

const DEFAULTS = {
  id: 1,
  minSeverity: "HIGH",
  cooldownSec: 30,
  telegramEnabled: false,
  telegramBotToken: "",
  telegramChatIds: "",
  whatsappEnabled: false,
  recipients: "",
  provider: "meta_cloud",
  metaAccessToken: "",
  metaPhoneId: "",
  twilioSid: "",
  twilioToken: "",
  twilioFrom: "whatsapp:+14155238886",
  publicBaseUrl: "",
  hardwareProfile: "HIGH",
};

const SECRET_FIELDS = ["telegramBotToken", "metaAccessToken", "twilioSid", "twilioToken"] as const;

const SEALED_PREFIX = "enc:v1:";

function encryptSecret(raw: string): string {
  if (!raw || raw.startsWith(SEALED_PREFIX)) return raw;
  const sealed = sealSecret(raw);
  return `${SEALED_PREFIX}${Buffer.from(JSON.stringify(sealed), "utf8").toString("base64")}`;
}

function decryptSecret(stored: string): string {
  if (!stored) return "";
  if (!stored.startsWith(SEALED_PREFIX)) return stored; // backwards-compatible plaintext read
  try {
    const parsed = JSON.parse(Buffer.from(stored.slice(SEALED_PREFIX.length), "base64").toString("utf8")) as {
      cipher: string;
      iv: string;
      tag: string;
    };
    return openSecret(parsed) ?? "";
  } catch {
    return "";
  }
}

function mask(value: string): string {
  const plain = decryptSecret(value);
  if (!plain) return "";
  if (plain.length <= 8) return "••••";
  return `${plain.slice(0, 4)}••••${plain.slice(-4)}`;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  let [row] = await db.select().from(sentinelSettings).limit(1);
  if (!row) {
    [row] = await db.insert(sentinelSettings).values(DEFAULTS).returning();
  }

  const masked: Record<string, unknown> = { ...row };
  for (const field of SECRET_FIELDS) {
    masked[`${field}Set`] = Boolean(row[field]);
    masked[field] = mask(row[field]);
  }
  return Response.json({ settings: masked });
}

export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Only admins can change alert settings." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  let [current] = await db.select().from(sentinelSettings).limit(1);
  if (!current) {
    [current] = await db.insert(sentinelSettings).values(DEFAULTS).returning();
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };

  for (const key of SECRET_FIELDS) {
    const value = body[key];
    if (typeof value !== "string" || value === "" || value.includes("••••")) continue;
    patch[key] = encryptSecret(value);
  }
  for (const key of ["telegramChatIds", "recipients", "metaPhoneId", "twilioFrom", "publicBaseUrl"] as const) {
    if (typeof body[key] === "string") patch[key] = body[key];
  }
  for (const key of ["telegramEnabled", "whatsappEnabled"] as const) {
    if (typeof body[key] === "boolean") patch[key] = body[key];
  }
  if (typeof body.provider === "string" && ["meta_cloud", "twilio"].includes(body.provider)) {
    patch.provider = body.provider;
  }
  if (typeof body.minSeverity === "string" && ["LOW", "MEDIUM", "HIGH", "CRITICAL"].includes(body.minSeverity)) {
    patch.minSeverity = body.minSeverity;
  }
  if (body.cooldownSec !== undefined) {
    patch.cooldownSec = Math.min(3600, Math.max(0, Number(body.cooldownSec)));
  }
  if (typeof body.hardwareProfile === "string") patch.hardwareProfile = body.hardwareProfile;

  const [row] = await db
    .update(sentinelSettings)
    .set(patch)
    .where(eq(sentinelSettings.id, current.id))
    .returning();

  await writeAudit(user.name, "sentinel.settings.update", Object.keys(patch).join(", "));

  const masked: Record<string, unknown> = { ...row };
  for (const field of SECRET_FIELDS) {
    masked[`${field}Set`] = Boolean(row[field]);
    masked[field] = mask(row[field]);
  }
  return Response.json({ settings: masked });
}

/** Sends a live test message so setup can be verified, not assumed. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Only admins can send test alerts." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { channel?: string };
  const channel = body.channel === "whatsapp" ? "whatsapp" : "telegram";

  const [settings] = await db.select().from(sentinelSettings).limit(1);
  if (!settings) return Response.json({ error: "Alert settings not initialised." }, { status: 400 });

  const text =
    "[CRITICAL] TEST_ALERT\nCamera: World Sentinel hub\n" +
    `Sent by ${user.name} at ${new Date().toISOString()}\nThis confirms your alert channel works.`;

  const results: { channel: string; recipient: string; status: string; detail: string }[] = [];

  if (channel === "telegram") {
    const botToken = decryptSecret(settings.telegramBotToken);
    if (!botToken || !settings.telegramChatIds) {
      return Response.json({ error: "Telegram token or chat id missing." }, { status: 400 });
    }
    for (const chat of settings.telegramChatIds.split(",").map((c) => c.trim()).filter(Boolean)) {
      try {
        const response = await fetch(
          `https://api.telegram.org/bot${botToken}/sendMessage`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ chat_id: chat, text }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        const payload = (await response.json().catch(() => ({}))) as { description?: string };
        results.push({
          channel,
          recipient: chat,
          status: response.ok ? "ok" : "error",
          detail: response.ok ? "delivered" : payload.description ?? `HTTP ${response.status}`,
        });
      } catch (error) {
        results.push({
          channel,
          recipient: chat,
          status: "network",
          detail: error instanceof Error ? error.message : "network error",
        });
      }
    }
  } else {
    const metaToken = decryptSecret(settings.metaAccessToken);
    if (!metaToken || !settings.metaPhoneId || !settings.recipients) {
      return Response.json(
        { error: "WhatsApp token, phone number id and recipients are required." },
        { status: 400 },
      );
    }
    for (const to of settings.recipients.split(",").map((n) => n.trim()).filter(Boolean)) {
      try {
        const response = await fetch(
          `https://graph.facebook.com/v21.0/${settings.metaPhoneId}/messages`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${metaToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: to.replace(/[^0-9]/g, ""),
              type: "text",
              text: { body: text },
            }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        results.push({
          channel: "whatsapp",
          recipient: to,
          status: response.ok ? "ok" : "error",
          detail: response.ok ? "delivered" : `HTTP ${response.status}`,
        });
      } catch (error) {
        results.push({
          channel: "whatsapp",
          recipient: to,
          status: "network",
          detail: error instanceof Error ? error.message : "network error",
        });
      }
    }
  }

  await writeAudit(user.name, "sentinel.notify.test", channel);
  return Response.json({ results });
}
