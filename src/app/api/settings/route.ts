/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq, lt } from "drizzle-orm";
import { z } from "zod";
import {
  anprLogs,
  auditLogs,
  complianceSnapshots,
  datasetUploadQueue,
  db,
  detectedInventory,
  incidents,
  mediaCaptures,
  semanticAlerts,
  studentAttendance,
  systemSettings,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  activeModel: z.string().trim().min(2).max(120).optional(),
  ppeModelStatus: z.string().trim().min(2).max(48).optional(),
  confidenceThreshold: z.number().min(0.08).max(0.95).optional(),
  inferenceSize: z.number().int().min(320).max(1280).optional(),
  poseEnabled: z.boolean().optional(),
  anprEnabled: z.boolean().optional(),
  autoScreenshotCritical: z.boolean().optional(),
  soundAlertsEnabled: z.boolean().optional(),
  browserNotificationsEnabled: z.boolean().optional(),
  retentionDays: z.number().int().min(1).max(365).optional(),
  defaultSpeedLimitKmh: z.number().min(10).max(160).optional(),
  defaultHeavyLimitKmh: z.number().min(10).max(120).optional(),
  defaultZoneLimitKmh: z.number().min(5).max(80).optional(),
  defaultMeterPerPixel: z.number().min(0.005).max(0.5).optional(),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const [settings] = await db.select().from(systemSettings).limit(1);
    return NextResponse.json({ settings: settings ?? null });
  } catch (err) {
    console.error("GET /api/settings failed:", err);
    return NextResponse.json({ error: "Failed to load system settings." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid settings payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const [existing] = await db.select().from(systemSettings).limit(1);
    if (!existing) return NextResponse.json({ error: "Settings record missing." }, { status: 404 });

    const [updated] = await db
      .update(systemSettings)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(systemSettings.id, existing.id))
      .returning();

    await writeAudit(
      gate.user.name,
      "settings.update",
      "system configuration",
      Object.keys(parsed.data).join(", ") || "no fields changed",
      "info"
    );

    return NextResponse.json({ settings: updated });
  } catch (err) {
    console.error("PATCH /api/settings failed:", err);
    return NextResponse.json({ error: "Failed to save system settings." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const body = await request.json().catch(() => ({}));
    const days = Math.max(1, Math.min(365, Number((body as { retentionDays?: number }).retentionDays ?? 30)));
    const cutoff = new Date(Date.now() - days * 86_400_000);

    const [inc, anpr, snaps, media, audit, inv, att, sem, queue] = await Promise.all([
      db.delete(incidents).where(lt(incidents.createdAt, cutoff)).returning({ id: incidents.id }),
      db.delete(anprLogs).where(lt(anprLogs.createdAt, cutoff)).returning({ id: anprLogs.id }),
      db.delete(complianceSnapshots).where(lt(complianceSnapshots.recordedAt, cutoff)).returning({ id: complianceSnapshots.id }),
      db.delete(mediaCaptures).where(lt(mediaCaptures.createdAt, cutoff)).returning({ id: mediaCaptures.id }),
      db.delete(auditLogs).where(lt(auditLogs.createdAt, cutoff)).returning({ id: auditLogs.id }),
      db.delete(detectedInventory).where(lt(detectedInventory.detectedAt, cutoff)).returning({ id: detectedInventory.id }),
      db.delete(studentAttendance).where(lt(studentAttendance.detectedAt, cutoff)).returning({ id: studentAttendance.id }),
      db.delete(semanticAlerts).where(lt(semanticAlerts.createdAt, cutoff)).returning({ id: semanticAlerts.id }),
      db.delete(datasetUploadQueue).where(lt(datasetUploadQueue.createdAt, cutoff)).returning({ id: datasetUploadQueue.id }),
    ]);

    await writeAudit(
      gate.user.name,
      "settings.retention.purge",
      `${days} day policy`,
      `Removed ${inc.length} incidents, ${anpr.length} ANPR, ${snaps.length} snapshots, ${media.length} captures, ${audit.length} audit, ${inv.length} inventory, ${att.length} attendance, ${sem.length} semantic alerts, ${queue.length} queue items.`,
      "warning"
    );

    return NextResponse.json({
      ok: true,
      cutoffIso: cutoff.toISOString(),
      purged: {
        incidents: inc.length,
        anprLogs: anpr.length,
        complianceSnapshots: snaps.length,
        mediaCaptures: media.length,
        auditLogs: audit.length,
        detectedInventory: inv.length,
        studentAttendance: att.length,
        semanticAlerts: sem.length,
        datasetUploadQueue: queue.length,
      },
    });
  } catch (err) {
    console.error("POST /api/settings retention failed:", err);
    return NextResponse.json({ error: "Retention cleanup failed." }, { status: 500 });
  }
}
