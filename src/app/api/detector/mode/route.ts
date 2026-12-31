/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, systemSettings } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles, writeAudit } from "@/lib/auth";
import { buildSignedBridgeHeaders } from "@/lib/security-utils";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

function bridgeBaseUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

const postSchema = z.object({
  mode: z.enum(["auto", "manual"]),
  model: z.string().trim().min(2).max(80).default("yolo26l.pt"),
  overlays: z.record(z.string(), z.boolean()).optional(),
});

function parseStoredActiveModel(raw: string | null | undefined): { mode: "auto" | "manual"; model: string } {
  const s = (raw || "").trim();
  if (!s) return { mode: "auto", model: "yolo26l.pt" };
  if (s.toLowerCase().startsWith("auto:")) {
    return { mode: "auto", model: s.slice(5).trim() || "yolo26l.pt" };
  }
  if (s === "auto") return { mode: "auto", model: "yolo26l.pt" };
  if (/^(yolo|ensemble)/i.test(s) && s.length <= 40) {
    return { mode: "manual", model: s };
  }
  return { mode: "auto", model: "yolo26l.pt" };
}

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const [settings] = await db.select().from(systemSettings).limit(1);
    const fallback = parseStoredActiveModel(settings?.activeModel);

    const bridgeRes = await fetch(`${bridgeBaseUrl()}/config/detector-mode`, {
      headers: buildSignedBridgeHeaders("GET", "/config/detector-mode"),
      signal: AbortSignal.timeout(2500),
      cache: "no-store",
    }).catch(() => null);

    if (bridgeRes && bridgeRes.ok) {
      const d = (await bridgeRes.json()) as {
        mode?: "auto" | "manual";
        locked_model?: string;
        resolved_model?: string;
        hardware_profile?: string;
        reason?: string;
        guardrail?: Record<string, unknown>;
      };
      return NextResponse.json({
        ok: true,
        bridgeReachable: true,
        mode: d.mode ?? fallback.mode,
        lockedModel: d.locked_model ?? fallback.model,
        resolvedModel: d.resolved_model ?? fallback.model,
        hardwareProfile: d.hardware_profile ?? "cpu",
        reason: d.reason ?? "",
        guardrail: d.guardrail ?? null,
      });
    }

    return NextResponse.json({
      ok: true,
      bridgeReachable: false,
      mode: fallback.mode,
      lockedModel: fallback.model,
      resolvedModel: fallback.model,
      hardwareProfile: "cpu",
      reason: fallback.mode === "auto" ? "Auto mode persisted (Vision Bridge offline)" : `Locked manually to ${fallback.model}`,
      guardrail: null,
    });
  } catch (err) {
    console.error("GET /api/detector/mode failed:", err);
    return NextResponse.json({ error: "Failed to read detector mode." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin", "organizer"]);
    if ("response" in gate) return gate.response;

    const parsed = postSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid detector mode payload." }, { status: 400 });
    }

    const { mode, model, overlays } = parsed.data;
    const storedValue = mode === "auto" ? `auto:${model}` : model;

    const [existing] = await db.select().from(systemSettings).limit(1);
    if (existing) {
      await db
        .update(systemSettings)
        .set({ activeModel: storedValue, updatedAt: new Date() })
        .where(eq(systemSettings.id, existing.id));
    }

    let bridgeSynced = false;
    let resolvedModel = model === "ensemble" ? "yolo26l.pt" : model;
    let reason = mode === "auto" ? "Auto Smart Detect active" : `Locked manually to ${model}`;
    let warning: string | undefined;

    const bridgeRes = await fetch(`${bridgeBaseUrl()}/config/detector-mode`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...buildSignedBridgeHeaders("POST", "/config/detector-mode"),
      },
      body: JSON.stringify({ mode, model, overlays }),
      signal: AbortSignal.timeout(4500),
    }).catch(() => null);

    if (bridgeRes && bridgeRes.ok) {
      const d = (await bridgeRes.json()) as { resolved_model?: string; reason?: string };
      bridgeSynced = true;
      if (d.resolved_model) resolvedModel = d.resolved_model;
      if (d.reason) reason = d.reason;
    } else {
      warning = "Saved in database, but Vision Bridge on port 8001 is unreachable.";
    }

    await writeAudit(
      gate.user.name,
      "detector.mode.update",
      mode === "auto" ? "AUTO" : model,
      reason,
      "info",
    );

    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: `Detector Mode: ${mode.toUpperCase()}`,
      message: `${mode === "auto" ? `Auto · ${resolvedModel}` : `Manual · ${model}`}`,
      payload: { kind: "detector_mode_changed", mode, model, resolvedModel, reason },
    });

    return NextResponse.json({
      ok: true,
      mode,
      lockedModel: model,
      resolvedModel,
      reason,
      bridgeSynced,
      ...(warning ? { warning } : {}),
    });
  } catch (err) {
    console.error("POST /api/detector/mode failed:", err);
    return NextResponse.json({ error: "Failed to update detector mode." }, { status: 500 });
  }
}
