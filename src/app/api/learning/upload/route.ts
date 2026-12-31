/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { db, datasetUploadQueue, knowledgeChunks, learningVectors, type LearningCategory } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireCapability, writeAudit } from "@/lib/auth";
import { syncConfigToVisionBridge } from "@/lib/feature-flags";
import { can } from "@/lib/rbac";
import { ALLOWED_TRAINING_EXTENSIONS, MAX_DIRECT_UPLOAD_BYTES, sha256Buffer, validateUploadFile } from "@/lib/security-utils";
import { verifyBufferMagicBytes } from "@/lib/rfc4180-parser";
import { xlsxToCsvText } from "@/lib/xlsx-reader";
import { computeEmbedding } from "@/lib/vector-store";

export const dynamic = "force-dynamic";

function classifyFileCategory(ext: string): string {
  if ([".jpg", ".jpeg", ".png", ".webp", ".bmp"].includes(ext)) return "photo";
  if ([".mp4", ".mov", ".avi", ".mkv", ".webm"].includes(ext)) return "video";
  if (ext === ".docx") return "word";
  if (ext === ".pdf") return "pdf";
  if (ext === ".zip") return "archive";
  return "data";
}

function chunkText(text: string, chunkSize = 1200): string[] {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += chunkSize) {
    out.push(clean.slice(i, i + chunkSize));
    if (out.length >= 40) break;
  }
  return out;
}

function extractDirectives(text: string): string[] {
  const classes = new Set<string>();
  const matches = text.matchAll(/(?:CLASSES|OBJECTS|LABELS)\s*:\s*([^\r\n]+)/gi);
  for (const m of matches) {
    for (const token of (m[1] ?? "").split(/[,;|]+/)) {
      const clean = token.trim().toLowerCase();
      if (clean.length >= 2 && clean.length <= 64) classes.add(clean);
    }
  }
  return Array.from(classes).slice(0, 50);
}

