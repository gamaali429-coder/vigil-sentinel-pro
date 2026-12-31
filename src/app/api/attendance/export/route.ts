/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { getProAttendanceDashboard, type AttendancePeriod } from "@/lib/attendance-engine";
import { requireCapability } from "@/lib/auth";
import { sanitizeCsvCell } from "@/lib/security-utils";
import { writeXlsxBuffer } from "@/lib/xlsx-reader";

export const dynamic = "force-dynamic";

const ALLOWED_PERIODS = new Set<AttendancePeriod>(["daily", "weekly", "monthly"]);

export async function GET(request: Request) {
  try {
    const auth = await requireCapability("export.csv");
    if ("response" in auth) return auth.response;

    const sp = new URL(request.url).searchParams;
    const rawPeriod = (sp.get("period") ?? "daily").toLowerCase() as AttendancePeriod;
    const period: AttendancePeriod = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : "daily";
    const date = sp.get("date") ?? undefined;
    const department = sp.get("department") ?? undefined;
    const format = (sp.get("format") ?? "csv").toLowerCase();

    const data = await getProAttendanceDashboard({ period, date, department });

    const headers = [
      "Date",
      "Member ID",
      "Full Name",
      "Department",
      "Expected Time",
      "Check-In (Come)",
      "Check-Out (Out)",
      "Minutes Late",
      "Duration (min)",
      "Status",
      "Source",
      "Camera",
      "Notes",
    ];

    const rows = data.logs.map((row) => [
      row.dateKey,
      row.studentCode,
      row.studentName,
      row.department,
      `${row.expectedStartTime}-${row.expectedEndTime}`,
      row.checkInAt ?? "",
      row.checkOutAt ?? "",
      row.lateMinutes,
      row.durationMinutes,
      row.status,
      row.entrySource,
      row.cameraName,
      row.notes,
    ]);

    if (format === "pdf") {
      const pdfDoc = await PDFDocument.create();
      const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
      const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      const pageWidth = 842; // A4 landscape
      const pageHeight = 595;
      let page = pdfDoc.addPage([pageWidth, pageHeight]);
      let y = pageHeight - 48;

      const drawHeader = () => {
        page.drawText(`Vigil Sentinel Pro — Attendance Report (${period.toUpperCase()})`, {
          x: 36,
          y,
          size: 14,
          font: fontBold,
          color: rgb(0.08, 0.14, 0.24),
        });
        y -= 18;
        page.drawText(
          `Range: ${data.startKey} to ${data.endKey}  |  Attendance: ${data.kpis.attendanceRatePct}%  |  On-Time: ${data.kpis.onTimePct}%  |  Late: ${data.kpis.latePct}%  |  Absent: ${data.kpis.absentPct}%`,
          { x: 36, y, size: 9, font, color: rgb(0.32, 0.38, 0.48) },
        );
        y -= 22;
        page.drawText("Date       | ID          | Full Name            | Expected    | Come   | Out    | Late | Status       | Notes", {
          x: 36,
          y,
          size: 8,
          font: fontBold,
          color: rgb(0.12, 0.18, 0.28),
        });
        y -= 14;
      };

      drawHeader();
      const safe = (v: unknown, max: number) =>
        String(v ?? "").replace(/[^\x20-\x7E]/g, "?").slice(0, max).padEnd(max, " ");

      for (const row of data.logs) {
        if (y < 42) {
          page = pdfDoc.addPage([pageWidth, pageHeight]);
          y = pageHeight - 48;
          drawHeader();
        }
        const come = row.checkInAt ? row.checkInAt.slice(11, 16) : "--:--";
        const out = row.checkOutAt ? row.checkOutAt.slice(11, 16) : "--:--";
        const line = [
          safe(row.dateKey, 10),
          safe(row.studentCode, 11),
          safe(row.studentName, 20),
          safe(`${row.expectedStartTime}-${row.expectedEndTime}`, 11),
          safe(come, 6),
          safe(out, 6),
          safe(`${row.lateMinutes}m`, 4),
          safe(row.status, 12),
          safe(row.notes, 28),
        ].join(" | ");
        page.drawText(line, { x: 36, y, size: 7.5, font, color: rgb(0.15, 0.2, 0.28) });
        y -= 12;
      }

      if (data.logs.length === 0) {
        page.drawText("No attendance records found for this range.", {
          x: 36,
          y,
          size: 10,
          font,
          color: rgb(0.45, 0.48, 0.55),
        });
      }

      const pdfBytes = await pdfDoc.save();
      return new NextResponse(new Uint8Array(pdfBytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="vigil-attendance-${period}-${data.startKey}.pdf"`,
        },
      });
    }

    if (format === "xlsx" || format === "excel") {
      const xlsx = writeXlsxBuffer(`Attendance ${period}`, headers, rows);
      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="vigil-attendance-${period}-${data.startKey}.xlsx"`,
        },
      });
    }

    const lines = [headers.map(sanitizeCsvCell).join(",")];
    for (const r of rows) {
      lines.push(r.map(sanitizeCsvCell).join(","));
    }

    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="vigil-attendance-${period}-${data.startKey}.csv"`,
      },
    });
  } catch (err) {
    console.error("GET /api/attendance/export failed:", err);
    return NextResponse.json(
      { error: `Attendance export failed: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 500 },
    );
  }
}
