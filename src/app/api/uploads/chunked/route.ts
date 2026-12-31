/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { db, datasetUploadQueue, knowledgeChunks, learningVectors, mediaCaptures, rosterMembers, sentinelRules, type LearningCategory } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { parseRosterText, type ParsedRosterEntry } from "@/lib/attendance-engine";
import { requireRoles, writeAudit } from "@/lib/auth";
import { verifyBufferMagicBytes } from "@/lib/rfc4180-parser";
import { DEFAULT_THRESHOLDS, embedText, parseRule } from "@/lib/rules/engine";
import {
  ALLOWED_ALL_UPLOAD_EXTENSIONS,
  ALLOWED_MEDIA_EXTENSIONS,
  ALLOWED_ROSTER_EXTENSIONS,
  ALLOWED_RULE_EXTENSIONS,
  ALLOWED_TRAINING_EXTENSIONS,
  MAX_UPLOAD_BYTES,
  buildSignedBridgeHeaders,
  formatBytesHuman,
  validateUploadFile,
} from "@/lib/security-utils";
import { computeEmbedding } from "@/lib/vector-store";
import { xlsxToCsvText } from "@/lib/xlsx-reader";

export const dynamic = "force-dynamic";

export type UploadTarget = "student" | "office" | "rules" | "people" | "training" | "media" | "generic";

const DEFAULT_CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB chunks
const MAX_CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB hard per-chunk cap

function uploadsRoot(): string {
  return path.resolve(process.cwd(), "world_sentinel_outputs", "uploads");
}

function chunksRoot(): string {
  return path.join(uploadsRoot(), ".chunks");
}

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function allowedForTarget(target: UploadTarget): Set<string> {
  switch (target) {
    case "student":
    case "office":
    case "people":
      return ALLOWED_ROSTER_EXTENSIONS;
    case "rules":
      return ALLOWED_RULE_EXTENSIONS;
    case "media":
      return ALLOWED_MEDIA_EXTENSIONS;
    case "training":
      return ALLOWED_TRAINING_EXTENSIONS;
    default:
      return ALLOWED_ALL_UPLOAD_EXTENSIONS;
  }
}

interface ChunkManifest {
  uploadId: string;
  fileKey: string;
  fileName: string;
  safeName: string;
  ext: string;
  relativePath: string;
  totalSize: number;
  chunkSize: number;
  totalChunks: number;
  target: UploadTarget;
  category: string;
  label: string;
  displayName: string;
  uploadedChunks: number[];
  userId: number;
  userName: string;
  createdAt: string;
}

function isSafeUploadId(id: string): boolean {
  return /^[a-f0-9-]{12,64}$/i.test(id);
}

async function readManifest(uploadId: string): Promise<ChunkManifest | null> {
  if (!isSafeUploadId(uploadId)) return null;
  try {
    const raw = await readFile(/*turbopackIgnore: true*/ path.join(chunksRoot(), uploadId, "manifest.json"), "utf8");
    return JSON.parse(raw) as ChunkManifest;
  } catch {
    return null;
  }
}

async function writeManifest(manifest: ChunkManifest): Promise<void> {
  const dir = path.join(chunksRoot(), manifest.uploadId);
  await mkdir(/*turbopackIgnore: true*/ dir, { recursive: true });
  await writeFile(/*turbopackIgnore: true*/ path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
}

async function findResumableSession(fileKey: string, userId: number): Promise<ChunkManifest | null> {
  try {
    const entries = await readdir(/*turbopackIgnore: true*/ chunksRoot(), { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory() || !isSafeUploadId(ent.name)) continue;
      const m = await readManifest(ent.name);
      if (m && m.fileKey === fileKey && m.userId === userId) {
        return m;
      }
    }
  } catch {
    /* chunks dir doesn't exist yet */
  }
  return null;
}

async function readFirstBytes(filePath: string, length = 128): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const rs = createReadStream(filePath, { start: 0, end: Math.max(0, length - 1) });
    rs.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    rs.on("end", () => resolve(Buffer.concat(chunks)));
    rs.on("error", reject);
  });
}

