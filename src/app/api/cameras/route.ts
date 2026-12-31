/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const cameraPayloadSchema = z.object({
  name: z.string().trim().min(2).max(140),
  type: z.enum(["laptop", "usb", "rtsp", "mobile", "video", "onvif", "mjpeg", "hls", "rtmp", "webrtc", "screen"]),
  endpointUrl: z.string().trim().min(3).max(500),
  location: z.string().trim().min(2).max(160).default("Unassigned Sector"),
  scenario: z.enum(["construction", "road_work", "welding", "chemical"]).default("construction"),
  monitoringMode: z.enum(["ALL", "CONSTRUCTION_PPE", "ROAD_ETHICS"]).default("ALL"),
  resolution: z.string().max(32).default("1280x720"),
  fps: z.number().min(1).max(120).default(24),
  speedLimitKmh: z.number().min(5).max(160).default(60),
  heavyLimitKmh: z.number().min(5).max(120).default(40),
  zoneLimitKmh: z.number().min(5).max(80).default(20),
  meterPerPixel: z.number().min(0.005).max(0.5).default(0.05),
  expectedFlow: z.number().int().min(-1).max(1).default(1),
  notes: z.string().max(1000).default(""),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const cameras = await db.select().from(cameraSources).orderBy(asc(cameraSources.id));
    return NextResponse.json({ cameras });
  } catch (err) {
    console.error("GET /api/cameras failed:", err);
    return NextResponse.json({ error: "Failed to load camera sources." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = cameraPayloadSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid camera configuration.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const [camera] = await db
      .insert(cameraSources)
      .values({ ...parsed.data, status: "standby", isActive: false, lastError: null })
      .returning();

    await writeAudit(
      gate.user.name,
      "camera.create",
      camera.name,
      `${camera.type.toUpperCase()} source registered at ${camera.endpointUrl}`,
      "info"
    );

    return NextResponse.json({ camera }, { status: 201 });
  } catch (err) {
    console.error("POST /api/cameras failed:", err);
    return NextResponse.json({ error: "Failed to create camera source." }, { status: 500 });
  }
}
