/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { sentinelCameras, sentinelIncidents } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const MAX_SENTINEL_CAMERAS = 16;

const createSchema = z.object({
  name: z.string().min(1).max(64),
  kind: z.enum(["webcam", "usb", "rtsp", "mobile", "video"]).default("webcam"),
  source: z.string().max(512).default(""),
  mode: z
    .enum(["ALL_ENFORCEMENT", "ROAD_ENFORCEMENT", "CONSTRUCTION_PPE", "OMNI_WORLD_PF"])
    .default("ALL_ENFORCEMENT"),
  speedLimitKmh: z.number().min(10).max(160).default(60),
  privacyBlur: z.boolean().default(false),
  pose: z.boolean().default(false),
  vlm: z.boolean().default(false),
  anpr: z.boolean().default(true),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const cameras = await db.select().from(sentinelCameras).orderBy(desc(sentinelCameras.id));
  const counts = await db
    .select({
      cameraId: sentinelIncidents.cameraId,
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where ${sentinelIncidents.severity} = 'CRITICAL')::int`,
      plates: sql<number>`count(*) filter (where ${sentinelIncidents.plateNumber} <> '')::int`,
      meanCompliance: sql<number>`coalesce(avg(${sentinelIncidents.compliancePct}), 0)::real`,
    })
    .from(sentinelIncidents)
    .groupBy(sentinelIncidents.cameraId);

  const byCamera = new Map(counts.map((row) => [row.cameraId, row]));

  return Response.json({
    cameras: cameras.map((camera) => {
      const metrics = byCamera.get(camera.id);
      return {
        ...camera,
        metrics: {
          total: Number(metrics?.total ?? 0),
          critical: Number(metrics?.critical ?? 0),
          plates: Number(metrics?.plates ?? 0),
          meanCompliance: Number(metrics?.meanCompliance ?? 0),
        },
      };
    }),
    limits: { max: MAX_SENTINEL_CAMERAS, used: cameras.length },
  });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json({ error: "Only admins can add feeds." }, { status: 403 });
  }

  const parsed = createSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid feed.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const [{ value }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(sentinelCameras);
  if (Number(value) >= MAX_SENTINEL_CAMERAS) {
    return Response.json(
      { error: `Camera limit reached (${MAX_SENTINEL_CAMERAS}).` },
      { status: 400 },
    );
  }

  const [camera] = await db
    .insert(sentinelCameras)
    .values({ ...parsed.data, createdBy: user.name, status: "online", lastSeenAt: new Date() })
    .returning();

  await writeAudit(user.name, "sentinel.camera.add", `${camera.name} (${camera.kind})`);
  return Response.json({ camera }, { status: 201 });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!["admin", "supervisor"].includes(user.role)) {
    return Response.json({ error: "Operator role required." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const id = Number(body.id);
  if (!Number.isFinite(id)) return Response.json({ error: "id required" }, { status: 400 });

  const patch: Record<string, unknown> = { lastSeenAt: new Date() };
  for (const key of ["name", "kind", "source", "status"] as const) {
    if (typeof body[key] === "string") patch[key] = body[key];
  }
  if (
    typeof body.mode === "string" &&
    ["ALL_ENFORCEMENT", "ROAD_ENFORCEMENT", "CONSTRUCTION_PPE", "OMNI_WORLD_PF"].includes(body.mode)
  ) {
    patch.mode = body.mode;
  }
  if (body.speedLimitKmh !== undefined) {
    patch.speedLimitKmh = Math.min(160, Math.max(10, Number(body.speedLimitKmh)));
  }
  for (const key of ["privacyBlur", "pose", "vlm", "anpr"] as const) {
    if (typeof body[key] === "boolean") patch[key] = body[key];
  }

  const [camera] = await db
    .update(sentinelCameras)
    .set(patch)
    .where(eq(sentinelCameras.id, id))
    .returning();
  if (!camera) return Response.json({ error: "Feed not found" }, { status: 404 });

  await writeAudit(user.name, "sentinel.camera.update", camera.name);
  return Response.json({ camera });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (user.role !== "admin") {
    return Response.json({ error: "Only admins can remove feeds." }, { status: 403 });
  }

  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isFinite(id)) return Response.json({ error: "id required" }, { status: 400 });

  const [removed] = await db
    .delete(sentinelCameras)
    .where(eq(sentinelCameras.id, id))
    .returning();
  if (!removed) return Response.json({ error: "Feed not found" }, { status: 404 });

  await writeAudit(user.name, "sentinel.camera.remove", removed.name);
  return Response.json({ ok: true });
}

/** Lightweight heartbeat so a feed can prove it is still streaming. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { id?: number; status?: string };
  const id = Number(body.id);
  if (!Number.isFinite(id)) return Response.json({ error: "id required" }, { status: 400 });

  const [camera] = await db
    .update(sentinelCameras)
    .set({ lastSeenAt: new Date(), status: body.status ?? "online" })
    .where(and(eq(sentinelCameras.id, id)))
    .returning();

  return camera
    ? Response.json({ ok: true, camera })
    : Response.json({ error: "Feed not found" }, { status: 404 });
}
