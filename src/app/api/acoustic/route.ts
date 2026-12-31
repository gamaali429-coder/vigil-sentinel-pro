/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { acousticEvents, complianceEvents, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { isFlagEnabled } from "@/lib/feature-flags";
import { hasValidBridgeKey, hasValidVisionServiceSecret } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const createSoundSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  category: z.string().trim().min(2).max(32),
  label: z.string().trim().min(2).max(80),
  verdict: z.enum(["CONFIRMED", "PROBABLE", "UNVERIFIED"]).default("CONFIRMED"),
  confidence: z.number().min(0).max(1).default(0.8),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("LOW"),
  rmsDb: z.number().min(-120).max(40).default(-35),
  peakDb: z.number().min(-120).max(40).default(-18),
  spectralCentroid: z.number().min(0).max(24000).default(1200),
  zeroCrossingRate: z.number().min(0).max(1).default(0.1),
  bandEnergies: z.record(z.string(), z.number()).optional().default({}),
  transcript: z.string().max(1000).optional().default(""),
});

const HAZARDOUS_CATEGORIES = new Set([
  "gunshot",
  "explosion",
  "impact",
  "glass",
  "distress",
  "scream",
  "alarm",
  "siren",
  "gas_hiss",
  "machinery_fault",
]);

/** GET — All-types Sound Detection telemetry, category counts & Sound-Safe Compliance %. */
export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const limit = Math.min(200, Math.max(10, Number(new URL(request.url).searchParams.get("limit") ?? 80)));
    const rows = await db
      .select()
      .from(acousticEvents)
      .orderBy(desc(acousticEvents.createdAt))
      .limit(limit);

    const byCategory: Record<string, number> = {};
    let hazardousCount = 0;
    let peakDb = -90;

    for (const r of rows) {
      byCategory[r.category] = (byCategory[r.category] ?? 0) + 1;
      if (HAZARDOUS_CATEGORIES.has(r.category) || r.severity === "HIGH" || r.severity === "CRITICAL") {
        hazardousCount += 1;
      }
      if (r.peakDb > peakDb) peakDb = r.peakDb;
    }

    const total = rows.length;
    const soundSafePct = total === 0 ? 100 : Number((((total - hazardousCount) / total) * 100).toFixed(1));

    return NextResponse.json({
      events: rows,
      summary: {
        total,
        hazardousCount,
        soundSafePct,
        peakDb: total === 0 ? -60 : Number(peakDb.toFixed(1)),
        byCategory,
      },
    });
  } catch (err) {
    console.error("GET /api/acoustic failed:", err);
    return NextResponse.json({ error: "Failed to load sound detection telemetry." }, { status: 500 });
  }
}

/** POST — Record real-time sound classification from microphone or Python audio bridge. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidVisionServiceSecret(request) && !hasValidBridgeKey(request)) {
      const auth = await requireRoles(["admin", "organizer", "viewer"]);
      if ("response" in auth) return auth.response;
    }

    if (!(await isFlagEnabled("acoustic_universal_engine", true))) {
      return NextResponse.json({ error: "Sound detection engine is toggled OFF." }, { status: 403 });
    }

    const parsed = createSoundSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid sound event payload." }, { status: 400 });
    }

    const d = parsed.data;
    const [created] = await db
      .insert(acousticEvents)
      .values({
        cameraId: d.cameraId ?? null,
        category: d.category,
        label: d.label,
        verdict: d.verdict,
        confidence: d.confidence,
        severity: d.severity,
        rmsDb: d.rmsDb,
        peakDb: d.peakDb,
        spectralCentroid: d.spectralCentroid,
        zeroCrossingRate: d.zeroCrossingRate,
        bandEnergies: d.bandEnergies,
        transcript: d.transcript,
      })
      .returning();

    // Feed high/critical hazardous sounds into Compliance Analytics hazard domain!
    if (HAZARDOUS_CATEGORIES.has(d.category) && (d.severity === "HIGH" || d.severity === "CRITICAL")) {
      const now = new Date();
      const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      const hourKey = `${dateKey}T${String(now.getHours()).padStart(2, "0")}`;
      await db.insert(complianceEvents).values({
        domain: "hazard",
        ruleCode: `sound_${d.category}`,
        cameraId: d.cameraId ?? null,
        cameraName: "Acoustic Sensor",
        trackId: `SND-${created!.id}`,
        isCompliant: false,
        missingItemsJson: [],
        hazardType: `sound_${d.category}`,
        severity: d.severity === "CRITICAL" ? "CRITICAL" : "HIGH",
        confidence: d.confidence,
        vlmSummary: `${d.label} (${d.peakDb} dB, ${Math.round(d.spectralCentroid)} Hz)`,
        dateKey,
        hourKey,
      });
    }

    return NextResponse.json({ event: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/acoustic failed:", err);
    return NextResponse.json({ error: "Failed to record sound event." }, { status: 500 });
  }
}
