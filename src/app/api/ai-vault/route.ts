/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { ensureSeeded } from "@/db/seed";
import {
  FREE_OPEN_VISION_MODELS,
  getAllVaultEntriesMasked,
  pingAllVaultProviders,
  saveVaultEntries,
  validateFreeOnlyProviderConfig,
} from "@/lib/ai-vault";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";

export const dynamic = "force-dynamic";

const saveSchema = z.object({
  entries: z
    .array(
      z.object({
        providerKey: z.enum(["gemini", "openrouter", "groq", "cerebras", "mistral", "github", "ollama"]),
        apiKey: z.string().max(400).optional(),
        modelId: z.string().max(120).optional(),
        baseUrl: z.string().max(240).optional(),
      }),
    )
    .max(10)
    .optional()
    .default([]),
  activeVisionModel: z.string().trim().max(80).optional(),
});

function isSafeVisionModelName(modelName: string): boolean {
  if (FREE_OPEN_VISION_MODELS.some((m) => m.id === modelName)) return true;
  if (modelName.includes("/") || modelName.includes("\\") || modelName.includes("..")) return false;
  return /^[a-zA-Z0-9._-]+\.(pt|onnx)$/.test(modelName);
}

/** GET — Admin only: returns masked status of all 7 encrypted Free AI providers + free vision models. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const providers = await getAllVaultEntriesMasked();
    return NextResponse.json({
      providers,
      freeVisionModels: FREE_OPEN_VISION_MODELS,
      activeVisionModel: process.env.YOLO_WORLD_MODEL || "yolo26n.pt",
    });
  } catch (err) {
    console.error("GET /api/ai-vault failed:", err);
    return NextResponse.json({ error: "Failed to load AI API Vault." }, { status: 500 });
  }
}

/** POST — Admin only: AES-256-GCM encrypts & saves API keys and auto-syncs Python Vision Bridge. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const parsed = saveSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid API vault payload." }, { status: 400 });
    }

    const activeVisionModel = parsed.data.activeVisionModel?.trim() || "";
    if (parsed.data.entries.length === 0 && !activeVisionModel) {
      return NextResponse.json({ error: "Provide at least one provider entry or activeVisionModel." }, { status: 400 });
    }

    if (activeVisionModel && !isSafeVisionModelName(activeVisionModel)) {
      return NextResponse.json(
        { error: `Invalid or unsafe vision model name '${activeVisionModel}'. Choose a free .pt/.onnx model preset.` },
        { status: 400 },
      );
    }

    // Enforce 100% Free-Only Guard on every provider before saving
    for (const item of parsed.data.entries) {
      const check = validateFreeOnlyProviderConfig(item.providerKey, item.modelId ?? "", item.baseUrl ?? "");
      if (!check.ok) {
        return NextResponse.json({ error: check.error }, { status: 400 });
      }
    }

    const bridgeEnvMap =
      parsed.data.entries.length > 0 ? await saveVaultEntries(parsed.data.entries, auth.user.name) : {};

    if (activeVisionModel) {
      process.env.YOLO_WORLD_MODEL = activeVisionModel;
      bridgeEnvMap.YOLO_WORLD_MODEL = activeVisionModel;
    }

    await appendTamperProofAudit("AI_VAULT_UPDATED", auth.user.name, {
      providers: parsed.data.entries.map((e) => e.providerKey),
      ...(activeVisionModel ? { activeVisionModel } : {}),
    });

    // Push updated keys/models to Python Vision Bridge non-blockingly for Layer-6 Vision LLM auditing & live model swap
    if (Object.keys(bridgeEnvMap).length > 0 || activeVisionModel) {
      asyncVisionQueue.enqueue("yolo_sync", async () => {
        const base = (process.env.VISION_SERVICE_URL || "http://127.0.0.1:8001").replace(/\/$/, "");
        const secret = (process.env.VISION_SERVICE_SECRET || process.env.BRIDGE_KEY || "").trim();
        await fetch(`${base}/sync-config`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secret ? { "X-Service-Secret": secret } : {}),
          },
          body: JSON.stringify({
            aiKeys: bridgeEnvMap,
            ...(activeVisionModel ? { active_model: activeVisionModel } : {}),
          }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => undefined);
      });
    }

    const providers = await getAllVaultEntriesMasked();
    return NextResponse.json({
      ok: true,
      providers,
      freeVisionModels: FREE_OPEN_VISION_MODELS,
      activeVisionModel: process.env.YOLO_WORLD_MODEL || "yolo26n.pt",
      syncedToBridge: Object.keys(bridgeEnvMap).length,
    });
  } catch (err) {
    console.error("POST /api/ai-vault failed:", err);
    return NextResponse.json({ error: "Failed to save encrypted AI keys." }, { status: 500 });
  }
}

/** PUT — Admin only: live-pings all 7 Free AI providers and returns latency telemetry. */
export async function PUT() {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const results = await pingAllVaultProviders();
    const providers = await getAllVaultEntriesMasked();
    return NextResponse.json({
      ok: true,
      results,
      providers,
      freeVisionModels: FREE_OPEN_VISION_MODELS,
      activeVisionModel: process.env.YOLO_WORLD_MODEL || "yolo26n.pt",
    });
  } catch (err) {
    console.error("PUT /api/ai-vault failed:", err);
    return NextResponse.json({ error: "Live provider test failed." }, { status: 500 });
  }
}
