/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db, roadZones } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const zonePointSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});

const createSchema = z.object({
  cameraId: z.number().int().positive(),
  name: z.string().trim().min(2).max(120),
  zoneType: z.enum(["lane_line", "stop_line", "restricted_zone"]),
  pointsJson: z.array(zonePointSchema).min(2).max(24),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#f59e0b"),
  enabled: z.boolean().default(true),
});

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const cameraId = new URL(request.url).searchParams.get("cameraId");
    const zones = cameraId
      ? await db.select().from(roadZones).where(eq(roadZones.cameraId, Number(cameraId))).orderBy(asc(roadZones.id))
      : await db.select().from(roadZones).orderBy(asc(roadZones.id));
    return NextResponse.json({ zones });
  } catch (err) {
    console.error("GET /api/zones failed:", err);
    return NextResponse.json({ error: "Failed to load calibrated zones." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid zone geometry.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const minPoints = parsed.data.zoneType === "restricted_zone" ? 3 : 2;
    if (parsed.data.pointsJson.length < minPoints) {
      return NextResponse.json(
        { error: `${parsed.data.zoneType.replace("_", " ")} needs at least ${minPoints} points.` },
        { status: 400 }
      );
    }

    const [camera] = await db.select().from(cameraSources).where(eq(cameraSources.id, parsed.data.cameraId)).limit(1);
    if (!camera) return NextResponse.json({ error: "Target camera not found." }, { status: 404 });

    const [zone] = await db.insert(roadZones).values(parsed.data).returning();
    await writeAudit(
      gate.user.name,
      "zone.create",
      zone.name,
      `${zone.zoneType} with ${zone.pointsJson.length} points saved for ${camera.name}`,
      "info"
    );

    return NextResponse.json({ zone }, { status: 201 });
  } catch (err) {
    console.error("POST /api/zones failed:", err);
    return NextResponse.json({ error: "Failed to create zone." }, { status: 500 });
  }
}
