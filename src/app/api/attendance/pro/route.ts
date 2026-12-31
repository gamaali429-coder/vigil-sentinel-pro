/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { attendanceDailyLogs, attendancePolicy, db, rosterMembers, type ProAttendanceStatus } from "@/db";
import { ensureSeeded } from "@/db/seed";
import {
  classifyShiftAttendance,
  ensureAttendancePolicy,
  getProAttendanceDashboard,
  runAutoAbsentSweep,
  todayDateKey,
  type AttendancePeriod,
} from "@/lib/attendance-engine";
import { requireAuth, requireCapability, requireRoles, writeAudit } from "@/lib/auth";
import { isFlagEnabled } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

const ALLOWED_PERIODS = new Set<AttendancePeriod>(["daily", "weekly", "monthly"]);

const manualOverrideSchema = z.object({
  action: z.literal("manual_override").optional().default("manual_override"),
  studentCode: z.string().trim().min(1).max(64),
  studentName: z.string().trim().min(1).max(160),
  department: z.string().trim().max(120).optional().default("General"),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  checkInTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  checkOutTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  status: z
    .enum(["AUTO", "PRESENT", "LATE", "ABSENT", "EARLY_LEAVE", "OVERTIME", "EXCUSED", "ON_LEAVE"])
    .default("AUTO"),
  notes: z.string().trim().min(3, "A reason (min 3 characters) is required for every manual attendance edit.").max(500),
});

const sweepSchema = z.object({
  action: z.literal("auto_absent_sweep"),
  dateKey: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  force: z.boolean().optional().default(false),
});

const policyPatchSchema = z.object({
  defaultShiftStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  defaultShiftEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  lateGraceMinutes: z.number().int().min(0).max(120).optional(),
  absentCutoffTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  earlyLeaveMinutesThreshold: z.number().int().min(0).max(240).optional(),
  overtimeMinutesThreshold: z.number().int().min(0).max(240).optional(),
  workingDays: z.string().regex(/^[1-7](,[1-7])*$/).optional(),
  onsiteTimeoutMinutes: z.number().int().min(1).max(180).optional(),
});

/** GET — Daily / Weekly / Monthly Attendance % analytics, Come/Out logs & Risk Scorecards. */
export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    if (!(await isFlagEnabled("student_attendance"))) {
      return NextResponse.json({ error: "Attendance module is disabled by Admin." }, { status: 403 });
    }

    const sp = new URL(request.url).searchParams;
    const memberCode = sp.get("memberCode")?.trim();
    if (memberCode) {
      const historyRows = await db
        .select()
        .from(attendanceDailyLogs)
        .where(eq(attendanceDailyLogs.studentCode, memberCode));
      const sorted = historyRows
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
        .map((r) => ({
          ...r,
          checkInAt: r.checkInAt?.toISOString() ?? null,
          checkOutAt: r.checkOutAt?.toISOString() ?? null,
          lastSeenAt: r.lastSeenAt?.toISOString() ?? null,
          updatedAt: r.updatedAt.toISOString(),
        }));
      const attended = sorted.filter((r) =>
        ["PRESENT", "LATE", "EARLY_LEAVE", "OVERTIME"].includes(r.status),
      ).length;
      return NextResponse.json({
        memberCode,
        totalDays: sorted.length,
        attendedDays: attended,
        attendancePct: sorted.length === 0 ? 100 : Number(((attended / sorted.length) * 100).toFixed(1)),
        history: sorted,
      });
    }

    const rawPeriod = (sp.get("period") ?? "daily").toLowerCase() as AttendancePeriod;
    const period: AttendancePeriod = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : "daily";
    const date = sp.get("date") ?? undefined;
    const department = sp.get("department") ?? undefined;

    // Optionally run non-destructive auto-absent sweep when enabled
    if (await isFlagEnabled("attendance_auto_absent")) {
      await runAutoAbsentSweep(todayDateKey(), false).catch(() => undefined);
    }

    const payload = await getProAttendanceDashboard({ period, date, department });
    return NextResponse.json(payload);
  } catch (err) {
    console.error("GET /api/attendance/pro failed:", err);
    return NextResponse.json({ error: "Failed to load Pro Attendance analytics." }, { status: 500 });
  }
}

