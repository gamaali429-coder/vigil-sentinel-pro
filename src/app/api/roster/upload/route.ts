/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { db, rosterMembers } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { parseRosterText, type ParsedRosterEntry } from "@/lib/attendance-engine";
import { requireRoles, writeAudit } from "@/lib/auth";
import { ALLOWED_ROSTER_EXTENSIONS, MAX_DIRECT_UPLOAD_BYTES, sha256Buffer, validateUploadFile } from "@/lib/security-utils";
import { verifyBufferMagicBytes } from "@/lib/rfc4180-parser";
import { xlsxToCsvText } from "@/lib/xlsx-reader";

export const dynamic = "force-dynamic";

/**
 * POST — Universal Roster File Upload (.docx, .pdf, .csv, .txt, .json).
 * Enforces 50 MB limit, extension allowlist, SHA-256 hashing, and up to 500 members.
 * Uses Python Vision Bridge (`/parse-roster`) for .docx/.pdf with local parser for CSV/TXT/JSON.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const formData = await request.formData().catch(() => null);
    const file = formData?.get("file");
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Attach a roster file (.docx, .pdf, .csv, .txt, .json)." }, { status: 400 });
    }

    const check = validateUploadFile(file.name, file.size, ALLOWED_ROSTER_EXTENSIONS, MAX_DIRECT_UPLOAD_BYTES);
    if (!check.ok) {
      return NextResponse.json(
        {
          error:
            file.size > MAX_DIRECT_UPLOAD_BYTES
              ? `${check.error} Use the resumable chunked uploader (/api/uploads/chunked) for files up to 2 GB.`
              : check.error,
        },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const magic = verifyBufferMagicBytes(check.safeName, buffer);
    if (!magic.ok) {
      return NextResponse.json({ error: magic.reason || "Magic-byte signature verification failed." }, { status: 400 });
    }
    const fileSha = sha256Buffer(buffer);

    // Persist safely into world_sentinel_outputs/uploads/
    const uploadDir = path.resolve(process.cwd(), "world_sentinel_outputs", "uploads");
    await mkdir(/*turbopackIgnore: true*/ uploadDir, { recursive: true });
    const storedName = `roster_${Date.now()}_${check.safeName}`;
    await writeFile(/*turbopackIgnore: true*/ path.join(uploadDir, storedName), buffer);

    let entries: ParsedRosterEntry[] = [];

    if (check.ext === ".xlsx") {
      try {
        const csvText = xlsxToCsvText(buffer);
        entries = parseRosterText(check.safeName.replace(/\.xlsx$/i, ".csv"), csvText);
      } catch (xlsxErr) {
        return NextResponse.json(
          { error: `Failed to parse Excel (.xlsx) file "${check.safeName}": ${xlsxErr instanceof Error ? xlsxErr.message : "invalid XML"}` },
          { status: 400 },
        );
      }
    } else if (check.ext === ".docx" || check.ext === ".pdf" || check.ext === ".xls") {
      // Forward binary Word/PDF/legacy XLS to Python Vision Bridge `/parse-roster-path`
      const baseUrl = (process.env.VISION_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
      const secret = process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "";
      try {
        const res = await fetch(`${baseUrl}/parse-roster-path`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secret ? { "X-Service-Secret": secret } : {}),
          },
          body: JSON.stringify({ file_path: path.join(uploadDir, storedName) }),
          signal: AbortSignal.timeout(25_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { members?: ParsedRosterEntry[] };
          entries = (data.members ?? []).slice(0, 500);
        } else {
          const errText = await res.text().catch(() => "");
          return NextResponse.json(
            { error: `Python roster parser returned HTTP ${res.status} for ${check.ext}: ${errText || "check vision_bridge_server.py logs"}` },
            { status: 502 },
          );
        }
      } catch (bridgeErr) {
        return NextResponse.json(
          {
            error: `Start the Python Vision Bridge to parse ${check.ext} rosters (${bridgeErr instanceof Error ? bridgeErr.message : "unreachable"}), or upload .csv / .xlsx / .txt / .json directly.`,
          },
          { status: 503 },
        );
      }
    } else if (check.ext === ".zip" || [".jpg", ".jpeg", ".png", ".webp", ".bmp"].includes(check.ext)) {
      return NextResponse.json(
        { error: `Use the resumable uploader (/api/uploads/chunked with target="student") for ${check.ext} face datasets.` },
        { status: 400 },
      );
    } else {
      entries = parseRosterText(check.safeName, buffer.toString("utf8"));
    }

    if (entries.length === 0) {
      return NextResponse.json({ error: "No valid roster rows found in uploaded file." }, { status: 400 });
    }

    let upserted = 0;
    for (const entry of entries.slice(0, 500)) {
      await db
        .insert(rosterMembers)
        .values({
          memberCode: entry.memberCode,
          fullName: entry.fullName,
          department: entry.department,
          roleType: entry.roleType,
          shiftStart: entry.shiftStart,
          shiftEnd: entry.shiftEnd,
          active: true,
        })
        .onConflictDoUpdate({
          target: rosterMembers.memberCode,
          set: {
            fullName: entry.fullName,
            department: entry.department,
            roleType: entry.roleType,
            shiftStart: entry.shiftStart,
            shiftEnd: entry.shiftEnd,
            active: true,
          },
        });
      upserted += 1;
    }

    await writeAudit(
      auth.user.name,
      "roster.upload",
      check.safeName,
      `Imported ${upserted} roster members (SHA-256 ${fileSha.slice(0, 12)})`,
      "info",
    );

    return NextResponse.json({ ok: true, imported: upserted, sha256: fileSha, file: storedName }, { status: 201 });
  } catch (err) {
    console.error("POST /api/roster/upload failed:", err);
    return NextResponse.json(
      { error: `Failed to import roster file: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 500 },
    );
  }
}
