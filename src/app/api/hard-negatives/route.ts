/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, hardNegatives } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";
import { syncConfigToVisionBridge } from "@/lib/feature-flags";
import { computeEmbedding } from "@/lib/vector-store";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().max(140).default("All Cameras"),
  label: z.string().trim().min(1).max(100),
  bbox: z.array(z.number()).max(4).optional().default([]),
  reason: z.string().trim().max(400).default("Admin marked false positive"),
  incidentId: z.number().int().positive().nullable().optional(),
});

/** GET — list Layer-7 hard-negative false-positive suppressors. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const items = await db
      .select()
      .from(hardNegatives)
      .orderBy(desc(hardNegatives.createdAt))
      .limit(100);
    return NextResponse.json({ hardNegatives: items });
  } catch (err) {
    console.error("GET /api/hard-negatives failed:", err);
    return NextResponse.json({ error: "Failed to load hard negatives." }, { status: 500 });
  }
}

/** POST — Admin marks a detection/incident as False Positive -> feeds Layer-7 suppressor. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid hard-negative payload." }, { status: 400 });
    }

    const vectorJson = computeEmbedding(`${parsed.data.label} ${parsed.data.cameraName} ${parsed.data.reason}`);
    const [created] = await db
      .insert(hardNegatives)
      .values({
        cameraId: parsed.data.cameraId ?? null,
        cameraName: parsed.data.cameraName,
        label: parsed.data.label.toLowerCase(),
        bboxJson: parsed.data.bbox,
        vectorJson,
        reason: parsed.data.reason,
        incidentId: parsed.data.incidentId ?? null,
        createdBy: gate.user.name,
      })
      .returning();

    await writeAudit(
      gate.user.name,
      "realism.hard_negative.add",
      `${created!.label} (${created!.cameraName})`,
      created!.reason,
      "info",
    );

    asyncVisionQueue.enqueue("yolo_sync", async () => {
      await syncConfigToVisionBridge();
    });

    return NextResponse.json({ hardNegative: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/hard-negatives failed:", err);
    return NextResponse.json({ error: "Failed to record hard negative." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid id required." }, { status: 400 });
    }

    const [deleted] = await db
      .delete(hardNegatives)
      .where(eq(hardNegatives.id, id))
      .returning({ id: hardNegatives.id, label: hardNegatives.label });
    if (!deleted) return NextResponse.json({ error: "Not found." }, { status: 404 });

    asyncVisionQueue.enqueue("yolo_sync", async () => {
      await syncConfigToVisionBridge();
    });
    return NextResponse.json({ ok: true, id: deleted.id });
  } catch (err) {
    console.error("DELETE /api/hard-negatives failed:", err);
    return NextResponse.json({ error: "Failed to delete hard negative." }, { status: 500 });
  }
}
