/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, recordingConfigs, videoRecordings } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const configSchema = z.object({
  cameraKey: z.string().trim().min(1).max(80).default("default"),
  mode: z.enum(["continuous", "motion", "event_only", "scheduled"]).default("event_only"),
  scheduleJson: z.record(z.string(), z.unknown()).optional().default({}),
  fifoMaxGb: z.number().min(0.5).max(5000).default(20),
  storageBackend: z.enum(["local", "s3"]).default("local"),
  s3ConfigJson: z.record(z.string(), z.string()).optional().default({}),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const [configs, recordings] = await Promise.all([
      db.select().from(recordingConfigs).orderBy(desc(recordingConfigs.updatedAt)),
      db.select().from(videoRecordings).orderBy(desc(videoRecordings.startedAt)).limit(200),
    ]);

    let bridgeStatus: Record<string, unknown> | null = null;
    try {
      const res = await fetch(`${bridgeUrl()}/recorder/status`, {
        headers: buildSignedBridgeHeaders("GET", "/recorder/status"),
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) bridgeStatus = (await res.json()) as Record<string, unknown>;
    } catch {
      bridgeStatus = { offline: true, message: "Python Vision Bridge offline (port 8001)." };
    }

    return NextResponse.json({ configs, recordings, bridgeStatus });
  } catch (err) {
    console.error("GET /api/recordings/config failed:", err);
    return NextResponse.json({ error: "Failed to load recording configuration." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = configSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid recording configuration.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [saved] = await db
      .insert(recordingConfigs)
      .values({ ...parsed.data, updatedBy: auth.user.name, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: recordingConfigs.cameraKey,
        set: {
          mode: parsed.data.mode,
          scheduleJson: parsed.data.scheduleJson,
          fifoMaxGb: parsed.data.fifoMaxGb,
          storageBackend: parsed.data.storageBackend,
          s3ConfigJson: parsed.data.s3ConfigJson,
          updatedBy: auth.user.name,
          updatedAt: new Date(),
        },
      })
      .returning();

    let bridgeSynced = false;
    let bridgeNote = "";
    try {
      const res = await fetch(`${bridgeUrl()}/recorder/config`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildSignedBridgeHeaders("POST", "/recorder/config"),
        },
        body: JSON.stringify({
          mode: saved!.mode,
          fifo_max_gb: saved!.fifoMaxGb,
          storage_backend: saved!.storageBackend,
          schedule: saved!.scheduleJson,
          s3_config: saved!.s3ConfigJson,
        }),
        signal: AbortSignal.timeout(4000),
      });
      bridgeSynced = res.ok;
      if (!res.ok) bridgeNote = `Bridge returned HTTP ${res.status}`;
    } catch {
      bridgeNote = "Saved in database; Python bridge is currently offline so it will apply on next start.";
    }

    await writeAudit(
      auth.user.name,
      "recording.config.update",
      saved!.cameraKey,
      `mode=${saved!.mode}, fifo=${saved!.fifoMaxGb}GB, backend=${saved!.storageBackend}`,
      "info",
    );

    return NextResponse.json({ ok: true, config: saved, bridgeSynced, bridgeNote });
  } catch (err) {
    console.error("POST /api/recordings/config failed:", err);
    return NextResponse.json({ error: "Failed to save recording configuration." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  return POST(request);
}

export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid recording id required." }, { status: 400 });
    }
    const [removed] = await db.delete(videoRecordings).where(eq(videoRecordings.id, id)).returning({ id: videoRecordings.id });
    if (!removed) return NextResponse.json({ error: "Recording not found." }, { status: 404 });
    return NextResponse.json({ ok: true, id: removed.id });
  } catch (err) {
    console.error("DELETE /api/recordings/config failed:", err);
    return NextResponse.json({ error: "Failed to delete recording entry." }, { status: 500 });
  }
}
