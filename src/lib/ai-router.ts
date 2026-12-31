/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { GoogleGenAI } from "@google/genai";
import { and, eq } from "drizzle-orm";
import { customModels, db } from "@/db";
import { getDecryptedProviderKey, VAULT_PROVIDERS } from "@/lib/ai-vault";
import { getFlagMap } from "@/lib/feature-flags";

/**
 * 7-Provider 100% Free AI Auto-Failover Router.
 *
 * Cascade order:
 *   1. Google Gemini API (aistudio.google.com)       — Text + Vision
 *   2. OpenRouter (:free) (openrouter.ai)            — Text + Vision
 *   3. Groq LPU (console.groq.com)                   — Ultra-fast Text + Llama 4 Scout Vision
 *   4. Cerebras WSE-3 (cloud.cerebras.ai)            — High-throughput Text
 *   5. Mistral Experiment (console.mistral.ai)       — Text + Pixtral Vision
 *   6. GitHub Models (github.com/marketplace/models) — Text + Vision
 *   7. Local Ollama (ollama.com)                     — 100% Offline Text + Vision
 *
 * Features:
 *   - Per-provider multi-model powerful free fallback chains (flagship vs balanced mode)
 *   - 60-second circuit-breaker cooldown on HTTP 429 rate limits
 *   - Live per-provider Admin ON/OFF flags (`ai_gemini`..`ai_ollama_local`)
 *   - `privacy_local_only_mode` locks all traffic strictly to Local Ollama
 *   - Explicit provider pinning from the UI dropdown or `auto` failover
 */

export type AiPowerMode = "flagship" | "balanced";

export type FreeAiProviderId =
  | "auto"
  | "gemini"
  | "openrouter"
  | "groq"
  | "cerebras"
  | "mistral"
  | "github"
  | "ollama";

export interface ProviderStatusInfo {
  id: Exclude<FreeAiProviderId, "auto">;
  priority: number;
  name: string;
  model: string;
  flagshipModel: string;
  flagKey: string;
  supportsVision: boolean;
  configured: boolean;
  enabledByFlag: boolean;
  cooldownRemainingSec: number;
  portal: string;
}

export interface AiRouterResponse {
  ok: boolean;
  text: string;
  provider: string;
  model: string;
  latencyMs: number;
  privacyLocalOnly: boolean;
  fallbackUsed: boolean;
  attempted: Array<{ provider: string; error: string }>;
}

const COOLDOWN_MS = 60_000;
const TIMEOUT_MS = 18_000;

const globalCooldowns = globalThis as typeof globalThis & {
  __vigilAiCooldowns?: Map<string, number>;
};
const cooldownUntil = (globalCooldowns.__vigilAiCooldowns ??= new Map<string, number>());

function isCoolingDown(provider: string): number {
  const until = cooldownUntil.get(provider) ?? 0;
  const rem = until - Date.now();
  return rem > 0 ? Math.ceil(rem / 1000) : 0;
}

function triggerCooldown(provider: string): void {
  cooldownUntil.set(provider, Date.now() + COOLDOWN_MS);
}

