/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { attendanceSchedules, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const scheduleSchema = z.object({
  name: z.string().trim().min(2).max(140),
  groupType: z.enum(["student", "office", "workplace", "restaurant", "visitor"]).default("student"),
  groupName: z.string().trim().max(120).optional().default(""),
  dayOfWeek: z.string().trim().max(16).default("all"), // all | 1..7
  expectedArrivalTime: z.string().regex(/^\d{2}:\d{2}$/),
  lateAfterMinutes: z.number().int().min(0).max(240).default(15),
  absentAfterMinutes: z.number().int().min(1).max(720).default(60),
  active: z.boolean().optional().default(true),
});

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const schedules = await db
      .select()
      .from(attendanceSchedules)
      .orderBy(asc(attendanceSchedules.groupType), asc(attendanceSchedules.name));
    return NextResponse.json({ schedules, total: schedules.length });
  } catch (err) {
    console.error("GET /api/attendance/schedules failed:", err);
    return NextResponse.json({ error: "Failed to load attendance schedules." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = scheduleSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid schedule configuration.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [created] = await db
      .insert(attendanceSchedules)
      .values({ ...parsed.data, updatedBy: auth.user.name, updatedAt: new Date() })
      .returning();

    await writeAudit(
      auth.user.name,
      "attendance.schedule.create",
      created!.name,
      `${created!.groupType} ${created!.groupName} · ${created!.expectedArrivalTime} (+${created!.lateAfterMinutes}m late, +${created!.absentAfterMinutes}m absent)`,
      "info",
    );
    return NextResponse.json({ schedule: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/attendance/schedules failed:", err);
    return NextResponse.json({ error: "Failed to create schedule." }, { status: 500 });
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
      return NextResponse.json({ error: "Valid schedule id is required." }, { status: 400 });
    }

    const parsed = scheduleSchema.partial().safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid schedule patch.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [updated] = await db
      .update(attendanceSchedules)
      .set({ ...parsed.data, updatedBy: auth.user.name, updatedAt: new Date() })
      .where(eq(attendanceSchedules.id, id))
      .returning();

    if (!updated) return NextResponse.json({ error: "Schedule not found." }, { status: 404 });
    await writeAudit(auth.user.name, "attendance.schedule.update", updated.name, "", "info");
    return NextResponse.json({ schedule: updated });
  } catch (err) {
    console.error("PATCH /api/attendance/schedules failed:", err);
    return NextResponse.json({ error: "Failed to update schedule." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const id = Number(new URL(request.url).searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid schedule id is required." }, { status: 400 });
    }

    const [removed] = await db
      .delete(attendanceSchedules)
      .where(eq(attendanceSchedules.id, id))
      .returning({ id: attendanceSchedules.id, name: attendanceSchedules.name });
    if (!removed) return NextResponse.json({ error: "Schedule not found." }, { status: 404 });

    await writeAudit(auth.user.name, "attendance.schedule.delete", removed.name, "", "warning");
    return NextResponse.json({ ok: true, id: removed.id });
  } catch (err) {
    console.error("DELETE /api/attendance/schedules failed:", err);
    return NextResponse.json({ error: "Failed to delete schedule." }, { status: 500 });
  }
}
