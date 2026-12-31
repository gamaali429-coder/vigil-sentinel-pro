/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audioSources, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function bridgeSecret(): string {
  return (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
}

const SourceSchema = z.object({
  sourceId: z.string().min(2).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().min(2).max(140),
  type: z.enum(["rtsp_cam", "usb_mic", "mobile_mic"]).default("usb_mic"),
  linkedCameraId: z.string().max(64).default(""),
  zoneName: z.string().max(120).default("General"),
  sampleRate: z.number().int().min(8000).max(48000).default(16000),
  gainDb: z.number().min(-24).max(24).default(0),
  enabled: z.boolean().default(true),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const sources = await db.select().from(audioSources).orderBy(desc(audioSources.updatedAt));
    let discovered: unknown[] = [];
    try {
      const r = await fetch(`${bridgeUrl()}/sound-sources/discover`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        const d = (await r.json()) as { microphones?: unknown[] };
        discovered = d.microphones || [];
      }
    } catch {
      discovered = [];
    }
    return NextResponse.json({ ok: true, sources, discovered });
  } catch (err) {
    console.error("GET /api/audio-sources failed:", err);
    return NextResponse.json({ error: "Failed to load audio sources." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = SourceSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid audio source." }, { status: 400 });
    }
    const d = parsed.data;
    const [row] = await db
      .insert(audioSources)
      .values({
        sourceId: d.sourceId,
        name: d.name,
        type: d.type,
        linkedCameraId: d.linkedCameraId,
        zoneName: d.zoneName,
        sampleRate: d.sampleRate,
        gainDb: d.gainDb,
        enabled: d.enabled,
        status: d.enabled ? "ONLINE" : "DISABLED",
      })
      .onConflictDoUpdate({
        target: audioSources.sourceId,
        set: {
          name: d.name,
          type: d.type,
          linkedCameraId: d.linkedCameraId,
          zoneName: d.zoneName,
          sampleRate: d.sampleRate,
          gainDb: d.gainDb,
          enabled: d.enabled,
          status: d.enabled ? "ONLINE" : "DISABLED",
          updatedAt: new Date(),
        },
      })
      .returning();

    // Best-effort sync to Python Vision/Audio Bridge
    const secret = bridgeSecret();
    await fetch(`${bridgeUrl()}/sound-sources`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(secret ? { "X-Service-Secret": secret } : {}) },
      body: JSON.stringify({
        source_id: d.sourceId,
        name: d.name,
        source_type: d.type,
        linked_camera_id: d.linkedCameraId,
        zone_name: d.zoneName,
        sample_rate: d.sampleRate,
        gain_db: d.gainDb,
        enabled: d.enabled,
      }),
      signal: AbortSignal.timeout(4000),
    }).catch(() => undefined);

    return NextResponse.json({ ok: true, source: row }, { status: 201 });
  } catch (err) {
    console.error("POST /api/audio-sources failed:", err);
    return NextResponse.json({ error: "Failed to save audio source." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const sid = req.nextUrl.searchParams.get("sourceId")?.trim() || "";
    if (!sid) return NextResponse.json({ error: "sourceId required." }, { status: 400 });

    await db.delete(audioSources).where(eq(audioSources.sourceId, sid));
    const secret = bridgeSecret();
    await fetch(`${bridgeUrl()}/sound-sources/${encodeURIComponent(sid)}`, {
      method: "DELETE",
      headers: secret ? { "X-Service-Secret": secret } : {},
      signal: AbortSignal.timeout(4000),
    }).catch(() => undefined);

    return NextResponse.json({ ok: true, deleted: sid });
  } catch (err) {
    console.error("DELETE /api/audio-sources failed:", err);
    return NextResponse.json({ error: "Failed to delete audio source." }, { status: 500 });
  }
}
