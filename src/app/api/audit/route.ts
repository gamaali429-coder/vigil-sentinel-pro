/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireCapability, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  action: z.string().trim().min(2).max(120),
  target: z.string().trim().max(160).default(""),
  detail: z.string().trim().max(2000).default(""),
  level: z.enum(["info", "warning", "critical"]).default("info"),
});

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.audit");
    if ("response" in gate) return gate.response;
    const limit = Math.min(200, Math.max(10, Number(new URL(request.url).searchParams.get("limit") ?? 60)));
    const logs = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
    return NextResponse.json({ logs });
  } catch (err) {
    console.error("GET /api/audit failed:", err);
    return NextResponse.json({ error: "Failed to load audit trail." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const parsed = createSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid audit entry." }, { status: 400 });
    }
    const gate = await requireCapability("admin.audit");
    if ("response" in gate) return gate.response;
    await writeAudit(gate.user.name, parsed.data.action, parsed.data.target, parsed.data.detail, parsed.data.level);
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    console.error("POST /api/audit failed:", err);
    return NextResponse.json({ error: "Failed to write audit entry." }, { status: 500 });
  }
}