function dedupeNonEmpty(items: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const val = (raw ?? "").trim();
    if (!val || seen.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

function safeOpenRouterFree(model: string | undefined): string {
  const m = (model ?? "").trim();
  return m === "openrouter/free" || m.endsWith(":free") ? m : "openrouter/free";
}

function vaultFlagshipFor(id: Exclude<FreeAiProviderId, "auto">, fallback: string): string {
  return VAULT_PROVIDERS.find((p) => p.providerKey === id)?.flagshipModel || fallback;
}

interface ProviderDef {
  id: Exclude<FreeAiProviderId, "auto">;
  priority: number;
  name: string;
  flagKey: string;
  supportsVision: boolean;
  portal: string;
  getModel: () => string;
  getModelChain: (powerMode: AiPowerMode, vaultModel?: string) => string[];
  isConfigured: () => boolean;
  call: (systemPrompt: string, userPrompt: string, modelOverride?: string) => Promise<{ text: string; model: string }>;
}

async function callOpenAiCompatible(params: {
  url: string;
  apiKey?: string;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  extraHeaders?: Record<string, string>;
}): Promise<{ text: string; model: string }> {
  const res = await fetch(params.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
      ...(params.extraHeaders ?? {}),
    },
    body: JSON.stringify({
      model: params.model,
      temperature: 0.25,
      messages: [
        { role: "system", content: params.systemPrompt },
        { role: "user", content: params.userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (res.status === 429) {
    throw Object.assign(new Error("HTTP 429 rate limited"), { status: 429 });
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 160)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    model?: string;
  };
  const text = data.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) throw new Error("Empty model response");
  return { text, model: data.model || params.model };
}

const PROVIDERS: ProviderDef[] = [
  {
    id: "gemini",
    priority: 1,
    name: "Google Gemini",
    flagKey: "ai_gemini",
    supportsVision: true,
    portal: "aistudio.google.com",
    getModel: () => process.env.GEMINI_MODEL || "gemini-2.5-flash",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.GEMINI_MODEL || "gemini-2.5-flash";
      const flagship = vaultFlagshipFor("gemini", "gemini-2.5-pro");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "gemini-2.5-flash", "gemini-2.5-flash-lite"])
        : dedupeNonEmpty([vaultOrEnv, "gemini-2.5-flash", "gemini-2.5-flash-lite"]);
    },
    isConfigured: () => Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()),
    call: async (systemPrompt, userPrompt, modelOverride) => {
      const apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "").trim();
      const model = modelOverride || process.env.GEMINI_MODEL || "gemini-2.5-flash";
      const ai = new GoogleGenAI({ apiKey });
      try {
        const res = await ai.models.generateContent({
          model,
          contents: `${systemPrompt}\n\n${userPrompt}`,
        });
        const text = res.text?.trim() ?? "";
        if (!text) throw new Error("Empty Gemini response");
        return { text, model };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("429") || msg.toLowerCase().includes("quota")) {
          throw Object.assign(new Error(msg), { status: 429 });
        }
        throw err;
      }
    },
  },
  {
    id: "openrouter",
    priority: 2,
    name: "OpenRouter (:free)",
    flagKey: "ai_openrouter",
    supportsVision: true,
    portal: "openrouter.ai",
    getModel: () => safeOpenRouterFree(process.env.OPENROUTER_MODEL),
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = safeOpenRouterFree(vaultModel || process.env.OPENROUTER_MODEL);
      const flagship = safeOpenRouterFree(vaultFlagshipFor("openrouter", "google/gemma-4-31b-it:free"));
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, "deepseek/deepseek-r1:free", vaultOrEnv, "openrouter/free"])
        : dedupeNonEmpty([vaultOrEnv, "openrouter/free"]);
    },
    isConfigured: () => Boolean(process.env.OPENROUTER_API_KEY?.trim()),
    call: (systemPrompt, userPrompt, modelOverride) => {
      const safeFreeModel = safeOpenRouterFree(modelOverride || process.env.OPENROUTER_MODEL);
      return callOpenAiCompatible({
        url: "https://openrouter.ai/api/v1/chat/completions",
        apiKey: process.env.OPENROUTER_API_KEY!.trim(),
        model: safeFreeModel,
        systemPrompt,
        userPrompt,
        extraHeaders: { "X-Title": "Vigil Sentinel Pro (100% Free)" },
      });
    },
  },
  {
    id: "groq",
    priority: 3,
    name: "Groq LPU",
    flagKey: "ai_groq",
    supportsVision: true,
    portal: "console.groq.com",
    getModel: () => process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
      const flagship = vaultFlagshipFor("groq", "openai/gpt-oss-120b");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "llama-3.3-70b-versatile"])
        : dedupeNonEmpty([vaultOrEnv, "llama-3.3-70b-versatile"]);
    },
    isConfigured: () => Boolean(process.env.GROQ_API_KEY?.trim()),
    call: (systemPrompt, userPrompt, modelOverride) =>
      callOpenAiCompatible({
        url: "https://api.groq.com/openai/v1/chat/completions",
        apiKey: process.env.GROQ_API_KEY!.trim(),
        model: modelOverride || process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        systemPrompt,
        userPrompt,
      }),
  },
  {
    id: "cerebras",
    priority: 4,
    name: "Cerebras WSE-3",
    flagKey: "ai_cerebras",
    supportsVision: false,
    portal: "cloud.cerebras.ai",
    getModel: () => process.env.CEREBRAS_MODEL || "llama-3.3-70b",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.CEREBRAS_MODEL || "llama-3.3-70b";
      const flagship = vaultFlagshipFor("cerebras", "gpt-oss-120b");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "llama-3.3-70b"])
        : dedupeNonEmpty([vaultOrEnv, "llama-3.3-70b"]);
    },
    isConfigured: () => Boolean(process.env.CEREBRAS_API_KEY?.trim()),
    call: (systemPrompt, userPrompt, modelOverride) =>
      callOpenAiCompatible({
        url: "https://api.cerebras.ai/v1/chat/completions",
        apiKey: process.env.CEREBRAS_API_KEY!.trim(),
        model: modelOverride || process.env.CEREBRAS_MODEL || "llama-3.3-70b",
        systemPrompt,
        userPrompt,
      }),
  },
  {
    id: "mistral",
    priority: 5,
    name: "Mistral Experiment",
    flagKey: "ai_mistral",
    supportsVision: true,
    portal: "console.mistral.ai",
    getModel: () => process.env.MISTRAL_MODEL || "mistral-small-latest",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.MISTRAL_MODEL || "mistral-small-latest";
      const flagship = vaultFlagshipFor("mistral", "mistral-large-latest");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "mistral-small-latest"])
        : dedupeNonEmpty([vaultOrEnv, "mistral-small-latest"]);
    },
    isConfigured: () => Boolean(process.env.MISTRAL_API_KEY?.trim()),
    call: (systemPrompt, userPrompt, modelOverride) =>
      callOpenAiCompatible({
        url: "https://api.mistral.ai/v1/chat/completions",
        apiKey: process.env.MISTRAL_API_KEY!.trim(),
        model: modelOverride || process.env.MISTRAL_MODEL || "mistral-small-latest",
        systemPrompt,
        userPrompt,
      }),
  },
  {
    id: "github",
    priority: 6,
    name: "GitHub Models",
    flagKey: "ai_github",
    supportsVision: true,
    portal: "github.com/marketplace/models",
    getModel: () => process.env.GITHUB_AI_MODEL || "gpt-4o-mini",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.GITHUB_AI_MODEL || "gpt-4o-mini";
      const flagship = vaultFlagshipFor("github", "gpt-4o");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "gpt-4o-mini"])
        : dedupeNonEmpty([vaultOrEnv, "gpt-4o-mini"]);
    },
    isConfigured: () => Boolean(process.env.GITHUB_TOKEN?.trim()),
    call: (systemPrompt, userPrompt, modelOverride) =>
      callOpenAiCompatible({
        url: "https://models.inference.ai.azure.com/chat/completions",
        apiKey: process.env.GITHUB_TOKEN!.trim(),
        model: modelOverride || process.env.GITHUB_AI_MODEL || "gpt-4o-mini",
        systemPrompt,
        userPrompt,
      }),
  },
  {
    id: "ollama",
    priority: 7,
    name: "Local Ollama",
    flagKey: "ai_ollama_local",
    supportsVision: true,
    portal: "ollama.com",
    getModel: () => process.env.OLLAMA_MODEL || "gemma4",
    getModelChain: (powerMode, vaultModel) => {
      const vaultOrEnv = vaultModel || process.env.OLLAMA_MODEL || "gemma4";
      const flagship = vaultFlagshipFor("ollama", "gemma4:26b");
      return powerMode === "flagship"
        ? dedupeNonEmpty([flagship, vaultOrEnv, "gemma4"])
        : dedupeNonEmpty([vaultOrEnv, "gemma4"]);
    },
    isConfigured: () => Boolean(process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434"),
    call: async (systemPrompt, userPrompt, modelOverride) => {
      const base = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
      const model = modelOverride || process.env.OLLAMA_MODEL || "gemma4";
      return callOpenAiCompatible({
        url: `${base}/v1/chat/completions`,
        model,
        systemPrompt,
        userPrompt,
      });
    },
  },
];

