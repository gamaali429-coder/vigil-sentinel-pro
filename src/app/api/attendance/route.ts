/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, studentAttendance } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { recordCameraSighting } from "@/lib/attendance-engine";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { isModuleEnabled } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  studentCode: z.string().trim().min(1).max(64),
  studentName: z.string().trim().min(1).max(160),
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().max(140).default("Live Webcam"),
  status: z.enum(["present", "late", "absent"]).default("present"),
  confidence: z.number().min(0).max(1).default(0.95),
  faceVectorId: z.number().int().positive().nullable().optional(),
  evidenceUrl: z.string().max(1_000_000).nullable().optional(),
  source: z.string().max(32).default("manual"),
  notes: z.string().max(500).default(""),
});

const patchSchema = z.object({
  id: z.number().int().positive(),
  status: z.enum(["present", "late", "absent"]),
  notes: z.string().max(500).optional(),
});

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;
    if (!(await isModuleEnabled("studentAttendance"))) {
      return NextResponse.json({ error: "Student Attendance module is disabled by Admin." }, { status: 403 });
    }
    const limit = Math.min(250, Math.max(10, Number(new URL(request.url).searchParams.get("limit") ?? 100)));
    const rows = await db
      .select()
      .from(studentAttendance)
      .orderBy(desc(studentAttendance.detectedAt))
      .limit(limit);

    const summary = {
      total: rows.length,
      present: rows.filter((r) => r.status === "present").length,
      late: rows.filter((r) => r.status === "late").length,
      absent: rows.filter((r) => r.status === "absent").length,
    };

    return NextResponse.json({ attendance: rows, summary });
  } catch (err) {
    console.error("GET /api/attendance failed:", err);
    return NextResponse.json({ error: "Failed to load student attendance." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    if (!(await isModuleEnabled("studentAttendance"))) {
      return NextResponse.json({ error: "Student Attendance module is disabled by Admin." }, { status: 403 });
    }

    const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid attendance entry.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const [created] = await db
      .insert(studentAttendance)
      .values({
        studentCode: parsed.data.studentCode,
        studentName: parsed.data.studentName,
        cameraId: parsed.data.cameraId ?? null,
        cameraName: parsed.data.cameraName,
        status: parsed.data.status,
        confidence: parsed.data.confidence,
        faceVectorId: parsed.data.faceVectorId ?? null,
        evidenceUrl: parsed.data.evidenceUrl ?? null,
        source: parsed.data.source,
        notes: parsed.data.notes,
      })
      .returning();

    // Also record real shift-aware Come/Out attendance in attendance_daily_logs
    if (parsed.data.source.includes("insightface") || parsed.data.source.includes("yolo") || parsed.data.source.includes("camera")) {
      await recordCameraSighting({
        studentCode: parsed.data.studentCode,
        studentName: parsed.data.studentName,
        cameraName: parsed.data.cameraName,
        confidence: parsed.data.confidence,
      }).catch(() => undefined);
    }

    await writeAudit(
      auth.user.name,
      "attendance.log",
      `${created!.studentName} (${created!.studentCode})`,
      `Status: ${created!.status.toUpperCase()}`,
      "info",
    );

    return NextResponse.json({ record: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/attendance failed:", err);
    return NextResponse.json({ error: "Failed to record attendance." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid status update." }, { status: 400 });
    }

    const [updated] = await db
      .update(studentAttendance)
      .set({
        status: parsed.data.status,
        ...(parsed.data.notes !== undefined ? { notes: parsed.data.notes } : {}),
      })
      .where(eq(studentAttendance.id, parsed.data.id))
      .returning();

    if (!updated) return NextResponse.json({ error: "Attendance record not found." }, { status: 404 });
    return NextResponse.json({ record: updated });
  } catch (err) {
    console.error("PATCH /api/attendance failed:", err);
    return NextResponse.json({ error: "Failed to update attendance." }, { status: 500 });
  }
}
