/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { cameraSources, db } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders, validateUploadFile } from "@/lib/security-utils";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

const ALLOWED_MEDIA_EXTS = new Set([".mp4", ".mov", ".avi", ".mkv", ".webm", ".jpg", ".jpeg", ".png", ".webp", ".bmp", ".zip"]);

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const formData = await request.formData();
    const files = formData.getAll("files").filter((f): f is File => f instanceof File).slice(0, 100);
    const location = String(formData.get("location") ?? "Virtual Media Wall").slice(0, 120);

    if (files.length === 0) {
      return NextResponse.json({ error: "Attach at least one video, image, or zip archive." }, { status: 400 });
    }

    const outDir = path.resolve(process.cwd(), "world_sentinel_outputs", "virtual_cameras");
    await mkdir(outDir, { recursive: true });

    const savedRows = [];
    const skipped: string[] = [];

    for (const file of files) {
      const check = validateUploadFile(file.name, file.size, ALLOWED_MEDIA_EXTS);
      if (!check.ok) {
        skipped.push(`${file.name}: ${check.error}`);
        continue;
      }
      const uniqueName = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}_${check.safeName}`;
      const absPath = path.resolve(outDir, uniqueName);
      if (!absPath.startsWith(outDir)) {
        skipped.push(`${file.name}: unsafe path`);
        continue;
      }
      const bytes = Buffer.from(await file.arrayBuffer());
      await writeFile(absPath, bytes);
      savedRows.push({
        name: check.safeName.replace(/\.[^.]+$/, "").slice(0, 100) || "Virtual Media Cam",
        type: "video" as const,
        sourceKind: "media" as const,
        endpointUrl: absPath,
        subStreamUrl: "",
        location,
        status: "online" as const,
        isActive: true,
      });
    }

    if (savedRows.length === 0) {
      return NextResponse.json({ error: "No valid media files uploaded.", skipped }, { status: 400 });
    }

    const inserted = await db.insert(cameraSources).values(savedRows).returning();

    const base = (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
    await fetch(`${base}/cameras/bulk-connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/bulk-connect") },
      body: JSON.stringify({
        cameras: inserted.map((r) => ({
          camera_id: `cam_${r.id}`,
          source: r.endpointUrl,
          name: r.name,
          source_kind: "media",
          auto_start: true,
        })),
      }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);

    await writeAudit(gate.user.name, "camera.media_bulk", `${inserted.length} files`, `Mounted ${inserted.length} virtual media cameras.`, "info");

    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: "Virtual Media Cameras Launched",
      message: `Mounted ${inserted.length} looping media stream(s) concurrently.`,
      payload: { kind: "camera_fleet_update", count: inserted.length },
    });

    return NextResponse.json({ ok: true, count: inserted.length, skipped, cameras: inserted });
  } catch (err) {
    console.error("POST /api/cameras/media-bulk failed:", err);
    return NextResponse.json({ error: "Bulk media camera upload failed." }, { status: 500 });
  }
}
