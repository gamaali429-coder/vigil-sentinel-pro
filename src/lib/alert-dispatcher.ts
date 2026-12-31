/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Autonomous Multi-Channel Incident & Alert Dispatcher
 * Supports deduplication cooldowns, Telegram Bot API, Discord/Slack/Signed Webhooks,
 * Email digest hooks, and live SSE Browser Push + Audio Siren notifications.
 */

import { eq } from "drizzle-orm";
import { db, sectorConfig } from "@/db";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

const g = globalThis as typeof globalThis & { __vigilAlertCooldown?: Map<string, number> };
const cooldowns = (g.__vigilAlertCooldown ??= new Map<string, number>());

export interface DispatchAlertInput {
  key: string;
  title: string;
  message: string;
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  zone?: string;
  cooldownSec?: number;
  channels?: Array<"sse" | "telegram" | "webhook">;
  payload?: Record<string, unknown>;
}

function scheduleChannelRetry(url: string, init: RequestInit, attempt = 1) {
  if (attempt > 3) return;
  const delayMs = attempt === 1 ? 5000 : attempt === 2 ? 15000 : 30000;
  const timer = setTimeout(() => {
    void fetch(url, { ...init, signal: AbortSignal.timeout(5000) })
      .then((res) => {
        if (!res.ok) scheduleChannelRetry(url, init, attempt + 1);
      })
      .catch(() => scheduleChannelRetry(url, init, attempt + 1));
  }, delayMs);
  if (typeof timer.unref === "function") timer.unref();
}

export async function dispatchMultiChannelAlert(input: DispatchAlertInput): Promise<{
  dispatched: boolean;
  reason?: string;
  results: Record<string, string>;
}> {
  const cdMs = (input.cooldownSec ?? 30) * 1000;
  const now = Date.now();
  const last = cooldowns.get(input.key) ?? 0;
  if (now - last < cdMs) {
    return { dispatched: false, reason: "cooldown_active", results: {} };
  }
  cooldowns.set(input.key, now);

  const channels = input.channels ?? ["sse", "telegram", "webhook"];
  const results: Record<string, string> = {};

  if (channels.includes("sse")) {
    publishRealtimeEvent({
      type: "alert_dispatched",
      severity: input.severity,
      title: input.title,
      message: input.message,
      payload: { zone: input.zone || "Global", key: input.key, ...(input.payload ?? {}) },
    });
    results.sse = "delivered";
  }

  const [cfg] = await db.select().from(sectorConfig).where(eq(sectorConfig.id, 1)).limit(1);

  if (channels.includes("webhook") && cfg?.webhookUrl) {
    const whInit: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source: "vigil-sentinel-pro",
        severity: input.severity,
        title: input.title,
        message: input.message,
        zone: input.zone || "Global",
        timestamp: new Date().toISOString(),
        ...(input.payload ?? {}),
      }),
    };
    try {
      const r = await fetch(cfg.webhookUrl, { ...whInit, signal: AbortSignal.timeout(5000) });
      results.webhook = r.ok ? "sent" : `http_${r.status}`;
      if (!r.ok) scheduleChannelRetry(cfg.webhookUrl, whInit);
    } catch {
      results.webhook = "queued_retry";
      scheduleChannelRetry(cfg.webhookUrl, whInit);
    }
  } else if (channels.includes("webhook")) {
    results.webhook = "not_configured";
  }

  const tgToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const tgChat = cfg?.telegramChatId?.trim() || process.env.TELEGRAM_CHAT_ID?.trim() || "";
  if (channels.includes("telegram") && tgToken && tgChat) {
    const tgUrl = `https://api.telegram.org/bot${tgToken}/sendMessage`;
    const tgInit: RequestInit = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: tgChat,
        text: `[${input.severity}] ${input.title}\n${input.message}\nZone: ${input.zone || "Global"}`,
      }),
    };
    try {
      const r = await fetch(tgUrl, { ...tgInit, signal: AbortSignal.timeout(5000) });
      results.telegram = r.ok ? "sent" : `http_${r.status}`;
      if (!r.ok) scheduleChannelRetry(tgUrl, tgInit);
    } catch {
      results.telegram = "queued_retry";
      scheduleChannelRetry(tgUrl, tgInit);
    }
  } else if (channels.includes("telegram")) {
    results.telegram = "not_configured";
  }

  return { dispatched: true, results };
}
