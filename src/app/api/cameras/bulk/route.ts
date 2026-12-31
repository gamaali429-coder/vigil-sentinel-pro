/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { asc, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cameraSources, db } from "@/db";
import type { CameraSourceKind, CameraType } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders, isBlockedProbeHost } from "@/lib/security-utils";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const cameraKindEnum = z.enum(["webcam", "phone_web", "screen", "vms_nvr", "ip_cctv", "media", "phone_link"]);

const bulkItemSchema = z.object({
  name: z.string().trim().min(1).max(140),
  type: z.enum(["laptop", "usb", "rtsp", "mobile", "video", "onvif", "mjpeg", "hls", "rtmp", "webrtc", "screen"]).default("rtsp"),
  sourceKind: cameraKindEnum.default("ip_cctv"),
  endpointUrl: z.string().trim().min(2).max(500),
  subStreamUrl: z.string().trim().max(500).optional().default(""),
  location: z.string().trim().max(160).optional().default("Bulk Sector"),
  autoConnect: z.boolean().optional().default(true),
});

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("bulk_connect"),
    cameras: z.array(bulkItemSchema).min(1).max(150),
  }),
  z.object({
    action: z.literal("vms_import"),
    host: z.string().trim().min(3).max(160),
    port: z.number().int().min(1).max(65535).default(554),
    username: z.string().trim().max(80).default(""),
    password: z.string().trim().max(120).default(""),
    vendor: z
      .enum(["hikvision", "dahua", "uniview", "reolink", "axis", "blueiris", "shinobi", "frigate", "generic_rtsp"])
      .default("hikvision"),
    startChannel: z.number().int().min(1).max(256).default(1),
    endChannel: z.number().int().min(1).max(256).default(16),
    locationPrefix: z.string().trim().max(120).default("VMS NVR"),
    autoConnect: z.boolean().default(true),
  }),
  z.object({
    action: z.literal("connect_all_saved"),
    limit: z.number().int().min(1).max(120).optional().default(100),
  }),
  z.object({
    action: z.literal("wall_action"),
    wallAction: z.enum(["pause_all", "resume_all", "reconnect_offline", "stop_offline"]),
  }),
  z.object({
    action: z.literal("delete_bulk"),
    ids: z.array(z.number().int().positive()).min(1).max(150),
  }),
]);

const VMS_TEMPLATES: Record<string, [string, string]> = {
  hikvision: ["rtsp://{auth}{host}:{port}/Streaming/Channels/{ch}01", "rtsp://{auth}{host}:{port}/Streaming/Channels/{ch}02"],
  dahua: ["rtsp://{auth}{host}:{port}/cam/realmonitor?channel={ch}&subtype=0", "rtsp://{auth}{host}:{port}/cam/realmonitor?channel={ch}&subtype=1"],
  uniview: ["rtsp://{auth}{host}:{port}/unicast/c{ch}/s0/live", "rtsp://{auth}{host}:{port}/unicast/c{ch}/s1/live"],
  reolink: ["rtsp://{auth}{host}:{port}/h264Preview_{ch2}_main", "rtsp://{auth}{host}:{port}/h264Preview_{ch2}_sub"],
  axis: ["rtsp://{auth}{host}:{port}/axis-media/media.amp?camera={ch}", "rtsp://{auth}{host}:{port}/axis-media/media.amp?camera={ch}&resolution=640x360"],
  blueiris: ["rtsp://{auth}{host}:{port}/cam{ch}", "rtsp://{auth}{host}:{port}/cam{ch}_sub"],
  shinobi: ["rtsp://{auth}{host}:{port}/stream_{ch}", "rtsp://{auth}{host}:{port}/stream_{ch}_sub"],
  frigate: ["rtsp://{auth}{host}:{port}/cam_{ch}", "rtsp://{auth}{host}:{port}/cam_{ch}_sub"],
  generic_rtsp: ["rtsp://{auth}{host}:{port}/stream{ch}", "rtsp://{auth}{host}:{port}/stream{ch}_sub"],
};

