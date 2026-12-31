/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { createHash, randomBytes } from "node:crypto";
import os from "node:os";
import { and, desc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { cameraSources, db, phoneJoinRooms } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

function hashPin(roomCode: string, pin: string): string {
  return createHash("sha256").update(`${roomCode}:${pin.trim()}`, "utf8").digest("hex");
}

function detectLanIpv4(): string {
  const nets = os.networkInterfaces();
  const candidates: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] ?? []) {
      if (net.family === "IPv4" && !net.internal && net.address) {
        candidates.push(net.address);
      }
    }
  }
  const preferred =
    candidates.find((ip) => ip.startsWith("192.168.")) ||
    candidates.find((ip) => ip.startsWith("10.")) ||
    candidates.find((ip) => /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) ||
    candidates[0];
  return preferred || "127.0.0.1";
}

function buildNetworkInfo(portRaw?: string) {
  const lanIp = detectLanIpv4();
  const port = portRaw || process.env.PORT || "3000";
  return {
    lanIp,
    port,
    lanHttpOrigin: `http://${lanIp}:${port}`,
    lanHttpsOrigin: `https://${lanIp}:${port}`,
  };
}

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_or_rotate"),
    rotate: z.boolean().optional().default(true),
    pin: z.string().trim().max(16).optional().default(""),
    labelPrefix: z.string().trim().min(1).max(32).optional().default("Phone"),
    defaultZone: z.string().trim().min(1).max(100).optional().default("Mobile Patrol"),
    maxPhones: z.number().int().min(1).max(200).optional().default(100),
    expiresHours: z.number().int().min(1).max(720).optional().default(72),
    whipBaseUrl: z.string().trim().max(300).optional().default(""),
  }),
  z.object({
    action: z.literal("update_whip"),
    roomId: z.number().int().positive(),
    whipBaseUrl: z.string().trim().max(300),
  }),
  z.object({
    action: z.literal("disconnect_offline"),
  }),
]);

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const url = new URL(request.url);
    const validate = url.searchParams.get("validate") === "1";

    // Public lightweight token check used by /cam-join zero-app mobile phones
    if (validate) {
      const roomCode = (url.searchParams.get("room") ?? "").trim().toUpperCase();
      const token = (url.searchParams.get("token") ?? "").trim();
      if (!roomCode || !token) {
        return NextResponse.json({ ok: true, valid: false, reason: "Missing room code or token." });
      }
      const [room] = await db
        .select()
        .from(phoneJoinRooms)
        .where(and(eq(phoneJoinRooms.roomCode, roomCode), eq(phoneJoinRooms.active, true)))
        .limit(1);

      if (!room || room.joinToken !== token) {
        return NextResponse.json({ ok: true, valid: false, reason: "Invalid or rotated join link." });
      }
      if (room.expiresAt.getTime() < Date.now()) {
        return NextResponse.json({ ok: true, valid: false, reason: "Join link expired." });
      }

      const phones = await db
        .select({ id: cameraSources.id, status: cameraSources.status })
        .from(cameraSources)
        .where(eq(cameraSources.sourceKind, "phone_web"));

      return NextResponse.json({
        ok: true,
        valid: true,
        roomCode: room.roomCode,
        labelPrefix: room.labelPrefix,
        defaultZone: room.defaultZone,
        maxPhones: room.maxPhones,
        pinRequired: Boolean(room.pinHash),
        whipBaseUrl: room.whipBaseUrl,
        activePhones: phones.filter((p) => p.status === "online").length,
      });
    }

    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    let [activeRoom] = await db
      .select()
      .from(phoneJoinRooms)
      .where(eq(phoneJoinRooms.active, true))
      .orderBy(desc(phoneJoinRooms.id))
      .limit(1);

    // Auto-create one default room so Admin/Organizer immediately sees a working QR code
    if (!activeRoom && (auth.user.role === "admin" || auth.user.role === "organizer")) {
      const code = randomBytes(4).toString("hex").toUpperCase();
      const token = randomBytes(16).toString("hex");
      const expiresAt = new Date(Date.now() + 72 * 3_600_000);
      [activeRoom] = await db
        .insert(phoneJoinRooms)
        .values({
          roomCode: code,
          joinToken: token,
          pinHash: "",
          labelPrefix: "Phone",
          defaultZone: "Mobile Patrol",
          maxPhones: 100,
          whipBaseUrl: process.env.MEDIAMTX_PUBLIC_WEBRTC_URL || "",
          active: true,
          expiresAt,
          createdBy: auth.user.email,
        })
        .returning();
    }

    const phones = await db
      .select({
        id: cameraSources.id,
        name: cameraSources.name,
        endpointUrl: cameraSources.endpointUrl,
        location: cameraSources.location,
        status: cameraSources.status,
        lastTestedAt: cameraSources.lastTestedAt,
      })
      .from(cameraSources)
      .where(eq(cameraSources.sourceKind, "phone_web"))
      .orderBy(desc(cameraSources.id))
      .limit(150);

    const reqPort = url.port || undefined;
    return NextResponse.json({
      ok: true,
      network: buildNetworkInfo(reqPort),
      room: activeRoom
        ? {
            id: activeRoom.id,
            roomCode: activeRoom.roomCode,
            joinToken: activeRoom.joinToken,
            pinRequired: Boolean(activeRoom.pinHash),
            labelPrefix: activeRoom.labelPrefix,
            defaultZone: activeRoom.defaultZone,
            maxPhones: activeRoom.maxPhones,
            whipBaseUrl: activeRoom.whipBaseUrl,
            expiresAt: activeRoom.expiresAt.toISOString(),
            joinPath: `/cam-join?room=${encodeURIComponent(activeRoom.roomCode)}&token=${encodeURIComponent(activeRoom.joinToken)}`,
          }
        : null,
      connectedPhones: phones.map((p) => ({
        ...p,
        lastTestedAt: p.lastTestedAt ? p.lastTestedAt.toISOString() : null,
      })),
    });
  } catch (err) {
    console.error("GET /api/cameras/phone-room failed:", err);
    return NextResponse.json({ error: "Failed to load phone join room." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = postSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid payload." }, { status: 400 });
    }

    const body = parsed.data;
    if (body.action === "create_or_rotate") {
      if (body.rotate) {
        await db.update(phoneJoinRooms).set({ active: false }).where(eq(phoneJoinRooms.active, true));
      }
      const code = randomBytes(4).toString("hex").toUpperCase();
      const token = randomBytes(16).toString("hex");
      const expiresAt = new Date(Date.now() + body.expiresHours * 3_600_000);
      const pinHash = body.pin.trim() ? hashPin(code, body.pin.trim()) : "";

      const [room] = await db
        .insert(phoneJoinRooms)
        .values({
          roomCode: code,
          joinToken: token,
          pinHash,
          labelPrefix: body.labelPrefix,
          defaultZone: body.defaultZone,
          maxPhones: body.maxPhones,
          whipBaseUrl: body.whipBaseUrl || process.env.MEDIAMTX_PUBLIC_WEBRTC_URL || "",
          active: true,
          expiresAt,
          createdBy: gate.user.email,
        })
        .returning();

      await writeAudit(gate.user.name, "camera.phone_room.rotate", code, `Created zero-app join room (max ${body.maxPhones} phones)`, "info");

      const reqPort = new URL(request.url).port || undefined;
      return NextResponse.json({
        ok: true,
        network: buildNetworkInfo(reqPort),
        room: {
          id: room.id,
          roomCode: room.roomCode,
          joinToken: room.joinToken,
          pinRequired: Boolean(room.pinHash),
          labelPrefix: room.labelPrefix,
          defaultZone: room.defaultZone,
          maxPhones: room.maxPhones,
          whipBaseUrl: room.whipBaseUrl,
          expiresAt: room.expiresAt.toISOString(),
          joinPath: `/cam-join?room=${encodeURIComponent(room.roomCode)}&token=${encodeURIComponent(room.joinToken)}`,
        },
      });
    }

    if (body.action === "update_whip") {
      const [room] = await db
        .update(phoneJoinRooms)
        .set({ whipBaseUrl: body.whipBaseUrl })
        .where(eq(phoneJoinRooms.id, body.roomId))
        .returning();
      if (!room) return NextResponse.json({ error: "Room not found." }, { status: 404 });
      return NextResponse.json({ ok: true, whipBaseUrl: room.whipBaseUrl });
    }

    // disconnect_offline
    await db
      .update(cameraSources)
      .set({ status: "standby", isActive: false })
      .where(and(eq(cameraSources.sourceKind, "phone_web"), eq(cameraSources.status, "error")));

    await fetch(`${bridgeBaseUrl()}/cameras/wall-action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/wall-action") },
      body: JSON.stringify({ action: "stop_offline" }),
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);

    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: "Offline Phones Cleared",
      message: "Disconnected offline zero-app phone streams.",
      payload: { kind: "camera_fleet_update" },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("POST /api/cameras/phone-room failed:", err);
    return NextResponse.json({ error: "Phone join room action failed." }, { status: 500 });
  }
}
