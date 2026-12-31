/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureSeeded } from "@/db/seed";
import { getCurrentUser, requireRoles, writeAudit } from "@/lib/auth";
import { ALLOWED_PROBE_PORTS, buildSignedBridgeHeaders, isBlockedProbeHost } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function bridgeHeaders(method = "GET", urlPath = "/"): Record<string, string> {
  return buildSignedBridgeHeaders(method, urlPath);
}

const cameraActionSchema = z.object({
  action: z.enum(["start", "stop"]),
  cameraId: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/, "Camera ID may only contain letters, digits, - and _."),
  source: z.string().trim().max(500).optional(),
  name: z.string().trim().max(140).optional(),
});

function validateBridgeSource(raw: string): { ok: true; source: string } | { ok: false; error: string } {
  const src = raw.trim();
  if (!src) return { ok: false, error: "Camera stream URL or USB index is required." };
  // Local USB/UVC camera index (0..9)
  if (/^[0-9]$/.test(src)) return { ok: true, source: src };

  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return { ok: false, error: "Expected rtsp://, rtsps://, rtmp://, http://, https:// URL, or USB index 0-9." };
  }
  const allowedProtocols = new Set(["rtsp:", "rtsps:", "rtmp:", "http:", "https:"]);
  if (!allowedProtocols.has(parsed.protocol)) {
    return { ok: false, error: `Unsupported protocol '${parsed.protocol}'. Use rtsp://, rtmp://, http://, or https://.` };
  }
  if (isBlockedProbeHost(parsed.hostname)) {
    return { ok: false, error: `Blocked unsafe host '${parsed.hostname}' (SSRF protection).` };
  }
  const defaultPort =
    parsed.protocol === "rtsp:" ? 554 : parsed.protocol === "rtsps:" ? 322 : parsed.protocol === "rtmp:" ? 1935 : parsed.protocol === "https:" ? 443 : 80;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  if (!ALLOWED_PROBE_PORTS.has(port)) {
    return { ok: false, error: `Port ${port} is not in the allowed camera port list.` };
  }
  return { ok: true, source: src };
}

/** GET — returns Vision Bridge health for all visitors and active camera streams when signed in (never throws 401 on boot). */
export async function GET() {
  try {
    await ensureSeeded();
    const user = await getCurrentUser();

    try {
      const healthRes = await fetch(`${bridgeBaseUrl()}/health`, {
        headers: bridgeHeaders("GET", "/health"),
        signal: AbortSignal.timeout(8000),
        cache: "no-store",
      });

      if (!healthRes.ok) {
        return NextResponse.json({
          reachable: false,
          authenticated: Boolean(user),
          cameras: [],
          error: `Bridge health returned HTTP ${healthRes.status}`,
        });
      }

      const healthData = (await healthRes.json()) as {
        model?: string;
        device?: string;
        backend?: string;
        loaded?: boolean;
        classes_count?: number;
        catalog_count?: number;
        face_gallery_count?: number;
        face_engine?: string | null;
        face_engine_ready?: boolean;
      };

      let mappedCameras: Array<{
        cameraId: string;
        name: string;
        source: string;
        sourceKind: string;
        subStreamUrl: string;
        health: string;
        fps: number;
        motionScore: number;
        tier: string;
        paused: boolean;
        proxyUrl: string;
        snapshotUrl: string;
      }> = [];
      let scheduler: unknown = null;

      if (user) {
        const [camRes, schedRes] = await Promise.all([
          fetch(`${bridgeBaseUrl()}/cameras`, {
            headers: bridgeHeaders("GET", "/cameras"),
            signal: AbortSignal.timeout(8000),
            cache: "no-store",
          }).catch(() => null),
          fetch(`${bridgeBaseUrl()}/cameras/scheduler-telemetry`, {
            headers: bridgeHeaders("GET", "/cameras/scheduler-telemetry"),
            signal: AbortSignal.timeout(8000),
            cache: "no-store",
          }).catch(() => null),
        ]);

        if (camRes && camRes.ok) {
          const camData = (await camRes.json()) as {
            cameras?: Array<{
              camera_id: string;
              name?: string;
              source: string;
              source_kind?: string;
              sub_stream_url?: string;
              health: string;
              fps: number;
              motion_score?: number;
              tier?: string;
              paused?: boolean;
              stream_path: string;
            }>;
          };
          mappedCameras = (camData.cameras ?? []).map((c) => ({
            cameraId: c.camera_id,
            name: c.name ?? c.camera_id,
            source: c.source,
            sourceKind: c.source_kind ?? "ip_cctv",
            subStreamUrl: c.sub_stream_url ?? "",
            health: c.health,
            fps: c.fps,
            motionScore: c.motion_score ?? 0,
            tier: c.tier ?? "IDLE_BASELINE",
            paused: Boolean(c.paused),
            proxyUrl: `/api/cameras/stream/${encodeURIComponent(c.camera_id)}`,
            snapshotUrl: `/api/cameras/stream/${encodeURIComponent(c.camera_id)}?snapshot=1&sub_stream=1`,
          }));
        }
        scheduler = schedRes && schedRes.ok ? await schedRes.json() : null;
      }

      return NextResponse.json({
        reachable: true,
        authenticated: Boolean(user),
        model: healthData?.model ?? "unknown",
        device: healthData?.device ?? "cpu",
        backend: healthData?.backend ?? "onnx",
        loaded: Boolean(healthData?.loaded),
        classesCount: healthData?.classes_count ?? 0,
        catalogCount: healthData?.catalog_count ?? 0,
        faceGalleryCount: healthData?.face_gallery_count ?? 0,
        faceEngine: healthData?.face_engine ?? null,
        faceEngineReady: Boolean(healthData?.face_engine_ready),
        scheduler,
        cameras: mappedCameras,
      });
    } catch {
      return NextResponse.json({
        reachable: false,
        authenticated: Boolean(user),
        cameras: [],
        error: "Python YOLO26 Vision Bridge offline (start vision_bridge_server.py on port 8001).",
      });
    }
  } catch (err) {
    console.error("GET /api/cameras/bridge failed:", err);
    return NextResponse.json({ error: "Failed to query Vision Bridge cameras." }, { status: 500 });
  }
}

