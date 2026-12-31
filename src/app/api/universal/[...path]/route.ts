/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const ALLOWED_EXACT = new Set([
  "categories",
  "taxonomy",
  "vocabulary",
  "gallery",
  "gallery/detect-crops",
  "gallery/recognize-test",
  "gallery/watch-target",
  "gallery/watch-targets",
  "scan/photo",
  "scan/pdf-cv",
  "gallery/reindex-datasets",
  "gallery/check-photo-quality",
  "gallery/import-zip",
  "gallery/import-zip-path",
  "gallery/enroll-path",
  "gallery/indexed-files",
  "gallery/logs",
  "analyze/structure",
  "catalog",
  "models",
  "models/install",
  "models/switch",
  "learning/inbox",
  "learning/add-unknown",
  "learning/train",
  "learning/rollback",
  "learning/nightly",
  "events/capture-7",
  "events/captures",
  "events/recent-autopilot",
  "recorder/status",
  "recorder/config",
  "recorder/trigger-clip",
  "recorder/flush-partial",
  "recorder/clips",
  "ingest-all",
  "omni/ingest",
  "omni/ingest-path",
  "parse-roster-path",
  "parse-rules-path",
  "omni/jobs",
  "vision/liveness-ocr",
  "reid/timeline",
  "active-learning",
  "reports/executive",
  "sound-categories",
  "sound-sources",
  "sound-sources/discover",
  "detect-audio",
  "stream/mobile-audio",
  "sound/vocabulary",
  "sound/enroll-custom",
  "sound/voiceprints",
  "webrtc/offer",
  "cameras/homography",
  "roi-zones",
  "factory/auto-annotate",
  "ml/forecast",
  "system/telemetry",
  "system/storage",
  "system/backup",
  "system/prune",
  "system/lock-evidence",
  "settings/vision",
  "ensemble/status",
  "ensemble/config",
  "ensemble/detect",
  "cameras/discover-local",
  "cameras/pause",
  "cameras/resume",
]);

function isAllowedPath(segments: string[]): { ok: true; joined: string; isBinary: boolean } | { ok: false } {
  if (!segments.length || segments.length > 4) return { ok: false };
  for (const s of segments) {
    if (!s || s === "." || s === ".." || s.includes("\\") || s.includes("/")) return { ok: false };
  }
  const joined = segments.join("/");
  if (ALLOWED_EXACT.has(joined)) return { ok: true, joined, isBinary: false };
  if (/^gallery\/ref\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: true };
  }
  if (/^gallery\/export\/(logs_csv|detections_csv|detections_json)$/.test(joined)) {
    return { ok: true, joined, isBinary: true };
  }
  if (/^gallery\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^gallery\/consent\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^gallery\/watch-targets\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^catalog\/[^/]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^learning\/inbox\/\d+\/action$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^events\/captures\/[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: true };
  }
  if (/^events\/captures\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^recorder\/clips\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^recorder\/play\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: true };
  }
  if (/^omni\/jobs\/[a-zA-Z0-9._-]+(\/cancel)?$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^active-learning\/\d+\/resolve$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  if (/^sound\/evidence\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: true };
  }
  if (/^(sound-sources|sound\/voiceprints)\/[a-zA-Z0-9._-]+$/.test(joined)) {
    return { ok: true, joined, isBinary: false };
  }
  return { ok: false };
}

async function forward(request: Request, segments: string[], method: "GET" | "POST" | "PATCH" | "DELETE") {
  await ensureSeeded();
  const isMutating = method !== "GET";
  const auth = isMutating ? await requireRoles(["admin", "organizer"]) : await requireAuth();
  if ("response" in auth) return auth.response;

  const check = isAllowedPath(segments);
  if (!check.ok) {
    return NextResponse.json({ error: "Unsupported universal bridge endpoint." }, { status: 404 });
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = `${bridgeBaseUrl()}/${check.joined}${incomingUrl.search}`;

  try {
    const headers: Record<string, string> = { ...buildSignedBridgeHeaders(method, `/${check.joined}`) };
    let body: string | undefined;
    if (isMutating) {
      headers["Content-Type"] = "application/json";
      body = await request.text();
    }

    const upstream = await fetch(targetUrl, {
      method,
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });

    if (check.isBinary && upstream.ok) {
      const buf = await upstream.arrayBuffer();
      const respHeaders: Record<string, string> = {
        "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
        "Cache-Control": "no-store",
      };
      const cd = upstream.headers.get("content-disposition");
      if (cd) respHeaders["Content-Disposition"] = cd;
      return new Response(buf, { status: upstream.status, headers: respHeaders });
    }

    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Python YOLO26 Vision Bridge unreachable on port 8001." },
      { status: 502 },
    );
  }
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path, "GET");
}

export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path, "POST");
}

export async function PATCH(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path, "PATCH");
}

export async function DELETE(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path, "DELETE");
}
