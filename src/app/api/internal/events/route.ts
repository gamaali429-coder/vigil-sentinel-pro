/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  acousticEvents,
  cameraSources,
  complianceEvents,
  customModels,
  cyberEvents,
  datasetUploadQueue,
  db,
  detectedInventory,
  incidents,
  knowledgeChunks,
  learningVectors,
  trainingJobs,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { recordCameraSighting } from "@/lib/attendance-engine";
import { isFlagEnabled } from "@/lib/feature-flags";
import { hasValidVisionServiceSecret } from "@/lib/security-utils";
import { categorizeDetectionLabel, computeEmbedding } from "@/lib/vector-store";

export const dynamic = "force-dynamic";

const internalEventSchema = z.object({
  eventType: z.enum([
    "compliance_event",
    "incident",
    "attendance",
    "inventory",
    "camera_health",
    "auto_train_ingest",
    "training_job_update",
    "stream_spoof",
    "ttc_near_miss_prediction",
    "acoustic_event",
  ]),
  payload: z.record(z.string(), z.unknown()),
});

/**
 * POST /api/internal/events — Shared-secret authenticated bridge receiving live
 * events from Python FastAPI Vision Bridge (`vision_service/vision_bridge_server.py`).
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidVisionServiceSecret(request)) {
      return NextResponse.json(
        { error: "Unauthorized internal bridge call. Set matching X-Service-Secret." },
        { status: 401 },
      );
    }

    const parsed = internalEventSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid internal event envelope." }, { status: 400 });
    }

    const { eventType, payload } = parsed.data;
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hourKey = `${dateKey}T${String(now.getHours()).padStart(2, "0")}`;

    if (eventType === "compliance_event") {
      const domain = String(payload.domain ?? "ppe") as "traffic" | "ppe" | "chemical" | "animal" | "hazard";
      await db.insert(complianceEvents).values({
        domain,
        ruleCode: String(payload.ruleCode ?? "general_rule"),
        cameraId: typeof payload.cameraId === "number" ? payload.cameraId : null,
        cameraName: String(payload.cameraName ?? "Vision Bridge Cam"),
        trackId: String(payload.trackId ?? "track-0"),
        isCompliant: Boolean(payload.isCompliant),
        missingItemsJson: Array.isArray(payload.missingItems) ? (payload.missingItems as string[]) : [],
        hazardType: String(payload.hazardType ?? ""),
        severity: (String(payload.severity ?? "INFO") as "INFO" | "WARNING" | "HIGH" | "CRITICAL"),
        confidence: Number(payload.confidence ?? 0.9),
        vlmVerified: Boolean(payload.vlmVerified),
        vlmSummary: String(payload.vlmSummary ?? ""),
        plateOrEntity: String(payload.plateOrEntity ?? ""),
        evidenceFile: payload.evidenceFile ? String(payload.evidenceFile) : null,
        dateKey,
        hourKey,
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    if (eventType === "attendance") {
      await recordCameraSighting({
        studentCode: String(payload.studentCode ?? "FACE-AUTO"),
        studentName: String(payload.studentName ?? "Recognized Subject"),
        cameraName: String(payload.cameraName ?? "Vision Bridge Cam"),
        confidence: Number(payload.confidence ?? 0.92),
        evidenceFile: payload.evidenceFile ? String(payload.evidenceFile) : null,
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    if (eventType === "inventory") {
      const label = String(payload.label ?? "item").toLowerCase();
      await db.insert(detectedInventory).values({
        cameraId: typeof payload.cameraId === "number" ? payload.cameraId : null,
        cameraName: String(payload.cameraName ?? "Vision Bridge Cam"),
        label,
        category: categorizeDetectionLabel(label),
        confidence: Number(payload.confidence ?? 0.85),
        boxJson: Array.isArray(payload.box) ? (payload.box as number[]) : [],
        source: "yolo26_bridge",
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    if (eventType === "incident") {
      const code = `INC-${now.getFullYear()}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      await db.insert(incidents).values({
        incidentCode: code,
        cameraId: typeof payload.cameraId === "number" ? payload.cameraId : null,
        cameraName: String(payload.cameraName ?? "Vision Bridge Cam"),
        mode: "ALL",
        category: (String(payload.category ?? "PPE") as "PPE" | "ROAD_TRAFFIC" | "UNETHICAL_MOVEMENT" | "SITE_HAZARD" | "ANPR"),
        violationType: String(payload.violationType ?? "RULE_VIOLATION"),
        title: String(payload.title ?? "Verified Vision Violation"),
        description: String(payload.description ?? "Detected by YOLO26 7-layer realism pipeline."),
        severity: (String(payload.severity ?? "HIGH") as "INFO" | "WARNING" | "HIGH" | "CRITICAL"),
        status: "OPEN",
        confidence: Number(payload.confidence ?? 0.9),
        licensePlate: payload.plate ? String(payload.plate) : null,
        evidenceUrl: payload.evidenceFile ? `/api/evidence/${String(payload.evidenceFile)}` : null,
        isSimulation: false,
      });
      return NextResponse.json({ ok: true, eventType, incidentCode: code }, { status: 201 });
    }

    if (eventType === "camera_health") {
      const cameraId = Number(payload.cameraId);
      if (Number.isInteger(cameraId) && cameraId > 0) {
        const rawStatus = String(payload.status ?? "online").toLowerCase();
        const mapped = rawStatus === "online" ? "online" : rawStatus === "offline" ? "error" : "standby";
        await db
          .update(cameraSources)
          .set({
            status: mapped,
            fps: Number(payload.fps ?? 0),
            lastError: payload.error ? String(payload.error) : null,
            lastTestedAt: now,
          })
          .where(eq(cameraSources.id, cameraId));
      }
      return NextResponse.json({ ok: true, eventType });
    }

    if (eventType === "auto_train_ingest") {
      const autoApprove = await isFlagEnabled("auto_approve_trusted", false);
      const label = String(payload.label ?? "custom_item").toLowerCase();
      const displayName = String(payload.displayName ?? label);
      const fileName = String(payload.fileName ?? "auto_ingest_item");
      const sha = String(payload.sha256 ?? "");
      const chunks = Array.isArray(payload.chunks) ? (payload.chunks as string[]) : [];
      const discovered = Array.isArray(payload.discoveredClasses) ? (payload.discoveredClasses as string[]) : [];
      const embedding = Array.isArray(payload.embedding)
        ? (payload.embedding as number[])
        : computeEmbedding(`${label} ${displayName}`);

      let enrolledVectorId: number | null = null;
      if (autoApprove) {
        const [vec] = await db
          .insert(learningVectors)
          .values({
            label,
            displayName,
            category: "custom",
            textPrompt: `Auto-ingested from ${fileName}`,
            embeddingJson: embedding,
            source: "auto_folder",
            approvedBy: "Auto-Approve Trusted",
            active: true,
          })
          .returning({ id: learningVectors.id });
        enrolledVectorId = vec?.id ?? null;

        if (chunks.length > 0) {
          await db.insert(knowledgeChunks).values(
            chunks.map((c, idx) => ({
              sourceFile: fileName,
              title: displayName,
              category: "sop",
              chunkIndex: idx,
              content: c,
              sha256: sha,
              approvedBy: "Auto-Approve Trusted",
            })),
          );
        }
      }

      await db.insert(datasetUploadQueue).values({
        label,
        displayName,
        category: "custom",
        textPrompt: `Auto-ingested from ${fileName}`,
        fileCategory: String(payload.fileCategory ?? "data"),
        fileName,
        sha256: sha,
        keyframeCount: Number(payload.keyframeCount ?? 0),
        chunksJson: chunks,
        discoveredClassesJson: discovered,
        extractedSummary: String(payload.summary ?? "Watched folder ingestion"),
        trainingMode: "auto_folder",
        submittedBy: "AutoTrainerWatcher",
        submittedByRole: "system",
        status: autoApprove ? "approved" : "pending",
        reviewedBy: autoApprove ? "Auto-Approve Trusted" : null,
        reviewedAt: autoApprove ? now : null,
        enrolledVectorId,
      });
      return NextResponse.json({ ok: true, eventType, autoApproved: autoApprove }, { status: 201 });
    }

    if (eventType === "training_job_update") {
      const jobId = String(payload.jobId || "");
      if (!jobId) return NextResponse.json({ error: "jobId required" }, { status: 400 });

      const status = String(payload.status || "TRAINING") as
        | "QUEUED"
        | "TRAINING"
        | "EXPORTING"
        | "COMPLETED"
        | "FAILED";

      await db
        .update(trainingJobs)
        .set({
          status,
          progressPct: Number(payload.progressPct ?? 0),
          datasetSamples: Number(payload.datasetSamples ?? 0),
          logTail: String(payload.logTail || ""),
          finishedAt: payload.finishedAt ? new Date(String(payload.finishedAt)) : undefined,
        })
        .where(eq(trainingJobs.jobId, jobId));

      if (status === "COMPLETED" && payload.artifactPath && payload.modelKey) {
        const modelKind = String(payload.modelKind || "vision_yolo26") as
          | "vision_yolo26"
          | "llm_ollama_gguf"
          | "risk_ml";
        await db
          .insert(customModels)
          .values({
            modelKey: String(payload.modelKey),
            modelKind,
            baseModel: String(payload.baseModel || "yolo26n.pt"),
            artifactPath: String(payload.artifactPath),
            metricsJson: String(payload.metricsJson || "{}"),
            shadowStatus: String(payload.shadowStatus || "PROMOTED"),
            benchmarkDelta: Number(payload.benchmarkDelta ?? 0),
            isActive: false,
            createdBy: "ai_factory",
          })
          .onConflictDoUpdate({
            target: customModels.modelKey,
            set: {
              artifactPath: String(payload.artifactPath),
              metricsJson: String(payload.metricsJson || "{}"),
              shadowStatus: String(payload.shadowStatus || "PROMOTED"),
              benchmarkDelta: Number(payload.benchmarkDelta ?? 0),
            },
          });
      }
      return NextResponse.json({ ok: true, eventType });
    }

    if (eventType === "stream_spoof") {
      await db.insert(cyberEvents).values({
        severity: "CRITICAL",
        attackType: "stream_spoof",
        sourceIp: String(payload.cameraId || "cam_unknown"),
        endpoint: `/stream/${String(payload.cameraId || "unknown")}`,
        actionTaken: "ALERTED",
        payloadSample: String(payload.detail || "Camera tampering detected").slice(0, 240),
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    if (eventType === "ttc_near_miss_prediction") {
      await db.insert(complianceEvents).values({
        domain: "traffic",
        ruleCode: "traffic_ttc_near_miss",
        cameraName: String(payload.cameraId || "Live Camera"),
        trackId: `TTC-${String(payload.pair || "pair").replace(/\s+/g, "")}-${now.toISOString().slice(11, 16)}`,
        isCompliant: false,
        missingItemsJson: [],
        hazardType: "ttc_collision_predicted",
        severity: String(payload.severity || "HIGH") === "CRITICAL" ? "CRITICAL" : "HIGH",
        confidence: 0.94,
        vlmSummary: `Predicted collision in ${payload.ttcSeconds}s (${payload.closestDistanceMeters}m clearance)`,
        plateOrEntity: String(payload.pair || "vehicle"),
        dateKey,
        hourKey,
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    if (eventType === "acoustic_event") {
      await db.insert(acousticEvents).values({
        cameraId: typeof payload.cameraId === "number" ? payload.cameraId : null,
        category: String(payload.category || "ambient"),
        label: String(payload.label || "Sound Event"),
        verdict: String(payload.verdict || "CONFIRMED"),
        confidence: Number(payload.confidence ?? 0.8),
        severity: String(payload.severity || "MEDIUM"),
        rmsDb: Number(payload.rmsDb ?? -30),
        peakDb: Number(payload.peakDb ?? -15),
        spectralCentroid: Number(payload.spectralCentroid ?? 1200),
        zeroCrossingRate: Number(payload.zeroCrossingRate ?? 0.1),
      });
      return NextResponse.json({ ok: true, eventType }, { status: 201 });
    }

    return NextResponse.json({ error: "Unhandled event type." }, { status: 400 });
  } catch (err) {
    console.error("POST /api/internal/events failed:", err);
    return NextResponse.json({ error: "Failed to ingest internal bridge event." }, { status: 500 });
  }
}