/** POST — Manual Come/Out override OR trigger Auto-Absent sweep (Admin/Organizer). */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const body = await request.json().catch(() => ({}));
    const sweepParsed = sweepSchema.safeParse(body);
    if (sweepParsed.success) {
      const dateKey = sweepParsed.data.dateKey ?? todayDateKey();
      const result = await runAutoAbsentSweep(dateKey, sweepParsed.data.force);
      await writeAudit(
        auth.user.name,
        "attendance.auto_absent_sweep",
        dateKey,
        `Marked ${result.markedAbsent} absent${result.skippedReason ? ` (${result.skippedReason})` : ""}`,
        "info",
      );
      return NextResponse.json({ ok: true, ...result });
    }

    const parsed = manualOverrideSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: parsed.error.issues[0]?.message || "Invalid manual attendance override.",
          details: parsed.error.flatten().fieldErrors,
        },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const dateKey = input.dateKey ?? todayDateKey();
    const policy = await ensureAttendancePolicy();

    const [member] = await db
      .select()
      .from(rosterMembers)
      .where(eq(rosterMembers.memberCode, input.studentCode))
      .limit(1);

    const checkInAt = input.checkInTime ? new Date(`${dateKey}T${input.checkInTime}:00`) : null;
    const checkOutAt = input.checkOutTime ? new Date(`${dateKey}T${input.checkOutTime}:00`) : null;

    const classified = classifyShiftAttendance({
      checkInAt,
      checkOutAt,
      shiftStart: member?.shiftStart ?? policy.defaultShiftStart,
      shiftEnd: member?.shiftEnd ?? policy.defaultShiftEnd,
      lateGraceMinutes: member?.lateGraceMinutes ?? policy.lateGraceMinutes,
      earlyLeaveThreshold: policy.earlyLeaveMinutesThreshold,
      overtimeThreshold: policy.overtimeMinutesThreshold,
    });

    const finalStatus: ProAttendanceStatus =
      input.status === "AUTO" ? classified.status : (input.status as ProAttendanceStatus);

    const [existing] = await db
      .select()
      .from(attendanceDailyLogs)
      .where(
        and(
          eq(attendanceDailyLogs.studentCode, input.studentCode),
          eq(attendanceDailyLogs.dateKey, dateKey),
        ),
      )
      .limit(1);

    if (!existing) {
      await db.insert(attendanceDailyLogs).values({
        studentCode: input.studentCode,
        studentName: member?.fullName ?? input.studentName,
        department: member?.department ?? input.department,
        dateKey,
        checkInAt,
        checkOutAt,
        lastSeenAt: checkOutAt ?? checkInAt,
        durationMinutes: classified.durationMinutes,
        lateMinutes: classified.lateMinutes,
        earlyLeaveMinutes: classified.earlyLeaveMinutes,
        overtimeMinutes: classified.overtimeMinutes,
        status: finalStatus,
        entrySource: "manual",
        cameraName: "Manual Override",
        confidence: 1,
        notes: input.notes,
        updatedBy: auth.user.name,
      });
    } else {
      await db
        .update(attendanceDailyLogs)
        .set({
          studentName: member?.fullName ?? input.studentName,
          department: member?.department ?? input.department,
          checkInAt,
          checkOutAt,
          lastSeenAt: checkOutAt ?? checkInAt,
          durationMinutes: classified.durationMinutes,
          lateMinutes: classified.lateMinutes,
          earlyLeaveMinutes: classified.earlyLeaveMinutes,
          overtimeMinutes: classified.overtimeMinutes,
          status: finalStatus,
          entrySource: "manual",
          notes: input.notes,
          updatedBy: auth.user.name,
          updatedAt: new Date(),
        })
        .where(eq(attendanceDailyLogs.id, existing.id));
    }

    await writeAudit(
      auth.user.name,
      "attendance.manual_override",
      `${input.studentCode} (${dateKey})`,
      `Status: ${finalStatus} · Come: ${input.checkInTime ?? "—"} · Out: ${input.checkOutTime ?? "—"}`,
      "info",
    );

    return NextResponse.json({ ok: true, status: finalStatus });
  } catch (err) {
    console.error("POST /api/attendance/pro failed:", err);
    return NextResponse.json({ error: "Failed to save manual attendance override." }, { status: 500 });
  }
}

/** PATCH — Admin only: update global shift policy & auto-absent cutoff. */
export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.security");
    if ("response" in gate) return gate.response;

    const parsed = policyPatchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid attendance policy.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    await ensureAttendancePolicy();
    const [updated] = await db
      .update(attendancePolicy)
      .set({ ...parsed.data, updatedBy: gate.user.name, updatedAt: new Date() })
      .where(eq(attendancePolicy.id, 1))
      .returning();

    await writeAudit(
      gate.user.name,
      "attendance.policy.update",
      "shift policy",
      JSON.stringify(parsed.data),
      "info",
    );

    return NextResponse.json({ policy: updated });
  } catch (err) {
    console.error("PATCH /api/attendance/pro failed:", err);
    return NextResponse.json({ error: "Failed to update attendance policy." }, { status: 500 });
  }
}
