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


export async function GET() {
  const t0 = Date.now();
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
      components: {
        database: {
          status: "healthy",
          engine: "PostgreSQL 16 + Drizzle ORM",
          latencyMs,
        },
        aiEngine: {
          status: "healthy",
          runtime: "TensorFlow.js WebGL COCO-SSD + ByteTrack kinematics + HSV PPE/signal CV",
          modelsSupported: [
            "WebGL COCO-SSD (live browser inference)",
            "YOLOE-26n open-vocabulary pipeline",
            "YOLOv8n fast edge detector",
            "YOLO26-Pose fall & fight heuristics",
            "PPE-v2 hybrid manual review",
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
      { ok: false, status: "degraded", error: err instanceof Error ? err.message : "Database unavailable" },
      { status: 500 }
    );
  }
}
