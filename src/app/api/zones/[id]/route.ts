/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, roadZones } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAdmin, writeAudit } from "@/lib/auth";
import { zonePointSchema } from "@/app/api/zones/route";

const updateSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  enabled: z.boolean().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  pointsJson: z.array(zonePointSchema).min(2).max(24).optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to modify zones." }, { status: 403 });
    }

    const { id } = await context.params;
    const zoneId = Number(id);
    if (!Number.isInteger(zoneId) || zoneId <= 0) {
      return NextResponse.json({ error: "Invalid zone ID." }, { status: 400 });
    }

    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid zone update." }, { status: 400 });
    }

    const [zone] = await db
      .update(roadZones)
      .set(parsed.data)
      .where(eq(roadZones.id, zoneId))
      .returning();
    if (!zone) return NextResponse.json({ error: "Zone not found." }, { status: 404 });

    await writeAudit(
      gate.actor,
      parsed.data.enabled === undefined ? "zone.update" : parsed.data.enabled ? "zone.enable" : "zone.disable",
      zone.name,
      `${zone.zoneType} geometry/state updated.`,
      "info"
    );

    return NextResponse.json({ zone });
  } catch (err) {
    console.error("PATCH /api/zones/[id] failed:", err);
    return NextResponse.json({ error: "Failed to update zone." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to delete zones." }, { status: 403 });
    }

    const { id } = await context.params;
    const zoneId = Number(id);
    if (!Number.isInteger(zoneId) || zoneId <= 0) {
      return NextResponse.json({ error: "Invalid zone ID." }, { status: 400 });
    }

    const [deleted] = await db.delete(roadZones).where(eq(roadZones.id, zoneId)).returning();
    if (!deleted) return NextResponse.json({ error: "Zone not found." }, { status: 404 });

    await writeAudit(gate.actor, "zone.delete", deleted.name, "Calibrated geometry removed.", "warning");
    return NextResponse.json({ ok: true, id: zoneId });
  } catch (err) {
    console.error("DELETE /api/zones/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete zone." }, { status: 500 });
  }
}
