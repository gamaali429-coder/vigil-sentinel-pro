/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db, ppeReviews } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { isModuleEnabled } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const itemSchema = z.object({
  required: z.boolean(),
  aiStatus: z.enum(["detected", "missing", "unknown"]),
  manualStatus: z.enum(["auto", "verified", "missing"]),
  confidence: z.number().min(0).max(1),
});

const createSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  scenario: z.enum(["construction", "road_work", "welding", "chemical"]),
  workerLabel: z.string().trim().min(1).max(120),
  itemsJson: z.record(z.string(), itemSchema),
  compliancePct: z.number().min(0).max(100),
  evidenceUrl: z.string().max(2_000_000).nullable().optional(),
  reviewedBy: z.string().trim().min(1).max(120).default("Safety Operator"),
  notes: z.string().max(2000).default(""),
});

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    if (!(await isModuleEnabled("ppeSafety"))) {
      return NextResponse.json({ error: "PPE Safety module is disabled by Admin." }, { status: 403 });
    }
    const cameraId = new URL(request.url).searchParams.get("cameraId");
    const reviews = cameraId
      ? await db
          .select()
          .from(ppeReviews)
          .where(eq(ppeReviews.cameraId, Number(cameraId)))
          .orderBy(desc(ppeReviews.createdAt))
          .limit(60)
      : await db.select().from(ppeReviews).orderBy(desc(ppeReviews.createdAt)).limit(60);
    return NextResponse.json({ reviews });
  } catch (err) {
    console.error("GET /api/ppe failed:", err);
    return NextResponse.json({ error: "Failed to load PPE reviews." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    if (!(await isModuleEnabled("ppeSafety"))) {
      return NextResponse.json({ error: "PPE Safety module is disabled by Admin." }, { status: 403 });
    }
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid PPE review submission.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    let cameraName = "Unassigned Camera";
    if (data.cameraId) {
      const [cam] = await db.select().from(cameraSources).where(eq(cameraSources.id, data.cameraId)).limit(1);
      cameraName = cam?.name ?? cameraName;
    }

    const [review] = await db
      .insert(ppeReviews)
      .values({
        cameraId: data.cameraId ?? null,
        scenario: data.scenario,
        workerLabel: data.workerLabel,
        itemsJson: data.itemsJson,
        compliancePct: Number(data.compliancePct.toFixed(1)),
        evidenceUrl: data.evidenceUrl ?? null,
        reviewedBy: data.reviewedBy,
        notes: data.notes,
      })
      .returning();

    const missing = Object.entries(data.itemsJson)
      .filter(([, state]) => state.required && !(state.manualStatus === "verified" || state.aiStatus === "detected"))
      .map(([key]) => key);

    await writeAudit(
      auth.user.name,
      "ppe.review.save",
      `${data.workerLabel} (${cameraName})`,
      `${data.scenario.replace("_", " ")} audit at ${data.compliancePct.toFixed(1)}%${
        missing.length > 0 ? ` • missing: ${missing.join(", ")}` : " • fully compliant"
      }`,
      missing.length > 0 ? "warning" : "info"
    );

    return NextResponse.json({ review }, { status: 201 });
  } catch (err) {
    console.error("POST /api/ppe failed:", err);
    return NextResponse.json({ error: "Failed to save PPE review." }, { status: 500 });
  }
}
