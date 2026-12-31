/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { sentinelCameras, sentinelIncidents, sentinelSettings } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { sentinelStats } from "@/lib/sentinel/search";

export const dynamic = "force-dynamic";

const incidentSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().max(64).default("Workstation"),
  violationType: z.string().min(2).max(64),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  trackId: z.number().int().default(-1),
  plateNumber: z.string().max(16).default(""),
  speedKmh: z.number().min(0).max(400).default(0),
  compliancePct: z.number().min(0).max(100).default(0),
  mode: z.string().max(32).default("ALL_ENFORCEMENT"),
  sceneTags: z.string().max(400).default(""),
  vlmVerdict: z.string().max(600).default(""),
  evidence: z.string().max(2_000_000).nullable().optional(),
  evidenceSha256: z.string().max(64).default(""),
});

const severityRank: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const url = new URL(request.url);
  const limit = Math.min(200, Number(url.searchParams.get("limit") ?? 40));
  const severity = url.searchParams.get("severity");
  const cameraId = Number(url.searchParams.get("cameraId"));
  const sinceHours = Number(url.searchParams.get("sinceHours") ?? 0);

  const filters = [];
  if (severity && severityRank[severity]) {
    filters.push(sql`${sentinelIncidents.severity} = ${severity}`);
  }
  if (Number.isFinite(cameraId) && cameraId > 0) {
    filters.push(sql`${sentinelIncidents.cameraId} = ${cameraId}`);
  }
  if (sinceHours > 0) {
    filters.push(gte(sentinelIncidents.createdAt, new Date(Date.now() - sinceHours * 3_600_000)));
  }

  const incidents = await db
    .select()
    .from(sentinelIncidents)
    .where(filters.length ? sql`${sql.join(filters, sql` and `)}` : undefined)
    .orderBy(desc(sentinelIncidents.createdAt))
    .limit(limit);

  const stats = await sentinelStats();

  return Response.json({
    incidents: incidents.map((row) => ({
      ...row,
      shaShort: row.evidenceSha256.slice(0, 16),
    })),
    stats,
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const parsed = incidentSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid incident payload.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const payload = parsed.data;
  const [incident] = await db
    .insert(sentinelIncidents)
    .values({
      cameraId: payload.cameraId ?? null,
      cameraName: payload.cameraName || "Workstation",
      violationType: payload.violationType.toUpperCase().replace(/\s+/g, "_"),
      severity: payload.severity,
      trackId: payload.trackId,
      plateNumber: payload.plateNumber.toUpperCase(),
      speedKmh: payload.speedKmh,
      compliancePct: payload.compliancePct,
      mode: payload.mode,
      sceneTags: payload.sceneTags,
      vlmVerdict: payload.vlmVerdict,
      evidence: payload.evidence ?? null,
      evidenceSha256: payload.evidenceSha256,
    })
    .returning();

  if (payload.cameraId) {
    await db
      .update(sentinelCameras)
      .set({ lastSeenAt: new Date(), status: "online" })
      .where(sql`${sentinelCameras.id} = ${payload.cameraId}`);
  }

  // Never let notification failures affect detection persistence.
  void notifyChannels(incident).catch(() => undefined);

  return Response.json({ incident }, { status: 201 });
}

/**
 * Fan out a CRITICAL/HIGH incident to the configured Telegram / WhatsApp
 * channels. Runs after the row is committed and ignores all failures.
 */
async function notifyChannels(incident: typeof sentinelIncidents.$inferSelect) {
  const rows = await db.select().from(sentinelSettings).limit(1);
  const settings = rows[0];
  if (!settings) return;
  if (severityRank[incident.severity] < severityRank[settings.minSeverity]) return;
  if (!settings.telegramEnabled && !settings.whatsappEnabled) return;

  const caption = [
    `[${incident.severity}] ${incident.violationType.replace(/_/g, " ")}`,
    `Camera: ${incident.cameraName}`,
    incident.plateNumber ? `Plate: ${incident.plateNumber}` : "",
    incident.speedKmh ? `Speed: ${incident.speedKmh.toFixed(0)} km/h` : "",
    `SHA-256: ${incident.evidenceSha256.slice(0, 16)}`,
  ]
    .filter(Boolean)
    .join("\n");

  if (settings.telegramEnabled && settings.telegramBotToken && settings.telegramChatIds) {
    const chats = settings.telegramChatIds.split(",").map((id) => id.trim()).filter(Boolean);
    await Promise.all(
      chats.map((chat) =>
        fetch(`https://api.telegram.org/bot${settings.telegramBotToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: chat, text: caption }),
          signal: AbortSignal.timeout(12_000),
        }).catch(() => undefined),
      ),
    );
  }

  if (settings.whatsappEnabled && settings.provider === "meta_cloud") {
    if (settings.metaAccessToken && settings.metaPhoneId && settings.recipients) {
      const numbers = settings.recipients.split(",").map((n) => n.trim()).filter(Boolean);
      await Promise.all(
        numbers.map((to) =>
          fetch(`https://graph.facebook.com/v21.0/${settings.metaPhoneId}/messages`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${settings.metaAccessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              messaging_product: "whatsapp",
              to: to.replace(/[^0-9]/g, ""),
              type: "text",
              text: { body: caption },
            }),
            signal: AbortSignal.timeout(12_000),
          }).catch(() => undefined),
        ),
      );
    }
  }
}

/**
 * DELETE — permanent removal of an incident and its evidence reference.
 * Records are never auto-purged; an administrator deletes them explicitly.
 */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json(
      { error: "Only the Administration layer can permanently delete incidents." },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const id = Number(url.searchParams.get("id"));
  const all = url.searchParams.get("all") === "1";

  if (all) {
    const removed = await db.delete(sentinelIncidents).returning();
    await writeAudit(user.name, "incidents.clear", `${removed.length} incidents`,
      "Entire incident ledger permanently deleted", "critical");
    return Response.json({ ok: true, deleted: removed.length });
  }

  if (!Number.isFinite(id)) return Response.json({ error: "id is required" }, { status: 400 });
  const [removed] = await db.delete(sentinelIncidents).where(eq(sentinelIncidents.id, id)).returning();
  if (!removed) return Response.json({ error: "Incident not found" }, { status: 404 });

  await writeAudit(user.name, "incidents.delete", String(id),
    `${removed.violationType} · ${removed.severity}`, "warning");
  return Response.json({ ok: true, id });
}
