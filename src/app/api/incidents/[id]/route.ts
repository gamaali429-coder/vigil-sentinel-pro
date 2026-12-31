/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, incidents } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAdmin, writeAudit } from "@/lib/auth";
import type { IncidentStatus } from "@/db/schema";

const updateSchema = z.object({
  status: z.enum(["OPEN", "ACKNOWLEDGED", "IN_REVIEW", "RESOLVED"]).optional(),
  assignedTo: z.string().trim().max(120).nullable().optional(),
  notes: z.string().max(4000).optional(),
  acknowledge: z.boolean().optional(),
  licensePlate: z.string().trim().max(32).nullable().optional(),
});

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to triage incidents." }, { status: 403 });
    }

    const { id } = await context.params;
    const incidentId = Number(id);
    if (!Number.isInteger(incidentId) || incidentId <= 0) {
      return NextResponse.json({ error: "Invalid incident ID." }, { status: 400 });
    }

    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid incident update payload." }, { status: 400 });
    }

    const patch: Partial<Record<keyof typeof incidents.$inferInsert, unknown>> = {};
    if (parsed.data.status !== undefined) patch.status = parsed.data.status;
    if (parsed.data.assignedTo !== undefined) patch.assignedTo = parsed.data.assignedTo;
    if (parsed.data.notes !== undefined) patch.notes = parsed.data.notes;
    if (parsed.data.licensePlate !== undefined) patch.licensePlate = parsed.data.licensePlate;
    if (parsed.data.acknowledge) {
      patch.status = parsed.data.status ?? "ACKNOWLEDGED";
      patch.acknowledgedBy = gate.actor;
      patch.acknowledgedAt = new Date();
    }
    if (patch.status === "RESOLVED") patch.resolvedAt = new Date();

    const [updated] = await db
      .update(incidents)
      .set(patch as Partial<typeof incidents.$inferInsert>)
      .where(eq(incidents.id, incidentId))
      .returning();
    if (!updated) return NextResponse.json({ error: "Incident not found." }, { status: 404 });

    const status = updated.status as IncidentStatus;
    await writeAudit(
      gate.actor,
      parsed.data.acknowledge ? "incident.acknowledge" : `incident.status.${status.toLowerCase()}`,
      updated.incidentCode,
      parsed.data.notes ? `Note: ${parsed.data.notes.slice(0, 180)}` : `Status set to ${status}.`,
      status === "RESOLVED" ? "info" : "warning"
    );

    return NextResponse.json({ incident: updated });
  } catch (err) {
    console.error("PATCH /api/incidents/[id] failed:", err);
    return NextResponse.json({ error: "Failed to update incident." }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to delete incidents." }, { status: 403 });
    }

    const { id } = await context.params;
    const incidentId = Number(id);
    if (!Number.isInteger(incidentId) || incidentId <= 0) {
      return NextResponse.json({ error: "Invalid incident ID." }, { status: 400 });
    }

    const [deleted] = await db.delete(incidents).where(eq(incidents.id, incidentId)).returning();
    if (!deleted) return NextResponse.json({ error: "Incident not found." }, { status: 404 });

    await writeAudit(gate.actor, "incident.delete", deleted.incidentCode, "Incident removed from ledger.", "warning");
    return NextResponse.json({ ok: true, id: incidentId });
  } catch (err) {
    console.error("DELETE /api/incidents/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete incident." }, { status: 500 });
  }
}
