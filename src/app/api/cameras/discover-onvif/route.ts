/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";

export const dynamic = "force-dynamic";

const PRIVATE_CIDR_RE = /^(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\/(?:2[4-9]|30)$/;

const discoverSchema = z.object({
  cidr: z.string().trim().max(32).optional().default(""),
  multicast: z.boolean().optional().default(true),
  timeoutSec: z.number().min(0.5).max(3.5).optional().default(1.6),
  includeAdb: z.boolean().optional().default(true),
});

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = discoverSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid discovery payload." }, { status: 400 });
    }

    const cidr = parsed.data.cidr.trim();
    if (cidr && !PRIVATE_CIDR_RE.test(cidr)) {
      return NextResponse.json(
        { error: "CIDR scan is restricted to private RFC-1918 /24-/30 LAN subnets (e.g. 192.168.1.0/24)." },
        { status: 400 },
      );
    }

    const base = (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
    const res = await fetch(`${base}/cameras/discover-onvif`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...buildSignedBridgeHeaders("POST", "/cameras/discover-onvif") },
      body: JSON.stringify({
        cidr,
        multicast: parsed.data.multicast,
        timeout_sec: parsed.data.timeoutSec,
        include_adb: parsed.data.includeAdb,
      }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);

    if (!res || !res.ok) {
      return NextResponse.json({ error: "Python Vision Bridge offline for ONVIF discovery." }, { status: 502 });
    }
    const data = await res.json();
    return NextResponse.json(data);
  } catch (err) {
    console.error("POST /api/cameras/discover-onvif failed:", err);
    return NextResponse.json({ error: "ONVIF discovery failed." }, { status: 500 });
  }
}
