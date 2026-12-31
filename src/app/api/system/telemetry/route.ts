/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;

  const nodeMem = process.memoryUsage();
  let pythonTelemetry: Record<string, unknown> = { ok: false };
  let storageStats: Record<string, unknown> = { ok: false };

  try {
    const [tRes, sRes] = await Promise.all([
      fetch(`${bridgeUrl()}/system/telemetry`, {
        headers: buildSignedBridgeHeaders("GET", "/system/telemetry"),
        signal: AbortSignal.timeout(3000),
      }).catch(() => null),
      fetch(`${bridgeUrl()}/system/storage`, {
        headers: buildSignedBridgeHeaders("GET", "/system/storage"),
        signal: AbortSignal.timeout(3000),
      }).catch(() => null),
    ]);
    if (tRes?.ok) pythonTelemetry = (await tRes.json()) as Record<string, unknown>;
    if (sRes?.ok) storageStats = (await sRes.json()) as Record<string, unknown>;
  } catch {
    /* keep partial telemetry */
  }

  return NextResponse.json({
    ok: true,
    node: {
      uptimeSec: Math.round(process.uptime()),
      rssMb: Math.round(nodeMem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(nodeMem.heapUsed / (1024 * 1024)),
    },
    vision: pythonTelemetry,
    storage: storageStats,
  });
}
