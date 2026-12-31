/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { anprLogs, db, incidents } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireCapability, requireRoles, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  plateNumber: z.string().trim().min(3).max(32),
  vehicleType: z.enum(["car", "motorcycle", "truck", "bus"]).default("car"),
  violationType: z.string().trim().min(2).max(80),
  speedKmh: z.number().min(0).max(300).default(0),
  speedLimitKmh: z.number().min(5).max(200).default(60),
  ocrConfidence: z.number().min(0).max(1).default(0.92),
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().min(1).max(140),
  incidentId: z.number().int().positive().nullable().optional(),
  plateCropUrl: z.string().max(2_000_000).nullable().optional(),
  verified: z.boolean().default(false),
});

const patchSchema = z.object({
  id: z.number().int().positive(),
  plateNumber: z.string().trim().min(3).max(32).optional(),
  verified: z.boolean().optional(),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const logs = await db.select().from(anprLogs).orderBy(desc(anprLogs.createdAt)).limit(150);
    return NextResponse.json({ anprLogs: logs });
  } catch (err) {
    console.error("GET /api/anpr failed:", err);
    return NextResponse.json({ error: "Failed to load ANPR records." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ANPR capture payload." }, { status: 400 });
    }

    const [created] = await db
      .insert(anprLogs)
      .values({
        ...parsed.data,
        plateNumber: parsed.data.plateNumber.toUpperCase(),
        cameraId: parsed.data.cameraId ?? null,
        incidentId: parsed.data.incidentId ?? null,
        plateCropUrl: parsed.data.plateCropUrl ?? null,
      })
      .returning();

    return NextResponse.json({ anprLog: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/anpr failed:", err);
    return NextResponse.json({ error: "Failed to store ANPR record." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const parsed = patchSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid ANPR verification payload." }, { status: 400 });
    }

    const patch: { plateNumber?: string; verified?: boolean } = {};
    if (parsed.data.plateNumber !== undefined) patch.plateNumber = parsed.data.plateNumber.toUpperCase();
    if (parsed.data.verified !== undefined) patch.verified = parsed.data.verified;

    const [updated] = await db.update(anprLogs).set(patch).where(eq(anprLogs.id, parsed.data.id)).returning();
    if (!updated) return NextResponse.json({ error: "ANPR record not found." }, { status: 404 });

    if (updated.incidentId && patch.plateNumber) {
      await db.update(incidents).set({ licensePlate: patch.plateNumber }).where(eq(incidents.id, updated.incidentId));
    }

    await writeAudit(
      gate.user.name,
      patch.verified ? "anpr.verify" : "anpr.correct",
      updated.plateNumber,
      `${updated.violationType} • ${updated.speedKmh.toFixed(1)} km/h (limit ${updated.speedLimitKmh})`,
      "critical"
    );

    return NextResponse.json({ anprLog: updated });
  } catch (err) {
    console.error("PATCH /api/anpr failed:", err);
    return NextResponse.json({ error: "Failed to update ANPR record." }, { status: 500 });
  }
}
