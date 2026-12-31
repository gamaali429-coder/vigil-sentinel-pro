/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  detectedInventory,
  incidents,
  semanticAlerts,
  studentAttendance,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";
import {
  analyzeDetectionContext,
  buildLocalFallbackSummary,
  getGeminiModelName,
  isGeminiConfigured,
} from "@/lib/gemini";

export const dynamic = "force-dynamic";

const analyzeSchema = z.object({
  mode: z.enum(["query", "report", "alert"]).default("query"),
  question: z.string().trim().max(1000).optional(),
});

const ackSchema = z.object({
  id: z.number().int().positive(),
  acknowledged: z.boolean(),
});

/** GET — returns Gemini configuration status + recent semantic alerts/reports. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const alerts = await db
      .select()
      .from(semanticAlerts)
      .orderBy(desc(semanticAlerts.createdAt))
      .limit(40);

    return NextResponse.json({
      configured: isGeminiConfigured(),
      model: getGeminiModelName(),
      alerts,
    });
  } catch (err) {
    console.error("GET /api/gemini failed:", err);
    return NextResponse.json({ error: "Failed to load Gemini alerts." }, { status: 500 });
  }
}

/**
 * POST — Run natural-language analysis, log Q&A, security reports, or automated
 * semantic alerts using the configured free Gemini API key (with honest local
 * preview fallback if GEMINI_API_KEY is missing).
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("gemini.query");
    if ("response" in gate) return gate.response;

    const parsed = analyzeSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid Gemini request payload." }, { status: 400 });
    }

    const [attendanceRows, inventoryRows, incidentRows] = await Promise.all([
      db.select().from(studentAttendance).orderBy(desc(studentAttendance.detectedAt)).limit(40),
      db.select().from(detectedInventory).orderBy(desc(detectedInventory.detectedAt)).limit(60),
      db.select().from(incidents).orderBy(desc(incidents.createdAt)).limit(25),
    ]);

    const context = {
      summaryType: parsed.data.mode,
      question: parsed.data.question,
      attendance: attendanceRows.map((a) => ({
        studentName: a.studentName,
        studentCode: a.studentCode,
        status: a.status,
        confidence: a.confidence,
        detectedAt: a.detectedAt.toISOString(),
      })),
      inventory: inventoryRows.map((i) => ({
        label: i.label,
        category: i.category,
        confidence: i.confidence,
        cameraName: i.cameraName,
        detectedAt: i.detectedAt.toISOString(),
      })),
      incidents: incidentRows.map((inc) => ({
        title: inc.title,
        severity: inc.severity,
        violationType: inc.violationType,
        cameraName: inc.cameraName,
        createdAt: inc.createdAt.toISOString(),
      })),
    };

    const result = await analyzeDetectionContext(context);
    const summary = result.ok ? result.text : buildLocalFallbackSummary(context);
    const title =
      parsed.data.mode === "report"
        ? `Security & Safety Report (${new Date().toLocaleDateString()})`
        : parsed.data.mode === "alert"
        ? "Automated Semantic Alert"
        : (parsed.data.question || "Detection Log Query").slice(0, 140);

    const hasHigh = incidentRows.some((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
    const [saved] = await db
      .insert(semanticAlerts)
      .values({
        kind: parsed.data.mode,
        severity: parsed.data.mode === "alert" && hasHigh ? "HIGH" : "INFO",
        title,
        summary,
        prompt: parsed.data.question ?? "",
        modelUsed: result.ok ? result.model : "local-preview",
        rawContextJson: {
          attendanceCount: attendanceRows.length,
          inventoryCount: inventoryRows.length,
          incidentCount: incidentRows.length,
          geminiLive: result.ok,
        },
        createdBy: gate.user.name,
      })
      .returning();

    await writeAudit(
      gate.user.name,
      `gemini.${parsed.data.mode}`,
      title,
      result.ok ? `Generated with ${result.model}` : result.error ?? "Local preview used",
      "info",
    );

    return NextResponse.json({
      alert: saved,
      geminiLive: result.ok,
      configured: result.configured,
      model: result.ok ? result.model : "local-preview",
      warning: result.ok ? undefined : result.error,
    });
  } catch (err) {
    console.error("POST /api/gemini failed:", err);
    return NextResponse.json({ error: "Gemini analysis failed." }, { status: 500 });
  }
}

/** PATCH — acknowledge a semantic alert. */
export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("control.alert.acknowledge");
    if ("response" in gate) return gate.response;

    const parsed = ackSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid acknowledge payload." }, { status: 400 });
    }

    const [updated] = await db
      .update(semanticAlerts)
      .set({ acknowledged: parsed.data.acknowledged })
      .where(eq(semanticAlerts.id, parsed.data.id))
      .returning();
    if (!updated) return NextResponse.json({ error: "Alert not found." }, { status: 404 });

    return NextResponse.json({ alert: updated });
  } catch (err) {
    console.error("PATCH /api/gemini failed:", err);
    return NextResponse.json({ error: "Failed to update alert." }, { status: 500 });
  }
}
