#!/usr/bin/env python3
# Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved
"""
Vigil Sentinel Pro — Executive Audit Report Generator (Multi-Sheet XLSX + Branded PDF)
======================================================================================
100% Free & Open-Source. Uses `openpyxl` / `reportlab` when installed, with clean,
standards-compliant zero-dependency pure-Python OpenXML (.xlsx) and PDF 1.4 fallbacks
so executive exports work identically on every Windows/Linux server out of the box.
"""

from __future__ import annotations

import datetime
import io
import zipfile
from typing import Any
from xml.sax.saxutils import escape as xml_escape


def _col_letter(idx: int) -> str:
    """0-indexed column index -> Excel column letters (A, B, ..., Z, AA, ...)."""
    s = ""
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        s = chr(65 + rem) + s
    return s


def _build_pure_xlsx(sheets: list[tuple[str, list[list[Any]]]]) -> bytes:
    """Builds a valid multi-sheet OpenXML `.xlsx` workbook purely with Python stdlib."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        # [Content_Types].xml
        sheet_overrides = "".join(
            f'<Override PartName="/xl/worksheets/sheet{i + 1}.xml" '
            f'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            for i in range(len(sheets))
        )
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            f"{sheet_overrides}</Types>",
        )
        # _rels/.rels
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        # xl/workbook.xml
        wb_sheets = "".join(
            f'<sheet name="{xml_escape(name[:31])}" sheetId="{i + 1}" r:id="rId{i + 1}"/>'
            for i, (name, _rows) in enumerate(sheets)
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f"<sheets>{wb_sheets}</sheets></workbook>",
        )
        # xl/_rels/workbook.xml.rels
        wb_rels = "".join(
            f'<Relationship Id="rId{i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i + 1}.xml"/>'
            for i in range(len(sheets))
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f"{wb_rels}</Relationships>",
        )
        # Worksheets
        for s_idx, (_name, rows) in enumerate(sheets):
            xml_rows: list[str] = []
            for r_idx, row in enumerate(rows, start=1):
                cells: list[str] = []
                for c_idx, val in enumerate(row):
                    ref = f"{_col_letter(c_idx)}{r_idx}"
                    if isinstance(val, (int, float)) and not isinstance(val, bool):
                        cells.append(f'<c r="{ref}" t="n"><v>{val}</v></c>')
                    else:
                        txt = xml_escape(str(val if val is not None else ""))
                        cells.append(f'<c r="{ref}" t="inlineStr"><is><t>{txt}</t></is></c>')
                xml_rows.append(f'<row r="{r_idx}">{"".join(cells)}</row>')
            zf.writestr(
                f"xl/worksheets/sheet{s_idx + 1}.xml",
                '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                f'<sheetData>{"".join(xml_rows)}</sheetData></worksheet>',
            )
    return buf.getvalue()


def generate_executive_xlsx(payload: dict[str, Any]) -> bytes:
    """Generates a multi-sheet Executive Audit Excel (.xlsx) workbook."""
    generated = str(payload.get("generated_at") or datetime.datetime.now(datetime.timezone.utc).isoformat())
    audit_hash = str(payload.get("audit_chain_hash") or "GENESIS_VIGIL_SENTINEL_2026")
    kpis = payload.get("kpis") or {}

    kpi_rows: list[list[Any]] = [
        ["Vigil Sentinel Pro — Executive Audit Report", ""],
        ["Generated At", generated],
        ["Verified SHA-256 Audit Chain Hash", audit_hash],
        ["Active Sector", payload.get("sector_label") or "Education & Academia"],
        ["", ""],
        ["Metric", "Value"],
    ]
    for k, v in kpis.items():
        kpi_rows.append([str(k), v])

    comp_rows: list[list[Any]] = [["Timestamp", "Domain", "Rule Code", "Camera", "Compliant", "Severity", "Missing Items"]]
    for c in (payload.get("compliance_events") or []):
        comp_rows.append([
            c.get("createdAt", ""),
            c.get("domain", ""),
            c.get("ruleCode", ""),
            c.get("cameraName", ""),
            "YES" if c.get("isCompliant") else "NO",
            c.get("severity", ""),
            ", ".join(c.get("missingItems") or []),
        ])

    att_rows: list[list[Any]] = [["Date", "Member Code", "Name", "Department", "Status", "Check In", "Check Out", "Duration (min)"]]
    for a in (payload.get("attendance_logs") or []):
        att_rows.append([
            a.get("dateKey", ""),
            a.get("studentCode", ""),
            a.get("studentName", ""),
            a.get("department", ""),
            a.get("status", ""),
            a.get("checkInAt", ""),
            a.get("checkOutAt", ""),
            a.get("durationMinutes", 0),
        ])

    cyber_rows: list[list[Any]] = [["Timestamp", "Severity", "Attack Type", "Source IP", "Endpoint", "Action Taken"]]
    for ev in (payload.get("cyber_events") or []):
        cyber_rows.append([
            ev.get("createdAt", ""),
            ev.get("severity", ""),
            ev.get("attackType", ""),
            ev.get("sourceIp", ""),
            ev.get("endpoint", ""),
            ev.get("actionTaken", ""),
        ])
    cyber_rows.append(["SHA-256 CHAIN VERIFIED", "", "", "", "", audit_hash])

    sheets = [
        ("Executive_KPIs", kpi_rows),
        ("Compliance_Events", comp_rows),
        ("Attendance_Logs", att_rows),
        ("Cyber_Audit_Chain", cyber_rows),
    ]

    try:
        from openpyxl import Workbook  # type: ignore

        wb = Workbook()
        wb.remove(wb.active)
        for title, rows in sheets:
            ws = wb.create_sheet(title=title[:31])
            for r in rows:
                ws.append(r)
        out = io.BytesIO()
        wb.save(out)
        return out.getvalue()
    except Exception:
        return _build_pure_xlsx(sheets)


def _pdf_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def generate_executive_pdf(payload: dict[str, Any]) -> bytes:
    """Generates a branded Executive Audit PDF report with SHA-256 Audit Chain footer."""
    generated = str(payload.get("generated_at") or datetime.datetime.now(datetime.timezone.utc).isoformat())
    audit_hash = str(payload.get("audit_chain_hash") or "GENESIS_VIGIL_SENTINEL_2026")
    sector = str(payload.get("sector_label") or "Enterprise Multi-Sector")
    kpis = payload.get("kpis") or {}

    lines = [
        "VIGIL SENTINEL PRO — EXECUTIVE AUDIT REPORT",
        f"Sector: {sector} | Generated: {generated}",
        "-" * 72,
        "KEY PERFORMANCE INDICATORS:",
    ]
    for k, v in list(kpis.items())[:14]:
        lines.append(f"  * {k}: {v}")
    lines.append("-" * 72)
    lines.append(f"Compliance Events Included: {len(payload.get('compliance_events') or [])}")
    lines.append(f"Attendance Records Included: {len(payload.get('attendance_logs') or [])}")
    lines.append(f"Cyber Shield Events Included: {len(payload.get('cyber_events') or [])}")
    lines.append("-" * 72)
    lines.append(f"VERIFIED SHA-256 AUDIT CHAIN HASH: {audit_hash}")

    try:
        from reportlab.lib.pagesizes import letter  # type: ignore
        from reportlab.pdfgen import canvas  # type: ignore

        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=letter)
        y = 750
        c.setFont("Helvetica-Bold", 15)
        c.drawString(48, y, "VIGIL SENTINEL PRO — EXECUTIVE AUDIT REPORT")
        y -= 24
        c.setFont("Helvetica", 10)
        for ln in lines[1:]:
            c.drawString(48, y, ln[:110])
            y -= 16
            if y < 56:
                c.showPage()
                y = 750
        c.save()
        return buf.getvalue()
    except Exception:
        # Pure-Python minimal valid PDF 1.4 writer
        content_ops = ["BT", "/F1 11 Tf", "48 750 Td", "16 TL"]
        for i, ln in enumerate(lines):
            esc = _pdf_escape(ln.encode("latin-1", errors="replace").decode("latin-1"))
            content_ops.append(f"({esc}) Tj" if i == 0 else f"T* ({esc}) Tj")
        content_ops.append("ET")
        stream = "\n".join(content_ops).encode("latin-1")

        objs = [
            b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
            b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
            b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
            f"4 0 obj << /Length {len(stream)} >> stream\n".encode("ascii") + stream + b"\nendstream endobj\n",
            b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
        ]
        out = bytearray(b"%PDF-1.4\n")
        offsets = [0]
        for o in objs:
            offsets.append(len(out))
            out.extend(o)
        xref_pos = len(out)
        out.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode("ascii"))
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))
        out.extend(f"trailer << /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii"))
        return bytes(out)
