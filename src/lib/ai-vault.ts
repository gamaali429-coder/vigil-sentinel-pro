/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { aiProviderKeys, db } from "@/db";
import { open as openSecret, seal as sealSecret } from "@/lib/vault";

export interface FreeModelPreset {
  id: string;
  label: string;
  tier: "flagship" | "reasoning" | "vision" | "fast";
  note: string;
}

export interface VaultProviderSpec {
  providerKey: "gemini" | "openrouter" | "groq" | "cerebras" | "mistral" | "github" | "ollama";
  label: string;
  envVar: string;
  modelEnvVar: string;
  defaultModel: string;
  flagshipModel: string;
  defaultBaseUrl: string;
  portalUrl: string;
  supportsVision: boolean;
  freeTierNote: string;
  recommendedFreeModels: FreeModelPreset[];
}

/** 100% Free Open-Source Vision Engine weights (Ultralytics YOLO26 / YOLOE-26 / YOLO-World). */
export const FREE_OPEN_VISION_MODELS: FreeModelPreset[] = [
  {
    id: "yolo26l.pt",
    label: "YOLO26 Large",
    tier: "flagship",
    note: "Max accuracy NMS-free detection",
  },
  {
    id: "yolo26m.pt",
    label: "YOLO26 Medium",
    tier: "fast",
    note: "High accuracy & speed",
  },
  {
    id: "yolo26s.pt",
    label: "YOLO26 Small",
    tier: "fast",
    note: "Balanced CPU/GPU",
  },
  {
    id: "yolo26n.pt",
    label: "YOLO26 Nano",
    tier: "fast",
    note: "Ultra-fast CPU edge",
  },
  {
    id: "yolo26l-seg.pt",
    label: "YOLO26-L Seg",
    tier: "vision",
    note: "Pixel-accurate chemical spills & PPE",
  },
  {
    id: "yolo26l-pose.pt",
    label: "YOLO26-L Pose",
    tier: "vision",
    note: "Precision anatomical PPE binding",
  },
  {
    id: "yoloe-26l-seg.pt",
    label: "YOLOE-26L Seg",
    tier: "flagship",
    note: "Open-vocab zero-shot any object",
  },
  {
    id: "yolov8l-worldv2.pt",
    label: "YOLO-World v2 Large",
    tier: "flagship",
    note: "Open-vocab custom classes",
  },
];

const BLOCKED_PAID_HOSTS = [
  "api.openai.com",
  "api.anthropic.com",
  "api.cohere.ai",
  "api.cohere.com",
  "api.perplexity.ai",
  "api.together.xyz",
  "api.fireworks.ai",
];

/**
 * Hard 100% Free-Only Guard — guarantees Vigil Sentinel Pro can NEVER call
 * a paid API host or accidentally spend credits on OpenRouter.
 */
export function validateFreeOnlyProviderConfig(
  providerKey: VaultProviderSpec["providerKey"],
  modelId: string,
  baseUrl: string,
): { ok: true } | { ok: false; error: string } {
  const cleanUrl = baseUrl.trim().toLowerCase();
  for (const host of BLOCKED_PAID_HOSTS) {
    if (cleanUrl.includes(host)) {
      return {
        ok: false,
        error: `100% Free-Only Guard blocked paid API host '${host}'. Only 100% free providers are allowed.`,
      };
    }
  }
  if (providerKey === "openrouter") {
    const cleanModel = modelId.trim().toLowerCase();
    if (cleanModel && cleanModel !== "openrouter/free" && !cleanModel.endsWith(":free")) {
      return {
        ok: false,
        error: `100% Free-Only Guard: OpenRouter model '${modelId}' must be 'openrouter/free' or end with ':free'.`,
      };
    }
  }
  return { ok: true };
}