function isSafeEndpoint(url: string): boolean {
  const s = url.trim();
  if (
    s.startsWith("virtual://") ||
    s.startsWith("browser://") ||
    s.startsWith("usb://") ||
    s.startsWith("screen://") ||
    s.startsWith("mobile-web://") ||
    s.startsWith("upload://") ||
    /^[0-9]{1,2}$/.test(s)
  ) {
    return true;
  }
  try {
    const parsed = new URL(s);
    if (!["rtsp:", "rtsps:", "rtmp:", "http:", "https:", "srt:"].includes(parsed.protocol)) return false;
    if (isBlockedProbeHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

async function callBridgeBulk(
  rows: Array<{ id: number; name: string; endpointUrl: string; sourceKind: CameraSourceKind; subStreamUrl: string }>,
) {
  const payload = {
    cameras: rows.map((r) => ({
      camera_id: `cam_${r.id}`,
      source: r.endpointUrl.startsWith("usb://") ? r.endpointUrl.slice(6) : r.endpointUrl,
      name: r.name,
      source_kind: r.sourceKind,
      sub_stream_url: r.subStreamUrl || "",
      auto_start: true,
    })),
  };
  const r = await fetch(`${bridgeBaseUrl()}/cameras/bulk-connect`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/bulk-connect") },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!r || !r.ok) {
    return { reachable: false, started: 0, failed: rows.length, elapsed_ms: 0 };
  }
  const data = await r.json();
  return { reachable: true, ...data };
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = postSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid bulk camera payload." }, { status: 400 });
    }

    const body = parsed.data;

    if (body.action === "bulk_connect") {
      const valid = body.cameras.filter((c) => isSafeEndpoint(c.endpointUrl));
      if (valid.length === 0) {
        return NextResponse.json({ error: "No valid/safe camera endpoints supplied." }, { status: 400 });
      }
      const inserted = await db
        .insert(cameraSources)
        .values(
          valid.map((c) => ({
            name: c.name,
            type: c.type as CameraType,
            sourceKind: c.sourceKind,
            endpointUrl: c.endpointUrl,
            subStreamUrl: c.subStreamUrl || "",
            location: c.location || "Bulk Sector",
            status: "online" as const,
            isActive: true,
          })),
        )
        .returning();

      const toConnect = inserted.filter((_, i) => valid[i]?.autoConnect !== false);
      const bridgeResult = toConnect.length > 0 ? await callBridgeBulk(toConnect) : { reachable: true, started: 0, failed: 0 };

      await writeAudit(
        gate.user.name,
        "camera.bulk_connect",
        `${inserted.length} cameras`,
        `Bulk connected ${inserted.length} sources (skipped unsafe: ${body.cameras.length - valid.length}).`,
        "info",
      );

      publishRealtimeEvent({
        type: "system",
        severity: "INFO",
        title: "Bulk Camera Connect",
        message: `Connected ${inserted.length} camera source(s) simultaneously.`,
        payload: { kind: "camera_fleet_update", count: inserted.length },
      });

      return NextResponse.json({
        ok: true,
        registeredCount: inserted.length,
        skippedUnsafe: body.cameras.length - valid.length,
        bridgeResult,
        cameras: inserted.map((c) => ({
          ...c,
          lastTestedAt: c.lastTestedAt ? c.lastTestedAt.toISOString() : null,
          createdAt: c.createdAt.toISOString(),
        })),
      });
    }

    if (body.action === "vms_import") {
      if (isBlockedProbeHost(body.host)) {
        return NextResponse.json({ error: `Blocked unsafe host '${body.host}' (SSRF protection).` }, { status: 400 });
      }
      const startCh = Math.max(1, body.startChannel);
      const endCh = Math.min(startCh + 99, Math.max(startCh, body.endChannel));
      const [mainTpl, subTpl] = VMS_TEMPLATES[body.vendor] ?? VMS_TEMPLATES.generic_rtsp!;
      const auth = body.username ? `${encodeURIComponent(body.username)}:${encodeURIComponent(body.password)}@` : "";

      const rowsToInsert = [];
      for (let ch = startCh; ch <= endCh; ch += 1) {
        const ch2 = String(ch).padStart(2, "0");
        const mainUrl = mainTpl.replace("{auth}", auth).replace("{host}", body.host).replace("{port}", String(body.port)).replace("{ch2}", ch2).replace("{ch}", String(ch));
        const subUrl = subTpl.replace("{auth}", auth).replace("{host}", body.host).replace("{port}", String(body.port)).replace("{ch2}", ch2).replace("{ch}", String(ch));
        rowsToInsert.push({
          name: `${body.vendor.toUpperCase()} Ch-${ch2}`,
          type: "rtsp" as CameraType,
          sourceKind: "vms_nvr" as CameraSourceKind,
          endpointUrl: mainUrl,
          subStreamUrl: subUrl,
          location: `${body.locationPrefix} (${body.host})`,
          status: body.autoConnect ? ("online" as const) : ("standby" as const),
          isActive: body.autoConnect,
        });
      }

      const inserted = await db.insert(cameraSources).values(rowsToInsert).returning();
      const bridgeResult = body.autoConnect ? await callBridgeBulk(inserted) : { reachable: true, started: 0, failed: 0 };

      await writeAudit(
        gate.user.name,
        "camera.vms_import",
        `${body.vendor} ${body.host}`,
        `Imported ${inserted.length} VMS/NVR channels (${startCh}-${endCh}).`,
        "info",
      );

      publishRealtimeEvent({
        type: "system",
        severity: "INFO",
        title: "VMS / NVR Channels Imported",
        message: `Imported ${inserted.length} channels from ${body.vendor.toUpperCase()} (${body.host}).`,
        payload: { kind: "camera_fleet_update", count: inserted.length },
      });

      return NextResponse.json({
        ok: true,
        importedCount: inserted.length,
        bridgeResult,
        cameras: inserted.map((c) => ({
          ...c,
          lastTestedAt: c.lastTestedAt ? c.lastTestedAt.toISOString() : null,
          createdAt: c.createdAt.toISOString(),
        })),
      });
    }

    if (body.action === "connect_all_saved") {
      const saved = await db.select().from(cameraSources).orderBy(asc(cameraSources.id)).limit(body.limit);
      const bridgeResult = await callBridgeBulk(
        saved.map((c) => ({
          id: c.id,
          name: c.name,
          endpointUrl: c.endpointUrl,
          sourceKind: c.sourceKind,
          subStreamUrl: c.subStreamUrl,
        })),
      );
      return NextResponse.json({ ok: true, totalSaved: saved.length, bridgeResult });
    }

    if (body.action === "wall_action") {
      const res = await fetch(`${bridgeBaseUrl()}/cameras/wall-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/wall-action") },
        body: JSON.stringify({ action: body.wallAction }),
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      if (!res || !res.ok) {
        return NextResponse.json({ error: "Vision Bridge unreachable for wall action." }, { status: 502 });
      }
      const data = await res.json();
      publishRealtimeEvent({
        type: "system",
        severity: "INFO",
        title: `Wall Action: ${body.wallAction}`,
        message: `Applied to ${data.affected ?? 0} live camera worker(s).`,
        payload: { kind: "camera_fleet_update", wallAction: body.wallAction },
      });
      return NextResponse.json(data);
    }

    // delete_bulk
    const deleted = await db.delete(cameraSources).where(inArray(cameraSources.id, body.ids)).returning({ id: cameraSources.id });
    for (const row of deleted) {
      await fetch(`${bridgeBaseUrl()}/cameras/stop`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/stop") },
        body: JSON.stringify({ camera_id: `cam_${row.id}` }),
        signal: AbortSignal.timeout(2500),
      }).catch(() => null);
    }
    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: "Bulk Camera Cleanup",
      message: `Removed ${deleted.length} camera(s).`,
      payload: { kind: "camera_fleet_update" },
    });
    return NextResponse.json({ ok: true, deletedCount: deleted.length, deletedIds: deleted.map((d) => d.id) });
  } catch (err) {
    console.error("POST /api/cameras/bulk failed:", err);
    return NextResponse.json({ error: "Bulk camera operation failed." }, { status: 500 });
  }
}
