/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

const MIME_MAP: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
  ".m4v": "video/mp4",
  ".pdf": "application/pdf",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".zip": "application/zip",
};

/**
 * GET — Serves uploaded recordings/images safely with HTTP Range support for video scrubbing.
 * Strictly sandboxed to `world_sentinel_outputs/uploads/` by basename only.
 */
export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;

  const { name } = await context.params;
  const safeName = path.basename(decodeURIComponent(name));
  if (!safeName || safeName === "." || safeName === ".." || safeName.includes("/") || safeName.includes("\\")) {
    return NextResponse.json({ error: "Invalid file name." }, { status: 400 });
  }

  const root = path.resolve(process.cwd(), "world_sentinel_outputs", "uploads");
  const absPath = path.resolve(root, safeName);
  if (!absPath.startsWith(root + path.sep)) {
    return NextResponse.json({ error: "Access denied." }, { status: 403 });
  }

  const st = await stat(/*turbopackIgnore: true*/ absPath).catch(() => null);
  if (!st || !st.isFile()) {
    return NextResponse.json({ error: "Uploaded file not found." }, { status: 404 });
  }

  const ext = path.extname(safeName).toLowerCase();
  const contentType = MIME_MAP[ext] ?? "application/octet-stream";
  const range = request.headers.get("range");

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), st.size - 1) : st.size - 1;
      if (start <= end && start < st.size) {
        const stream = createReadStream(absPath, { start, end });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Range": `bytes ${start}-${end}/${st.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(end - start + 1),
            "Cache-Control": "private, max-age=300",
          },
        });
      }
    }
  }

  const stream = createReadStream(absPath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(st.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=300",
    },
  });
}

export const runtime = "nodejs";