/**
 * POST — Universal AI Training Studio Uploader.
 * Accepts Photos, Videos, Word (.docx), PDF, CSV, TXT, MD, JSON, and ZIP.
 * Enforces 50 MB size limit, strict extension allowlist, SHA-256 integrity hash.
 * Forwards to Python Vision Bridge (`/ingest-universal`) when online and falls back
 * cleanly to built-in text/image extraction when offline.
 * Supports Manual Approval Queue AND Admin Automatic Instant Train.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireCapability("learning.submit");
    if ("response" in auth) return auth.response;

    const formData = await request.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json({ error: "Expected multipart/form-data upload." }, { status: 400 });
    }

    const file = formData.get("file");
    const labelRaw = String(formData.get("label") ?? "").trim();
    const displayNameRaw = String(formData.get("displayName") ?? "").trim();
    const categoryRaw = String(formData.get("category") ?? "custom").trim() as LearningCategory;
    const textPrompt = String(formData.get("textPrompt") ?? "").trim();
    const notes = String(formData.get("notes") ?? "").trim();
    const instantTrain = String(formData.get("instantTrain") ?? "false") === "true";

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Select a file to upload." }, { status: 400 });
    }

    const check = validateUploadFile(file.name, file.size, ALLOWED_TRAINING_EXTENSIONS, MAX_DIRECT_UPLOAD_BYTES);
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

    const isAdmin = can(auth.user.role, "learning.enroll");
    const useInstant = isAdmin && instantTrain;

    const buffer = Buffer.from(await file.arrayBuffer());
    const magic = verifyBufferMagicBytes(check.safeName, buffer);
    if (!magic.ok) {
      return NextResponse.json({ error: magic.reason || `File signature mismatch for "${check.safeName}".` }, { status: 400 });
    }
    const fileSha = sha256Buffer(buffer);
    const fileCategory = classifyFileCategory(check.ext);

    const uploadDir = path.resolve(process.cwd(), "world_sentinel_outputs", "uploads");
    await mkdir(/*turbopackIgnore: true*/ uploadDir, { recursive: true });
    const storedName = `train_${Date.now()}_${check.safeName}`;
    await writeFile(/*turbopackIgnore: true*/ path.join(uploadDir, storedName), buffer);

    const baseNameNoExt = path.basename(check.safeName, check.ext).replace(/[_-]+/g, " ");
    const label = (labelRaw || baseNameNoExt).toLowerCase().slice(0, 100);
    const displayName = (displayNameRaw || baseNameNoExt).slice(0, 140);
    const category: LearningCategory = ["everyday", "electronics", "ppe", "face", "custom"].includes(categoryRaw)
      ? categoryRaw
      : "custom";

    let embedding: number[] | null = null;
    let chunks: string[] = [];
    let discoveredClasses: string[] = [];
    let keyframeCount = fileCategory === "photo" ? 1 : 0;
    let extractedSummary = "";
    let imageDataUrl: string | null =
      fileCategory === "photo" && buffer.length <= 900_000
        ? `data:image/${check.ext === ".png" ? "png" : "jpeg"};base64,${buffer.toString("base64")}`
        : null;

    // Attempt Python Universal Trainer extraction first (handles Video keyframes, Word XML+images, PDF, ZIP)
    const baseUrl = (process.env.VISION_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
    const secret = process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "";
    try {
      const res = await fetch(`${baseUrl}/ingest-universal`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(secret ? { "X-Service-Secret": secret } : {}),
        },
        body: JSON.stringify({
          filename: check.safeName,
          label,
          display_name: displayName,
          category,
          content_base64: buffer.toString("base64"),
        }),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          embedding?: number[];
          chunks?: string[];
          discovered_classes?: string[];
          keyframe_count?: number;
          summary?: string;
          preview_data_url?: string | null;
        };
        if (Array.isArray(data.embedding) && data.embedding.length >= 8) embedding = data.embedding;
        if (Array.isArray(data.chunks)) chunks = data.chunks.slice(0, 40);
        if (Array.isArray(data.discovered_classes)) discoveredClasses = data.discovered_classes.slice(0, 50);
        if (typeof data.keyframe_count === "number") keyframeCount = data.keyframe_count;
        if (data.summary) extractedSummary = data.summary;
        if (!imageDataUrl && data.preview_data_url) imageDataUrl = data.preview_data_url;
      }
    } catch {
      /* Fallback to built-in Node extraction for text/data/photo */
    }

    if (fileCategory === "data" && chunks.length === 0) {
      let txt = "";
      if (check.ext === ".xlsx") {
        try {
          txt = xlsxToCsvText(buffer);
        } catch {
          txt = "";
        }
      } else {
        txt = buffer.toString("utf8");
      }
      chunks = chunkText(txt);
      discoveredClasses = extractDirectives(txt);
      extractedSummary = `Parsed ${chunks.length} RAG chunk(s) and ${discoveredClasses.length} class directive(s) from ${check.safeName}.`;
    }

    if (!extractedSummary) {
      extractedSummary = `${fileCategory.toUpperCase()} artifact (${Math.round(buffer.length / 1024)} KB) · SHA-256 ${fileSha.slice(0, 12)} · ${keyframeCount} keyframe(s) · ${chunks.length} RAG chunk(s).`;
    }

    const finalEmbedding =
      embedding ?? computeEmbedding(`${label} ${displayName} ${textPrompt} ${chunks[0] ?? ""}`, imageDataUrl);

    if (useInstant) {
      // Admin Automatic Instant Train — immediately enroll vectors, discovered classes & RAG chunks
      const [vec] = await db
        .insert(learningVectors)
        .values({
          label,
          displayName,
          category,
          textPrompt: textPrompt || displayName,
          embeddingJson: finalEmbedding,
          imageDataUrl,
          source: "auto_instant",
          approvedBy: auth.user.name,
          active: true,
        })
        .returning({ id: learningVectors.id });

      for (const cls of discoveredClasses) {
        await db.insert(learningVectors).values({
          label: cls,
          displayName: cls.replace(/\b\w/g, (c) => c.toUpperCase()),
          category: "custom",
          textPrompt: `Auto-discovered from ${check.safeName}`,
          embeddingJson: computeEmbedding(cls),
          source: "auto_instant",
          approvedBy: auth.user.name,
          active: true,
        });
      }

      if (chunks.length > 0) {
        await db.insert(knowledgeChunks).values(
          chunks.map((content, idx) => ({
            sourceFile: check.safeName,
            title: displayName,
            category: category === "ppe" ? "ppe_sop" : "sop",
            chunkIndex: idx,
            content,
            sha256: fileSha,
            approvedBy: auth.user.name,
          })),
        );
      }

      await db.insert(datasetUploadQueue).values({
        label,
        displayName,
        category,
        textPrompt: textPrompt || displayName,
        imageDataUrl,
        fileCategory,
        fileName: check.safeName,
        sha256: fileSha,
        keyframeCount,
        chunksJson: chunks,
        discoveredClassesJson: discoveredClasses,
        extractedSummary,
        trainingMode: "auto_instant",
        notes,
        submittedBy: auth.user.name,
        submittedByRole: auth.user.role,
        status: "approved",
        reviewedBy: auth.user.name,
        reviewedAt: new Date(),
        reviewNotes: "Admin Automatic Instant Train",
        enrolledVectorId: vec?.id ?? null,
      });

      asyncVisionQueue.enqueue("yolo_sync", async () => {
        await syncConfigToVisionBridge();
      });

      await writeAudit(
        auth.user.name,
        "learning.instant_train",
        check.safeName,
        `Instant trained ${label} + ${discoveredClasses.length} classes + ${chunks.length} RAG chunks`,
        "info",
      );

      return NextResponse.json(
        {
          ok: true,
          mode: "auto_instant",
          enrolledVectorId: vec?.id ?? null,
          discoveredClassesCount: discoveredClasses.length,
          chunksIndexed: chunks.length,
          summary: extractedSummary,
        },
        { status: 201 },
      );
    }

    // Manual Queue submission awaiting Admin approval
    const [queued] = await db
      .insert(datasetUploadQueue)
      .values({
        label,
        displayName,
        category,
        textPrompt: textPrompt || displayName,
        imageDataUrl,
        fileCategory,
        fileName: check.safeName,
        sha256: fileSha,
        keyframeCount,
        chunksJson: chunks,
        discoveredClassesJson: discoveredClasses,
        extractedSummary,
        trainingMode: "manual",
        notes,
        submittedBy: auth.user.name,
        submittedByRole: auth.user.role,
        status: "pending",
      })
      .returning();

    await writeAudit(
      auth.user.name,
      "learning.universal_upload",
      check.safeName,
      extractedSummary,
      "info",
    );

    return NextResponse.json(
      {
        ok: true,
        mode: "manual",
        item: queued,
        summary: extractedSummary,
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("POST /api/learning/upload failed:", err);
    return NextResponse.json(
      { error: `Universal training upload failed: ${err instanceof Error ? err.message : "unknown error"}` },
      { status: 500 },
    );
  }
}
