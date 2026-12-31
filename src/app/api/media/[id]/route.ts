/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, mediaCaptures } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAdmin, writeAudit } from "@/lib/auth";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireAdmin();
    if (!gate.allowed) {
      return NextResponse.json({ error: "Admin role required to delete evidence." }, { status: 403 });
    }

    const { id } = await context.params;
    const captureId = Number(id);
    if (!Number.isInteger(captureId) || captureId <= 0) {
      return NextResponse.json({ error: "Invalid capture ID." }, { status: 400 });
    }

    const [deleted] = await db.delete(mediaCaptures).where(eq(mediaCaptures.id, captureId)).returning();
    if (!deleted) return NextResponse.json({ error: "Capture not found." }, { status: 404 });

    await writeAudit(gate.actor, "media.delete", deleted.caption, "Evidence capture purged.", "warning");
    return NextResponse.json({ ok: true, id: captureId });
  } catch (err) {
    console.error("DELETE /api/media/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete evidence capture." }, { status: 500 });
  }
}
