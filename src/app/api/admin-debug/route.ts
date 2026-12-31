/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextRequest, NextResponse } from "next/server";
import { ensureSeeded } from "@/db/seed";
import { extractClientIp, logCyberIncident } from "@/lib/cyber-shield";
import { isFlagEnabled } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

async function trap(req: NextRequest) {
  await ensureSeeded();
  const ip = extractClientIp(req);
  if (await isFlagEnabled("cyber_honeypot_trap", true)) {
    await logCyberIncident({
      severity: "CRITICAL",
      attackType: "honeypot_probe",
      sourceIp: ip,
      endpoint: "/api/admin-debug",
      actionTaken: "QUARANTINED_PERMANENT",
      payloadSample: req.headers.get("user-agent") || "scanner",
      autoQuarantineMinutes: -1, // Permanent ban
    });
  }
  return NextResponse.json({ error: "Access Denied" }, { status: 403 });
}

export async function GET(req: NextRequest) {
  return trap(req);
}

export async function POST(req: NextRequest) {
  return trap(req);
}
