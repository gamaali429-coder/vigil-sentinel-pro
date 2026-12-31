/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ensureSeeded } from "@/db/seed";
import { dispatchMultiChannelAlert } from "@/lib/alert-dispatcher";
import { requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";

export const dynamic = "force-dynamic";

const DispatchSchema = z.object({
  title: z.string().min(2).max(160),
  message: z.string().min(2).max(800),
  severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).default("HIGH"),
  zone: z.string().max(120).default("Command Center"),
  channels: z.array(z.enum(["sse", "telegram", "webhook"])).optional(),
});

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = DispatchSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid alert payload." }, { status: 400 });
    }
    const d = parsed.data;
    const outcome = await dispatchMultiChannelAlert({
      key: `manual_${Date.now()}`,
      title: d.title,
      message: d.message,
      severity: d.severity,
      zone: d.zone,
      cooldownSec: 0,
      channels: d.channels,
    });
    await appendTamperProofAudit("ALERT_DISPATCHED", auth.user.name, { title: d.title, severity: d.severity, results: outcome.results });
    return NextResponse.json({ ok: true, ...outcome });
  } catch (err) {
    console.error("POST /api/alerts/dispatch failed:", err);
    return NextResponse.json({ error: "Failed to dispatch alert." }, { status: 500 });
  }
}
