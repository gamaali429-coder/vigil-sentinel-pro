/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, eventCaptures, learningVectors } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { dispatchMultiChannelAlert } from "@/lib/alert-dispatcher";
import { requireAuth } from "@/lib/auth";
import { publishRealtimeEvent } from "@/lib/realtime-bus";
import { hasValidBridgeKey } from "@/lib/security-utils";
import { categorizeDetectionLabel } from "@/lib/vector-store";

export const dynamic = "force-dynamic";

const detectSchema = z.object({
  frame: z.string().min(32).max(5_000_000),
  cameraId: z.number().int().positive().nullable().optional(),
  cameraName: z.string().trim().max(140).optional(),
  cameraKey: z.string().trim().max(64).optional(),
  autoCapture: z.boolean().default(true),
  confidenceThreshold: z.number().min(0.05).max(0.95).default(0.28),
  extraClasses: z.array(z.string().max(80)).max(100).optional(),
});

function yoloBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function bridgeAuthHeaders(): Record<string, string> {
  const secret = (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
  return secret ? { "X-Service-Secret": secret } : {};
}

/** GET — returns active open-vocabulary classes & Python YOLO-World microservice status. */
export async function GET(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidBridgeKey(request)) {
      const auth = await requireAuth();
      if ("response" in auth) return auth.response;
    }
    const classes = await db
      .select({
        id: learningVectors.id,
        label: learningVectors.label,
        displayName: learningVectors.displayName,
        category: learningVectors.category,
        textPrompt: learningVectors.textPrompt,
        source: learningVectors.source,
      })
      .from(learningVectors)
      .where(eq(learningVectors.active, true));

    let yoloStatus: { reachable: boolean; model?: string; device?: string; classesLoaded?: number; error?: string } = {
      reachable: false,
    };

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${yoloBaseUrl()}/health`, {
        headers: bridgeAuthHeaders(),
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = (await res.json()) as { model?: string; device?: string; classes_count?: number };
        yoloStatus = {
          reachable: true,
          model: data.model,
          device: data.device,
          classesLoaded: data.classes_count,
        };
      } else {
        yoloStatus = { reachable: false, error: `HTTP ${res.status}` };
      }
    } catch {
      yoloStatus = {
        reachable: false,
        error: "Python YOLO-World service offline (using browser hybrid open-vocab fallback).",
      };
    }

    return NextResponse.json({
      yoloWorld: yoloStatus,
      endpoint: yoloBaseUrl(),
      activeClassCount: classes.length,
      classes,
    });
  } catch (err) {
    console.error("GET /api/vision/detect failed:", err);
    return NextResponse.json({ error: "Failed to load open-vocabulary classes." }, { status: 500 });
  }
}

/**
 * POST — sends a video frame asynchronously to the YOLO-World microservice using
 * the live approved open-vocabulary class list from PostgreSQL.
 * Falls back cleanly with `fallback: true` when the Python worker is not running.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidBridgeKey(request)) {
      const auth = await requireAuth();
      if ("response" in auth) return auth.response;
    }
    const parsed = detectSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid frame payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const activeRows = await db
      .select({ label: learningVectors.label, displayName: learningVectors.displayName, category: learningVectors.category })
      .from(learningVectors)
      .where(eq(learningVectors.active, true));

    const promptSet = new Set<string>();
    for (const row of activeRows) {
      if (row.category === "face" && row.label.startsWith("face:")) {
        promptSet.add("face");
      } else {
        promptSet.add(row.label);
      }
    }
    for (const extra of parsed.data.extraClasses ?? []) {
      const trimmed = extra.trim().toLowerCase();
      if (trimmed) promptSet.add(trimmed);
    }
    const classes = Array.from(promptSet);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(`${yoloBaseUrl()}/detect`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...bridgeAuthHeaders(),
        },
        body: JSON.stringify({
          image_base64: parsed.data.frame,
          classes,
          conf: parsed.data.confidenceThreshold,
          camera_name: parsed.data.cameraName || "Browser Webcam",
          camera_key: parsed.data.cameraKey || undefined,
          auto_capture: parsed.data.autoCapture,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return NextResponse.json({
          ok: false,
          engine: "browser_hybrid_fallback",
          fallback: true,
          classes,
          detections: [],
          message: `YOLO-World returned HTTP ${res.status}. Continuing with browser real-time detector.`,
        });
      }

      const data = (await res.json()) as {
        detections?: Array<{
          label: string;
          confidence: number;
          box: number[];
          category?: string;
          entity_id?: string | null;
          matched_name?: string | null;
          match_pct?: number | null;
          demographics?: {
            enabled?: boolean;
            gender_label?: string;
            male_prob_pct?: number;
            female_prob_pct?: number;
            gender_confidence_pct?: number;
            category?: string;
            estimated_age?: number | null;
            estimated_age_range?: string;
            age_confidence_pct?: number;
            confidence_pct?: number;
            below_threshold?: boolean;
            label?: string;
          } | null;
        }>;
        faces?: Array<{
          index: number;
          entity_id: string;
          name: string;
          status: string;
          match_pct: number;
          similarity: number;
          box: number[];
          demographics?: {
            enabled?: boolean;
            gender_label?: string;
            male_prob_pct?: number;
            female_prob_pct?: number;
            gender_confidence_pct?: number;
            category?: string;
            estimated_age?: number | null;
            estimated_age_range?: string;
            age_confidence_pct?: number;
            confidence_pct?: number;
            below_threshold?: boolean;
            label?: string;
          } | null;
        }>;
        watch_hits?: Array<{
          target_id: string;
          label: string;
          notes?: string;
          similarity: number;
          match_pct: number;
          box: number[];
          thumb_base64?: string;
        }>;
        face_engine?: string;
        face_engine_ready?: boolean;
        inference_ms?: number;
        model?: string;
        frame_size?: { width?: number; height?: number };
        filter_stats?: {
          raw_count?: number;
          passed_count?: number;
          dropped_count?: number;
          dropped_by_layer?: Record<string, number>;
        };
        compliance?: Record<string, unknown>;
        events?: Array<Record<string, unknown>>;
        auto_capture?: {
          triggered?: boolean;
          event_uid?: string;
          event_type?: string;
          action_tag?: string;
          timestamp?: string;
          severity?: string;
          reason?: string;
          camera_name?: string;
          location?: string;
          person_name?: string;
          person_id?: string;
          confidence?: number;
          original_sha256?: string;
          shots?: Record<string, string>;
          photo_url?: string;
          clip_status?: string;
          clip_url?: string;
          clip_duration_sec?: number;
          fallback_reason?: string;
          created_at?: string;
        };
        finalized_clips?: Array<{
          ok?: boolean;
          event_uid?: string;
          file_name?: string;
          camera_key?: string;
          clip_status?: string;
          duration_sec?: number;
          play_url?: string;
          fallback_reason?: string;
        }>;
      };

      const detections = (data.detections ?? []).map((det) => ({
        label: det.label,
        confidence: det.confidence,
        box: det.box,
        category: det.category ?? categorizeDetectionLabel(det.label),
        entityId: det.entity_id ?? null,
        matchedName: det.matched_name ?? null,
        matchPct: det.match_pct ?? null,
        demographics: det.demographics ?? null,
      }));

      const faces = (data.faces ?? []).map((f) => ({
        index: f.index,
        entityId: f.entity_id,
        name: f.name,
        status: f.status,
        matchPct: f.match_pct,
        similarity: f.similarity,
        box: f.box,
        demographics: f.demographics ?? null,
      }));

      const watchHits = (data.watch_hits ?? []).map((w) => ({
        targetId: w.target_id,
        label: w.label,
        notes: w.notes ?? "",
        similarity: w.similarity,
        matchPct: w.match_pct,
        box: w.box,
        thumbBase64: w.thumb_base64 ?? "",
      }));

      // Auto-persist burst capture into PostgreSQL & push real-time SSE + webhook/Telegram delivery
      const ac = data.auto_capture;
      if (ac?.triggered && ac.event_uid) {
        const safeType =
          ac.event_type === "possible_violation" || ac.event_type === "unknown_person" || ac.event_type === "normal"
            ? ac.event_type
            : "possible_violation";
        await db
          .insert(eventCaptures)
          .values({
            eventUid: ac.event_uid,
            eventType: safeType,
            actionTag: ac.action_tag || "",
            cameraName: ac.camera_name || parsed.data.cameraName || "Browser Webcam",
            location: ac.location || "",
            personName: ac.person_name || "Unknown",
            personId: ac.person_id || "UNKNOWN",
            confidence: Number(ac.confidence ?? 0),
            originalSha256: ac.original_sha256 || "",
            shotsJson: ac.shots ?? {},
          })
          .onConflictDoNothing()
          .catch(() => undefined);

        const sev =
          ac.severity === "CRITICAL" || ac.severity === "HIGH" || ac.severity === "WARNING" ? ac.severity : "INFO";
        void dispatchMultiChannelAlert({
          key: `auto_${ac.camera_name || "cam"}_${safeType}`,
          title:
            safeType === "possible_violation"
              ? "Possible Violation — Auto-Captured"
              : safeType === "unknown_person"
              ? "Unknown Person — Auto-Captured"
              : "Attendance Arrival Captured",
          message: ac.reason || `${ac.person_name || "Person"} captured on ${ac.camera_name || "Live Camera"}`,
          severity: sev,
          zone: ac.camera_name || parsed.data.cameraName || "Live View",
          cooldownSec: safeType === "normal" ? 12 : 3,
          payload: {
            eventUid: ac.event_uid,
            eventType: safeType,
            actionTag: ac.action_tag || "",
            timestamp: ac.timestamp || ac.created_at || "",
            photoUrl: ac.photo_url || "",
            clipUrl: ac.clip_url || "",
            clipStatus: ac.clip_status || "recording_in_progress",
            sha256: ac.original_sha256 || "",
          },
        }).catch(() => undefined);
      }

      // Notify UI immediately whenever a complete or partial clip finishes encoding
      for (const clip of data.finalized_clips ?? []) {
        if (clip && (clip.play_url || clip.clip_status === "photo_only_fallback")) {
          const isPartial = clip.clip_status === "partial_video_saved";
          const isFallback = clip.clip_status === "photo_only_fallback";
          publishRealtimeEvent({
            type: "alert_dispatched",
            severity: isFallback ? "WARNING" : "INFO",
            title: isFallback
              ? "Photo-Only Fallback"
              : isPartial
              ? "Partial Video Saved"
              : "Event Video Saved",
            message: isFallback
              ? `Video encoding skipped: ${clip.fallback_reason || "unknown reason"}. Burst photos saved safely.`
              : `${clip.duration_sec ?? 0}s clip saved (${clip.file_name || clip.event_uid || "clip"}).`,
            payload: {
              clipUrl: clip.play_url || "",
              clipStatus: clip.clip_status || "",
              durationSec: clip.duration_sec ?? 0,
              eventUid: clip.event_uid || "",
            },
          });
        }
      }

      return NextResponse.json({
        ok: true,
        engine: "yolo_world_python",
        fallback: false,
        model: data.model ?? "yolov8s-worldv2.pt",
        faceEngine: data.face_engine ?? null,
        faceEngineReady: Boolean(data.face_engine_ready),
        inferenceMs: data.inference_ms ?? 0,
        frameSize:
          data.frame_size && typeof data.frame_size.width === "number" && typeof data.frame_size.height === "number"
            ? { width: data.frame_size.width, height: data.frame_size.height }
            : undefined,
        filterStats: data.filter_stats
          ? {
              rawCount: Number(data.filter_stats.raw_count ?? 0),
              passedCount: Number(data.filter_stats.passed_count ?? detections.length),
              droppedCount: Number(data.filter_stats.dropped_count ?? 0),
              droppedByLayer: data.filter_stats.dropped_by_layer ?? {},
            }
          : {
              rawCount: detections.length,
              passedCount: detections.length,
              droppedCount: 0,
              droppedByLayer: {},
            },
        classes,
        detections,
        faces,
        watchHits,
        compliance: data.compliance ?? null,
        events: data.events ?? [],
        autoCapture: ac ?? { triggered: false },
        finalizedClips: data.finalized_clips ?? [],
      });
    } catch (err) {
      clearTimeout(timer);
      console.warn("POST /api/vision/detect bridge error:", err);
      return NextResponse.json({
        ok: false,
        engine: "browser_hybrid_fallback",
        fallback: true,
        classes,
        detections: [],
        message: "YOLO-World Python worker unreachable; frontend hybrid detection remains active.",
      });
    }
  } catch (err) {
    console.error("POST /api/vision/detect failed:", err);
    return NextResponse.json({ error: "Detection request failed." }, { status: 500 });
  }
}
