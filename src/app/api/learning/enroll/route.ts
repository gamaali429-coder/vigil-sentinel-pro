/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, learningVectors } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";
import { computeEmbedding, normalizeVector } from "@/lib/vector-store";
import { syncYoloWorldClasses } from "@/lib/yolo-sync";

export const dynamic = "force-dynamic";

const enrollSchema = z.object({
  label: z.string().trim().min(2).max(100),
  displayName: z.string().trim().min(2).max(140),
  category: z.enum(["everyday", "electronics", "ppe", "face", "custom"]).default("custom"),
  textPrompt: z.string().trim().max(500).default(""),
  imageDataUrl: z.string().max(1_500_000).nullable().optional(),
  embedding: z.array(z.number()).max(1024).optional(),
});

/** GET — list active vector embeddings in the self-learning store. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const vectors = await db
      .select({
        id: learningVectors.id,
        label: learningVectors.label,
        displayName: learningVectors.displayName,
        category: learningVectors.category,
        textPrompt: learningVectors.textPrompt,
        imageDataUrl: learningVectors.imageDataUrl,
        source: learningVectors.source,
        approvedBy: learningVectors.approvedBy,
        active: learningVectors.active,
        createdAt: learningVectors.createdAt,
      })
      .from(learningVectors)
      .orderBy(desc(learningVectors.createdAt));

    return NextResponse.json({ vectors, total: vectors.length });
  } catch (err) {
    console.error("GET /api/learning/enroll failed:", err);
    return NextResponse.json({ error: "Failed to load self-learning vectors." }, { status: 500 });
  }
}

/**
 * POST — Continuous self-learning enrollment API.
 * Accepts new images, text labels, and names, computes normalized vector
 * embeddings, stores them in PostgreSQL, and asynchronously refreshes YOLO-World.
 * Restricted to Admin role (`learning.enroll`); non-admins must submit via `/api/learning/queue`.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("learning.enroll");
    if ("response" in gate) return gate.response;

    const parsed = enrollSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid enrollment payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const embeddingJson =
      input.embedding && input.embedding.length >= 8
        ? normalizeVector(input.embedding)
        : computeEmbedding(`${input.label} ${input.displayName} ${input.textPrompt}`, input.imageDataUrl);

    const [created] = await db
      .insert(learningVectors)
      .values({
        label: input.label.toLowerCase(),
        displayName: input.displayName,
        category: input.category,
        textPrompt: input.textPrompt || input.displayName,
        embeddingJson,
        imageDataUrl: input.imageDataUrl ?? null,
        source: "api_enroll",
        approvedBy: gate.user.name,
        active: true,
      })
      .returning();

    // Hot-refresh YOLO-World asynchronously so API returns immediately.
    asyncVisionQueue.enqueue("yolo_sync", syncYoloWorldClasses);

    await writeAudit(
      gate.user.name,
      "learning.enroll",
      created!.label,
      `Enrolled ${created!.displayName} (${created!.category}) into vector store`,
      "info",
    );

    return NextResponse.json(
      {
        vector: {
          id: created!.id,
          label: created!.label,
          displayName: created!.displayName,
          category: created!.category,
          textPrompt: created!.textPrompt,
          imageDataUrl: created!.imageDataUrl,
          source: created!.source,
          approvedBy: created!.approvedBy,
          active: created!.active,
          createdAt: created!.createdAt,
        },
        embeddingDims: embeddingJson.length,
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("POST /api/learning/enroll failed:", err);
    return NextResponse.json({ error: "Failed to enroll class/identity." }, { status: 500 });
  }
}

/** DELETE — Admin only: remove or deactivate an enrolled vector class. */
export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const gate = await requireCapability("learning.approve");
    if ("response" in gate) return gate.response;

    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid vector id required." }, { status: 400 });
    }

    const [removed] = await db
      .delete(learningVectors)
      .where(eq(learningVectors.id, id))
      .returning({ id: learningVectors.id, label: learningVectors.label });
    if (!removed) return NextResponse.json({ error: "Vector not found." }, { status: 404 });

    asyncVisionQueue.enqueue("yolo_sync", syncYoloWorldClasses);
    await writeAudit(gate.user.name, "learning.vector.delete", removed.label, "", "warning");
    return NextResponse.json({ ok: true, id: removed.id });
  } catch (err) {
    console.error("DELETE /api/learning/enroll failed:", err);
    return NextResponse.json({ error: "Failed to delete vector." }, { status: 500 });
  }
}
