/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { db, datasetUploadQueue } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const submitSchema = z.object({
  label: z.string().trim().min(2).max(100),
  displayName: z.string().trim().min(2).max(140),
  category: z.enum(["everyday", "electronics", "ppe", "face", "custom"]).default("custom"),
  textPrompt: z.string().trim().max(500).default(""),
  imageDataUrl: z.string().max(1_500_000).nullable().optional(),
  notes: z.string().trim().max(600).default(""),
});

/** GET — list custom dataset submissions awaiting/completed Admin review. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const items = await db
      .select()
      .from(datasetUploadQueue)
      .orderBy(desc(datasetUploadQueue.createdAt))
      .limit(100);

    return NextResponse.json({
      items,
      pendingCount: items.filter((i) => i.status === "pending").length,
    });
  } catch (err) {
    console.error("GET /api/learning/queue failed:", err);
    return NextResponse.json({ error: "Failed to load upload queue." }, { status: 500 });
  }
}

/**
 * POST — Submit a custom dataset (image + text label + name) to the manual upload
 * queue for Admin permission-based approval before the model incorporates it.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("learning.submit");
    if ("response" in gate) return gate.response;

    const parsed = submitSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid dataset submission.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const [created] = await db
      .insert(datasetUploadQueue)
      .values({
        label: input.label.toLowerCase(),
        displayName: input.displayName,
        category: input.category,
        textPrompt: input.textPrompt || input.displayName,
        imageDataUrl: input.imageDataUrl ?? null,
        notes: input.notes,
        submittedBy: gate.user.name,
        submittedByRole: gate.user.role,
        status: "pending",
      })
      .returning();

    await writeAudit(
      gate.user.name,
      "learning.queue.submit",
      created!.label,
      `Submitted '${created!.displayName}' (${created!.category}) for Admin review`,
      "info",
    );

    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/learning/queue failed:", err);
    return NextResponse.json({ error: "Failed to submit dataset." }, { status: 500 });
  }
}
