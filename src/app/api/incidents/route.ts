/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import crypto from "crypto";
import { and, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { z } from "zod";
import { anprLogs, db, incidents } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { requireOwnerFullAccess } from "@/lib/owner-access";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().min(1).max(140),
  mode: z.enum(["ALL", "CONSTRUCTION_PPE", "ROAD_ETHICS"]).default("ALL"),
  category: z.enum(["PPE", "ROAD_TRAFFIC", "UNETHICAL_MOVEMENT", "SITE_HAZARD", "ANPR"]).default("ROAD_TRAFFIC"),
  violationType: z.string().trim().min(2).max(80),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(4000),
  severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).default("WARNING"),
  trackId: z.number().int().nullable().optional(),
  confidence: z.number().min(0).max(1).default(0.9),
  speedKmh: z.number().min(0).max(300).nullable().optional(),
  speedLimitKmh: z.number().min(0).max(200).nullable().optional(),
  licensePlate: z.string().trim().max(32).nullable().optional(),
  plateConfidence: z.number().min(0).max(1).nullable().optional(),
  overallCompliancePct: z.number().min(0).max(100).default(85),
  evidenceUrl: z.string().max(2_000_000).nullable().optional(),
  vehicleType: z.enum(["car", "motorcycle", "truck", "bus"]).default("car"),
  isSimulation: z.boolean().default(false),
});

const SEVERITIES = ["INFO", "WARNING", "HIGH", "CRITICAL"] as const;
const CATEGORIES = ["PPE", "ROAD_TRAFFIC", "UNETHICAL_MOVEMENT", "SITE_HAZARD", "ANPR"] as const;
const STATUSES = ["OPEN", "ACKNOWLEDGED", "IN_REVIEW", "RESOLVED"] as const;

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    const params = new URL(request.url).searchParams;
    const severity = params.get("severity");
    const category = params.get("category");
    const status = params.get("status");
    const cameraId = params.get("cameraId");
    const search = params.get("search")?.trim();
    const limit = Math.min(300, Math.max(10, Number(params.get("limit") ?? 120)));

    const filters: SQL[] = [];
    if (severity && severity !== "ALL" && (SEVERITIES as readonly string[]).includes(severity)) {
      filters.push(eq(incidents.severity, severity as (typeof SEVERITIES)[number]));
    }
    if (category && category !== "ALL" && (CATEGORIES as readonly string[]).includes(category)) {
      filters.push(eq(incidents.category, category as (typeof CATEGORIES)[number]));
    }
    if (status && status !== "ALL" && (STATUSES as readonly string[]).includes(status)) {
      filters.push(eq(incidents.status, status as (typeof STATUSES)[number]));
    }
    if (cameraId && cameraId !== "ALL" && Number.isInteger(Number(cameraId))) {
      filters.push(eq(incidents.cameraId, Number(cameraId)));
    }
    if (search) {
      const like = `%${search}%`;
      filters.push(
        or(
          ilike(incidents.title, like),
          ilike(incidents.violationType, like),
          ilike(incidents.incidentCode, like),
          ilike(incidents.licensePlate, like),
          ilike(incidents.cameraName, like),
          ilike(incidents.notes, like)
        )!
      );
    }

    const rows = await db
      .select()
      .from(incidents)
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(incidents.createdAt))
      .limit(limit);

    return NextResponse.json({ incidents: rows });
  } catch (err) {
    console.error("GET /api/incidents failed:", err);
    return NextResponse.json({ error: "Failed to load incidents." }, { status: 500 });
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
        { error: "Invalid incident payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const code = `INC-${new Date().getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const [created] = await db
      .insert(incidents)
      .values({
        incidentCode: code,
        cameraId: data.cameraId ?? null,
        cameraName: data.cameraName,
        mode: data.mode,
        category: data.category,
        violationType: data.violationType,
        title: data.title,
        description: data.description,
        severity: data.severity,
        status: "OPEN",
        trackId: data.trackId ?? null,
        confidence: data.confidence,
        speedKmh: data.speedKmh ?? null,
        speedLimitKmh: data.speedLimitKmh ?? null,
        licensePlate: data.licensePlate ?? null,
        plateConfidence: data.plateConfidence ?? null,
        overallCompliancePct: data.overallCompliancePct,
        evidenceUrl: data.evidenceUrl ?? null,
        isSimulation: data.isSimulation,
      })
      .returning();

    let anprRecord = null;
    const plate = data.licensePlate?.trim().toUpperCase();
    if (plate && plate.length >= 3) {
      const [row] = await db
        .insert(anprLogs)
        .values({
          plateNumber: plate,
          vehicleType: data.vehicleType,
          violationType: data.violationType,
          speedKmh: data.speedKmh ?? 0,
          speedLimitKmh: data.speedLimitKmh ?? 60,
          ocrConfidence: data.plateConfidence ?? 0.91,
          cameraId: data.cameraId ?? null,
          cameraName: data.cameraName,
          incidentId: created.id,
          plateCropUrl: data.evidenceUrl ?? null,
          verified: false,
        })
        .returning();
      anprRecord = row ?? null;
    }

    await writeAudit(
      auth.user.name,
      "incident.create",
      code,
      `${data.severity} ${data.violationType}${plate ? ` • ANPR ${plate}` : ""}${
        data.speedKmh ? ` • ${data.speedKmh.toFixed(1)} km/h` : ""
      }`,
      data.severity === "CRITICAL" ? "critical" : data.severity === "HIGH" ? "warning" : "info"
    );

    return NextResponse.json({ incident: created, anprLog: anprRecord }, { status: 201 });
  } catch (err) {
    console.error("POST /api/incidents failed:", err);
    return NextResponse.json({ error: "Failed to log incident." }, { status: 500 });
  }
}

/** DELETE ?all=1 — Admin: clears all incidents with audit logging. */
export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;
    const all = new URL(request.url).searchParams.get("all") === "1";
    if (!all) {
      return NextResponse.json({ error: "Use DELETE /api/incidents/<id> for single deletion or ?all=1 to clear all." }, { status: 400 });
    }
    const ownerCheck = await requireOwnerFullAccess(auth.user);
    if (!ownerCheck.ok) return ownerCheck.response;
    await db.delete(incidents);
    await writeAudit(auth.user.name, "incident.clear_all", "all", "Cleared all incident records", "warning");
    return NextResponse.json({ ok: true, cleared: true });
  } catch (err) {
    console.error("DELETE /api/incidents failed:", err);
    return NextResponse.json({ error: "Failed to clear incidents." }, { status: 500 });
  }
}
