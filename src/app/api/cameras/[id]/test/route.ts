/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import net from "net";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { cameraSources, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles, writeAudit } from "@/lib/auth";
import { ALLOWED_PROBE_PORTS, isBlockedProbeHost } from "@/lib/security-utils";
import type { CameraStatus } from "@/db/schema";

interface Probe {
  reachable: boolean;
  latencyMs: number;
  message: string;
}

function probeTcp(host: string, port: number, timeoutMs = 1800): Promise<Probe> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const finish = (reachable: boolean, message: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ reachable, latencyMs: Date.now() - start, message });
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true, `TCP handshake to ${host}:${port} succeeded`));
    socket.once("timeout", () =>
      finish(
        false,
        `Timed out after ${timeoutMs} ms reaching ${host}:${port}. Check camera power, LAN routing, VLAN rules or RTSP port forwarding.`
      )
    );
    socket.once("error", (err: NodeJS.ErrnoException) =>
      finish(
        false,
        `Probe to ${host}:${port} failed (${err.code ?? err.message}). Confirm the stream is reachable from this server, or switch to Browser Camera or the CCTV Bridge.`
      )
    );

    try {
      socket.connect(port, host);
    } catch (err) {
      finish(false, err instanceof Error ? err.message : "Socket connect failed");
    }
  });
}

const RTSP_PORT_HINTS: Record<string, number> = {
  "rtsp:": 554,
  "rtsps:": 322,
  "rtmp:": 1935,
  "http:": 80,
  "https:": 443,
};

const NETWORK_PROBE_TYPES = new Set(["rtsp", "onvif", "mjpeg", "hls", "rtmp", "webrtc"]);

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;
    const { id } = await context.params;
    const cameraId = Number(id);
    if (!Number.isInteger(cameraId) || cameraId <= 0) {
      return NextResponse.json({ error: "Invalid camera ID." }, { status: 400 });
    }
    const body = (await request.json().catch(() => ({}))) as {
      clientProbeOk?: boolean;
      resolution?: string;
      detail?: string;
    };

    const [camera] = await db.select().from(cameraSources).where(eq(cameraSources.id, cameraId)).limit(1);
    if (!camera) return NextResponse.json({ error: "Camera source not found." }, { status: 404 });

    let ok = false;
    let status: CameraStatus = "standby";
    let latencyMs = 0;
    let message = "";
    let lastError: string | null = null;

    if (NETWORK_PROBE_TYPES.has(camera.type)) {
      let parsed: URL | null = null;
      try {
        parsed = new URL(camera.endpointUrl);
      } catch {
        parsed = null;
      }

      if (!parsed || !RTSP_PORT_HINTS[parsed.protocol]) {
        status = "error";
        lastError = `Unsupported or malformed ${camera.type.toUpperCase()} endpoint "${camera.endpointUrl}". Expected rtsp://, rtmp://, http://, or https:// URL.`;
        message = lastError;
      } else {
        const port = parsed.port ? Number(parsed.port) : RTSP_PORT_HINTS[parsed.protocol] ?? 554;
        if (isBlockedProbeHost(parsed.hostname) || !ALLOWED_PROBE_PORTS.has(port)) {
          status = "error";
          lastError = `Blocked unsafe probe target ${parsed.hostname}:${port} (SSRF protection or unsupported port).`;
          message = lastError;
        } else {
          const probe = await probeTcp(parsed.hostname, port);
          latencyMs = probe.latencyMs;
          ok = probe.reachable;
          status = probe.reachable ? "online" : "error";
          message = probe.reachable
            ? `${camera.type.toUpperCase()} endpoint verified (${parsed.hostname}:${port} in ${probe.latencyMs} ms).`
            : probe.message;
          lastError = probe.reachable ? null : probe.message;
        }
      }
    } else if (camera.type === "mobile") {
      // Real check against Python Vision Bridge for active mobile-web streams
      if (camera.endpointUrl.startsWith("mobile-web://")) {
        const mobileId = camera.endpointUrl.replace("mobile-web://", "").trim();
        const bridgeUrl = (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
        const t0 = Date.now();
        try {
          const res = await fetch(`${bridgeUrl}/cameras`, { signal: AbortSignal.timeout(3000), cache: "no-store" });
          latencyMs = Date.now() - t0;
          if (!res.ok) {
            status = "error";
            lastError = `Vision Bridge returned HTTP ${res.status} while checking phone stream "${mobileId}".`;
            message = lastError;
          } else {
            const data = (await res.json()) as { cameras?: Array<{ camera_id?: string; health?: string; fps?: number }> };
            const found = (data.cameras ?? []).find((c) => c.camera_id === mobileId);
            if (found && String(found.health).toUpperCase() === "ONLINE") {
              ok = true;
              status = "online";
              message = `Phone stream "${mobileId}" is LIVE (${found.fps ?? 0} FPS via Vision Bridge).`;
              lastError = null;
            } else {
              ok = false;
              status = "standby";
              lastError = `Phone "${mobileId}" is not currently sending frames. Open the QR join link on the phone and tap Start.`;
              message = lastError;
            }
          }
        } catch (err) {
          latencyMs = Date.now() - t0;
          ok = false;
          status = "error";
          lastError = `Vision Bridge unreachable (${err instanceof Error ? err.message : "offline"}) — cannot verify phone stream "${mobileId}".`;
          message = lastError;
        }
      } else {
        ok = false;
        status = "standby";
        message = "Mobile camera awaits a live QR join session (/cam-join) or an IP Webcam MJPEG URL.";
      }
    } else if (camera.type === "laptop" || camera.type === "usb") {
      if (typeof body.clientProbeOk === "boolean") {
        ok = body.clientProbeOk;
        status = body.clientProbeOk ? "online" : "error";
        latencyMs = 15;
        message = body.clientProbeOk
          ? `Local camera verified in browser (${body.resolution || "active stream"}).`
          : body.detail || "Browser camera probe failed (check permissions or if another app is using the webcam).";
        lastError = body.clientProbeOk ? null : message;
      } else {
        ok = false;
        status = "standby";
        message = "Click 'Test Connection' in the browser UI to probe physical webcam hardware directly.";
      }
    } else if (camera.type === "screen") {
      ok = typeof body.clientProbeOk === "boolean" ? body.clientProbeOk : false;
      status = ok ? "online" : "standby";
      message = ok ? "Screen capture stream verified." : "Start Screen Capture from Live View to grant display permission.";
    } else {
      ok = true;
      status = "online";
      latencyMs = 10;
      message = "Uploaded media source ready for frame-by-frame inspection.";
    }

    const [updated] = await db
      .update(cameraSources)
      .set({ status, lastError, latencyMs, lastTestedAt: new Date() })
      .where(eq(cameraSources.id, cameraId))
      .returning();

    await writeAudit(
      auth.user.name,
      "camera.test",
      camera.name,
      message,
      ok ? "info" : "warning"
    );

    return NextResponse.json({
      ok,
      camera: updated,
      diagnostics: {
        protocol: camera.type.toUpperCase(),
        endpoint: camera.endpointUrl,
        latencyMs,
        status,
        message,
        testedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error("POST /api/cameras/[id]/test failed:", err);
    return NextResponse.json({ error: "Connection test failed unexpectedly." }, { status: 500 });
  }
}
