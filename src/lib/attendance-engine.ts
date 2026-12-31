/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { and, desc, eq, gte, lte } from "drizzle-orm";
import {
  attendanceDailyLogs,
  attendancePolicy,
  db,
  rosterMembers,
  type AttendancePolicyRow,
  type ProAttendanceStatus,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { mapFuzzyRosterRecord, parseRfc4180Records } from "@/lib/rfc4180-parser";

export type AttendancePeriod = "daily" | "weekly" | "monthly";

export function todayDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseHhMm(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => Number(n));
  return (Number.isFinite(h) ? h : 9) * 60 + (Number.isFinite(m) ? m : 0);
}

function minutesOfDay(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

export async function ensureAttendancePolicy(): Promise<AttendancePolicyRow> {
  await ensureSeeded();
  let [policy] = await db.select().from(attendancePolicy).where(eq(attendancePolicy.id, 1)).limit(1);
  if (!policy) {
    [policy] = await db
      .insert(attendancePolicy)
      .values({
        id: 1,
        defaultShiftStart: "09:00",
        defaultShiftEnd: "17:00",
        lateGraceMinutes: 15,
        absentCutoffTime: "12:00",
        earlyLeaveMinutesThreshold: 30,
        overtimeMinutesThreshold: 15,
        workingDays: "1,2,3,4,5",
        onsiteTimeoutMinutes: 15,
        updatedBy: "System",
      })
      .onConflictDoNothing()
      .returning();
    if (!policy) {
      [policy] = await db.select().from(attendancePolicy).where(eq(attendancePolicy.id, 1)).limit(1);
    }
  }
  return policy!;
}

/**
 * Classifies Come/Out timestamps against the person's shift and site policy.
 */
export function classifyShiftAttendance(params: {
  checkInAt: Date | null;
  checkOutAt: Date | null;
  shiftStart: string;
  shiftEnd: string;
  lateGraceMinutes: number;
  earlyLeaveThreshold: number;
  overtimeThreshold: number;
}): {
  status: ProAttendanceStatus;
  durationMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
} {
  if (!params.checkInAt) {
    return {
      status: "ABSENT",
      durationMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
    };
  }

  const startMin = parseHhMm(params.shiftStart);
  const endMin = parseHhMm(params.shiftEnd);
  const inMin = minutesOfDay(params.checkInAt);
  const outMin = params.checkOutAt ? minutesOfDay(params.checkOutAt) : inMin;

  const durationMinutes = params.checkOutAt
    ? Math.max(0, Math.round((params.checkOutAt.getTime() - params.checkInAt.getTime()) / 60_000))
    : 0;

  const lateMinutes = inMin > startMin + params.lateGraceMinutes ? Math.max(0, inMin - startMin) : 0;
  const earlyLeaveMinutes =
    params.checkOutAt && durationMinutes >= 20 ? Math.max(0, endMin - outMin) : 0;
  const overtimeMinutes = params.checkOutAt ? Math.max(0, outMin - endMin) : 0;

  let status: ProAttendanceStatus = "PRESENT";
  if (lateMinutes > 0) status = "LATE";
  if (overtimeMinutes >= params.overtimeThreshold) status = "OVERTIME";
  else if (earlyLeaveMinutes >= params.earlyLeaveThreshold && durationMinutes >= 20) {
    status = "EARLY_LEAVE";
  }

  return {
    status,
    durationMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    overtimeMinutes,
  };
}

/**
 * Automatic Come (Check-In) & Out (Check-Out) recorder called by camera streams.
 * Auto-enrolls unrecognized face codes into `roster_members` so percentages stay exact.
 * Never overwrites a `manual` Admin/Organizer override.
 */
export async function recordCameraSighting(input: {
  studentCode: string;
  studentName: string;
  cameraName: string;
  confidence: number;
  evidenceFile?: string | null;
  observedAt?: Date;
}): Promise<void> {
  await ensureSeeded();
  const policy = await ensureAttendancePolicy();
  const now = input.observedAt ?? new Date();
  const dateKey = todayDateKey(now);

  // Ensure roster member exists
  let [member] = await db
    .select()
    .from(rosterMembers)
    .where(eq(rosterMembers.memberCode, input.studentCode))
    .limit(1);

  if (!member) {
    [member] = await db
      .insert(rosterMembers)
      .values({
        memberCode: input.studentCode,
        fullName: input.studentName,
        department: "Auto-Enrolled",
        roleType: "student",
        shiftStart: policy.defaultShiftStart,
        shiftEnd: policy.defaultShiftEnd,
        lateGraceMinutes: policy.lateGraceMinutes,
        active: true,
      })
      .onConflictDoNothing()
      .returning();
    if (!member) {
      [member] = await db
        .select()
        .from(rosterMembers)
        .where(eq(rosterMembers.memberCode, input.studentCode))
        .limit(1);
    }
  }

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

  // Protect manual overrides from camera overwrites
  if (existing && existing.entrySource === "manual") {
    return;
  }

  const checkInAt = existing?.checkInAt ?? now;
  const checkOutAt = existing?.checkInAt ? now : null;
  const classified = classifyShiftAttendance({
    checkInAt,
    checkOutAt,
    shiftStart: member?.shiftStart ?? policy.defaultShiftStart,
    shiftEnd: member?.shiftEnd ?? policy.defaultShiftEnd,
    lateGraceMinutes: member?.lateGraceMinutes ?? policy.lateGraceMinutes,
    earlyLeaveThreshold: policy.earlyLeaveMinutesThreshold,
    overtimeThreshold: policy.overtimeMinutesThreshold,
  });

  if (!existing) {
    await db.insert(attendanceDailyLogs).values({
      studentCode: input.studentCode,
      studentName: member?.fullName ?? input.studentName,
      department: member?.department ?? "General",
      dateKey,
      checkInAt,
      checkOutAt,
      lastSeenAt: now,
      durationMinutes: classified.durationMinutes,
      lateMinutes: classified.lateMinutes,
      earlyLeaveMinutes: classified.earlyLeaveMinutes,
      overtimeMinutes: classified.overtimeMinutes,
      status: classified.status,
      entrySource: "camera_auto",
      cameraName: input.cameraName,
      confidence: input.confidence,
      evidenceFile: input.evidenceFile ?? null,
      updatedBy: "Camera Auto-Track",
    });
  } else {
    await db
      .update(attendanceDailyLogs)
      .set({
        checkInAt,
        checkOutAt,
        lastSeenAt: now,
        durationMinutes: classified.durationMinutes,
        lateMinutes: classified.lateMinutes,
        earlyLeaveMinutes: classified.earlyLeaveMinutes,
        overtimeMinutes: classified.overtimeMinutes,
        status: classified.status,
        entrySource: "camera_auto",
        cameraName: input.cameraName,
        confidence: Math.max(existing.confidence, input.confidence),
        evidenceFile: input.evidenceFile ?? existing.evidenceFile,
        updatedBy: "Camera Auto-Track",
        updatedAt: new Date(),
      })
      .where(eq(attendanceDailyLogs.id, existing.id));
  }
}

/**
 * Automatic Absent sweep honoring working days and absentCutoffTime.
 * Marks missing active roster members ABSENT (`entrySource = "auto_absent"`).
 */
export async function runAutoAbsentSweep(
  dateKey = todayDateKey(),
  force = false,
): Promise<{ markedAbsent: number; skippedReason?: string }> {
  const policy = await ensureAttendancePolicy();
  const targetDate = new Date(`${dateKey}T12:00:00`);
  const isoDay = targetDate.getDay() === 0 ? 7 : targetDate.getDay(); // 1=Mon..7=Sun
  const workDays = new Set(policy.workingDays.split(",").map((s) => Number(s.trim())));

  if (!force && !workDays.has(isoDay)) {
    return { markedAbsent: 0, skippedReason: "Non-working day per shift policy." };
  }

  const now = new Date();
  if (!force && dateKey === todayDateKey(now)) {
    if (minutesOfDay(now) < parseHhMm(policy.absentCutoffTime)) {
      return {
        markedAbsent: 0,
        skippedReason: `Before absent cutoff (${policy.absentCutoffTime}).`,
      };
    }
  }

  const [members, existingLogs] = await Promise.all([
    db.select().from(rosterMembers).where(eq(rosterMembers.active, true)),
    db.select().from(attendanceDailyLogs).where(eq(attendanceDailyLogs.dateKey, dateKey)),
  ]);

  const presentCodes = new Set(existingLogs.map((l) => l.studentCode));
  const missing = members.filter((m) => !presentCodes.has(m.memberCode));

  if (missing.length > 0) {
    await db
      .insert(attendanceDailyLogs)
      .values(
        missing.map((m) => ({
          studentCode: m.memberCode,
          studentName: m.fullName,
          department: m.department,
          dateKey,
          checkInAt: null,
          checkOutAt: null,
          lastSeenAt: null,
          durationMinutes: 0,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          overtimeMinutes: 0,
          status: "ABSENT" as ProAttendanceStatus,
          entrySource: "auto_absent",
          cameraName: "Auto-Absent Scheduler",
          confidence: 1,
          notes: `Marked absent after ${policy.absentCutoffTime} cutoff.`,
          updatedBy: "Auto-Absent Scheduler",
        })),
      )
      .onConflictDoNothing();
  }

  return { markedAbsent: missing.length };
}

function dateRangeForPeriod(period: AttendancePeriod, anchorDate: string): { startKey: string; endKey: string } {
  const base = new Date(`${anchorDate}T00:00:00`);
  if (period === "daily") {
    return { startKey: anchorDate, endKey: anchorDate };
  }
  if (period === "weekly") {
    const day = base.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const mon = new Date(base);
    mon.setDate(base.getDate() + diffToMonday);
    const sun = new Date(mon);
    sun.setDate(mon.getDate() + 6);
    return { startKey: todayDateKey(mon), endKey: todayDateKey(sun) };
  }
  const first = new Date(base.getFullYear(), base.getMonth(), 1);
  const last = new Date(base.getFullYear(), base.getMonth() + 1, 0);
  return { startKey: todayDateKey(first), endKey: todayDateKey(last) };
}

export async function getProAttendanceDashboard(params: {
  period?: AttendancePeriod;
  date?: string;
  department?: string;
}) {
  await ensureSeeded();
  const policy = await ensureAttendancePolicy();
  const period: AttendancePeriod = params.period ?? "daily";
  const anchorDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : todayDateKey();
  const { startKey, endKey } = dateRangeForPeriod(period, anchorDate);

  const [allMembers, rawLogs] = await Promise.all([
    db.select().from(rosterMembers).where(eq(rosterMembers.active, true)),
    db
      .select()
      .from(attendanceDailyLogs)
      .where(and(gte(attendanceDailyLogs.dateKey, startKey), lte(attendanceDailyLogs.dateKey, endKey)))
      .orderBy(desc(attendanceDailyLogs.dateKey), desc(attendanceDailyLogs.updatedAt)),
  ]);

  const dept = params.department && params.department !== "ALL" ? params.department : null;
  const members = dept ? allMembers.filter((m) => m.department === dept) : allMembers;
  const logs = dept ? rawLogs.filter((l) => l.department === dept) : rawLogs;
  const departments = Array.from(new Set(allMembers.map((m) => m.department))).sort();

  const attendedStatuses = new Set(["PRESENT", "LATE", "EARLY_LEAVE", "OVERTIME"]);
  const totalRecords = logs.length;
  const attendedCount = logs.filter((l) => attendedStatuses.has(l.status)).length;
  const onTimeCount = logs.filter((l) => l.status === "PRESENT" || l.status === "OVERTIME").length;
  const lateCount = logs.filter((l) => l.status === "LATE").length;
  const absentCount = logs.filter((l) => l.status === "ABSENT").length;

  const attendanceRatePct =
    totalRecords === 0 ? 100 : Number(((attendedCount / totalRecords) * 100).toFixed(1));
  const onTimePct =
    attendedCount === 0 ? 100 : Number(((onTimeCount / attendedCount) * 100).toFixed(1));
  const latePct =
    totalRecords === 0 ? 0 : Number(((lateCount / totalRecords) * 100).toFixed(1));
  const absentPct =
    totalRecords === 0 ? 0 : Number(((absentCount / totalRecords) * 100).toFixed(1));

  const onsiteCutoff = Date.now() - policy.onsiteTimeoutMinutes * 60_000;
  const todayKey = todayDateKey();
  const liveOnsiteCount = logs.filter(
    (l) => l.dateKey === todayKey && l.lastSeenAt && l.lastSeenAt.getTime() >= onsiteCutoff,
  ).length;

  const durRows = logs.filter((l) => l.durationMinutes > 0);
  const avgHoursPerDay =
    durRows.length === 0
      ? 0
      : Number((durRows.reduce((s, r) => s + r.durationMinutes, 0) / durRows.length / 60).toFixed(2));

  // Trend by dateKey
  const byDate = new Map<string, { attended: number; total: number; late: number; absent: number }>();
  for (const log of logs) {
    const b = byDate.get(log.dateKey) ?? { attended: 0, total: 0, late: 0, absent: 0 };
    b.total += 1;
    if (attendedStatuses.has(log.status)) b.attended += 1;
    if (log.status === "LATE") b.late += 1;
    if (log.status === "ABSENT") b.absent += 1;
    byDate.set(log.dateKey, b);
  }
  const trend = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([dateKey, d]) => ({
      dateKey,
      attendancePct: d.total === 0 ? 0 : Number(((d.attended / d.total) * 100).toFixed(1)),
      attended: d.attended,
      late: d.late,
      absent: d.absent,
      total: d.total,
    }));

  // Per-person Attendance Scorecards with Risk Flags
  const scorecards = members.map((m) => {
    const mLogs = logs.filter((l) => l.studentCode === m.memberCode);
    const daysTotal = mLogs.length;
    const daysAttended = mLogs.filter((l) => attendedStatuses.has(l.status)).length;
    const daysLate = mLogs.filter((l) => l.status === "LATE").length;
    const daysAbsent = mLogs.filter((l) => l.status === "ABSENT").length;
    const ratePct = daysTotal === 0 ? 100 : Number(((daysAttended / daysTotal) * 100).toFixed(1));
    const totalHours = Number(
      (mLogs.reduce((s, l) => s + l.durationMinutes, 0) / 60).toFixed(1),
    );
    const riskFlag: "HIGH_RISK" | "CHRONIC_LATE" | "GOOD" =
      ratePct < 75 ? "HIGH_RISK" : daysLate >= 3 ? "CHRONIC_LATE" : "GOOD";

    return {
      memberCode: m.memberCode,
      fullName: m.fullName,
      department: m.department,
      roleType: m.roleType,
      shift: `${m.shiftStart}-${m.shiftEnd}`,
      daysTotal,
      daysAttended,
      daysLate,
      daysAbsent,
      attendancePct: ratePct,
      totalHours,
      riskFlag,
    };
  });

  const membersByCode = new Map(allMembers.map((m) => [m.memberCode, m]));
  return {
    period,
    startKey,
    endKey,
    policy,
    departments,
    kpis: {
      rosterCount: members.length,
      attendanceRatePct,
      onTimePct,
      latePct,
      absentPct,
      liveOnsiteCount,
      avgHoursPerDay,
    },
    trend,
    scorecards: scorecards.sort((a, b) => a.attendancePct - b.attendancePct),
    logs: logs.map((l) => {
      const m = membersByCode.get(l.studentCode);
      return {
        ...l,
        expectedStartTime: m?.shiftStart ?? policy.defaultShiftStart,
        expectedEndTime: m?.shiftEnd ?? policy.defaultShiftEnd,
        checkInAt: l.checkInAt?.toISOString() ?? null,
        checkOutAt: l.checkOutAt?.toISOString() ?? null,
        lastSeenAt: l.lastSeenAt?.toISOString() ?? null,
        updatedAt: l.updatedAt.toISOString(),
      };
    }),
  };
}