/** POST — Admin/Organizer: start or stop any RTSP/ONVIF/MJPEG/HLS/RTMP/Phone/USB stream on the Vision Bridge. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = cameraActionSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid bridge camera payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    if (parsed.data.action === "stop") {
      const res = await fetch(`${bridgeBaseUrl()}/cameras/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...bridgeHeaders("POST", "/cameras/stop") },
        body: JSON.stringify({ camera_id: parsed.data.cameraId }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);

      if (!res || !res.ok) {
        return NextResponse.json({ error: "Vision Bridge unreachable while stopping camera." }, { status: 502 });
      }
      await writeAudit(gate.user.name, "camera.bridge.stop", parsed.data.cameraId, "Stopped multi-camera worker.", "info");
      return NextResponse.json({ ok: true, cameraId: parsed.data.cameraId, stopped: true });
    }

    const srcCheck = validateBridgeSource(parsed.data.source ?? "");
    if (!srcCheck.ok) {
      return NextResponse.json({ error: srcCheck.error }, { status: 400 });
    }

    const res = await fetch(`${bridgeBaseUrl()}/cameras/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...bridgeHeaders("POST", "/cameras/start") },
      body: JSON.stringify({
        camera_id: parsed.data.cameraId,
        source: srcCheck.source,
        name: parsed.data.name ?? parsed.data.cameraId,
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);

    if (!res || !res.ok) {
      const detail = res ? await res.text().catch(() => "") : "";
      return NextResponse.json(
        { error: `Vision Bridge failed to start stream (${res?.status ?? "offline"}). ${detail.slice(0, 140)}` },
        { status: 502 },
      );
    }

    await writeAudit(
      gate.user.name,
      "camera.bridge.start",
      parsed.data.cameraId,
      `Started YOLO26 bridge worker for ${parsed.data.name ?? parsed.data.cameraId}.`,
      "info",
    );

    return NextResponse.json({
      ok: true,
      cameraId: parsed.data.cameraId,
      proxyUrl: `/api/cameras/stream/${encodeURIComponent(parsed.data.cameraId)}`,
    });
  } catch (err) {
    console.error("POST /api/cameras/bridge failed:", err);
    return NextResponse.json({ error: "Bridge camera operation failed." }, { status: 500 });
  }
}