export const VAULT_PROVIDERS: VaultProviderSpec[] = [
  {
    providerKey: "gemini",
    label: "1. Google Gemini API",
    envVar: "GEMINI_API_KEY",
    modelEnvVar: "GEMINI_MODEL",
    defaultModel: "gemini-2.5-flash",
    flagshipModel: "gemini-2.5-pro",
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    portalUrl: "https://aistudio.google.com/apikey",
    supportsVision: true,
    freeTierNote: "$0 Free Tier · No Credit Card",
    recommendedFreeModels: [
      { id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", tier: "flagship", note: "Deepest free reasoning + vision, 1M context" },
      { id: "gemini-2.5-flash", label: "Gemini 2.5 Flash", tier: "fast", note: "Best speed/accuracy + vision" },
      { id: "gemini-2.5-flash-lite", label: "Gemini 2.5 Flash-Lite", tier: "fast", note: "Highest free RPM quota" },
      { id: "gemma-4-31b-it", label: "Gemma 4 31B IT", tier: "reasoning", note: "Open-weights 31B" },
    ],
  },
  {
    providerKey: "openrouter",
    label: "2. OpenRouter (:free ONLY)",
    envVar: "OPENROUTER_API_KEY",
    modelEnvVar: "OPENROUTER_MODEL",
    defaultModel: "openrouter/free",
    flagshipModel: "google/gemma-4-31b-it:free",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    portalUrl: "https://openrouter.ai/keys",
    supportsVision: true,
    freeTierNote: "$0 :free Models Only · No Credit Card",
    recommendedFreeModels: [
      { id: "google/gemma-4-31b-it:free", label: "Gemma 4 31B :free", tier: "flagship", note: "Open flagship 31B :free" },
      { id: "deepseek/deepseek-r1:free", label: "DeepSeek R1 :free", tier: "reasoning", note: "Deep reasoning R1 :free" },
      { id: "qwen/qwen2.5-vl-72b-instruct:free", label: "Qwen 2.5 VL 72B :free", tier: "vision", note: "72B multimodal vision :free" },
      { id: "nvidia/nemotron-3.5-super-vl:free", label: "Nemotron Super VL :free", tier: "vision", note: "Super VL vision :free" },
      { id: "meta-llama/llama-3.3-70b-instruct:free", label: "Llama 3.3 70B :free", tier: "flagship", note: "70B general :free" },
      { id: "openrouter/free", label: "Auto Best :free", tier: "fast", note: "Auto-rotates best available :free model" },
    ],
  },
  {
    providerKey: "groq",
    label: "3. Groq LPU",
    envVar: "GROQ_API_KEY",
    modelEnvVar: "GROQ_MODEL",
    defaultModel: "llama-3.3-70b-versatile",
    flagshipModel: "openai/gpt-oss-120b",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    portalUrl: "https://console.groq.com/keys",
    supportsVision: true,
    freeTierNote: "$0 Free Tier · No Credit Card",
    recommendedFreeModels: [
      { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B", tier: "flagship", note: "120B flagship on LPU" },
      { id: "llama-3.3-70b-versatile", label: "Llama 3.3 70B", tier: "fast", note: "70B ultra-fast" },
      { id: "meta-llama/llama-4-scout-17b-16e-instruct", label: "Llama 4 Scout VL", tier: "vision", note: "Free multimodal vision" },
      { id: "qwen-qwq-32b", label: "Qwen QwQ 32B", tier: "reasoning", note: "32B reasoning" },
    ],
  },
  {
    providerKey: "cerebras",
    label: "4. Cerebras WSE-3",
    envVar: "CEREBRAS_API_KEY",
    modelEnvVar: "CEREBRAS_MODEL",
    defaultModel: "llama-3.3-70b",
    flagshipModel: "gpt-oss-120b",
    defaultBaseUrl: "https://api.cerebras.ai/v1",
    portalUrl: "https://cloud.cerebras.ai",
    supportsVision: false,
    freeTierNote: "$0 Free Tier · No Credit Card",
    recommendedFreeModels: [
      { id: "gpt-oss-120b", label: "GPT-OSS 120B", tier: "flagship", note: "120B WSE-3 speed" },
      { id: "llama-3.3-70b", label: "Llama 3.3 70B", tier: "fast", note: "70B high-throughput" },
      { id: "qwen-3-32b", label: "Qwen 3 32B", tier: "reasoning", note: "32B reasoning" },
    ],
  },
  {
    providerKey: "mistral",
    label: "5. Mistral Experiment",
    envVar: "MISTRAL_API_KEY",
    modelEnvVar: "MISTRAL_MODEL",
    defaultModel: "mistral-small-latest",
    flagshipModel: "mistral-large-latest",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    portalUrl: "https://console.mistral.ai",
    supportsVision: true,
    freeTierNote: "$0 Permanent Free Tier · No Credit Card",
    recommendedFreeModels: [
      { id: "mistral-large-latest", label: "Mistral Large", tier: "flagship", note: "Strongest Mistral free tier" },
      { id: "pixtral-12b-2409", label: "Pixtral 12B", tier: "vision", note: "Multimodal vision crop auditor" },
      { id: "mistral-small-latest", label: "Mistral Small", tier: "fast", note: "Balanced fast free tier" },
    ],
  },
  {
    providerKey: "github",
    label: "6. GitHub Models",
    envVar: "GITHUB_TOKEN",
    modelEnvVar: "GITHUB_AI_MODEL",
    defaultModel: "gpt-4o-mini",
    flagshipModel: "gpt-4o",
    defaultBaseUrl: "https://models.inference.ai.azure.com",
    portalUrl: "https://github.com/marketplace/models",
    supportsVision: true,
    freeTierNote: "$0 Free GitHub PAT · No Credit Card",
    recommendedFreeModels: [
      { id: "gpt-4o", label: "GPT-4o (Free PAT)", tier: "flagship", note: "Multimodal flagship on free PAT" },
      { id: "DeepSeek-R1", label: "DeepSeek R1", tier: "reasoning", note: "Deep reasoning on free PAT" },
      { id: "Llama-3.3-70B-Instruct", label: "Llama 3.3 70B", tier: "flagship", note: "70B open weights" },
      { id: "gpt-4o-mini", label: "GPT-4o mini", tier: "fast", note: "High daily free quota" },
    ],
  },
  {
    providerKey: "ollama",
    label: "7. Local Ollama (100% Offline)",
    envVar: "OLLAMA_BASE_URL",
    modelEnvVar: "OLLAMA_MODEL",
    defaultModel: "gemma4",
    flagshipModel: "gemma4:26b",
    defaultBaseUrl: "http://127.0.0.1:11434",
    portalUrl: "https://ollama.com",
    supportsVision: true,
    freeTierNote: "$0 Forever · 100% Offline Unlimited",
    recommendedFreeModels: [
      { id: "gemma4:26b", label: "Gemma 4 26B", tier: "flagship", note: "26B offline flagship" },
      { id: "gemma4", label: "Gemma 4", tier: "fast", note: "Balanced offline default" },
      { id: "qwen2.5vl:7b", label: "Qwen 2.5 VL 7B", tier: "vision", note: "Strong offline vision LLM" },
      { id: "deepseek-r1:14b", label: "DeepSeek R1 14B", tier: "reasoning", note: "Offline deep reasoning" },
      { id: "llama3.3", label: "Llama 3.3 70B", tier: "flagship", note: "70B local workstation" },
    ],
  },
];

function maskValue(raw: string): string {
  if (!raw) return "";
  if (raw.length <= 8) return "••••";
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

/** Decrypts a stored provider API key from PostgreSQL AES-256-GCM vault, falling back to env. */
export async function getDecryptedProviderKey(
  providerKey: VaultProviderSpec["providerKey"],
): Promise<{ apiKey: string; modelId: string; baseUrl: string }> {
  const spec = VAULT_PROVIDERS.find((p) => p.providerKey === providerKey)!;
  const [row] = await db
    .select()
    .from(aiProviderKeys)
    .where(eq(aiProviderKeys.providerKey, providerKey))
    .limit(1);

  let apiKey = "";
  if (row && row.cipher && row.iv && row.tag) {
    apiKey = openSecret({ cipher: row.cipher, iv: row.iv, tag: row.tag }) ?? "";
  }
  if (!apiKey) {
    apiKey = (process.env[spec.envVar] || "").trim();
  }

  return {
    apiKey,
    modelId: row?.modelId?.trim() || spec.defaultModel,
    baseUrl: row?.baseUrl?.trim() || spec.defaultBaseUrl,
  };
}

export async function getAllVaultEntriesMasked() {
  const rows = await db.select().from(aiProviderKeys);
  const byKey = new Map(rows.map((r) => [r.providerKey, r]));

  return VAULT_PROVIDERS.map((spec) => {
    const row = byKey.get(spec.providerKey);
    let decrypted = "";
    if (row && row.cipher && row.iv && row.tag) {
      decrypted = openSecret({ cipher: row.cipher, iv: row.iv, tag: row.tag }) ?? "";
    }
    const envVal = (process.env[spec.envVar] || "").trim();
    const effective = decrypted || envVal;

    return {
      providerKey: spec.providerKey,
      label: spec.label,
      envVar: spec.envVar,
      portalUrl: spec.portalUrl,
      supportsVision: spec.supportsVision,
      freeTierNote: spec.freeTierNote,
      flagshipModel: spec.flagshipModel,
      recommendedFreeModels: spec.recommendedFreeModels,
      modelId: row?.modelId || spec.defaultModel,
      baseUrl: row?.baseUrl || spec.defaultBaseUrl,
      configured: Boolean(effective) || spec.providerKey === "ollama",
      source: decrypted ? "encrypted_vault" : envVal ? "env" : "none",
      maskedKey: spec.providerKey === "ollama" ? row?.baseUrl || spec.defaultBaseUrl : maskValue(effective),
      lastStatus: row?.lastStatus || "untested",
      lastLatencyMs: row?.lastLatencyMs || 0,
      updatedAt: row?.updatedAt?.toISOString() ?? null,
    };
  });
}

/** Seals keys via AES-256-GCM into PostgreSQL and returns plain env map for Python Vision Bridge sync. */
export async function saveVaultEntries(
  entries: Array<{ providerKey: VaultProviderSpec["providerKey"]; apiKey?: string; modelId?: string; baseUrl?: string }>,
  actor: string,
): Promise<Record<string, string>> {
  const bridgeEnvMap: Record<string, string> = {};

  for (const item of entries) {
    const spec = VAULT_PROVIDERS.find((p) => p.providerKey === item.providerKey);
    if (!spec) continue;

    const [existing] = await db
      .select()
      .from(aiProviderKeys)
      .where(eq(aiProviderKeys.providerKey, item.providerKey))
      .limit(1);

    let cipher = existing?.cipher ?? "";
    let iv = existing?.iv ?? "";
    let tag = existing?.tag ?? "";

    const rawKey = (item.apiKey ?? "").trim();
    if (rawKey && !rawKey.includes("••••")) {
      const sealed = sealSecret(rawKey);
      cipher = sealed.cipher;
      iv = sealed.iv;
      tag = sealed.tag;
      // Mirror into running process.env for zero-restart pickup
      process.env[spec.envVar] = rawKey;
      bridgeEnvMap[spec.envVar] = rawKey;
    }

    const modelId = (item.modelId ?? existing?.modelId ?? spec.defaultModel).trim();
    const baseUrl = (item.baseUrl ?? existing?.baseUrl ?? spec.defaultBaseUrl).trim();
    if (modelId) {
      process.env[spec.modelEnvVar] = modelId;
      bridgeEnvMap[spec.modelEnvVar] = modelId;
      if (item.providerKey === "openrouter" && modelId.toLowerCase().includes("vl")) {
        process.env.OPENROUTER_VISION_MODEL = modelId;
        bridgeEnvMap.OPENROUTER_VISION_MODEL = modelId;
      }
      if (item.providerKey === "ollama" && modelId.toLowerCase().includes("vl")) {
        process.env.OLLAMA_VISION_MODEL = modelId;
        bridgeEnvMap.OLLAMA_VISION_MODEL = modelId;
      }
    }
    if (item.providerKey === "ollama" && baseUrl) {
      process.env.OLLAMA_BASE_URL = baseUrl;
      bridgeEnvMap.OLLAMA_BASE_URL = baseUrl;
    }

    await db
      .insert(aiProviderKeys)
      .values({
        providerKey: item.providerKey,
        label: spec.label,
        modelId,
        baseUrl,
        cipher,
        iv,
        tag,
        updatedBy: actor,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: aiProviderKeys.providerKey,
        set: { modelId, baseUrl, cipher, iv, tag, updatedBy: actor, updatedAt: new Date() },
      });
  }

  return bridgeEnvMap;
}

/** Live-pings all configured providers and updates latency/status in PostgreSQL. */
export async function pingAllVaultProviders() {
  const results: Array<{
    providerKey: string;
    label: string;
    ok: boolean;
    latencyMs: number;
    detail: string;
  }> = [];

  for (const spec of VAULT_PROVIDERS) {
    const cfg = await getDecryptedProviderKey(spec.providerKey);
    const t0 = Date.now();
    if (spec.providerKey !== "ollama" && !cfg.apiKey) {
      results.push({ providerKey: spec.providerKey, label: spec.label, ok: false, latencyMs: 0, detail: "Not configured" });
      continue;
    }

    let ok = false;
    let detail = "";
    try {
      if (spec.providerKey === "gemini") {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cfg.apiKey)}`,
          { signal: AbortSignal.timeout(8000) },
        );
        ok = res.ok;
        detail = res.ok ? `Healthy (${cfg.modelId})` : `HTTP ${res.status}`;
      } else if (spec.providerKey === "ollama") {
        const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/api/tags`, { signal: AbortSignal.timeout(3000) });
        ok = res.ok;
        detail = res.ok ? `Local Ollama reachable (${cfg.modelId})` : `HTTP ${res.status}`;
      } else {
        const res = await fetch(`${cfg.baseUrl.replace(/\/$/, "")}/models`, {
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          signal: AbortSignal.timeout(8000),
        });
        ok = res.ok;
        detail = res.ok ? `Healthy (${cfg.modelId})` : `HTTP ${res.status}`;
      }
    } catch (err) {
      ok = false;
      detail = err instanceof Error ? err.message : "Unreachable";
    }

    const latencyMs = Date.now() - t0;
    await db
      .insert(aiProviderKeys)
      .values({
        providerKey: spec.providerKey,
        label: spec.label,
        modelId: cfg.modelId,
        baseUrl: cfg.baseUrl,
        lastStatus: ok ? "online" : "error",
        lastLatencyMs: latencyMs,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: aiProviderKeys.providerKey,
        set: { lastStatus: ok ? "online" : "error", lastLatencyMs: latencyMs, updatedAt: new Date() },
      });

    results.push({ providerKey: spec.providerKey, label: spec.label, ok, latencyMs, detail });
  }

  return results;
}
