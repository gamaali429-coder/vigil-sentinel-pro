/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cameraSources, db, phoneJoinRooms } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

const g = globalThis as typeof globalThis & { __vigilRegisteredPhones?: Set<string> };
const registeredPhones = (g.__vigilRegisteredPhones ??= new Set<string>());

const pushSchema = z.object({
  cameraId: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  name: z.string().trim().min(1).max(100).default("Mobile Phone Cam"),
  zone: z.string().trim().max(120).optional().default("Mobile Patrol"),
  imageBase64: z.string().min(64).max(8_000_000),
  roomCode: z.string().trim().max(24).optional(),
  joinToken: z.string().trim().max(96).optional(),
  pin: z.string().trim().max(16).optional(),
  sourceKind: z.enum(["phone_web", "screen"]).optional().default("phone_web"),
});

function verifyPinHash(roomCode: string, pin: string, expectedHash: string): boolean {
  if (!expectedHash) return true;
  if (!pin.trim()) return false;
  const computed = createHash("sha256").update(`${roomCode}:${pin.trim()}`, "utf8").digest("hex");
  if (computed.length !== expectedHash.length) return false;
  return timingSafeEqual(Buffer.from(computed), Buffer.from(expectedHash));
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/**
 * POST — Receives live browser frames from zero-app /cam-join or /stream/mobile phones
 * (and multi-screen captures), authenticating either via Admin/Organizer session OR a
 * valid Zero-App Phone Join Room token (+ optional PIN). Auto-registers phones into PostgreSQL.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const parsed = pushSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid mobile frame payload." }, { status: 400 });
    }

    const d = parsed.data;
    let authorized = false;

    if (d.roomCode && d.joinToken) {
      const codeUpper = d.roomCode.toUpperCase();
      const [room] = await db
        .select()
        .from(phoneJoinRooms)
        .where(and(eq(phoneJoinRooms.roomCode, codeUpper), eq(phoneJoinRooms.active, true)))
        .limit(1);

      if (
        room &&
        room.expiresAt.getTime() > Date.now() &&
        safeEqual(d.joinToken, room.joinToken) &&
        verifyPinHash(codeUpper, d.pin ?? "", room.pinHash)
      ) {
        authorized = true;
      } else {
        return NextResponse.json({ error: "Invalid or expired phone join room token / PIN." }, { status: 401 });
      }
    } else {
      const gate = await requireRoles(["admin", "organizer"]);
      if ("response" in gate) return gate.response;
      authorized = true;
    }

    if (!authorized) {
      return NextResponse.json({ error: "Unauthorized phone push." }, { status: 401 });
    }

    // Auto-register phone into PostgreSQL camera_sources once per cameraId
    const endpoint = `${d.sourceKind === "screen" ? "screen" : "mobile-web"}://${d.cameraId}`;
    if (!registeredPhones.has(d.cameraId)) {
      registeredPhones.add(d.cameraId);
      const [existing] = await db
        .select({ id: cameraSources.id })
        .from(cameraSources)
        .where(eq(cameraSources.endpointUrl, endpoint))
        .limit(1);

      if (existing) {
        await db
          .update(cameraSources)
          .set({
            name: d.name,
            location: d.zone || "Mobile Patrol",
            status: "online",
            isActive: true,
            lastTestedAt: new Date(),
          })
          .where(eq(cameraSources.id, existing.id));
      } else {
        await db.insert(cameraSources).values({
          name: d.name,
          type: d.sourceKind === "screen" ? "screen" : "mobile",
          sourceKind: d.sourceKind,
          endpointUrl: endpoint,
          location: d.zone || "Mobile Patrol",
          status: "online",
          isActive: true,
          lastTestedAt: new Date(),
        });
      }

      publishRealtimeEvent({
        type: "system",
        severity: "INFO",
        title: d.sourceKind === "screen" ? "Screen Feed Connected" : "Zero-App Phone Joined",
        message: `"${d.name}" (${d.cameraId}) is streaming live to Multi-Cam Wall.`,
        payload: { kind: "camera_fleet_update", cameraId: d.cameraId, sourceKind: d.sourceKind },
      });
    }

    const base = (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
    const targetPath = `/cameras/push-frame/${encodeURIComponent(d.cameraId)}`;
    const upstream = await fetch(`${base}${targetPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildSignedBridgeHeaders("POST", targetPath),
      },
      body: JSON.stringify({
        image_base64: d.imageBase64,
        name: d.name,
      }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);

    if (!upstream || !upstream.ok) {
      return NextResponse.json({ error: "Vision Bridge offline or rejected frame." }, { status: 502 });
    }
    const data = await upstream.json();
    return NextResponse.json({ ...data, cameraId: d.cameraId, registered: true });
  } catch (err) {
    console.error("POST /api/cameras/mobile-push failed:", err);
    return NextResponse.json({ error: "Mobile push failed." }, { status: 500 });
  }
}
