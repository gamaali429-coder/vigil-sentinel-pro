/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAdmin, requireRoles, writeAudit } from "@/lib/auth";

const updateSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  type: z.enum(["laptop", "usb", "rtsp", "mobile", "video", "onvif", "mjpeg", "hls", "rtmp", "webrtc", "screen"]).optional(),
  endpointUrl: z.string().trim().min(3).max(500).optional(),
  location: z.string().trim().min(2).max(160).optional(),
  scenario: z.enum(["construction", "road_work", "welding", "chemical"]).optional(),
  monitoringMode: z.enum(["ALL", "CONSTRUCTION_PPE", "ROAD_ETHICS"]).optional(),
  status: z.enum(["online", "standby", "error"]).optional(),
  lastError: z.string().nullable().optional(),
  resolution: z.string().max(32).optional(),
  fps: z.number().min(1).max(120).optional(),
  latencyMs: z.number().int().min(0).max(20000).optional(),
  speedLimitKmh: z.number().min(5).max(160).optional(),
  heavyLimitKmh: z.number().min(5).max(120).optional(),
  zoneLimitKmh: z.number().min(5).max(80).optional(),
  meterPerPixel: z.number().min(0.005).max(0.5).optional(),
  expectedFlow: z.number().int().min(-1).max(1).optional(),
  isActive: z.boolean().optional(),
  notes: z.string().max(1000).optional(),
});

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const { id } = await context.params;
    const cameraId = parseId(id);
    if (!cameraId) return NextResponse.json({ error: "Invalid camera ID." }, { status: 400 });

    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid update payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    if (parsed.data.isActive) {
      await db.update(cameraSources).set({ isActive: false });
      await writeAudit(
        gate.user.name,
        "camera.activate",
        `camera#${cameraId}`,
        "Camera promoted to the active live-command feed.",
        "info"
      );
    }

    const [camera] = await db
      .update(cameraSources)
      .set(parsed.data)
      .where(eq(cameraSources.id, cameraId))
      .returning();

    if (!camera) return NextResponse.json({ error: "Camera source not found." }, { status: 404 });
    return NextResponse.json({ camera });
  } catch (err) {
    console.error("PATCH /api/cameras/[id] failed:", err);
    return NextResponse.json({ error: "Failed to update camera source." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to delete camera sources." }, { status: 403 });
    }

    const { id } = await context.params;
    const cameraId = parseId(id);
    if (!cameraId) return NextResponse.json({ error: "Invalid camera ID." }, { status: 400 });

    const [deleted] = await db.delete(cameraSources).where(eq(cameraSources.id, cameraId)).returning();
    if (!deleted) return NextResponse.json({ error: "Camera source not found." }, { status: 404 });

    await writeAudit(gate.actor, "camera.delete", deleted.name, "Camera source removed from fleet.", "warning");
    return NextResponse.json({ ok: true, id: cameraId });
  } catch (err) {
    console.error("DELETE /api/cameras/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete camera source." }, { status: 500 });
  }
}
