/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db, mediaCaptures } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().min(1).max(140).optional(),
  kind: z.enum(["screenshot", "recording", "anpr_crop"]).default("screenshot"),
  caption: z.string().trim().min(1).max(220).default("Live capture"),
  mimeType: z.string().max(48).default("image/jpeg"),
  dataUrl: z.string().min(16).max(4_000_000),
  sizeKb: z.number().int().min(0).max(60_000).default(0),
  violationType: z.string().max(80).nullable().optional(),
  severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).nullable().optional(),
  licensePlate: z.string().trim().max(32).nullable().optional(),
});

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const kind = new URL(request.url).searchParams.get("kind");
    const rows = await db.select().from(mediaCaptures).orderBy(desc(mediaCaptures.createdAt)).limit(60);
    const captures = kind && kind !== "ALL" ? rows.filter((r) => r.kind === kind) : rows;
    return NextResponse.json({ captures });
  } catch (err) {
    console.error("GET /api/media failed:", err);
    return NextResponse.json({ error: "Failed to load evidence library." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid capture payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    let cameraName = data.cameraName ?? "Unassigned Camera";
    if (!data.cameraName && data.cameraId) {
      const [cam] = await db.select().from(cameraSources).where(eq(cameraSources.id, data.cameraId)).limit(1);
      cameraName = cam?.name ?? cameraName;
    }

    const [capture] = await db
      .insert(mediaCaptures)
      .values({
        cameraId: data.cameraId ?? null,
        cameraName,
        kind: data.kind,
        caption: data.caption,
        mimeType: data.mimeType,
        dataUrl: data.dataUrl,
        sizeKb: data.sizeKb || Math.max(1, Math.round((data.dataUrl.length * 0.75) / 1024)),
        violationType: data.violationType ?? null,
        severity: data.severity ?? null,
        licensePlate: data.licensePlate ?? null,
      })
      .returning();

    await writeAudit(
      auth.user.name,
      `media.${data.kind}.save`,
      cameraName,
      data.caption,
      data.severity === "CRITICAL" ? "critical" : "info"
    );

    return NextResponse.json({ capture }, { status: 201 });
  } catch (err) {
    console.error("POST /api/media failed:", err);
    return NextResponse.json({ error: "Failed to persist evidence capture." }, { status: 500 });
  }
}
