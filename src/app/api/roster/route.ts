/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, rosterMembers } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const createSchema = z.object({
  memberCode: z.string().trim().min(1).max(64),
  fullName: z.string().trim().min(2).max(160),
  department: z.string().trim().max(120).default("General"),
  roleType: z.enum(["student", "employee"]).default("student"),
  groupType: z.enum(["student", "office", "workplace", "restaurant", "visitor"]).default("student"),
  groupName: z.string().trim().max(120).optional().default(""),
  consentGiven: z.boolean().default(false),
  shiftStart: z.string().regex(/^\d{2}:\d{2}$/).default("09:00"),
  shiftEnd: z.string().regex(/^\d{2}:\d{2}$/).default("17:00"),
  lateGraceMinutes: z.number().int().min(0).max(120).default(15),
  chemicalAuthorized: z.boolean().default(false),
});

async function syncBridgeConsent(memberCode: string, consentGiven: boolean): Promise<boolean> {
  try {
    const path = `/gallery/consent/${encodeURIComponent(memberCode)}`;
    const res = await fetch(`${bridgeUrl()}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildSignedBridgeHeaders("POST", path),
      },
      body: JSON.stringify({ consent_given: consentGiven }),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function deleteFromBridge(memberCode: string): Promise<boolean> {
  try {
    const path = `/gallery/${encodeURIComponent(memberCode)}`;
    const res = await fetch(`${bridgeUrl()}${path}`, {
      method: "DELETE",
      headers: buildSignedBridgeHeaders("DELETE", path),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const groupType = new URL(request.url).searchParams.get("groupType");
    const all = await db
      .select()
      .from(rosterMembers)
      .orderBy(asc(rosterMembers.groupType), asc(rosterMembers.department), asc(rosterMembers.fullName));

    const members =
      groupType && ["student", "office", "workplace", "restaurant", "visitor"].includes(groupType)
        ? all.filter((m) => m.groupType === groupType)
        : all;

    return NextResponse.json({
      members,
      total: members.length,
      counts: {
        student: all.filter((m) => m.groupType === "student").length,
        office: all.filter((m) => m.groupType === "office").length,
        workplace: all.filter((m) => m.groupType === "workplace").length,
        restaurant: all.filter((m) => m.groupType === "restaurant").length,
        visitor: all.filter((m) => m.groupType === "visitor").length,
        consented: all.filter((m) => m.consentGiven).length,
      },
    });
  } catch (err) {
    console.error("GET /api/roster failed:", err);
    return NextResponse.json({ error: "Failed to load roster." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid roster member.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const consentAt = parsed.data.consentGiven ? new Date() : null;
    const roleType = parsed.data.groupType === "student" ? "student" : "employee";

    const [created] = await db
      .insert(rosterMembers)
      .values({ ...parsed.data, roleType, consentAt })
      .onConflictDoUpdate({
        target: rosterMembers.memberCode,
        set: {
          fullName: parsed.data.fullName,
          department: parsed.data.department,
          roleType,
          groupType: parsed.data.groupType,
          groupName: parsed.data.groupName,
          consentGiven: parsed.data.consentGiven,
          consentAt,
          shiftStart: parsed.data.shiftStart,
          shiftEnd: parsed.data.shiftEnd,
          lateGraceMinutes: parsed.data.lateGraceMinutes,
          chemicalAuthorized: parsed.data.chemicalAuthorized,
          active: true,
        },
      })
      .returning();

    const bridgeSynced = await syncBridgeConsent(created!.memberCode, created!.consentGiven);

    await writeAudit(
      auth.user.name,
      "roster.upsert",
      `${created!.memberCode} (${created!.fullName})`,
      `${created!.groupType}/${created!.department} · consent=${created!.consentGiven} · ${created!.shiftStart}-${created!.shiftEnd}`,
      "info",
    );

    return NextResponse.json({ member: created, bridgeSynced }, { status: 201 });
  } catch (err) {
    console.error("POST /api/roster failed:", err);
    return NextResponse.json({ error: "Failed to save roster member." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid member id required." }, { status: 400 });
    }

    const parsed = createSchema.partial().safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid member update.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const patch: Record<string, unknown> = { ...parsed.data };
    if (typeof parsed.data.consentGiven === "boolean") {
      patch.consentAt = parsed.data.consentGiven ? new Date() : null;
    }
    if (parsed.data.groupType) {
      patch.roleType = parsed.data.groupType === "student" ? "student" : "employee";
    }

    const [updated] = await db
      .update(rosterMembers)
      .set(patch)
      .where(eq(rosterMembers.id, id))
      .returning();
    if (!updated) return NextResponse.json({ error: "Roster member not found." }, { status: 404 });

    const bridgeSynced =
      typeof parsed.data.consentGiven === "boolean"
        ? await syncBridgeConsent(updated.memberCode, updated.consentGiven)
        : false;

    await writeAudit(
      auth.user.name,
      "roster.update",
      `${updated.memberCode} (${updated.fullName})`,
      `consent=${updated.consentGiven}, group=${updated.groupType}`,
      "info",
    );

    return NextResponse.json({ member: updated, bridgeSynced });
  } catch (err) {
    console.error("PATCH /api/roster failed:", err);
    return NextResponse.json({ error: "Failed to update roster member." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid member id required." }, { status: 400 });
    }

    const [removed] = await db
      .delete(rosterMembers)
      .where(eq(rosterMembers.id, id))
      .returning({ id: rosterMembers.id, memberCode: rosterMembers.memberCode });
    if (!removed) return NextResponse.json({ error: "Roster member not found." }, { status: 404 });

    await deleteFromBridge(removed.memberCode);
    await writeAudit(auth.user.name, "roster.delete", removed.memberCode, "", "warning");
    return NextResponse.json({ ok: true, id: removed.id });
  } catch (err) {
    console.error("DELETE /api/roster failed:", err);
    return NextResponse.json({ error: "Failed to remove roster member." }, { status: 500 });
  }
}
