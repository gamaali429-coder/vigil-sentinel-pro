/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { complianceEvents, cyberEvents, db, soundEvents } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";
import { publishRealtimeEvent } from "@/lib/realtime-bus";

export const dynamic = "force-dynamic";

function bridgeUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function bridgeSecret(): string {
  return (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
}

export async function GET(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const limit = Math.min(200, Math.max(10, Number(req.nextUrl.searchParams.get("limit") ?? 80)));
    const rows = await db.select().from(soundEvents).orderBy(desc(soundEvents.id)).limit(limit);
    const byDomain: Record<string, number> = {};
    let fusionConfirmed = 0;
    let criticalCount = 0;
    for (const r of rows) {
      byDomain[r.domain] = (byDomain[r.domain] ?? 0) + 1;
      if (r.visualFusionConfirmed) fusionConfirmed += 1;
      if (r.severity === "CRITICAL" || r.severity === "HIGH") criticalCount += 1;
    }
    const soundSafePct = rows.length === 0 ? 100 : Number((((rows.length - criticalCount) / rows.length) * 100).toFixed(1));
    return NextResponse.json({
      events: rows,
      summary: { total: rows.length, fusionConfirmed, criticalCount, soundSafePct, byDomain },
    });
  } catch (err) {
    console.error("GET /api/sound-events failed:", err);
    return NextResponse.json({ error: "Failed to load sound events." }, { status: 500 });
  }
}

/** POST — Analyze uploaded/live WAV audio via Python Dual-Branch OmniSoundEngine & persist events. */
export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer", "viewer"]);
    if ("response" in auth) return auth.response;

    const body = (await req.json().catch(() => ({}))) as {
      audioBase64?: string;
      sourceId?: string;
      cameraId?: string;
      zoneName?: string;
      gainDb?: number;
    };
    if (!body.audioBase64) {
      return NextResponse.json({ error: "audioBase64 is required." }, { status: 400 });
    }

    const secret = bridgeSecret();
    const upstream = await fetch(`${bridgeUrl()}/detect-audio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(secret ? { "X-Service-Secret": secret } : {}),
      },
      body: JSON.stringify({
        audio_base64: body.audioBase64,
        source_id: body.sourceId || "web_mic",
        camera_id: body.cameraId || "",
        zone_name: body.zoneName || "General",
        gain_db: Number(body.gainDb ?? 0),
        save_evidence: true,
      }),
      signal: AbortSignal.timeout(30_000),
    });

    if (!upstream.ok) {
      return NextResponse.json({ error: `Python audio engine returned HTTP ${upstream.status}` }, { status: 502 });
    }

    const result = (await upstream.json()) as {
      ok: boolean;
      events: Array<{ domain: string; label: string; severity: string; confidence: number }>;
      metrics: { peak_db: number; rms_db: number };
      tamper: { tampered: boolean; spoof_suspected: boolean; reason: string; severity: string };
      speech: { transcript: string };
      speaker: { member_code: string; full_name: string };
      fusions: Array<{ verdict: string; severity: string; detail: string }>;
      evidence_audio_file: string;
      evidence_sha256: string;
    };

    const inserted: unknown[] = [];
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hourKey = `${dateKey}T${String(now.getHours()).padStart(2, "0")}`;
    const fusionVerdict = result.fusions?.[0];

    for (const ev of (result.events || []).slice(0, 8)) {
      const sev = (["INFO", "WARNING", "HIGH", "CRITICAL"].includes(ev.severity) ? ev.severity : "INFO") as
        | "INFO"
        | "WARNING"
        | "HIGH"
        | "CRITICAL";
      const [row] = await db
        .insert(soundEvents)
        .values({
          sourceId: body.sourceId || "web_mic",
          linkedCameraId: body.cameraId || "",
          domain: ev.domain,
          soundLabel: ev.label,
          severity: sev,
          confidence: Number(ev.confidence ?? 0.8),
          decibelPeak: Number(result.metrics?.peak_db ?? -30),
          transcriptSnippet: String(result.speech?.transcript || "").slice(0, 400),
          speakerCode: String(result.speaker?.member_code || ""),
          visualFusionConfirmed: Boolean(fusionVerdict),
          fusionDetail: fusionVerdict ? `${fusionVerdict.verdict}: ${fusionVerdict.detail}` : "",
          evidenceAudioFile: result.evidence_audio_file || "",
          evidenceSha256: result.evidence_sha256 || "",
        })
        .returning();
      inserted.push(row);

      if (ev.domain === "audio_cyber_tamper") {
        await db.insert(cyberEvents).values({
          severity: sev === "CRITICAL" ? "CRITICAL" : "HIGH",
          attackType: `audio_${ev.label}`,
          sourceIp: body.sourceId || "mic",
          endpoint: "/api/sound-events",
          actionTaken: "ALERTED",
          payloadSample: result.tamper?.reason || ev.label,
        });
      }
      if (sev === "HIGH" || sev === "CRITICAL") {
        await db.insert(complianceEvents).values({
          domain: "hazard",
          ruleCode: `sound_${ev.label}`.slice(0, 80),
          cameraName: body.zoneName || body.sourceId || "Acoustic Sensor",
          trackId: `SND-${row!.id}`,
          isCompliant: false,
          missingItemsJson: [],
          hazardType: ev.label.slice(0, 64),
          severity: sev,
          confidence: Number(ev.confidence ?? 0.85),
          vlmSummary: fusionVerdict ? fusionVerdict.verdict : `${ev.label} (${result.metrics?.peak_db ?? -30} dB)`,
          dateKey,
          hourKey,
        });
      }
    }

    if (result.evidence_sha256) {
      await appendTamperProofAudit("ACOUSTIC_EVIDENCE_SEALED", auth.user.name, {
        file: result.evidence_audio_file,
        sha256: result.evidence_sha256,
        eventsCount: inserted.length,
        fusion: fusionVerdict?.verdict || null,
      });
    }
    if (result.events?.length) {
      publishRealtimeEvent({
        type: "sound_event",
        severity: fusionVerdict ? "CRITICAL" : result.events[0]!.severity === "CRITICAL" ? "CRITICAL" : "HIGH",
        title: fusionVerdict ? fusionVerdict.verdict : `Sound: ${result.events[0]!.label}`,
        message: `${result.events.length} event(s) on ${body.zoneName || body.sourceId || "Mic"} (${result.metrics?.peak_db ?? -30} dB)`,
      });
    }

    return NextResponse.json({ ok: true, analysis: result, saved: inserted }, { status: 201 });
  } catch (err) {
    console.error("POST /api/sound-events failed:", err);
    return NextResponse.json({ error: "Failed to analyze audio event." }, { status: 500 });
  }
}
