/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/auth";
import { computeComplianceAnalytics, type ComplianceWindow } from "@/lib/compliance-analytics";
import { sanitizeCsvCell } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const ALLOWED_WINDOWS = new Set<ComplianceWindow>(["live", "daily", "weekly", "monthly"]);

export async function GET(request: Request) {
  try {
    const auth = await requireCapability("export.csv");
    if ("response" in auth) return auth.response;

    const rawWin = (new URL(request.url).searchParams.get("window") ?? "daily").toLowerCase() as ComplianceWindow;
    const window: ComplianceWindow = ALLOWED_WINDOWS.has(rawWin) ? rawWin : "daily";
    const report = await computeComplianceAnalytics(window);

    const lines = [
      [
        "timestamp",
        "domain",
        "rule_code",
        "camera_name",
        "track_id",
        "compliant",
        "missing_items",
        "hazard_type",
        "severity",
        "confidence_pct",
        "vlm_verified",
        "entity_or_plate",
        "vlm_summary",
      ]
        .map(sanitizeCsvCell)
        .join(","),
    ];

    for (const ev of report.recentEvents) {
      lines.push(
        [
          ev.createdAt,
          ev.domain,
          ev.ruleCode,
          ev.cameraName,
          ev.trackId,
          ev.isCompliant ? "COMPLIANT" : "VIOLATION",
          ev.missingItems.join(" | "),
          ev.hazardType,
          ev.severity,
          `${Math.round(ev.confidence * 100)}%`,
          ev.vlmVerified ? "YES" : "NO",
          ev.plateOrEntity,
          ev.vlmSummary,
        ]
          .map(sanitizeCsvCell)
          .join(","),
      );
    }

    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vigil-compliance-${window}-${stamp}.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/compliance/export failed:", err);
    return NextResponse.json({ error: "Compliance CSV export failed." }, { status: 500 });
  }
}
