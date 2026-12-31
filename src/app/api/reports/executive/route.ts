/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { attendanceDailyLogs, auditChain, complianceEvents, cyberEvents, db, sectorConfig, soundEvents, voiceprints } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { verifyAuditChainIntegrity } from "@/lib/cyber-shield";
import { buildExecutivePdfBytes } from "@/lib/executive-report";

export const dynamic = "force-dynamic";

function visionUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function visionSecret(): string {
  return (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
}

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer", "viewer"]);
    if ("response" in auth) return auth.response;

    const format = (req.nextUrl.searchParams.get("format") || "pdf").toLowerCase();
    const [compRows, attRows, cyberRows, lastAudit, integrity, sCfg, sndRows, vpRows] = await Promise.all([
      db.select().from(complianceEvents).orderBy(desc(complianceEvents.id)).limit(120),
      db.select().from(attendanceDailyLogs).orderBy(desc(attendanceDailyLogs.id)).limit(120),
      db.select().from(cyberEvents).orderBy(desc(cyberEvents.id)).limit(80),
      db.select().from(auditChain).orderBy(desc(auditChain.id)).limit(1),
      verifyAuditChainIntegrity(),
      db.select().from(sectorConfig).where(eq(sectorConfig.id, 1)).limit(1),
      db.select().from(soundEvents).orderBy(desc(soundEvents.id)).limit(120),
      db.select().from(voiceprints),
    ]);

    const totalComp = compRows.length;
    const compliantCount = compRows.filter((r) => r.isCompliant).length;
    const overallPct = totalComp === 0 ? 100 : Number(((compliantCount / totalComp) * 100).toFixed(1));
    const presentCount = attRows.filter((r) => r.status !== "ABSENT").length;
    const attPct = attRows.length === 0 ? 100 : Number(((presentCount / attRows.length) * 100).toFixed(1));
    const latestHash = lastAudit[0]?.entryHash || "GENESIS_VIGIL_SENTINEL_2026";
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);

    const reportPayload = {
      generatedAt: new Date().toISOString(),
      sectorLabel: (sCfg[0]?.activeSectorKey || "education").toUpperCase(),
      organizationName: sCfg[0]?.organizationName || "Vigil Sentinel Enterprise",
      auditChainHash: latestHash,
      auditChainIntact: integrity.intact,
      kpis: {
        "Overall Compliance %": `${overallPct}%`,
        "Compliance Evaluations": totalComp,
        "Attendance Rate %": `${attPct}%`,
        "Attendance Logs": attRows.length,
        "Cyber Events Logged": cyberRows.length,
        "Audit Chain Blocks": integrity.checked,
        "Sound Events (24h)": sndRows.length,
        "Audio-Visual Fusions": sndRows.filter((s) => s.visualFusionConfirmed).length,
        "Voiceprints Enrolled": vpRows.length,
      },
      complianceEvents: compRows.map((c) => ({
        createdAt: c.createdAt.toISOString(),
        domain: c.domain,
        ruleCode: c.ruleCode,
        cameraName: c.cameraName,
        isCompliant: c.isCompliant,
        severity: c.severity,
        missingItems: c.missingItemsJson || [],
      })),
      attendanceLogs: attRows.map((a) => ({
        dateKey: a.dateKey,
        studentCode: a.studentCode,
        studentName: a.studentName,
        department: a.department,
        status: a.status,
        checkInAt: a.checkInAt?.toISOString() || "",
        checkOutAt: a.checkOutAt?.toISOString() || "",
        durationMinutes: a.durationMinutes,
      })),
      cyberEvents: cyberRows.map((e) => ({
        createdAt: e.createdAt.toISOString(),
        severity: e.severity,
        attackType: e.attackType,
        sourceIp: e.sourceIp,
        endpoint: e.endpoint,
        actionTaken: e.actionTaken,
      })),
    };

    if (format === "xlsx") {
      const secret = visionSecret();
      const res = await fetch(`${visionUrl()}/reports/executive`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(secret ? { "X-Service-Secret": secret } : {}),
        },
        body: JSON.stringify({
          format: "xlsx",
          sector_label: reportPayload.sectorLabel,
          audit_chain_hash: reportPayload.auditChainHash,
          kpis: reportPayload.kpis,
          compliance_events: reportPayload.complianceEvents,
          attendance_logs: reportPayload.attendanceLogs,
          cyber_events: reportPayload.cyberEvents,
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!res.ok) {
        return NextResponse.json({ error: `Python Excel generator returned HTTP ${res.status}` }, { status: 502 });
      }
      const data = (await res.json()) as { content_base64: string };
      const bytes = Buffer.from(data.content_base64, "base64");
      return new NextResponse(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="vigil-executive-audit-${stamp}.xlsx"`,
        },
      });
    }

    const pdfBytes = await buildExecutivePdfBytes(reportPayload);
    return new NextResponse(new Uint8Array(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="vigil-executive-audit-${stamp}.pdf"`,
      },
    });
  } catch (err) {
    console.error("GET /api/reports/executive failed:", err);
    return NextResponse.json({ error: "Failed to generate executive report." }, { status: 500 });
  }
}
