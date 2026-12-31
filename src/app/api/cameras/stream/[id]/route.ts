/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { ensureSeeded } from "@/db/seed";
import { requireAuth } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

/**
 * GET — Authenticated MJPEG stream OR single sub-stream JPEG snapshot proxy
 * for any active Python Vision Bridge camera worker.
 *   ?snapshot=1&sub_stream=1  -> single 320x180 JPEG (zero HTTP/1.1 6-conn limit!)
 *   ?sub_stream=1             -> lightweight MJPEG sub-stream
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  await ensureSeeded();
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    return Response.json({ error: "Invalid camera stream ID." }, { status: 400 });
  }

  const url = new URL(request.url);
  const snapshot = url.searchParams.get("snapshot") === "1";
  const subStream = url.searchParams.get("sub_stream") === "1";

  try {
    const upstreamPath = snapshot
      ? `${bridgeBaseUrl()}/cameras/snapshot/${encodeURIComponent(id)}?sub_stream=${subStream ? "true" : "false"}`
      : `${bridgeBaseUrl()}/stream/${encodeURIComponent(id)}?sub_stream=${subStream ? "true" : "false"}`;

    const signedPath = snapshot ? `/cameras/snapshot/${encodeURIComponent(id)}` : `/stream/${encodeURIComponent(id)}`;
    const upstream = await fetch(upstreamPath, {
      headers: buildSignedBridgeHeaders("GET", signedPath),
      cache: "no-store",
      signal: request.signal,
    });

    if (!upstream.ok || !upstream.body) {
      return Response.json(
        { error: `Camera stream '${id}' is not active on the Vision Bridge (HTTP ${upstream.status}).` },
        { status: upstream.status === 404 ? 404 : 502 },
      );
    }

    if (snapshot) {
      const buf = await upstream.arrayBuffer();
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": "image/jpeg",
          "Cache-Control": "no-store, max-age=0",
        },
      });
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "multipart/x-mixed-replace; boundary=frame",
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        Pragma: "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch {
    return Response.json(
      { error: "Python Vision Bridge stream unreachable on port 8001." },
      { status: 502 },
    );
  }
}
