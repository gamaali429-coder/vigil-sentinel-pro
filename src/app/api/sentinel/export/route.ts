/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { sentinelIncidents } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
}

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!["admin", "supervisor"].includes(user.role)) {
    return Response.json({ error: "Operator role required for export." }, { status: 403 });
  }

  const includeEvidence = new URL(request.url).searchParams.get("evidence") === "1";
  const rows = await db
    .select()
    .from(sentinelIncidents)
    .orderBy(desc(sentinelIncidents.createdAt))
    .limit(5000);

  const header = [
    "id", "timestamp", "camera_id", "camera_name", "violation_type", "severity",
    "mode", "track_id", "plate_number", "speed_kmh", "compliance_pct",
    "scene_tags", "vlm_verdict", "evidence_sha256", "operator_note",
  ];
  if (includeEvidence) header.push("evidence_data_url");

  const lines = [header.map(cell).join(",")];
  for (const row of rows) {
    const values: unknown[] = [
      row.id,
      row.createdAt.toISOString(),
      row.cameraId ?? "",
      row.cameraName,
      row.violationType,
      row.severity,
      row.mode,
      row.trackId,
      row.plateNumber,
      row.speedKmh.toFixed(1),
      row.compliancePct.toFixed(1),
      row.sceneTags,
      row.vlmVerdict,
      row.evidenceSha256,
      row.operatorNote,
    ];
    if (includeEvidence) values.push(row.evidence ?? "");
    lines.push(values.map(cell).join(","));
  }

  await writeAudit(user.name, "sentinel.export.csv", `${rows.length} incidents`);

  return new Response(`\uFEFF${lines.join("\r\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="world_sentinel_${new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, "-")}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
