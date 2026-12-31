/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { anprLogs, db, incidents, ppeReviews, complianceSnapshots } from "@/db";
import { ensureSeeded } from "@/db/seed";

import { requireCapability } from "@/lib/auth";
import { sanitizeCsvCell } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const row = (cells: unknown[]): string => cells.map(sanitizeCsvCell).join(",");
const stamp = (): string => new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireCapability("export.csv");
    if ("response" in auth) return auth.response;
    const format = (new URL(request.url).searchParams.get("format") ?? "csv").toLowerCase();

    const [incidentRows, anprRows, ppeRows, snapRows] = await Promise.all([
      db.select().from(incidents).orderBy(desc(incidents.createdAt)).limit(500),
      db.select().from(anprLogs).orderBy(desc(anprLogs.createdAt)).limit(500),
      db.select().from(ppeReviews).orderBy(desc(ppeReviews.createdAt)).limit(200),
      db.select().from(complianceSnapshots).orderBy(desc(complianceSnapshots.recordedAt)).limit(120),
    ]);

    if (format === "json") {
      const avg = (values: number[]) =>
        values.length === 0 ? 100 : Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));

      return new NextResponse(
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            system: "VigiAI Sentinel Pro — Safety, Speed, PPE & ANPR Command Center",
            averageCompliancePercentages: {
              overallPct: avg(snapRows.map((s) => s.overallPct)),
              ppeSafetyPct: avg(snapRows.map((s) => s.ppePct)),
              roadAndSpeedPct: avg(snapRows.map((s) => s.roadSpeedPct)),
              movementEthicsPct: avg(snapRows.map((s) => s.movementEthicsPct)),
              constructionHazardPct: avg(snapRows.map((s) => s.hazardSafetyPct)),
            },
            totals: {
              incidents: incidentRows.length,
              anprCaptures: anprRows.length,
              ppeReviews: ppeRows.length,
              telemetrySnapshots: snapRows.length,
            },
            incidents: incidentRows,
            anprLogs: anprRows,
            ppeReviews: ppeRows,
          },
          null,
          2
        ),
        {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="vigilai-audit-report-${stamp()}.json"`,
          },
        }
      );
    }

    if (format === "anpr_csv") {
      const lines = [
        row([
          "timestamp",
          "plate_number",
          "vehicle_type",
          "violation_type",
          "speed_kmh",
          "speed_limit_kmh",
          "over_limit_kmh",
          "ocr_confidence_pct",
          "camera_name",
          "linked_incident_id",
          "verified",
        ]),
      ];
      for (const r of anprRows) {
        lines.push(
          row([
            r.createdAt.toISOString(),
            r.plateNumber,
            r.vehicleType,
            r.violationType,
            r.speedKmh.toFixed(1),
            r.speedLimitKmh.toFixed(1),
            (r.speedKmh - r.speedLimitKmh).toFixed(1),
            (r.ocrConfidence * 100).toFixed(1),
            r.cameraName,
            r.incidentId ?? "",
            r.verified ? "VERIFIED" : "UNVERIFIED",
          ])
        );
      }
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="vigilai-anpr-plates-${stamp()}.csv"`,
        },
      });
    }

    if (format === "ppe_csv") {
      const lines = [
        row(["timestamp", "worker_label", "scenario", "compliance_pct", "reviewed_by", "missing_required_items", "notes"]),
      ];
      for (const r of ppeRows) {
        const missing = Object.entries(r.itemsJson)
          .filter(([, s]) => s.required && !(s.manualStatus === "verified" || s.aiStatus === "detected"))
          .map(([k]) => k);
        lines.push(
          row([
            r.createdAt.toISOString(),
            r.workerLabel,
            r.scenario,
            r.compliancePct.toFixed(1),
            r.reviewedBy,
            missing.join(" | "),
            r.notes,
          ])
        );
      }
      return new NextResponse(lines.join("\n"), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="vigilai-ppe-audit-${stamp()}.csv"`,
        },
      });
    }

    const lines = [
      row([
        "timestamp",
        "incident_code",
        "camera_name",
        "mode",
        "category",
        "violation_type",
        "severity",
        "status",
        "track_id",
        "speed_kmh",
        "speed_limit_kmh",
        "license_plate_anpr",
        "plate_confidence_pct",
        "overall_compliance_pct",
        "assigned_to",
        "acknowledged_by",
        "notes",
        "source_mode",
      ]),
    ];
    for (const r of incidentRows) {
      lines.push(
        row([
          r.createdAt.toISOString(),
          r.incidentCode,
          r.cameraName,
          r.mode,
          r.category,
          r.violationType,
          r.severity,
          r.status,
          r.trackId ?? "",
          r.speedKmh !== null ? r.speedKmh.toFixed(1) : "",
          r.speedLimitKmh !== null ? r.speedLimitKmh.toFixed(1) : "",
          r.licensePlate ?? "",
          r.plateConfidence !== null ? (r.plateConfidence * 100).toFixed(1) : "",
          r.overallCompliancePct.toFixed(1),
          r.assignedTo ?? "",
          r.acknowledgedBy ?? "",
          r.notes,
          r.isSimulation ? "SIMULATION" : "LIVE_CAMERA",
        ])
      );
    }

    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vigilai-safety-audit-${stamp()}.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/reports/export failed:", err);
    return NextResponse.json({ error: "Failed to generate report." }, { status: 500 });
  }
}