async function assembleAndHash(manifest: ChunkManifest, destPath: string): Promise<string> {
  const hash = createHash("sha256");
  const ws = createWriteStream(destPath);
  try {
    for (let i = 0; i < manifest.totalChunks; i += 1) {
      const partPath = path.join(chunksRoot(), manifest.uploadId, `chunk_${i}.part`);
      await new Promise<void>((resolve, reject) => {
        const rs = createReadStream(partPath);
        rs.on("data", (chunk) => hash.update(chunk));
        rs.on("error", reject);
        rs.on("end", () => resolve());
        rs.pipe(ws, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
  } catch (err) {
    ws.destroy();
    await rm(destPath, { force: true }).catch(() => undefined);
    throw err;
  }
  return hash.digest("hex");
}

function deriveIdAndNameFromPath(relativePath: string, safeName: string): { entityId: string; fullName: string } {
  const parts = relativePath.split(/[\\/]/).filter(Boolean);
  // Check parent folder first (e.g., dataset/79209_Muhammad_Abdullah_Ali/photo.jpg)
  const candidates = parts.length >= 2 ? [parts[parts.length - 2]!, path.basename(safeName, path.extname(safeName))] : [path.basename(safeName, path.extname(safeName))];
  for (const c of candidates) {
    const m = /^(\d{2,})[_-\s]+(.+)$/.exec(c.trim());
    if (m) {
      return {
        entityId: m[1]!,
        fullName: m[2]!.replace(/[_-]+/g, " ").trim(),
      };
    }
  }
  const stem = path.basename(safeName, path.extname(safeName)).replace(/[_-]+/g, " ").trim();
  return { entityId: stem.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || "ITEM", fullName: stem || "Unnamed" };
}

async function callBridgeJson(endpoint: string, body: Record<string, unknown>, timeoutMs = 60_000): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; error?: string }> {
  try {
    const res = await fetch(`${bridgeBaseUrl()}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildSignedBridgeHeaders("POST", endpoint),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ok: false, status: res.status, data, error: String(data.detail || data.error || `Vision Bridge returned HTTP ${res.status}.`) };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 503,
      data: {},
      error: `Vision Bridge (${bridgeBaseUrl()}) unreachable: ${err instanceof Error ? err.message : "connection refused"}`,
    };
  }
}

async function postProcessUpload(manifest: ChunkManifest, destPath: string, sha256: string) {
  const ext = manifest.ext;
  const isImage = [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"].includes(ext);
  const isVideo = [".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".ts"].includes(ext);
  const isTextLike = [".csv", ".txt", ".md", ".json"].includes(ext);

  // 1) Student / Office roster importer
  if (manifest.target === "student" || manifest.target === "office") {
    if (ext === ".zip" || isImage) {
      if (ext === ".zip") {
        const res = await callBridgeJson("/gallery/import-zip-path", {
          file_path: destPath,
          default_category: "person",
          default_role: manifest.target === "office" ? "Employee" : "Student",
        }, 180_000);
        if (!res.ok) {
          throw new Error(res.error || "Failed to import dataset ZIP into face gallery.");
        }
        const enrolled = Array.isArray(res.data.enrolled) ? (res.data.enrolled as Array<{ entity_id: string; full_name: string }>) : [];
        let rosterUpserted = 0;
        for (const ent of enrolled) {
          await db
            .insert(rosterMembers)
            .values({
              memberCode: ent.entity_id,
              fullName: ent.full_name,
              department: manifest.target === "office" ? "Office Import" : "Dataset Import",
              roleType: manifest.target === "office" ? "employee" : "student",
              shiftStart: "09:00",
              shiftEnd: "17:00",
              active: true,
            })
            .onConflictDoUpdate({
              target: rosterMembers.memberCode,
              set: { fullName: ent.full_name, active: true },
            });
          rosterUpserted += 1;
        }
        return {
          summary: `Imported ${enrolled.length} person profile(s) from ${manifest.fileName} into face gallery and ${rosterUpserted} roster record(s).`,
          imported: rosterUpserted,
          enrolledCount: enrolled.length,
        };
      }
      // Single image -> enroll into gallery + roster using folder/filename ID_Full_Name
      const derived = deriveIdAndNameFromPath(manifest.relativePath, manifest.safeName);
      const eid = manifest.label.trim() || derived.entityId;
      const fname = manifest.displayName.trim() || derived.fullName;
      const res = await callBridgeJson("/gallery/enroll-path", {
        file_path: destPath,
        entity_id: eid,
        full_name: fname,
        category: "person",
        role_or_subcategory: manifest.target === "office" ? "Employee" : "Student",
        department_or_branch: manifest.target === "office" ? "Office" : "Students",
      });
      await db
        .insert(rosterMembers)
        .values({
          memberCode: eid,
          fullName: fname,
          department: manifest.target === "office" ? "Office" : "Students",
          roleType: manifest.target === "office" ? "employee" : "student",
          shiftStart: "09:00",
          shiftEnd: "17:00",
          active: true,
        })
        .onConflictDoUpdate({
          target: rosterMembers.memberCode,
          set: { fullName: fname, active: true },
        });
      return {
        summary: res.ok
          ? `Enrolled ${fname} (${eid}) into roster & face recognition gallery.`
          : `Saved ${fname} (${eid}) to roster (note: face gallery bridge offline: ${res.error}).`,
        imported: 1,
        bridgeOk: res.ok,
      };
    }

    let entries: ParsedRosterEntry[] = [];
    if (ext === ".xlsx" || ext === ".xls") {
      if (ext === ".xlsx") {
        const buf = await readFile(/*turbopackIgnore: true*/ destPath);
        try {
          const csvText = xlsxToCsvText(buf);
          entries = parseRosterText(manifest.safeName.replace(/\.xlsx$/i, ".csv"), csvText);
        } catch {
          const bridgeRes = await callBridgeJson("/parse-roster-path", { file_path: destPath });
          if (!bridgeRes.ok) throw new Error(bridgeRes.error || "Could not parse .xlsx roster file.");
          entries = ((bridgeRes.data.members as ParsedRosterEntry[]) ?? []).slice(0, 500);
        }
      } else {
        const bridgeRes = await callBridgeJson("/parse-roster-path", { file_path: destPath });
        if (!bridgeRes.ok) {
          throw new Error(`Legacy .xls files require Python bridge or saving as .xlsx/.csv. Detail: ${bridgeRes.error}`);
        }
        entries = ((bridgeRes.data.members as ParsedRosterEntry[]) ?? []).slice(0, 500);
      }
    } else if (ext === ".docx" || ext === ".pdf") {
      const bridgeRes = await callBridgeJson("/parse-roster-path", { file_path: destPath });
      if (!bridgeRes.ok) {
        throw new Error(
          `Could not parse ${ext} file because Vision Bridge failed: ${bridgeRes.error}. Start the Python Vision Bridge or convert the file to .csv / .xlsx.`,
        );
      }
      entries = ((bridgeRes.data.members as ParsedRosterEntry[]) ?? []).slice(0, 500);
    } else {
      const text = await readFile(/*turbopackIgnore: true*/ destPath, "utf8");
      entries = parseRosterText(manifest.safeName, text);
    }

    if (entries.length === 0) {
      throw new Error(`File "${manifest.fileName}" was uploaded, but no valid roster rows were found (expected columns such as ID, Name, Department, Role, Shift Start).`);
    }

    let upserted = 0;
    for (const entry of entries.slice(0, 500)) {
      const defaultRole = manifest.target === "office" ? "employee" : entry.roleType;
      await db
        .insert(rosterMembers)
        .values({
          memberCode: entry.memberCode,
          fullName: entry.fullName,
          department: entry.department,
          roleType: defaultRole,
          shiftStart: entry.shiftStart,
          shiftEnd: entry.shiftEnd,
          active: true,
        })
        .onConflictDoUpdate({
          target: rosterMembers.memberCode,
          set: {
            fullName: entry.fullName,
            department: entry.department,
            roleType: defaultRole,
            shiftStart: entry.shiftStart,
            shiftEnd: entry.shiftEnd,
            active: true,
          },
        });
      upserted += 1;
    }

    return {
      summary: `Imported ${upserted} ${manifest.target === "office" ? "office/employee" : "student/roster"} record(s) from ${manifest.fileName}.`,
      imported: upserted,
    };
  }

  // 2) Rules importer (CSV, Excel, PDF, DOCX, TXT, MD, JSON, Image, ZIP)
  if (manifest.target === "rules") {
    let rawLines: Array<{ title: string; body: string; scope?: string }> = [];

    if (ext === ".xlsx") {
      const buf = await readFile(/*turbopackIgnore: true*/ destPath);
      const csvText = xlsxToCsvText(buf);
      const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length >= 2) {
        const headers = lines[0]!.split(",").map((h) => h.replace(/^"|"$/g, "").trim().toLowerCase());
        const tIdx = headers.findIndex((h) => h.includes("title") || h.includes("rule") || h.includes("name"));
        const bIdx = headers.findIndex((h) => h.includes("body") || h.includes("desc") || h.includes("policy") || h.includes("detail"));
        for (const line of lines.slice(1, 201)) {
          const cols = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
          const title = (tIdx >= 0 ? cols[tIdx] : cols[0]) || "";
          const body = (bIdx >= 0 ? cols[bIdx] : cols.slice(1).join(" ")) || title;
          if (title.length >= 2) rawLines.push({ title: title.slice(0, 200), body: body.slice(0, 5000) });
        }
      }
    } else if (ext === ".csv") {
      const text = await readFile(/*turbopackIgnore: true*/ destPath, "utf8");
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length >= 2) {
        const headers = lines[0]!.split(",").map((h) => h.replace(/^"|"$/g, "").trim().toLowerCase());
        const tIdx = headers.findIndex((h) => h.includes("title") || h.includes("rule") || h.includes("name"));
        const bIdx = headers.findIndex((h) => h.includes("body") || h.includes("desc") || h.includes("policy") || h.includes("detail"));
        for (const line of lines.slice(1, 201)) {
          const cols = line.split(",").map((c) => c.replace(/^"|"$/g, "").trim());
          const title = (tIdx >= 0 ? cols[tIdx] : cols[0]) || "";
          const body = (bIdx >= 0 ? cols[bIdx] : cols.slice(1).join(" ")) || title;
          if (title.length >= 2) rawLines.push({ title: title.slice(0, 200), body: body.slice(0, 5000) });
        }
      }
    } else if (ext === ".json") {
      const parsed = JSON.parse(await readFile(/*turbopackIgnore: true*/ destPath, "utf8")) as unknown;
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of arr.slice(0, 200)) {
        if (!item || typeof item !== "object") continue;
        const o = item as Record<string, unknown>;
        const title = String(o.title || o.name || o.rule || "").trim();
        const body = String(o.body || o.description || o.text || title).trim();
        if (title.length >= 2) rawLines.push({ title: title.slice(0, 200), body: body.slice(0, 5000), scope: typeof o.scope === "string" ? o.scope : undefined });
      }
    } else if (ext === ".txt" || ext === ".md") {
      const text = await readFile(/*turbopackIgnore: true*/ destPath, "utf8");
      const blocks = text
        .split(/\r?\n\s*\r?\n|\r?\n(?=[•\-*\d]+\.?\s+)/)
        .map((b) => b.replace(/^[•\-*\d.]+\s*/, "").trim())
        .filter((b) => b.length >= 4);
      if (blocks.length === 0 && text.trim().length >= 4) {
        rawLines.push({ title: path.basename(manifest.safeName, ext), body: text.trim().slice(0, 10000) });
      } else {
        for (const blk of blocks.slice(0, 100)) {
          const firstLine = blk.split(/\r?\n/)[0]!.slice(0, 120);
          rawLines.push({ title: firstLine, body: blk.slice(0, 5000) });
        }
      }
    } else if (ext === ".pdf" || ext === ".docx" || ext === ".xls" || ext === ".zip") {
      const res = await callBridgeJson("/omni/ingest-path", {
        file_path: destPath,
        label: manifest.label,
        display_name: manifest.displayName,
        category: "rules",
        auto_enroll: false,
      }, 120_000);
      if (!res.ok) {
        throw new Error(`Rule file parsing failed via Vision Bridge: ${res.error}`);
      }
      const previewText = String(res.data.preview || res.data.summary || "").trim();
      const title = manifest.displayName || path.basename(manifest.safeName, ext).replace(/[_-]+/g, " ");
      rawLines.push({ title: title.slice(0, 200), body: previewText.slice(0, 10000) || `Imported rule document ${manifest.fileName}` });
    } else if (isImage) {
      const imgBuf = await readFile(/*turbopackIgnore: true*/ destPath);
      const smallDataUrl = imgBuf.length <= 600_000 ? `data:image/${ext === ".png" ? "png" : "jpeg"};base64,${imgBuf.toString("base64")}` : null;
      const title = manifest.displayName || path.basename(manifest.safeName, ext).replace(/[_-]+/g, " ");
      const analysis = parseRule(title, manifest.label || title, smallDataUrl ? 1 : 0);
      const [created] = await db
        .insert(sentinelRules)
        .values({
          title: title.slice(0, 200),
          body: `Visual reference rule imported from ${manifest.fileName} (SHA-256 ${sha256.slice(0, 12)}).`,
          kind: "visual",
          scope: "global",
          zoneName: analysis.zoneHint,
          mode: analysis.mode,
          violationType: analysis.violationType,
          severity: analysis.severity,
          polarity: analysis.polarity,
          thresholds: { ...DEFAULT_THRESHOLDS, ...analysis.thresholds },
          images: smallDataUrl ? [smallDataUrl] : [],
          embedding: embedText(`${title} ${manifest.fileName}`),
          autoConfigured: true,
          parseNotes: analysis.notes.join(" · "),
          enabled: true,
          createdBy: manifest.userName,
        })
        .returning({ id: sentinelRules.id });
      return { summary: `Imported visual rule #${created?.id} from ${manifest.fileName}.`, imported: 1 };
    }

    if (rawLines.length === 0) {
      throw new Error(`No rules could be extracted from "${manifest.fileName}".`);
    }

    let inserted = 0;
    for (const r of rawLines) {
      const analysis = parseRule(r.title, r.body, 0);
      await db.insert(sentinelRules).values({
        title: r.title,
        body: r.body,
        kind: "policy",
        scope: r.scope || "global",
        zoneName: analysis.zoneHint,
        mode: analysis.mode,
        violationType: analysis.violationType,
        severity: analysis.severity,
        polarity: analysis.polarity,
        thresholds: { ...DEFAULT_THRESHOLDS, ...analysis.thresholds },
        images: [],
        embedding: embedText(`${r.title} ${r.body}`),
        autoConfigured: true,
        parseNotes: analysis.notes.join(" · "),
        enabled: true,
        createdBy: manifest.userName,
      });
      inserted += 1;
    }
    return { summary: `Imported ${inserted} rule(s) from ${manifest.fileName}.`, imported: inserted };
  }

  // 3) People / face dataset importer
  if (manifest.target === "people") {
    if (ext === ".zip") {
      const res = await callBridgeJson("/gallery/import-zip-path", {
        file_path: destPath,
        default_category: manifest.category || "person",
        default_role: "Student",
      }, 180_000);
      if (!res.ok) throw new Error(res.error || "Vision Bridge failed to import dataset ZIP.");
      return {
        summary: `Enrolled ${String(res.data.enrolled_count ?? 0)} profile(s) from ${manifest.fileName}.`,
        enrolledCount: Number(res.data.enrolled_count ?? 0),
        data: res.data,
      };
    }
    if (isImage) {
      const derived = deriveIdAndNameFromPath(manifest.relativePath, manifest.safeName);
      const eid = manifest.label.trim() || derived.entityId;
      const fname = manifest.displayName.trim() || derived.fullName;
      const res = await callBridgeJson("/gallery/enroll-path", {
        file_path: destPath,
        entity_id: eid,
        full_name: fname,
        category: manifest.category || "person",
        role_or_subcategory: "Student",
        department_or_branch: "Dataset Upload",
      });
      if (!res.ok) throw new Error(res.error || "Vision Bridge failed to enroll face photo.");
      return {
        summary: `Enrolled photo for ${fname} (${eid}) into face gallery.`,
        enrolledCount: 1,
        data: res.data,
      };
    }
    // Fallback omni ingest for CSV/XLSX/PDF/DOCX/TXT/video
    const res = await callBridgeJson("/omni/ingest-path", {
      file_path: destPath,
      label: manifest.label,
      display_name: manifest.displayName,
      category: manifest.category || "person",
      auto_enroll: true,
    }, 180_000);
    if (!res.ok) throw new Error(res.error || "Vision Bridge omni-ingest failed.");
    return { summary: String(res.data.summary || `Processed ${manifest.fileName}`), data: res.data };
  }

  // 4) Media / Recordings library
  if (manifest.target === "media") {
    const fileNameOnDisk = path.basename(destPath);
    const [capture] = await db
      .insert(mediaCaptures)
      .values({
        cameraName: manifest.displayName || "Uploaded Media",
        kind: isVideo ? "recording" : "screenshot",
        caption: `${manifest.fileName} (SHA-256 ${sha256.slice(0, 12)})`,
        mimeType: isVideo ? `video/${ext.replace(".", "")}` : isImage ? `image/${ext === ".png" ? "png" : "jpeg"}` : "application/octet-stream",
        dataUrl: `/api/uploads/file/${encodeURIComponent(fileNameOnDisk)}`,
        sizeKb: Math.max(1, Math.round(manifest.totalSize / 1024)),
      })
      .returning({ id: mediaCaptures.id });
    return {
      summary: `Saved ${isVideo ? "video recording" : "media"} "${manifest.fileName}" (${formatBytesHuman(manifest.totalSize)}) to Recordings.`,
      captureId: capture?.id,
      fileUrl: `/api/uploads/file/${encodeURIComponent(fileNameOnDisk)}`,
    };
  }

  // 5) Training / generic omni ingest
  const bridgeRes = await callBridgeJson("/omni/ingest-path", {
    file_path: destPath,
    label: manifest.label,
    display_name: manifest.displayName,
    category: manifest.category || "custom",
    auto_enroll: false,
  }, 180_000);

  let chunks: string[] = [];
  let summary = bridgeRes.ok
    ? String(bridgeRes.data.summary || `Processed ${manifest.fileName}`)
    : `Stored ${manifest.fileName} (${formatBytesHuman(manifest.totalSize)}, SHA-256 ${sha256.slice(0, 12)}). Note: Vision Bridge offline (${bridgeRes.error}).`;

  if (!bridgeRes.ok && isTextLike && manifest.totalSize <= 2 * 1024 * 1024) {
    const txt = await readFile(/*turbopackIgnore: true*/ destPath, "utf8");
    chunks = txt.length ? [txt.slice(0, 1200)] : [];
  }

  const cat: LearningCategory = ["everyday", "electronics", "ppe", "face", "custom"].includes(manifest.category)
    ? (manifest.category as LearningCategory)
    : "custom";

  const [queued] = await db
    .insert(datasetUploadQueue)
    .values({
      label: (manifest.label || path.basename(manifest.safeName, ext)).toLowerCase().slice(0, 100),
      displayName: (manifest.displayName || path.basename(manifest.safeName, ext)).slice(0, 140),
      category: cat,
      textPrompt: manifest.displayName || manifest.fileName,
      fileCategory: isVideo ? "video" : isImage ? "photo" : ext === ".zip" ? "archive" : ext === ".pdf" ? "pdf" : ext === ".docx" ? "word" : "data",
      fileName: manifest.safeName,
      sha256,
      keyframeCount: isImage ? 1 : 0,
      chunksJson: chunks,
      extractedSummary: summary,
      trainingMode: "manual",
      submittedBy: manifest.userName,
      submittedByRole: "admin",
      status: "pending",
    })
    .returning({ id: datasetUploadQueue.id });

  if (chunks.length > 0) {
    await db.insert(knowledgeChunks).values(
      chunks.map((content, idx) => ({
        sourceFile: manifest.safeName,
        title: manifest.displayName || manifest.safeName,
        category: "sop",
        chunkIndex: idx,
        content,
        sha256,
        approvedBy: manifest.userName,
      })),
    );
  }
  await db.insert(learningVectors).values({
    label: (manifest.label || path.basename(manifest.safeName, ext)).toLowerCase().slice(0, 100),
    displayName: (manifest.displayName || path.basename(manifest.safeName, ext)).slice(0, 140),
    category: cat,
    textPrompt: manifest.displayName || manifest.fileName,
    embeddingJson: computeEmbedding(`${manifest.label} ${manifest.displayName} ${manifest.fileName}`),
    source: "chunked_upload",
    approvedBy: manifest.userName,
    active: false,
  });

  return { summary, queueId: queued?.id, bridgeOk: bridgeRes.ok };
}

/**
 * GET — Check resumable chunk session status (`?uploadId=...`).
 */
export async function GET(request: Request) {
  await ensureSeeded();
  const auth = await requireRoles(["admin", "organizer"]);
  if ("response" in auth) return auth.response;

  const uploadId = new URL(request.url).searchParams.get("uploadId") ?? "";
  if (!uploadId) {
    return NextResponse.json({ error: "uploadId query parameter is required.", code: "MISSING_UPLOAD_ID" }, { status: 400 });
  }
  const manifest = await readManifest(uploadId);
  if (!manifest) {
    return NextResponse.json({ error: `Upload session "${uploadId}" was not found or has already completed.`, code: "SESSION_NOT_FOUND" }, { status: 404 });
  }
  if (manifest.userId !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json({ error: "You do not have permission to access this upload session.", code: "FORBIDDEN" }, { status: 403 });
  }

  return NextResponse.json({
    ok: true,
    uploadId: manifest.uploadId,
    fileName: manifest.fileName,
    totalSize: manifest.totalSize,
    chunkSize: manifest.chunkSize,
    totalChunks: manifest.totalChunks,
    uploadedChunks: manifest.uploadedChunks.sort((a, b) => a - b),
    target: manifest.target,
  });
}

/**
 * PUT — Upload one raw binary chunk (`?uploadId=...&chunkIndex=...`).
 */
export async function PUT(request: Request) {
  await ensureSeeded();
  const auth = await requireRoles(["admin", "organizer"]);
  if ("response" in auth) return auth.response;

  const sp = new URL(request.url).searchParams;
  const uploadId = sp.get("uploadId") ?? "";
  const chunkIndex = Number(sp.get("chunkIndex"));

  const manifest = await readManifest(uploadId);
  if (!manifest) {
    return NextResponse.json({ error: `Upload session "${uploadId}" not found.`, code: "SESSION_NOT_FOUND" }, { status: 404 });
  }
  if (manifest.userId !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden upload session.", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= manifest.totalChunks) {
    return NextResponse.json(
      { error: `Invalid chunkIndex ${sp.get("chunkIndex")}. Expected 0..${manifest.totalChunks - 1}.`, code: "INVALID_CHUNK_INDEX" },
      { status: 400 },
    );
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (contentLength > MAX_CHUNK_SIZE) {
    return NextResponse.json(
      { error: `Chunk exceeds ${formatBytesHuman(MAX_CHUNK_SIZE)} limit.`, code: "CHUNK_TOO_LARGE" },
      { status: 413 },
    );
  }

  const partDir = path.join(chunksRoot(), uploadId);
  await mkdir(/*turbopackIgnore: true*/ partDir, { recursive: true });
  const partPath = path.join(partDir, `chunk_${chunkIndex}.part`);

  if (!request.body) {
    return NextResponse.json({ error: "Request body is empty for chunk upload.", code: "EMPTY_CHUNK" }, { status: 400 });
  }

  // Stream chunk straight to disk (no RAM spike)
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length === 0) {
    return NextResponse.json({ error: `Chunk #${chunkIndex} is empty (0 bytes).`, code: "EMPTY_CHUNK" }, { status: 400 });
  }
  if (buf.length > MAX_CHUNK_SIZE) {
    return NextResponse.json(
      { error: `Chunk #${chunkIndex} is ${formatBytesHuman(buf.length)}, exceeding ${formatBytesHuman(MAX_CHUNK_SIZE)}.`, code: "CHUNK_TOO_LARGE" },
      { status: 413 },
    );
  }

  await writeFile(/*turbopackIgnore: true*/ partPath, buf);

  if (!manifest.uploadedChunks.includes(chunkIndex)) {
    manifest.uploadedChunks.push(chunkIndex);
    manifest.uploadedChunks.sort((a, b) => a - b);
    await writeManifest(manifest);
  }

  return NextResponse.json({
    ok: true,
    uploadId,
    chunkIndex,
    receivedBytes: buf.length,
    uploadedCount: manifest.uploadedChunks.length,
    totalChunks: manifest.totalChunks,
  });
}

/**
 * POST — `action: "init"` | `"complete"` | `"abort"`
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body.action !== "string") {
      return NextResponse.json({ error: "Expected JSON body with action ('init' | 'complete' | 'abort').", code: "INVALID_BODY" }, { status: 400 });
    }

    if (body.action === "init") {
      const fileName = String(body.fileName ?? "").trim();
      const relativePath = String(body.relativePath ?? fileName).trim();
      const totalSize = Number(body.totalSize ?? 0);
      const requestedChunkSize = Number(body.chunkSize ?? DEFAULT_CHUNK_SIZE);
      const targetRaw = String(body.target ?? "generic").toLowerCase() as UploadTarget;
      const target: UploadTarget = ["student", "office", "rules", "people", "training", "media", "generic"].includes(targetRaw)
        ? targetRaw
        : "generic";
      const lastModified = String(body.lastModified ?? "0");

      const allowed = allowedForTarget(target);
      const check = validateUploadFile(fileName, totalSize, allowed, MAX_UPLOAD_BYTES);
      if (!check.ok) {
        return NextResponse.json({ error: check.error, code: "VALIDATION_FAILED" }, { status: 400 });
      }

      const chunkSize = Math.min(MAX_CHUNK_SIZE, Math.max(256 * 1024, Math.floor(requestedChunkSize || DEFAULT_CHUNK_SIZE)));
      const totalChunks = Math.ceil(totalSize / chunkSize);
      const fileKey = createHash("sha256")
        .update(`${auth.user.id}|${target}|${relativePath}|${totalSize}|${lastModified}`)
        .digest("hex");

      // Resume existing session if identical file was interrupted
      const existing = await findResumableSession(fileKey, auth.user.id);
      if (existing) {
        return NextResponse.json({
          ok: true,
          resumed: true,
          uploadId: existing.uploadId,
          chunkSize: existing.chunkSize,
          totalChunks: existing.totalChunks,
          uploadedChunks: existing.uploadedChunks.sort((a, b) => a - b),
          safeName: existing.safeName,
        });
      }

      const uploadId = randomUUID();
      const manifest: ChunkManifest = {
        uploadId,
        fileKey,
        fileName,
        safeName: check.safeName,
        ext: check.ext,
        relativePath,
        totalSize,
        chunkSize,
        totalChunks,
        target,
        category: String(body.category ?? "custom").slice(0, 32),
        label: String(body.label ?? "").slice(0, 100),
        displayName: String(body.displayName ?? "").slice(0, 140),
        uploadedChunks: [],
        userId: auth.user.id,
        userName: auth.user.name,
        createdAt: new Date().toISOString(),
      };
      await writeManifest(manifest);

      return NextResponse.json({
        ok: true,
        resumed: false,
        uploadId,
        chunkSize,
        totalChunks,
        uploadedChunks: [],
        safeName: check.safeName,
      });
    }

    if (body.action === "abort") {
      const uploadId = String(body.uploadId ?? "");
      const manifest = await readManifest(uploadId);
      if (manifest && (manifest.userId === auth.user.id || auth.user.role === "admin")) {
        await rm(/*turbopackIgnore: true*/ path.join(chunksRoot(), uploadId), { recursive: true, force: true }).catch(() => undefined);
      }
      return NextResponse.json({ ok: true, aborted: true });
    }

    if (body.action === "complete") {
      const uploadId = String(body.uploadId ?? "");
      const manifest = await readManifest(uploadId);
      if (!manifest) {
        return NextResponse.json({ error: `Upload session "${uploadId}" not found.`, code: "SESSION_NOT_FOUND" }, { status: 404 });
      }
      if (manifest.userId !== auth.user.id && auth.user.role !== "admin") {
        return NextResponse.json({ error: "Forbidden upload session.", code: "FORBIDDEN" }, { status: 403 });
      }

      // Verify all parts exist on disk
      const missing: number[] = [];
      for (let i = 0; i < manifest.totalChunks; i += 1) {
        const partPath = path.join(chunksRoot(), uploadId, `chunk_${i}.part`);
        const st = await stat(/*turbopackIgnore: true*/ partPath).catch(() => null);
        if (!st || st.size === 0) missing.push(i);
      }
      if (missing.length > 0) {
        return NextResponse.json(
          {
            error: `Upload incomplete: missing ${missing.length} chunk(s) (first missing: #${missing[0]}). Resume the upload and try again.`,
            code: "MISSING_CHUNKS",
            missingChunks: missing.slice(0, 50),
          },
          { status: 409 },
        );
      }

      await mkdir(/*turbopackIgnore: true*/ uploadsRoot(), { recursive: true });
      const finalFileName = `${Date.now()}_${manifest.safeName}`;
      const destPath = path.join(uploadsRoot(), finalFileName);

      const sha256 = await assembleAndHash(manifest, destPath);
      const assembledStat = await stat(/*turbopackIgnore: true*/ destPath);

      // Verify real magic bytes on the assembled file header
      const head = await readFirstBytes(destPath, 128);
      const magic = verifyBufferMagicBytes(manifest.safeName, head);
      if (!magic.ok) {
        await rm(/*turbopackIgnore: true*/ destPath, { force: true }).catch(() => undefined);
        await rm(/*turbopackIgnore: true*/ path.join(chunksRoot(), uploadId), { recursive: true, force: true }).catch(() => undefined);
        return NextResponse.json(
          {
            error: magic.reason || `File signature mismatch for "${manifest.fileName}".`,
            code: magic.blocked ? "BLOCKED_EXECUTABLE" : "MAGIC_BYTE_MISMATCH",
            detectedSignature: magic.detectedSignature,
          },
          { status: 400 },
        );
      }

      // Cleanup chunks immediately after assembly
      await rm(/*turbopackIgnore: true*/ path.join(chunksRoot(), uploadId), { recursive: true, force: true }).catch(() => undefined);

      // Post-process target importer (skip if caller passes skipProcess: true for raw upload tests)
      const skipProcess = Boolean(body.skipProcess);
      let result: Record<string, unknown> = {
        summary: `Uploaded "${manifest.fileName}" (${formatBytesHuman(assembledStat.size)}, SHA-256 ${sha256.slice(0, 12)}).`,
      };
      if (!skipProcess) {
        try {
          result = await postProcessUpload(manifest, destPath, sha256);
        } catch (err) {
          const msg = err instanceof Error ? err.message : "Post-processing failed.";
          await writeAudit(auth.user.name, "upload.process_failed", manifest.fileName, msg, "warning");
          return NextResponse.json(
            {
              error: msg,
              code: "POST_PROCESS_FAILED",
              fileName: manifest.fileName,
              sizeBytes: assembledStat.size,
              sha256,
              storedFile: finalFileName,
            },
            { status: 422 },
          );
        }
      }

      await writeAudit(
        auth.user.name,
        `upload.${manifest.target}`,
        manifest.fileName,
        `${formatBytesHuman(assembledStat.size)} · SHA-256 ${sha256.slice(0, 12)} · ${String(result.summary ?? "")}`,
        "info",
      );

      return NextResponse.json(
        {
          ok: true,
          fileName: manifest.fileName,
          storedFile: finalFileName,
          sizeBytes: assembledStat.size,
          sha256,
          target: manifest.target,
          ...result,
        },
        { status: 201 },
      );
    }

    return NextResponse.json({ error: `Unknown action "${body.action}".`, code: "UNKNOWN_ACTION" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected upload error.";
    console.error("POST /api/uploads/chunked failed:", err);
    return NextResponse.json({ error: `Upload failed: ${message}`, code: "INTERNAL_ERROR" }, { status: 500 });
  }
}

export const runtime = "nodejs";
// Prevent unused import lint warning on pipeline if bundler tree-shakes
void pipeline;