export async function getAiRouterStatus(): Promise<{
  privacyLocalOnly: boolean;
  configuredCount: number;
  providers: ProviderStatusInfo[];
}> {
  const flags = await getFlagMap();
  const privacyLocalOnly = Boolean(flags.privacy_local_only_mode);
  const vaultModels: Record<string, string> = {};
  for (const key of ["gemini", "openrouter", "groq", "cerebras", "mistral", "github", "ollama"] as const) {
    const dec = await getDecryptedProviderKey(key).catch(() => null);
    if (dec?.modelId) vaultModels[key] = dec.modelId;
  }

  const providers: ProviderStatusInfo[] = PROVIDERS.map((p) => ({
    id: p.id,
    priority: p.priority,
    name: p.name,
    model: vaultModels[p.id] || p.getModel(),
    flagshipModel: vaultFlagshipFor(p.id, p.getModel()),
    flagKey: p.flagKey,
    supportsVision: p.supportsVision,
    configured: p.isConfigured(),
    enabledByFlag: privacyLocalOnly ? p.id === "ollama" : flags[p.flagKey] !== false,
    cooldownRemainingSec: isCoolingDown(p.id),
    portal: p.portal,
  }));

  return {
    privacyLocalOnly,
    configuredCount: providers.filter((p) => p.configured && p.id !== "ollama").length,
    providers,
  };
}

/**
 * Runs a grounded prompt across the 7-provider free AI failover chain.
 * In `flagship` mode (default), tries the strongest 100% free model per provider first.
 * Falls back cleanly to a deterministic offline summary if no provider responds.
 */
