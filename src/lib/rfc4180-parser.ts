/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * RFC-4180 Compliant CSV/TSV State-Machine Parser, Fuzzy Column Mapper &
 * Magic-Byte File Signature Verifier (zero external dependencies, 100% free).
 */

export interface MagicByteCheckResult {
  ok: boolean;
  detectedSignature: string;
  blocked: boolean;
  reason: string;
}

const EXEC_BLOCK_EXTS = new Set([".exe", ".dll", ".bat", ".cmd", ".ps1", ".vbs", ".msi", ".com", ".scr"]);

/** Verifies real binary magic bytes against the declared filename extension. */
export function verifyBufferMagicBytes(filename: string, buf: Buffer): MagicByteCheckResult {
  const lower = filename.toLowerCase();
  const ext = lower.includes(".") ? "." + lower.split(".").pop()! : "";
  if (EXEC_BLOCK_EXTS.has(ext)) {
    return { ok: false, detectedSignature: "blocked_extension", blocked: true, reason: `Executable extension ${ext} blocked.` };
  }

  const head = buf.subarray(0, 32);
  let detected = "unknown";
  if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) detected = "executable_pe";
  else if (head.length >= 4 && head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) detected = "executable_elf";
  else if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) detected = "image_jpeg";
  else if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) detected = "image_png";
  else if (head.length >= 5 && head.subarray(0, 5).toString("ascii") === "%PDF-") detected = "document_pdf";
  else if (head.length >= 4 && head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) detected = "archive_zip_ooxml";
  else if (head.length >= 2 && head[0] === 0x1f && head[1] === 0x8b) detected = "archive_gzip";
  else if (head.length >= 6 && head.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) detected = "archive_7z";
  else if (head.length >= 16 && head.subarray(0, 15).toString("ascii") === "SQLite format 3") detected = "database_sqlite";

  if (detected === "executable_pe" || detected === "executable_elf") {
    return {
      ok: false,
      detectedSignature: detected,
      blocked: true,
      reason: `Security block: executable binary (${detected}) disguised as ${ext || "file"}.`,
    };
  }
  if (detected === "image_jpeg" && (ext === ".pdf" || ext === ".csv" || ext === ".docx" || ext === ".xlsx")) {
    return { ok: false, detectedSignature: detected, blocked: false, reason: "MIME/magic-byte mismatch (JPEG inside doc/data)." };
  }
  if (detected === "document_pdf" && (ext === ".jpg" || ext === ".jpeg" || ext === ".png" || ext === ".webp")) {
    return { ok: false, detectedSignature: detected, blocked: false, reason: "MIME/magic-byte mismatch (PDF inside image)." };
  }
  return { ok: true, detectedSignature: detected, blocked: false, reason: "" };
}

/**
 * Full RFC-4180 compliant CSV / TSV parser supporting:
 *   - UTF-8 BOM stripping
 *   - Quoted fields with embedded commas, delimiters, and newlines
 *   - Escaped double-quotes ("")
 *   - Mixed CRLF / LF line endings
 */
export function parseRfc4180Records(rawText: string, delimiter?: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, "");
  if (!text.trim()) return [];

  // Auto-detect delimiter from first non-empty line if omitted
  const delim =
    delimiter ??
    (() => {
      const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
      const tabs = (firstLine.match(/\t/g) ?? []).length;
      const semis = (firstLine.match(/;/g) ?? []).length;
      const commas = (firstLine.match(/,/g) ?? []).length;
      if (tabs > commas && tabs >= semis) return "\t";
      if (semis > commas) return ";";
      return ",";
    })();

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  if (rows.length < 2) return [];

  const headers = rows[0]!.map((h) => h.trim());
  const out: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r += 1) {
    const vals = rows[r]!;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const h = headers[c]!;
      if (h) obj[h] = vals[c] ?? "";
    }
    if (Object.values(obj).some((v) => v.length > 0)) out.push(obj);
  }
  return out;
}

const FUZZY_ALIASES: Record<string, string[]> = {
  memberCode: [
    "membercode", "sapid", "sap", "rollno", "rollnumber", "empid", "employeeid",
    "cnic", "nationalid", "badge", "badge#", "badgeno", "sku", "itemcode", "studentid", "id", "code",
  ],
  fullName: [
    "fullname", "name", "studentname", "employeename", "candidate", "candidatename",
    "personname", "title", "displayname",
  ],
  department: ["department", "dept", "branch", "faculty", "class", "section", "division", "team", "campus", "site"],
  role: ["role", "roletype", "designation", "position", "jobtitle", "category", "type", "rank"],
  shiftStart: ["shiftstart", "intime", "starttime", "shift"],
  shiftEnd: ["shiftend", "outtime", "endtime"],
  phone: ["phone", "mobile", "contact", "tel", "whatsapp", "cell"],
  email: ["email", "mail", "emailaddress"],
};

function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9#]/g, "");
}

/** Maps arbitrary messy headers onto canonical Vigil Sentinel Pro fields. */
export function mapFuzzyRosterRecord(raw: Record<string, string>, fallbackIndex: number): {
  memberCode: string;
  fullName: string;
  department: string;
  roleType: "student" | "employee";
  shiftStart: string;
  shiftEnd: string;
  phone: string;
  email: string;
} | null {
  const buckets: Record<string, string> = {};
  for (const [origKey, val] of Object.entries(raw)) {
    const nk = normKey(origKey);
    if (!nk) continue;
    for (const [canon, aliases] of Object.entries(FUZZY_ALIASES)) {
      if (buckets[canon]) continue;
      if (aliases.includes(nk) || aliases.some((a) => a.length >= 4 && nk.includes(a))) {
        buckets[canon] = val.trim();
        break;
      }
    }
  }

  const fullName = buckets.fullName || "";
  const memberCode = buckets.memberCode || `MEM-${String(fallbackIndex).padStart(4, "0")}`;
  if (!fullName && !buckets.memberCode) return null;

  let shiftStart = "09:00";
  let shiftEnd = "17:00";
  const rawShift = buckets.shiftStart || "";
  const rangeMatch = /^(\d{2}:\d{2})\s*[-–to]+\s*(\d{2}:\d{2})$/i.exec(rawShift);
  if (rangeMatch) {
    shiftStart = rangeMatch[1]!;
    shiftEnd = rangeMatch[2]!;
  } else if (/^\d{2}:\d{2}$/.test(rawShift)) {
    shiftStart = rawShift;
  }
  if (/^\d{2}:\d{2}$/.test(buckets.shiftEnd || "")) {
    shiftEnd = buckets.shiftEnd!;
  }

  const roleRaw = (buckets.role || "student").toLowerCase();
  const isEmp =
    roleRaw.includes("emp") ||
    roleRaw.includes("work") ||
    roleRaw.includes("staff") ||
    roleRaw.includes("manager") ||
    roleRaw.includes("engineer") ||
    roleRaw.includes("doctor") ||
    roleRaw.includes("nurse") ||
    roleRaw.includes("chef") ||
    roleRaw.includes("officer") ||
    roleRaw.includes("guard") ||
    roleRaw.includes("teacher") ||
    roleRaw.includes("prof");

  return {
    memberCode: memberCode.slice(0, 64),
    fullName: (fullName || memberCode).slice(0, 160),
    department: (buckets.department || "General").slice(0, 120),
    roleType: isEmp ? "employee" : "student",
    shiftStart,
    shiftEnd,
    phone: (buckets.phone || "").slice(0, 32),
    email: (buckets.email || "").slice(0, 160),
  };
}
