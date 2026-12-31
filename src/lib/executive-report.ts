/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface ExecutiveReportInput {
  generatedAt: string;
  sectorLabel: string;
  organizationName: string;
  auditChainHash: string;
  auditChainIntact: boolean;
  kpis: Record<string, string | number>;
  complianceEvents: Array<{
    createdAt: string;
    domain: string;
    ruleCode: string;
    cameraName: string;
    isCompliant: boolean;
    severity: string;
    missingItems: string[];
  }>;
  attendanceLogs: Array<{
    dateKey: string;
    studentCode: string;
    studentName: string;
    department: string;
    status: string;
    checkInAt: string;
    checkOutAt: string;
    durationMinutes: number;
  }>;
  cyberEvents: Array<{
    createdAt: string;
    severity: string;
    attackType: string;
    sourceIp: string;
    endpoint: string;
    actionTaken: string;
  }>;
}

/** Generates a branded Executive Audit PDF using installed `pdf-lib`. */
export async function buildExecutivePdfBytes(input: ExecutiveReportInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page = doc.addPage([612, 792]);
  const { width, height } = page.getSize();

  // Header Banner
  page.drawRectangle({ x: 0, y: height - 92, width, height: 92, color: rgb(0.04, 0.07, 0.14) });
  page.drawText("VIGIL SENTINEL PRO — EXECUTIVE AUDIT REPORT", {
    x: 36,
    y: height - 42,
    size: 16,
    font: bold,
    color: rgb(0.13, 0.83, 0.93),
  });
  page.drawText(`${input.organizationName}  |  Sector: ${input.sectorLabel}`, {
    x: 36,
    y: height - 62,
    size: 10,
    font,
    color: rgb(0.82, 0.87, 0.93),
  });
  page.drawText(`Generated: ${input.generatedAt}  |  Audit Chain: ${input.auditChainIntact ? "VERIFIED INTACT" : "TAMPER ALERT"}`, {
    x: 36,
    y: height - 78,
    size: 9,
    font,
    color: input.auditChainIntact ? rgb(0.2, 0.83, 0.6) : rgb(0.95, 0.35, 0.35),
  });

  let y = height - 122;
  page.drawText("EXECUTIVE KPI SUMMARY", { x: 36, y, size: 12, font: bold, color: rgb(0.07, 0.12, 0.22) });
  y -= 18;

  const entries = Object.entries(input.kpis);
  for (let i = 0; i < entries.length; i += 2) {
    const [k1, v1] = entries[i]!;
    page.drawRectangle({ x: 36, y: y - 22, width: 262, height: 30, color: rgb(0.94, 0.96, 0.99) });
    page.drawText(`${k1}`, { x: 44, y: y - 5, size: 8, font, color: rgb(0.32, 0.39, 0.5) });
    page.drawText(`${v1}`, { x: 44, y: y - 17, size: 11, font: bold, color: rgb(0.05, 0.1, 0.2) });

    if (entries[i + 1]) {
      const [k2, v2] = entries[i + 1]!;
      page.drawRectangle({ x: 312, y: y - 22, width: 264, height: 30, color: rgb(0.94, 0.96, 0.99) });
      page.drawText(`${k2}`, { x: 320, y: y - 5, size: 8, font, color: rgb(0.32, 0.39, 0.5) });
      page.drawText(`${v2}`, { x: 320, y: y - 17, size: 11, font: bold, color: rgb(0.05, 0.1, 0.2) });
    }
    y -= 36;
  }

  y -= 10;
  page.drawText(`RECENT COMPLIANCE EVALUATIONS (${input.complianceEvents.length})`, {
    x: 36,
    y,
    size: 11,
    font: bold,
    color: rgb(0.07, 0.12, 0.22),
  });
  y -= 14;
  for (const ev of input.complianceEvents.slice(0, 8)) {
    const line = `${ev.createdAt.slice(0, 16)} | ${ev.domain.toUpperCase()} | ${ev.ruleCode} | ${ev.isCompliant ? "OK" : "VIOLATION"} | ${ev.cameraName}`.slice(0, 96);
    page.drawText(line, { x: 40, y, size: 8, font, color: rgb(0.2, 0.26, 0.34) });
    y -= 12;
  }

  y -= 10;
  page.drawText(`ATTENDANCE COME/OUT LOGS (${input.attendanceLogs.length})`, {
    x: 36,
    y,
    size: 11,
    font: bold,
    color: rgb(0.07, 0.12, 0.22),
  });
  y -= 14;
  for (const att of input.attendanceLogs.slice(0, 8)) {
    const line = `${att.dateKey} | ${att.studentCode} ${att.studentName} | ${att.status} | ${att.durationMinutes}m`.slice(0, 96);
    page.drawText(line, { x: 40, y, size: 8, font, color: rgb(0.2, 0.26, 0.34) });
    y -= 12;
  }

  y -= 10;
  page.drawText(`CYBER SHIELD EVENTS (${input.cyberEvents.length})`, {
    x: 36,
    y,
    size: 11,
    font: bold,
    color: rgb(0.07, 0.12, 0.22),
  });
  y -= 14;
  for (const ce of input.cyberEvents.slice(0, 6)) {
    const line = `${ce.createdAt.slice(0, 16)} | ${ce.severity} | ${ce.attackType} | ${ce.sourceIp} -> ${ce.actionTaken}`.slice(0, 96);
    page.drawText(line, { x: 40, y, size: 8, font, color: rgb(0.2, 0.26, 0.34) });
    y -= 12;
  }

  // Verified SHA-256 Audit Chain Footer
  page.drawRectangle({ x: 0, y: 0, width, height: 34, color: rgb(0.04, 0.07, 0.14) });
  page.drawText(`VERIFIED SHA-256 AUDIT CHAIN HASH: ${input.auditChainHash}`, {
    x: 36,
    y: 13,
    size: 7.5,
    font: bold,
    color: rgb(0.2, 0.83, 0.6),
  });

  return doc.save();
}
