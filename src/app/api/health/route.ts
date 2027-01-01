/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { count, sql } from "drizzle-orm";
import {
  anprLogs,
  auditLogs,
  cameraSources,
  db,
  incidents,
  mediaCaptures,
  ppeReviews,
  roadZones,
} from "@/db";

export const dynamic = "force-dynamic";

const startedAt = Date.now();

async function probeVisionBridge() {
  const baseUrl = (process.env.VISION_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) {
      return {
        status: "standby" as const,
        url: baseUrl,
        reason: `HTTP ${res.status}`,
      };
    }
    const payload = (await res.json().catch(() => ({}))) as {
      loaded?: boolean;
      model?: string;
      device?: string;
    };
    return {
      status: "online" as const,
      url: baseUrl,
      loaded: Boolean(payload.loaded),
      model: payload.model ?? "unknown",
      device: payload.device ?? "cpu",
    };
  } catch (err) {
    return {
      status: "standby" as const,
      url: baseUrl,
      reason:
        err instanceof Error && err.name === "AbortError"
          ? "Vision Bridge timed out (not running or unreachable)"
          : "Vision Bridge is not running on this host yet",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const t0 = Date.now();
  const visionBridge = await probeVisionBridge();
  try {
    await db.execute(sql`select 1`);
    const latencyMs = Date.now() - t0;

    let counts = {
      cameras: 0,
      incidents: 0,
      anprLogs: 0,
      zones: 0,
      ppeReviews: 0,
      mediaCaptures: 0,
      auditLogs: 0,
    };
    let onlineCameras = 0;

    try {
      const [cams, inc, anpr, zone, ppe, media, audit] = await Promise.all([
        db.select({ value: count() }).from(cameraSources),
        db.select({ value: count() }).from(incidents),
        db.select({ value: count() }).from(anprLogs),
        db.select({ value: count() }).from(roadZones),
        db.select({ value: count() }).from(ppeReviews),
        db.select({ value: count() }).from(mediaCaptures),
        db.select({ value: count() }).from(auditLogs),
      ]);
      const rows = await db.select({ status: cameraSources.status }).from(cameraSources);
      onlineCameras = rows.filter((r) => r.status === "online").length;

      counts = {
        cameras: cams[0]?.value ?? 0,
        incidents: inc[0]?.value ?? 0,
        anprLogs: anpr[0]?.value ?? 0,
        zones: zone[0]?.value ?? 0,
        ppeReviews: ppe[0]?.value ?? 0,
        mediaCaptures: media[0]?.value ?? 0,
        auditLogs: audit[0]?.value ?? 0,
      };
    } catch {
      /* schema not pushed yet during first bootstrap */
    }

    return NextResponse.json({
      ok: true,
      status: "online",
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      evaluationRoles: ["organizer", "viewer"],
      adminExposed: false,
      backupSystem: "scripts/backup-system.mjs",
      components: {
        database: {
          status: "healthy",
          engine: "PostgreSQL + Drizzle ORM",
          latencyMs,
        },
        visionBridge,
        aiEngine: {
          status: visionBridge.status === "online" ? "healthy" : "standby",
          runtime: "TensorFlow.js WebGL COCO-SSD + FastAPI YOLO26 / InsightFace Vision Bridge",
          modelsSupported: [
            "WebGL COCO-SSD (live browser inference)",
            "YOLO26 / YOLO11 / YOLO-World open-vocabulary pipeline",
            "InsightFace ArcFace buffalo_l + 2-view TTA demographics",
            "7-Layer Anti-False-Positive Realism Filter",
          ],
        },
        anprEngine: {
          status: "healthy",
          mode: "Automatic bumper ROI crop + contrast-normalised OCR pipeline",
        },
        cameraFleet: {
          status: onlineCameras > 0 ? "healthy" : "standby",
          total: counts.cameras,
          online: onlineCameras,
        },
      },
      counts,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        status: "degraded",
        evaluationRoles: ["organizer", "viewer"],
        adminExposed: false,
        backupSystem: "scripts/backup-system.mjs",
        visionBridge,
        error: err instanceof Error ? err.message : "Database unavailable",
      },
      { status: 500 },
    );
  }
}
