/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { and, desc, eq, gt } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db, sessions } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";

export const dynamic = "force-dynamic";

/** GET — List active sessions for the currently authenticated user. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const rows = await db
      .select({
        id: sessions.id,
        createdAt: sessions.createdAt,
        expiresAt: sessions.expiresAt,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, auth.user.id), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.createdAt));

    return NextResponse.json({ ok: true, count: rows.length, sessions: rows });
  } catch (err) {
    console.error("GET /api/auth/sessions failed:", err);
    return NextResponse.json({ error: "Failed to load active sessions." }, { status: 500 });
  }
}

/** DELETE — Revoke a specific session (?id=N) or all sessions for current user (?all=true). */
export async function DELETE(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const revokeAll = req.nextUrl.searchParams.get("all") === "true";
    const idParam = Number(req.nextUrl.searchParams.get("id") || 0);

    if (revokeAll) {
      await db.delete(sessions).where(eq(sessions.userId, auth.user.id));
      await appendTamperProofAudit("SESSIONS_REVOKED_ALL", auth.user.name, { userId: auth.user.id });
      return NextResponse.json({ ok: true, revokedAll: true });
    }
    if (!Number.isInteger(idParam) || idParam <= 0) {
      return NextResponse.json({ error: "Provide ?id=<sessionId> or ?all=true" }, { status: 400 });
    }
    await db.delete(sessions).where(and(eq(sessions.id, idParam), eq(sessions.userId, auth.user.id)));
    await appendTamperProofAudit("SESSION_REVOKED", auth.user.name, { sessionId: idParam });
    return NextResponse.json({ ok: true, revokedId: idParam });
  } catch (err) {
    console.error("DELETE /api/auth/sessions failed:", err);
    return NextResponse.json({ error: "Failed to revoke session." }, { status: 500 });
  }
}
