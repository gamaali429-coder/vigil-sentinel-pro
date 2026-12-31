/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc, desc } from "drizzle-orm";
import { z } from "zod";
import { anprLogs, cameraSources, complianceSnapshots, db, incidents, mediaCaptures } from "@/db";
import { requireAuth, requireRoles } from "@/lib/auth";
import { ensureSeeded } from "@/db/seed";

export const dynamic = "force-dynamic";

const snapshotSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  overallPct: z.number().min(0).max(100),
  ppePct: z.number().min(0).max(100),
  roadSpeedPct: z.number().min(0).max(100),
  movementEthicsPct: z.number().min(0).max(100),
  hazardSafetyPct: z.number().min(0).max(100),
  peopleCount: z.number().int().min(0).max(1000).default(0),
  carsCount: z.number().int().min(0).max(2000).default(0),
  bikesCount: z.number().int().min(0).max(2000).default(0),
  trucksCount: z.number().int().min(0).max(2000).default(0),
  peakSpeedKmh: z.number().min(0).max(300).default(0),
  violationsLogged: z.number().int().min(0).max(1000).default(0),
});

const avg = (values: number[]): number =>
  values.length === 0 ? 100 : Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(1));

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const [snaps, incidentRows, anprRows, cams, captures] = await Promise.all([
      db.select().from(complianceSnapshots).orderBy(asc(complianceSnapshots.recordedAt)).limit(60),
      db.select().from(incidents).orderBy(desc(incidents.createdAt)).limit(400),
      db.select().from(anprLogs).orderBy(desc(anprLogs.createdAt)).limit(200),
      db.select().from(cameraSources),
      db.select({ id: mediaCaptures.id }).from(mediaCaptures),
    ]);

    const byCategory = new Map<string, number>();
    const bySeverity = new Map<string, number>();
    const byViolation = new Map<string, number>();
    const perCameraIncidents = new Map<string, number>();
    const perCameraCompliance = new Map<string, number[]>();

    for (const row of incidentRows) {
      byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + 1);
      bySeverity.set(row.severity, (bySeverity.get(row.severity) ?? 0) + 1);
      byViolation.set(row.violationType, (byViolation.get(row.violationType) ?? 0) + 1);
      perCameraIncidents.set(row.cameraName, (perCameraIncidents.get(row.cameraName) ?? 0) + 1);
      const bucket = perCameraCompliance.get(row.cameraName) ?? [];
      bucket.push(row.overallCompliancePct);
      perCameraCompliance.set(row.cameraName, bucket);
    }

    const peakSpeed = Math.max(
      0,
      ...snaps.map((s) => s.peakSpeedKmh),
      ...anprRows.map((a) => a.speedKmh)
    );

    return NextResponse.json({
      summary: {
        overallCompliancePct: avg(snaps.map((s) => s.overallPct)),
        ppeCompliancePct: avg(snaps.map((s) => s.ppePct)),
        roadSpeedCompliancePct: avg(snaps.map((s) => s.roadSpeedPct)),
        movementEthicsPct: avg(snaps.map((s) => s.movementEthicsPct)),
        hazardSafetyPct: avg(snaps.map((s) => s.hazardSafetyPct)),
        totalIncidents: incidentRows.length,
        openIncidents: incidentRows.filter((i) => i.status === "OPEN").length,
        criticalIncidents: incidentRows.filter((i) => i.severity === "CRITICAL").length,
        totalAnprCaptures: anprRows.length,
        verifiedPlates: anprRows.filter((a) => a.verified).length,
        peakSpeedKmh: Number(peakSpeed.toFixed(1)),
        onlineCameras: cams.filter((c) => c.status === "online").length,
        totalCameras: cams.length,
        evidenceCaptures: captures.length,
      },
      timeSeries: snaps.map((s) => ({
        id: s.id,
        label: new Date(s.recordedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        overallPct: s.overallPct,
        ppePct: s.ppePct,
        roadSpeedPct: s.roadSpeedPct,
        movementEthicsPct: s.movementEthicsPct,
        hazardSafetyPct: s.hazardSafetyPct,
        peopleCount: s.peopleCount,
        carsCount: s.carsCount,
        bikesCount: s.bikesCount,
        trucksCount: s.trucksCount,
        peakSpeedKmh: s.peakSpeedKmh,
      })),
      byCategory: Array.from(byCategory.entries()).map(([category, count]) => ({ category, count })),
      bySeverity: ["CRITICAL", "HIGH", "WARNING", "INFO"].map((severity) => ({
        severity,
        count: bySeverity.get(severity) ?? 0,
      })),
      topViolations: Array.from(byViolation.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([violationType, count]) => ({ violationType, count })),
      perCamera: Array.from(perCameraIncidents.entries())
        .map(([cameraName, count]) => ({
          cameraName,
          incidents: count,
          compliancePct: avg(perCameraCompliance.get(cameraName) ?? []),
        }))
        .sort((a, b) => b.incidents - a.incidents),
    });
  } catch (err) {
    console.error("GET /api/analytics failed:", err);
    return NextResponse.json({ error: "Failed to load analytics." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    const parsed = snapshotSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid compliance telemetry snapshot." }, { status: 400 });
    }

    const [snapshot] = await db
      .insert(complianceSnapshots)
      .values({ ...parsed.data, cameraId: parsed.data.cameraId ?? null })
      .returning();

    return NextResponse.json({ snapshot }, { status: 201 });
  } catch (err) {
    console.error("POST /api/analytics failed:", err);
    return NextResponse.json({ error: "Failed to record telemetry snapshot." }, { status: 500 });
  }
}
