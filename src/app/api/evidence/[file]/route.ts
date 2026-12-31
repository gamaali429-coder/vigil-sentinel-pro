/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";

export const dynamic = "force-dynamic";

const SAFE_MEDIA_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/**
 * Authenticated, canonical path-traversal-safe media viewer for
 * `world_sentinel_outputs/evidence/`.
 */
export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  try {
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const { file } = await context.params;
    const baseName = path.basename(file);
    if (!baseName || baseName !== file || baseName.includes("..")) {
      return NextResponse.json({ error: "Invalid filename." }, { status: 400 });
    }

    const ext = path.extname(baseName).toLowerCase();
    const contentType = SAFE_MEDIA_EXT[ext];
    if (!contentType) {
      return NextResponse.json({ error: "Unsupported evidence media type." }, { status: 400 });
    }

    const evidenceDir = path.resolve(process.cwd(), "world_sentinel_outputs", "evidence");
    const resolved = path.resolve(evidenceDir, baseName);
    if (!resolved.startsWith(evidenceDir + path.sep)) {
      return NextResponse.json({ error: "Path traversal blocked." }, { status: 403 });
    }

    const bytes = await readFile(/*turbopackIgnore: true*/ resolved);
    return new NextResponse(bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return NextResponse.json({ error: "Evidence file not found." }, { status: 404 });
  }
}
