/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, datasetUploadQueue, knowledgeChunks, learningVectors } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireCapability, writeAudit } from "@/lib/auth";
import { syncConfigToVisionBridge } from "@/lib/feature-flags";
import { computeEmbedding } from "@/lib/vector-store";
import { syncYoloWorldClasses } from "@/lib/yolo-sync";

export const dynamic = "force-dynamic";

const reviewSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reviewNotes: z.string().trim().max(500).default(""),
});

/**
 * PATCH — Permission-based Admin approval workflow.
 * When approved, automatically embeds the dataset, enrolls it into the live
 * vector store (`learningVectors`), and asynchronously refreshes YOLO-World classes.
 */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("learning.approve");
    if ("response" in gate) return gate.response;

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Invalid queue item id." }, { status: 400 });
    }

    const parsed = reviewSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid review decision." }, { status: 400 });
    }

    // Atomic transaction with conditional pending check eliminates TOCTOU duplicate enrollment.
    const txResult = await db.transaction(async (tx) => {
      const [claimed] = await tx
        .update(datasetUploadQueue)
        .set({
          status: parsed.data.decision,
          reviewedBy: gate.user.name,
          reviewedAt: new Date(),
          reviewNotes: parsed.data.reviewNotes,
        })
        .where(and(eq(datasetUploadQueue.id, id), eq(datasetUploadQueue.status, "pending")))
        .returning();

      if (!claimed) return null;

      let vectorId: number | null = null;
      if (parsed.data.decision === "approved") {
        const embeddingJson = computeEmbedding(
          `${claimed.label} ${claimed.displayName} ${claimed.textPrompt}`,
          claimed.imageDataUrl,
        );
        const [vector] = await tx
          .insert(learningVectors)
          .values({
            label: claimed.label.toLowerCase(),
            displayName: claimed.displayName,
            category: claimed.category,
            textPrompt: claimed.textPrompt || claimed.displayName,
            embeddingJson,
            imageDataUrl: claimed.imageDataUrl,
            source: "approved_queue",
            approvedBy: gate.user.name,
            active: true,
          })
          .returning({ id: learningVectors.id });

        vectorId = vector?.id ?? null;

        // Deploy any discovered open-vocab classes extracted from Word/PDF/CSV/ZIP
        for (const cls of claimed.discoveredClassesJson ?? []) {
          const clean = cls.trim().toLowerCase();
          if (clean && clean !== claimed.label.toLowerCase()) {
            await tx.insert(learningVectors).values({
              label: clean,
              displayName: clean.replace(/\b\w/g, (c) => c.toUpperCase()),
              category: "custom",
              textPrompt: `Extracted from ${claimed.fileName || claimed.displayName}`,
              embeddingJson: computeEmbedding(clean),
              source: "approved_queue",
              approvedBy: gate.user.name,
              active: true,
            });
          }
        }

        // Index extracted RAG knowledge chunks for the 7-Provider AI Analyst
        if ((claimed.chunksJson ?? []).length > 0) {
          await tx.insert(knowledgeChunks).values(
            claimed.chunksJson.map((content, idx) => ({
              sourceFile: claimed.fileName || claimed.displayName,
              title: claimed.displayName,
              category: claimed.category === "ppe" ? "ppe_sop" : "sop",
              chunkIndex: idx,
              content,
              sha256: claimed.sha256 || "",
              approvedBy: gate.user.name,
            })),
          );
        }

        await tx
          .update(datasetUploadQueue)
          .set({ enrolledVectorId: vectorId })
          .where(eq(datasetUploadQueue.id, id));
      }

      return {
        item: { ...claimed, enrolledVectorId: vectorId },
        enrolledVectorId: vectorId,
      };
    });

    if (!txResult) {
      return NextResponse.json(
        { error: "Queue item not found or already reviewed by another Admin." },
        { status: 409 },
      );
    }

    if (parsed.data.decision === "approved") {
      asyncVisionQueue.enqueue("yolo_sync", async () => {
        await Promise.all([syncYoloWorldClasses(), syncConfigToVisionBridge()]);
      });
    }

    const { item: updated, enrolledVectorId } = txResult;

    await writeAudit(
      gate.user.name,
      `learning.queue.${parsed.data.decision}`,
      updated.label,
      parsed.data.decision === "approved"
        ? `Approved & deployed into vector store (#${enrolledVectorId ?? "ok"})`
        : parsed.data.reviewNotes || "Rejected by Admin",
      parsed.data.decision === "approved" ? "info" : "warning",
    );

    return NextResponse.json({ item: updated, enrolledVectorId });
  } catch (err) {
    console.error("PATCH /api/learning/queue/[id] failed:", err);
    return NextResponse.json({ error: "Failed to process review decision." }, { status: 500 });
  }
}

/** DELETE — Admin only: remove a queue submission. */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("learning.approve");
    if ("response" in gate) return gate.response;

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Invalid queue item id." }, { status: 400 });
    }

    const [deleted] = await db
      .delete(datasetUploadQueue)
      .where(eq(datasetUploadQueue.id, id))
      .returning({ id: datasetUploadQueue.id });
    if (!deleted) return NextResponse.json({ error: "Queue item not found." }, { status: 404 });

    return NextResponse.json({ ok: true, id: deleted.id });
  } catch (err) {
    console.error("DELETE /api/learning/queue/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete queue submission." }, { status: 500 });
  }
}