export async function runFreeAiRouter(params: {
  preferredProvider?: FreeAiProviderId;
  powerMode?: AiPowerMode;
  systemPrompt: string;
  userPrompt: string;
  fallbackText: string;
}): Promise<AiRouterResponse> {
  const t0 = Date.now();
  const powerMode: AiPowerMode = params.powerMode ?? "flagship";
  const flags = await getFlagMap();
  // DEFCON-1 Lockdown automatically enforces strict local-only AI traffic
  const privacyLocalOnly = Boolean(flags.privacy_local_only_mode || flags.cyber_lockdown_mode);
  const attempted: Array<{ provider: string; error: string }> = [];
  const vaultModels: Record<string, string> = {};

  // Hydrate process.env & saved modelIds from encrypted AES-256-GCM DB vault before routing
  for (const key of ["gemini", "openrouter", "groq", "cerebras", "mistral", "github", "ollama"] as const) {
    const dec = await getDecryptedProviderKey(key).catch(() => null);
    if (dec?.modelId) {
      vaultModels[key] = dec.modelId;
    }
    if (key === "ollama" && dec?.baseUrl && !process.env.OLLAMA_BASE_URL) {
      process.env.OLLAMA_BASE_URL = dec.baseUrl;
    }
    if (dec?.apiKey) {
      if (key === "gemini" && !process.env.GEMINI_API_KEY) process.env.GEMINI_API_KEY = dec.apiKey;
      if (key === "openrouter" && !process.env.OPENROUTER_API_KEY) process.env.OPENROUTER_API_KEY = dec.apiKey;
      if (key === "groq" && !process.env.GROQ_API_KEY) process.env.GROQ_API_KEY = dec.apiKey;
      if (key === "cerebras" && !process.env.CEREBRAS_API_KEY) process.env.CEREBRAS_API_KEY = dec.apiKey;
      if (key === "mistral" && !process.env.MISTRAL_API_KEY) process.env.MISTRAL_API_KEY = dec.apiKey;
      if (key === "github" && !process.env.GITHUB_TOKEN) process.env.GITHUB_TOKEN = dec.apiKey;
    }
  }

  // PRIORITY #0 — Active Custom Self-Trained Own AI Model (via Local Ollama)
  if (flags.ai_own_model_priority !== false && (!params.preferredProvider || params.preferredProvider === "auto")) {
    const [ownModel] = await db
      .select()
      .from(customModels)
      .where(and(eq(customModels.modelKind, "llm_ollama_gguf"), eq(customModels.isActive, true)))
      .limit(1);

    if (ownModel) {
      const callStart = Date.now();
      try {
        const base = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
        const res = await callOpenAiCompatible({
          url: `${base}/v1/chat/completions`,
          model: ownModel.modelKey,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
        });
        return {
          ok: true,
          text: res.text,
          provider: "Priority #0 Own AI",
          model: ownModel.modelKey,
          latencyMs: Date.now() - callStart,
          privacyLocalOnly,
          fallbackUsed: false,
          attempted,
        };
      } catch (err) {
        attempted.push({
          provider: `Own AI (${ownModel.modelKey})`,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  let candidates = PROVIDERS.filter((p) => {
    if (privacyLocalOnly) return p.id === "ollama";
    if (flags[p.flagKey] === false) return false;
    return p.isConfigured();
  });

  if (params.preferredProvider && params.preferredProvider !== "auto") {
    const pinned = candidates.find((p) => p.id === params.preferredProvider);
    if (pinned) {
      candidates = [pinned, ...candidates.filter((p) => p.id !== pinned.id)];
    }
  }

  for (const provider of candidates) {
    const cd = isCoolingDown(provider.id);
    if (cd > 0) {
      attempted.push({ provider: provider.name, error: `Cooldown active (${cd}s remaining after 429)` });
      continue;
    }

    const modelChain = provider.getModelChain(powerMode, vaultModels[provider.id]);
    let allModels429 = modelChain.length > 0;

    for (const candidateModel of modelChain) {
      const callStart = Date.now();
      try {
        const result = await provider.call(params.systemPrompt, params.userPrompt, candidateModel);
        return {
          ok: true,
          text: result.text,
          provider: provider.name,
          model: result.model,
          latencyMs: Date.now() - callStart,
          privacyLocalOnly,
          fallbackUsed: false,
          attempted,
        };
      } catch (err) {
        const status = (err as { status?: number })?.status;
        if (status !== 429) allModels429 = false;
        attempted.push({
          provider: `${provider.name} (${candidateModel})`,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (allModels429) {
      triggerCooldown(provider.id);
    }
  }

  return {
    ok: false,
    text: params.fallbackText,
    provider: "Deterministic Offline Analyst",
    model: "local-grounded-v1",
    latencyMs: Date.now() - t0,
    privacyLocalOnly,
    fallbackUsed: true,
    attempted,
  };
}
