/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { cyberBlockedIps, cyberEvents, db, featureFlags } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { appendTamperProofAudit, runCyberSelfTest, verifyAuditChainIntegrity } from "@/lib/cyber-shield";
import { ensureFeatureFlags } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    await ensureFeatureFlags();
    const [events, blocked, chain, lockdownRow] = await Promise.all([
      db.select().from(cyberEvents).orderBy(desc(cyberEvents.id)).limit(80),
      db.select().from(cyberBlockedIps).orderBy(desc(cyberBlockedIps.createdAt)),
      verifyAuditChainIntegrity(),
      db.select().from(featureFlags).where(eq(featureFlags.flagKey, "cyber_lockdown_mode")).limit(1),
    ]);

    return NextResponse.json({
      events,
      blocked,
      auditIntegrity: chain,
      lockdownActive: Boolean(lockdownRow[0]?.enabled),
    });
  } catch (err) {
    console.error("GET /api/cyber-shield failed:", err);
    return NextResponse.json({ error: "Failed to load Cyber Shield telemetry." }, { status: 500 });
  }
}

/** POST — Toggle EMERGENCY DEFCON-1 Lockdown or run 1-click Simulate Attack Self-Test (Admin only). */
export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const body = (await req.json().catch(() => ({}))) as { lockdown?: boolean; action?: string };
    if (body.action === "self_test") {
      const report = await runCyberSelfTest(auth.user.name);
      return NextResponse.json(report);
    }
    if (typeof body.lockdown !== "boolean") {
      return NextResponse.json({ error: "Provide boolean lockdown or action: 'self_test'." }, { status: 400 });
    }

    await ensureFeatureFlags();
    await db
      .update(featureFlags)
      .set({ enabled: body.lockdown, updatedBy: auth.user.name, updatedAt: new Date() })
      .where(eq(featureFlags.flagKey, "cyber_lockdown_mode"));

    await appendTamperProofAudit(
      body.lockdown ? "DEFCON1_LOCKDOWN_ENGAGED" : "DEFCON1_LOCKDOWN_RELEASED",
      auth.user.name,
      { lockdown: body.lockdown },
    );

    return NextResponse.json({ ok: true, lockdownActive: body.lockdown });
  } catch (err) {
    console.error("POST /api/cyber-shield failed:", err);
    return NextResponse.json({ error: "Failed to toggle lockdown." }, { status: 500 });
  }
}

/** DELETE — Unban a quarantined IP (Admin only). */
export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const ip = req.nextUrl.searchParams.get("ip")?.trim() || "";
    if (!ip) return NextResponse.json({ error: "ip query parameter required." }, { status: 400 });

    await db.delete(cyberBlockedIps).where(eq(cyberBlockedIps.ip, ip));
    await appendTamperProofAudit("IP_UNBANNED", auth.user.name, { ip });
    return NextResponse.json({ ok: true, unbanned: ip });
  } catch (err) {
    console.error("DELETE /api/cyber-shield failed:", err);
    return NextResponse.json({ error: "Failed to unban IP." }, { status: 500 });
  }
}
