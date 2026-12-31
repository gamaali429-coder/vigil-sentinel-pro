/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { complianceEvents, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { computeComplianceAnalytics, type ComplianceWindow } from "@/lib/compliance-analytics";
import { hasValidBridgeKey, hasValidVisionServiceSecret } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const ALLOWED_WINDOWS = new Set<ComplianceWindow>(["live", "daily", "weekly", "monthly"]);

const eventSchema = z.object({
  domain: z.enum(["traffic", "ppe", "chemical", "animal", "hazard"]),
  ruleCode: z.string().trim().min(2).max(80),
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().max(140).default("Live Camera"),
  trackId: z.union([z.string(), z.number()]).transform((v) => String(v)).default("track-0"),
  isCompliant: z.boolean(),
  missingItems: z.array(z.string().max(64)).max(20).optional().default([]),
  hazardType: z.string().max(64).optional().default(""),
  severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).optional().default("INFO"),
  confidence: z.number().min(0).max(1).optional().default(0.9),
  vlmVerified: z.boolean().optional().default(false),
  vlmSummary: z.string().max(500).optional().default(""),
  plateOrEntity: z.string().max(120).optional().default(""),
  evidenceFile: z.string().max(240).nullable().optional(),
});

const batchSchema = z.object({
  events: z.array(eventSchema).min(1).max(60),
});

/** GET — Track-deduplicated Traffic, PPE, Chemical, Animal & Hazard % scores. */
export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const rawWin = (new URL(request.url).searchParams.get("window") ?? "daily").toLowerCase() as ComplianceWindow;
    const window: ComplianceWindow = ALLOWED_WINDOWS.has(rawWin) ? rawWin : "daily";
    const data = await computeComplianceAnalytics(window);
    return NextResponse.json(data);
  } catch (err) {
    console.error("GET /api/compliance failed:", err);
    return NextResponse.json({ error: "Failed to compute compliance analytics." }, { status: 500 });
  }
}

/** POST — Record real track-deduplicated rule/hazard evaluations from live cameras or Python bridge. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidVisionServiceSecret(request) && !hasValidBridgeKey(request)) {
      const auth = await requireRoles(["admin", "organizer"]);
      if ("response" in auth) return auth.response;
    }

    const raw = await request.json().catch(() => ({}));
    const single = eventSchema.safeParse(raw);
    const batch = batchSchema.safeParse(raw);
    const list = single.success ? [single.data] : batch.success ? batch.data.events : null;

    if (!list) {
      return NextResponse.json({ error: "Invalid compliance event payload." }, { status: 400 });
    }

    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hourKey = `${dateKey}T${String(now.getHours()).padStart(2, "0")}`;

    await db.insert(complianceEvents).values(
      list.map((ev) => ({
        domain: ev.domain,
        ruleCode: ev.ruleCode,
        cameraId: ev.cameraId ?? null,
        cameraName: ev.cameraName,
        trackId: ev.trackId,
        isCompliant: ev.isCompliant,
        missingItemsJson: ev.missingItems,
        hazardType: ev.hazardType,
        severity: ev.isCompliant ? "INFO" : ev.severity,
        confidence: ev.confidence,
        vlmVerified: ev.vlmVerified,
        vlmSummary: ev.vlmSummary,
        plateOrEntity: ev.plateOrEntity,
        evidenceFile: ev.evidenceFile ?? null,
        dateKey,
        hourKey,
      })),
    );

    return NextResponse.json({ ok: true, recorded: list.length }, { status: 201 });
  } catch (err) {
    console.error("POST /api/compliance failed:", err);
    return NextResponse.json({ error: "Failed to record compliance events." }, { status: 500 });
  }
}
