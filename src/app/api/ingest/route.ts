/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { cameraSources, db } from "@/db";
import { requireAuth } from "@/lib/auth";
import { hasValidBridgeKey } from "@/lib/security-utils";

import { ensureSeeded } from "@/db/seed";

export const dynamic = "force-dynamic";

/**
 * Live frame bridge for hardware sources that a browser cannot open itself
 * (RTSP/CCTV, server-attached USB, IP cameras). An external bridge process
 * pushes JPEG frames here; the browser pulls the newest frame and runs the
 * same AI pipeline over it. Frames are held in memory only — nothing is
 * persisted to the database, so the ledger stays clean.
 */

interface StoredFrame {
  dataUrl: string;
  width: number;
  height: number;
  fps: number;
  bytes: number;
  source: string;
  at: number;
}

const globalStore = globalThis as typeof globalThis & {
  __vigilaiFrames?: Map<number, StoredFrame>;
  __vigilaiFrameSync?: Map<number, number>;
};

const frames = (globalStore.__vigilaiFrames ??= new Map<number, StoredFrame>());
const dbSyncAt = (globalStore.__vigilaiFrameSync ??= new Map<number, number>());

const STALE_MS = 6000;
const DB_SYNC_MS = 10_000;

const postSchema = z.object({
  cameraId: z.number().int().positive(),
  frame: z.string().min(64).max(4_000_000),
  width: z.number().int().min(1).max(8192).optional(),
  height: z.number().int().min(1).max(8192).optional(),
  fps: z.number().min(0).max(240).optional(),
  source: z.string().max(160).optional(),
});

function bridgeKeyValid(request: Request): boolean {
  const expected = process.env.BRIDGE_KEY;
  if (!expected) return true;
  return request.headers.get("x-bridge-key") === expected;
}

/** Accepts a raw base64 payload or a full data URL. */
function toDataUrl(frame: string): string | null {
  if (frame.startsWith("data:image/")) return frame;
  if (/^[A-Za-z0-9+/=]+$/.test(frame) && frame.length > 64) {
    return `data:image/jpeg;base64,${frame}`;
  }
  return null;
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    if (!bridgeKeyValid(request)) {
      return NextResponse.json({ error: "Invalid bridge key (set x-bridge-key to match BRIDGE_KEY)." }, { status: 401 });
    }

    const parsed = postSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid frame payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }

    const dataUrl = toDataUrl(parsed.data.frame);
    if (!dataUrl) {
      return NextResponse.json({ error: "Frame must be base64 JPEG or a data:image URL." }, { status: 400 });
    }

    const [camera] = await db
      .select()
      .from(cameraSources)
      .where(eq(cameraSources.id, parsed.data.cameraId))
      .limit(1);
    if (!camera) {
      return NextResponse.json({ error: `Camera ${parsed.data.cameraId} is not registered.` }, { status: 404 });
    }

    const now = Date.now();
    const width = parsed.data.width ?? 640;
    const height = parsed.data.height ?? 360;

    frames.set(parsed.data.cameraId, {
      dataUrl,
      width,
      height,
      fps: parsed.data.fps ?? 8,
      bytes: Math.round(dataUrl.length * 0.75),
      source: parsed.data.source ?? camera.endpointUrl,
      at: now,
    });

    // Throttle database writes so a 8–15 fps bridge cannot hammer Postgres.
    const lastSync = dbSyncAt.get(parsed.data.cameraId) ?? 0;
    if (now - lastSync > DB_SYNC_MS) {
      dbSyncAt.set(parsed.data.cameraId, now);
      const resolution = `${width}x${height}`;
      await db
        .update(cameraSources)
        .set({
          status: "online",
          lastError: null,
          resolution,
          fps: parsed.data.fps ?? camera.fps,
          latencyMs: camera.latencyMs,
          lastTestedAt: new Date(),
        })
        .where(eq(cameraSources.id, parsed.data.cameraId))
        .catch(() => undefined);
    }

    return NextResponse.json({ ok: true, receivedAt: new Date(now).toISOString() });
  } catch (err) {
    console.error("POST /api/ingest failed:", err);
    return NextResponse.json({ error: "Frame ingest failed." }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    if (!hasValidBridgeKey(request)) {
      const auth = await requireAuth();
      if ("response" in auth) return auth.response;
    }
    const cameraId = Number(new URL(request.url).searchParams.get("cameraId"));
    if (!Number.isInteger(cameraId) || cameraId <= 0) {
      return NextResponse.json({ error: "cameraId is required." }, { status: 400 });
    }

    const stored = frames.get(cameraId);
    if (!stored) {
      return NextResponse.json({
        ok: false,
        reason: "none",
        message:
          "No bridge is pushing frames for this camera. Start it with: python tools/rtsp_bridge.py --camera <id> --source <rtsp-url>",
      });
    }

    const ageMs = Date.now() - stored.at;
    if (ageMs > STALE_MS) {
      return NextResponse.json({
        ok: false,
        reason: "stale",
        ageMs,
        message: `Bridge connection lost — last frame was ${Math.round(ageMs / 1000)}s ago. Check the RTSP stream or USB device.`,
      });
    }

    return NextResponse.json({
      ok: true,
      ageMs,
      frame: stored.dataUrl,
      width: stored.width,
      height: stored.height,
      fps: stored.fps,
      bytes: stored.bytes,
      source: stored.source,
      receivedAt: new Date(stored.at).toISOString(),
    });
  } catch (err) {
    console.error("GET /api/ingest failed:", err);
    return NextResponse.json({ error: "Frame fetch failed." }, { status: 500 });
  }
}