export interface ParsedRosterEntry {
  memberCode: string;
  fullName: string;
  department: string;
  roleType: "student" | "employee";
  shiftStart: string;
  shiftEnd: string;
}

/** Parses CSV, JSON, or plain-text roster files locally in Node (up to 500 rows). */
export function parseRosterText(filename: string, text: string): ParsedRosterEntry[] {
  const lower = filename.toLowerCase();
  const out: ParsedRosterEntry[] = [];

  if (lower.endsWith(".json")) {
    const parsed = JSON.parse(text) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [];
    for (const item of arr.slice(0, 500)) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      const code = String(obj.memberCode ?? obj.code ?? obj.id ?? obj.studentId ?? "").trim();
      const name = String(obj.fullName ?? obj.name ?? obj.studentName ?? "").trim();
      if (!name) continue;
      out.push({
        memberCode: code || `MEM-${out.length + 1}`,
        fullName: name,
        department: String(obj.department ?? obj.class ?? "General").trim() || "General",
        roleType: String(obj.roleType ?? obj.role ?? "student").toLowerCase().includes("emp")
          ? "employee"
          : "student",
        shiftStart: /^\d{2}:\d{2}$/.test(String(obj.shiftStart ?? "")) ? String(obj.shiftStart) : "09:00",
        shiftEnd: /^\d{2}:\d{2}$/.test(String(obj.shiftEnd ?? "")) ? String(obj.shiftEnd) : "17:00",
      });
    }
    return out;
  }

  if (lower.endsWith(".csv") || lower.endsWith(".tsv")) {
    const records = parseRfc4180Records(text, lower.endsWith(".tsv") ? "\t" : undefined);
    for (let i = 0; i < Math.min(records.length, 500); i += 1) {
      const mapped = mapFuzzyRosterRecord(records[i]!, i + 1);
      if (mapped) {
        out.push({
          memberCode: mapped.memberCode,
          fullName: mapped.fullName,
          department: mapped.department,
          roleType: mapped.roleType,
          shiftStart: mapped.shiftStart,
          shiftEnd: mapped.shiftEnd,
        });
      }
    }
    return out;
  }

  // Plain text / line-delimited fallback ("STU-001, Ayesha Siddiqui, CS-A" or "Ayesha Siddiqui")
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (const line of lines.slice(0, 500)) {
    const parts = line.split(/[,\t|;]+/).map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      out.push({
        memberCode: parts[0]!.slice(0, 64),
        fullName: parts[1]!.slice(0, 160),
        department: (parts[2] ?? "General").slice(0, 120),
        roleType: (parts[3] ?? "student").toLowerCase().includes("emp") ? "employee" : "student",
        shiftStart: /^\d{2}:\d{2}$/.test(parts[4] ?? "") ? parts[4]! : "09:00",
        shiftEnd: /^\d{2}:\d{2}$/.test(parts[5] ?? "") ? parts[5]! : "17:00",
      });
    } else if (parts.length === 1 && parts[0]!.length >= 2) {
      out.push({
        memberCode: `MEM-${String(out.length + 1).padStart(3, "0")}`,
        fullName: parts[0]!.slice(0, 160),
        department: "General",
        roleType: "student",
        shiftStart: "09:00",
        shiftEnd: "17:00",
      });
    }
  }
  return out;
}
