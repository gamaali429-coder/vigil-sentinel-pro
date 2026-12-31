/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, voiceprints } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function bridgeSecret(): string {
  return (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
}

const EnrollSchema = z.object({
  memberCode: z.string().min(1).max(64),
  fullName: z.string().min(2).max(160),
  department: z.string().max(120).default("General"),
  role: z.string().max(64).default("Student"),
  samplesBase64: z.array(z.string().min(10)).min(1).max(10),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const rows = await db.select().from(voiceprints).orderBy(desc(voiceprints.updatedAt));
    return NextResponse.json({ ok: true, voiceprints: rows });
  } catch (err) {
    console.error("GET /api/voiceprints failed:", err);
    return NextResponse.json({ error: "Failed to load voiceprints." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = EnrollSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid voiceprint payload." }, { status: 400 });
    }
    const d = parsed.data;

    const secret = bridgeSecret();
    const upstream = await fetch(`${bridgeUrl()}/sound/voiceprints`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(secret ? { "X-Service-Secret": secret } : {}) },
      body: JSON.stringify({
        member_code: d.memberCode,
        full_name: d.fullName,
        department: d.department,
        role: d.role,
        samples_base64: d.samplesBase64,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: `Python voiceprint engine returned HTTP ${upstream.status}` }, { status: 502 });
    }
    const pyRes = (await upstream.json()) as { samples_added?: number; index_stats?: { index_type?: string } };

    const [row] = await db
      .insert(voiceprints)
      .values({
        memberCode: d.memberCode,
        fullName: d.fullName,
        department: d.department,
        role: d.role,
        sampleCount: Number(pyRes.samples_added ?? d.samplesBase64.length),
        embeddingRef: pyRes.index_stats?.index_type || "faiss_128d",
      })
      .onConflictDoUpdate({
        target: voiceprints.memberCode,
        set: {
          fullName: d.fullName,
          department: d.department,
          role: d.role,
          sampleCount: Number(pyRes.samples_added ?? d.samplesBase64.length),
          embeddingRef: pyRes.index_stats?.index_type || "faiss_128d",
          updatedAt: new Date(),
        },
      })
      .returning();

    await appendTamperProofAudit("VOICEPRINT_ENROLLED", auth.user.name, { memberCode: d.memberCode, fullName: d.fullName });
    return NextResponse.json({ ok: true, voiceprint: row }, { status: 201 });
  } catch (err) {
    console.error("POST /api/voiceprints failed:", err);
    return NextResponse.json({ error: "Failed to enroll voiceprint." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const code = req.nextUrl.searchParams.get("memberCode")?.trim() || "";
    if (!code) return NextResponse.json({ error: "memberCode required." }, { status: 400 });

    await db.delete(voiceprints).where(eq(voiceprints.memberCode, code));
    const secret = bridgeSecret();
    await fetch(`${bridgeUrl()}/sound/voiceprints/${encodeURIComponent(code)}`, {
      method: "DELETE",
      headers: secret ? { "X-Service-Secret": secret } : {},
      signal: AbortSignal.timeout(4000),
    }).catch(() => undefined);

    return NextResponse.json({ ok: true, deleted: code });
  } catch (err) {
    console.error("DELETE /api/voiceprints failed:", err);
    return NextResponse.json({ error: "Failed to delete voiceprint." }, { status: 500 });
  }
}
