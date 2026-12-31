/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, moduleToggles } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireCapability, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  studentAttendance: z.boolean().optional(),
  ppeSafety: z.boolean().optional(),
  showOtherModules: z.boolean().optional(),
  yoloWorldEnabled: z.boolean().optional(),
  geminiAnalysisEnabled: z.boolean().optional(),
});

async function ensureTogglesRow() {
  await ensureSeeded();
  let [row] = await db.select().from(moduleToggles).where(eq(moduleToggles.id, 1)).limit(1);
  if (!row) {
    [row] = await db
      .insert(moduleToggles)
      .values({
        id: 1,
        studentAttendance: true,
        ppeSafety: true,
        showOtherModules: false,
        yoloWorldEnabled: true,
        geminiAnalysisEnabled: true,
        updatedBy: "System",
      })
      .onConflictDoNothing()
      .returning();
    if (!row) [row] = await db.select().from(moduleToggles).where(eq(moduleToggles.id, 1)).limit(1);
  }
  return row!;
}

/** GET — returns active module visibility flags so UI hides/shows dynamically. */
export async function GET() {
  try {
    const toggles = await ensureTogglesRow();
    return NextResponse.json({ toggles });
  } catch (err) {
    console.error("GET /api/modules failed:", err);
    return NextResponse.json({ error: "Failed to load module toggles." }, { status: 500 });
  }
}

/** PATCH — Admin only: toggle Student Attendance, PPE Safety, or legacy visibility. */
export async function PATCH(request: Request) {
  try {
    const gate = await requireCapability("admin.modules.toggle");
    if ("response" in gate) return gate.response;

    const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid module toggle payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    await ensureTogglesRow();
    const [updated] = await db
      .update(moduleToggles)
      .set({
        ...parsed.data,
        updatedBy: gate.user.name,
        updatedAt: new Date(),
      })
      .where(eq(moduleToggles.id, 1))
      .returning();

    await writeAudit(
      gate.user.name,
      "modules.toggle",
      Object.keys(parsed.data).join(", ") || "no-op",
      JSON.stringify(parsed.data),
      "info",
    );

    return NextResponse.json({ toggles: updated });
  } catch (err) {
    console.error("PATCH /api/modules failed:", err);
    return NextResponse.json({ error: "Failed to update module toggles." }, { status: 500 });
  }
}
