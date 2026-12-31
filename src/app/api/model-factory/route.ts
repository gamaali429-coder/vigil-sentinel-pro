/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { customModels, datasetUploadQueue, db, knowledgeChunks, trainingJobs } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { appendTamperProofAudit, inspectIncomingRequest } from "@/lib/cyber-shield";

export const dynamic = "force-dynamic";

const TrainRequestSchema = z.object({
  modelKind: z.enum(["vision_yolo26", "llm_ollama_gguf", "sound_classifier"]),
  modelKey: z.string().min(3).max(48).regex(/^[a-zA-Z0-9._-]+$/),
  baseModel: z.string().min(2).max(80),
  epochs: z.number().int().min(5).max(150).default(35),
  useUnslothQlora: z.boolean().default(false),
  systemPersona: z.string().max(800).optional(),
});

function visionUrl(): string {
  return (process.env.VISION_SERVICE_URL || process.env.YOLO_WORLD_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
}

function visionSecret(): string {
  return (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
}

export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const [models, jobs] = await Promise.all([
      db.select().from(customModels).orderBy(desc(customModels.id)).limit(30),
      db.select().from(trainingJobs).orderBy(desc(trainingJobs.id)).limit(30),
    ]);
    return NextResponse.json({ models, jobs });
  } catch (err) {
    console.error("GET /api/model-factory failed:", err);
    return NextResponse.json({ error: "Failed to load Model Factory state." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const raw = await req.text();
    const guard = await inspectIncomingRequest(req, { rawBody: raw, role: auth.user.role });
    if (!guard.allowed) return NextResponse.json({ error: guard.reason }, { status: guard.status });

    let jsonBody: unknown = {};
    try {
      jsonBody = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: "Malformed JSON body." }, { status: 400 });
    }

    const parsed = TrainRequestSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid request." }, { status: 400 });
    }

    const jobId = `job_${Date.now()}`;
    const d = parsed.data;

    const [approvedQueue, kbRows] = await Promise.all([
      db
        .select()
        .from(datasetUploadQueue)
        .where(eq(datasetUploadQueue.status, "approved"))
        .orderBy(desc(datasetUploadQueue.id))
        .limit(500),
      db.select().from(knowledgeChunks).orderBy(desc(knowledgeChunks.id)).limit(250),
    ]);

    const samples = approvedQueue
      .filter((q) => q.fileCategory === "photo" && q.fileName)
      .map((q) => ({ label: q.label, imageFile: q.fileName }));

    const payload =
      d.modelKind === "vision_yolo26"
        ? {
            jobId,
            modelKind: d.modelKind,
            modelKey: d.modelKey,
            baseModel: d.baseModel,
            epochs: d.epochs,
            samples,
          }
        : {
            jobId,
            modelKind: d.modelKind,
            modelKey: d.modelKey,
            baseModel: d.baseModel,
            useUnslothQlora: d.useUnslothQlora,
            systemPersona:
              d.systemPersona ||
              "You are Vigil Sentinel Pro Own AI — an expert industrial safety, traffic, chemical, attendance, acoustic & cyber security analyst.",
            knowledgeChunks: kbRows.map((k) => ({ title: k.title, content: k.content })),
          };

    await db.insert(trainingJobs).values({
      jobId,
      modelKey: d.modelKey,
      modelKind: d.modelKind,
      status: "QUEUED",
      progressPct: 0,
      epochs: d.epochs,
      datasetSamples: d.modelKind === "vision_yolo26" ? samples.length : kbRows.length,
      logTail: "Dispatching training job to Python Custom AI Factory...",
      startedBy: auth.user.name,
    });

    await appendTamperProofAudit("MODEL_TRAIN_STARTED", auth.user.name, {
      jobId,
      modelKey: d.modelKey,
      modelKind: d.modelKind,
    });

    try {
      const secret = visionSecret();
      const res = await fetch(`${visionUrl()}/train-model`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(secret ? { "X-Service-Secret": secret } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const errTxt = await res.text();
        await db
          .update(trainingJobs)
          .set({ status: "FAILED", logTail: `Bridge HTTP ${res.status}: ${errTxt.slice(0, 200)}`, finishedAt: new Date() })
          .where(eq(trainingJobs.jobId, jobId));
        return NextResponse.json({ error: `Python Factory returned ${res.status}: ${errTxt}` }, { status: 502 });
      }
      return NextResponse.json({ ok: true, jobId }, { status: 201 });
    } catch {
      await db
        .update(trainingJobs)
        .set({
          status: "FAILED",
          logTail: "Python Vision Bridge offline — run vision_service/vision_bridge_server.py to train models.",
          finishedAt: new Date(),
        })
        .where(eq(trainingJobs.jobId, jobId));
      return NextResponse.json(
        { error: "Python Vision Bridge offline — start vision_service/vision_bridge_server.py to train models." },
        { status: 503 },
      );
    }
  } catch (err) {
    console.error("POST /api/model-factory failed:", err);
    return NextResponse.json({ error: "Failed to launch model training." }, { status: 500 });
  }
}

/** PATCH — Activate or Rollback a self-trained model as Priority #0 across live cameras or AI Chat. */
export async function PATCH(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const body = (await req.json().catch(() => ({}))) as { modelKey?: string; modelKind?: string; action?: "activate" | "rollback" };
    if (!body.modelKey || !body.modelKind) {
      return NextResponse.json({ error: "modelKey and modelKind required." }, { status: 400 });
    }

    const kind = body.modelKind as "vision_yolo26" | "llm_ollama_gguf" | "risk_ml" | "sound_classifier";
    const isRollback = body.action === "rollback";
    await db.update(customModels).set({ isActive: false }).where(eq(customModels.modelKind, kind));
    const [activated] = await db
      .update(customModels)
      .set({ isActive: true, shadowStatus: isRollback ? "ROLLED_BACK" : "PROMOTED" })
      .where(eq(customModels.modelKey, body.modelKey))
      .returning();

    if (!activated) return NextResponse.json({ error: "Model not found." }, { status: 404 });

    if (kind === "llm_ollama_gguf") {
      process.env.OLLAMA_MODEL = body.modelKey;
    }

    await appendTamperProofAudit(isRollback ? "MODEL_ROLLED_BACK" : "MODEL_ACTIVATED", auth.user.name, {
      modelKey: body.modelKey,
      modelKind: kind,
    });
    return NextResponse.json({ ok: true, activeModel: body.modelKey, action: isRollback ? "rollback" : "activate" });
  } catch (err) {
    console.error("PATCH /api/model-factory failed:", err);
    return NextResponse.json({ error: "Failed to activate model." }, { status: 500 });
  }
}
