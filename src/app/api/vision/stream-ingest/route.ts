/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  detectedInventory,
  learningVectors,
  semanticAlerts,
  studentAttendance,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { hasValidBridgeKey } from "@/lib/security-utils";
import { asyncVisionQueue } from "@/lib/async-queue";
import { publishRealtimeEvent } from "@/lib/realtime-bus";
import { analyzeDetectionContext, buildLocalFallbackSummary, isGeminiConfigured } from "@/lib/gemini";
import { categorizeDetectionLabel, computeEmbedding, findBestVectorMatch } from "@/lib/vector-store";

export const dynamic = "force-dynamic";

const ALERT_COOLDOWN_MS = 60_000;
const globalCooldown = globalThis as typeof globalThis & { __vigilAlertCooldown?: Map<string, number> };
const alertCooldowns = (globalCooldown.__vigilAlertCooldown ??= new Map<string, number>());

const detectionItemSchema = z.object({
  label: z.string().trim().min(1).max(100),
  confidence: z.number().min(0).max(1),
  box: z.array(z.number()).max(4).optional().default([]),
  category: z.enum(["everyday", "electronics", "ppe", "face", "custom"]).optional(),
  studentCode: z.string().max(64).optional(),
  studentName: z.string().max(160).optional(),
  source: z.string().max(32).optional().default("yolo_world"),
});

const ingestSchema = z.object({
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().max(140).default("Live Webcam"),
  detections: z.array(detectionItemSchema).min(1).max(80),
  evidenceUrl: z.string().max(900_000).nullable().optional(),
  triggerSemanticAlert: z.boolean().optional().default(false),
});

/** GET — returns live asynchronous background worker queue telemetry (Admin/Organizer only). */
export async function GET() {
  const auth = await requireRoles(["admin", "organizer"]);
  if ("response" in auth) return auth.response;
  return NextResponse.json({
    queue: asyncVisionQueue.stats(),
    geminiConfigured: isGeminiConfigured(),
  });
}

/**
 * POST — High-speed asynchronous video detection ingestion.
 * Requires authenticated Admin/Organizer session OR valid x-bridge-key header.
 * Returns HTTP 202 immediately while background workers update attendance,
 * inventory, vector matching, and cooldown-protected Gemini semantic alerts.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidBridgeKey(request)) {
      const auth = await requireRoles(["admin", "organizer"]);
      if ("response" in auth) return auth.response;
    }

    const parsed = ingestSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid detection stream payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const payload = parsed.data;
    const queued = asyncVisionQueue.enqueue("frame_ingest", async () => {
      const vectors = await db
        .select({
          id: learningVectors.id,
          label: learningVectors.label,
          displayName: learningVectors.displayName,
          category: learningVectors.category,
          embeddingJson: learningVectors.embeddingJson,
        })
        .from(learningVectors)
        .where(eq(learningVectors.active, true));

      const inventoryValues: Array<typeof detectedInventory.$inferInsert> = [];
      const attendanceValues: Array<typeof studentAttendance.$inferInsert> = [];

      for (const det of payload.detections) {
        const category = det.category ?? categorizeDetectionLabel(det.label);
        const queryEmb = computeEmbedding(`${det.label} ${det.studentName ?? ""}`);
        const match = findBestVectorMatch(queryEmb, vectors, undefined, 0.42);

        inventoryValues.push({
          cameraId: payload.cameraId ?? null,
          cameraName: payload.cameraName,
          label: det.label.toLowerCase(),
          category,
          confidence: det.confidence,
          boxJson: det.box,
          matchedVectorId: match?.candidate.id ?? null,
          source: det.source,
        });

        // Student Attendance auto-log when a face / recognized student is detected
        if (category === "face" || det.studentName || det.studentCode || det.label.toLowerCase().startsWith("face:")) {
          const matchedFace = match?.candidate.category === "face" ? match.candidate : null;
          const displayName =
            det.studentName ||
            matchedFace?.displayName ||
            det.label.replace(/^face:/i, "").trim() ||
            "Unenrolled Visitor";
          const code =
            det.studentCode ||
            (matchedFace?.label.startsWith("face:") ? matchedFace.label.slice(5) : "FACE-AUTO");

          // Only record attendance when confident & not just a generic "face" anchor unless named
          if (displayName !== "Human Face" && displayName !== "face" && det.confidence >= 0.45) {
            attendanceValues.push({
              studentCode: code,
              studentName: displayName,
              cameraId: payload.cameraId ?? null,
              cameraName: payload.cameraName,
              status: "present",
              confidence: det.confidence,
              faceVectorId: matchedFace?.id ?? null,
              evidenceUrl: payload.evidenceUrl ?? null,
              source: det.source,
              notes: "Auto-logged asynchronously from live vision stream.",
            });
          }
        }
      }

      if (inventoryValues.length > 0) {
        await db.insert(detectedInventory).values(inventoryValues);
        publishRealtimeEvent({
          type: "system",
          severity: "INFO",
          title: "Inventory Synced",
          message: `${inventoryValues.length} worldwide item(s) detected on ${payload.cameraName}`,
          payload: {
            kind: "inventory_update",
            count: inventoryValues.length,
            cameraName: payload.cameraName,
          },
        });
      }
      if (attendanceValues.length > 0) {
        await db.insert(studentAttendance).values(attendanceValues);
      }

      // Optional asynchronous Gemini semantic alert generation (cooldown-protected per camera)
      const cooldownKey = String(payload.cameraId ?? payload.cameraName);
      const lastAlertAt = alertCooldowns.get(cooldownKey) ?? 0;
      if (payload.triggerSemanticAlert && Date.now() - lastAlertAt >= ALERT_COOLDOWN_MS) {
        alertCooldowns.set(cooldownKey, Date.now());
        asyncVisionQueue.enqueue("semantic_alert", async () => {
          const ctx = {
            summaryType: "alert" as const,
            attendance: attendanceValues.map((a) => ({
              studentName: a.studentName,
              studentCode: a.studentCode,
              status: a.status ?? "present",
              confidence: a.confidence ?? 0.9,
              detectedAt: new Date().toISOString(),
            })),
            inventory: inventoryValues.map((i) => ({
              label: i.label,
              category: i.category ?? "everyday",
              confidence: i.confidence ?? 0.85,
              cameraName: i.cameraName ?? payload.cameraName,
              detectedAt: new Date().toISOString(),
            })),
            incidents: [],
          };
          const result = await analyzeDetectionContext(ctx);
          const summary = result.ok ? result.text : buildLocalFallbackSummary(ctx);
          await db.insert(semanticAlerts).values({
            kind: "alert",
            severity: inventoryValues.some((v) => v.category === "ppe") ? "HIGH" : "INFO",
            title: `Live Stream Analysis — ${payload.cameraName}`,
            summary,
            modelUsed: result.ok ? result.model : "local-fallback",
            rawContextJson: { detectionCount: inventoryValues.length, attendanceLogged: attendanceValues.length },
            createdBy: "Async Alert Worker",
          });
        });
      }
    });

    return NextResponse.json(
      {
        accepted: queued.accepted,
        jobId: queued.jobId,
        queueDepth: queued.queueDepth,
        count: payload.detections.length,
      },
      { status: queued.accepted ? 202 : 429 },
    );
  } catch (err) {
    console.error("POST /api/vision/stream-ingest failed:", err);
    return NextResponse.json({ error: "Failed to enqueue detection stream." }, { status: 500 });
  }
}
