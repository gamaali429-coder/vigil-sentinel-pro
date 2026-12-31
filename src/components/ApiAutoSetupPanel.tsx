"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Cpu, ExternalLink, KeyRound, Loader2, RefreshCw, Save, Sparkles, Zap } from "lucide-react";
import { Banner, Chip, Field, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface FreeModelOption {
  id: string;
  label: string;
  tier: "flagship" | "reasoning" | "vision" | "fast";
  note: string;
}

interface VaultRow {
  providerKey: "gemini" | "openrouter" | "groq" | "cerebras" | "mistral" | "github" | "ollama";
  label: string;
  envVar: string;
  portalUrl: string;
  supportsVision: boolean;
  freeTierNote?: string;
  flagshipModel?: string;
  recommendedFreeModels?: FreeModelOption[];
  modelId: string;
  baseUrl: string;
  configured: boolean;
  source: string;
  maskedKey: string;
  lastStatus: string;
  lastLatencyMs: number;
}

export function ApiAutoSetupPanel({ isAdmin }: { isAdmin: boolean }) {
  const [providers, setProviders] = useState<VaultRow[]>([]);
  const [freeVisionModels, setFreeVisionModels] = useState<FreeModelOption[]>([]);
  const [selectedVisionModel, setSelectedVisionModel] = useState<string>("yolo26l.pt");
  const [activeVisionModel, setActiveVisionModel] = useState<string>("yolo26n.pt");
  const [draftKeys, setDraftKeys] = useState<Record<string, string>>({});
  const [draftModels, setDraftModels] = useState<Record<string, string>>({});
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savingVision, setSavingVision] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/ai-vault", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers: VaultRow[];
        freeVisionModels?: FreeModelOption[];
        activeVisionModel?: string;
      };
      setProviders(data.providers);
      if (data.freeVisionModels) setFreeVisionModels(data.freeVisionModels);
      if (data.activeVisionModel) {
        setActiveVisionModel(data.activeVisionModel);
        setSelectedVisionModel(data.activeVisionModel);
      }
      const m: Record<string, string> = {};
      const u: Record<string, string> = {};
      for (const p of data.providers) {
        m[p.providerKey] = p.modelId;
        u[p.providerKey] = p.baseUrl;
      }
      setDraftModels(m);
      setDraftUrls(u);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const applyFlagshipPreset = () => {
    const next: Record<string, string> = { ...draftModels };
    for (const p of providers) {
      if (p.flagshipModel) {
        next[p.providerKey] = p.flagshipModel;
      }
    }
    setDraftModels(next);
    setError(null);
    setNotice("Loaded strongest 100% FREE flagship models across all 7 providers. Click 'Save & Auto-Sync All' to activate.");
  };

  const saveAll = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const entries = providers.map((p) => ({
        providerKey: p.providerKey,
        apiKey: draftKeys[p.providerKey] || undefined,
        modelId: draftModels[p.providerKey] || p.modelId,
        baseUrl: draftUrls[p.providerKey] || p.baseUrl,
      }));
      const res = await fetch("/api/ai-vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries }),
      });
      const data = (await res.json().catch(() => ({}))) as { providers?: VaultRow[]; error?: string; syncedToBridge?: number };
      if (!res.ok) throw new Error(data.error || "Save failed.");
      if (data.providers) setProviders(data.providers);
      setDraftKeys({});
      setNotice(`Keys AES-256-GCM encrypted in PostgreSQL & queued to Python Vision Bridge (${data.syncedToBridge ?? 0} synced).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save API vault.");
    } finally {
      setSaving(false);
    }
  };

  const applyVisionModel = async () => {
    setSavingVision(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/ai-vault", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entries: [], activeVisionModel: selectedVisionModel }),
      });
      const data = (await res.json().catch(() => ({}))) as { activeVisionModel?: string; error?: string };
      if (!res.ok) throw new Error(data.error || "Vision model switch failed.");
      setActiveVisionModel(data.activeVisionModel || selectedVisionModel);
      setNotice(`Free open-source vision model switched to '${data.activeVisionModel || selectedVisionModel}' & queued to Python Vision Bridge.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Vision model switch failed.");
    } finally {
      setSavingVision(false);
    }
  };

  const testAll = async () => {
    setTesting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/ai-vault", { method: "PUT" });
      const data = (await res.json().catch(() => ({}))) as {
        providers?: VaultRow[];
        results?: Array<{ label: string; ok: boolean; latencyMs: number }>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || "Ping test failed.");
      if (data.providers) setProviders(data.providers);
      const passed = (data.results ?? []).filter((r) => r.ok).length;
      setNotice(`Live ping complete: ${passed} / ${(data.results ?? []).length} free AI providers online.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Test failed.");
    } finally {
      setTesting(false);
    }
  };

  if (!isAdmin) {
    return <Banner tone="warning">Only Admin accounts can view or configure the encrypted Free AI API Vault.</Banner>;
  }

  return (
    <div className="space-y-5">
      <Panel
        title="100% FREE ONLY — Encrypted Free AI API Auto-Setup Vault ($0 Forever)"
        subtitle="Strict 100% Free-Only Guard active: paid API hosts and non-:free OpenRouter models are automatically blocked. Zero credit card required."
        icon={<KeyRound className="h-4 w-4 text-cyan-500" />}
        actions={
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={applyFlagshipPreset} disabled={providers.length === 0} className={buttonGhost}>
              <Sparkles className="h-3.5 w-3.5 text-emerald-500" />
              1-Click Flagship 100% Free Preset
            </button>
            <button type="button" onClick={() => void testAll()} disabled={testing} className={buttonGhost}>
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-amber-500" />}
              Test All Free APIs Live
            </button>
            <button type="button" onClick={() => void saveAll()} disabled={saving} className={buttonPrimary}>
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save &amp; Auto-Sync All
            </button>
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4">
          {providers.map((p) => (
            <div key={p.providerKey} className="surface-elevated rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-extrabold truncate">{p.label}</span>
                  <Chip tone="emerald">{p.freeTierNote || "$0 FREE"}</Chip>
                  {p.supportsVision && <Chip tone="cyan">VISION</Chip>}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Chip tone={p.lastStatus === "online" ? "emerald" : p.configured ? "cyan" : "neutral"}>
                    {p.lastStatus === "online" ? (
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="h-3 w-3" /> {p.lastLatencyMs}ms
                      </span>
                    ) : p.configured ? (
                      p.source.toUpperCase()
                    ) : (
                      "NOT SET"
                    )}
                  </Chip>
                  <a
                    href={p.portalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-500 hover:underline"
                  >
                    Get Free Key <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>

              {p.providerKey === "ollama" ? (
                <Field label="Local Ollama Base URL">
                  <input
                    value={draftUrls[p.providerKey] ?? p.baseUrl}
                    onChange={(e) => setDraftUrls((prev) => ({ ...prev, [p.providerKey]: e.target.value }))}
                    placeholder="http://127.0.0.1:11434"
                    className={`${inputClass} font-mono text-xs`}
                  />
                </Field>
              ) : (
                <Field label={`API Key (${p.envVar}) ${p.maskedKey ? `· Saved: ${p.maskedKey}` : ""}`}>
                  <input
                    type="password"
                    value={draftKeys[p.providerKey] ?? ""}
                    onChange={(e) => setDraftKeys((prev) => ({ ...prev, [p.providerKey]: e.target.value }))}
                    placeholder={p.maskedKey ? "Leave blank to keep encrypted key" : `Paste ${p.envVar}...`}
                    className={`${inputClass} font-mono text-xs`}
                  />
                </Field>
              )}

              <Field label="Default Model ID">
                <input
                  value={draftModels[p.providerKey] ?? p.modelId}
                  onChange={(e) => setDraftModels((prev) => ({ ...prev, [p.providerKey]: e.target.value }))}
                  className={`${inputClass} font-mono text-xs`}
                />
              </Field>

              {p.recommendedFreeModels && p.recommendedFreeModels.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {p.recommendedFreeModels.map((opt) => {
                    const active = (draftModels[p.providerKey] ?? p.modelId) === opt.id;
                    const tierColor =
                      opt.tier === "flagship"
                        ? "text-emerald-500"
                        : opt.tier === "reasoning"
                        ? "text-amber-500"
                        : opt.tier === "vision"
                        ? "text-cyan-500"
                        : "text-muted-token";
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={`${opt.label} (${opt.tier.toUpperCase()}) — ${opt.note}`}
                        onClick={() => setDraftModels((prev) => ({ ...prev, [p.providerKey]: opt.id }))}
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                          active
                            ? "border-cyan-500 bg-cyan-500/15 text-cyan-500"
                            : "border-token bg-transparent text-secondary-token hover:border-cyan-500/40"
                        }`}
                      >
                        <span className={`uppercase mr-1 ${tierColor}`}>[{opt.tier}]</span>
                        <span className="font-mono">{opt.id}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* 100% Free Open-Source Vision Engine Model Selector */}
        {freeVisionModels.length > 0 && (
          <div className="mt-5 surface-elevated rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-emerald-500" />
                <div>
                  <h3 className="text-xs font-extrabold">100% Free Open-Source Vision Engine Model Selector</h3>
                  <p className="text-[11px] text-secondary-token">
                    Active bridge model: <strong className="font-mono text-cyan-500">{activeVisionModel}</strong> · Hot-swaps live on Python Vision Bridge without restart.
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => void applyVisionModel()} disabled={savingVision} className={buttonPrimary}>
                {savingVision ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cpu className="h-3.5 w-3.5" />}
                Apply Free Vision Model
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {freeVisionModels.map((vm) => {
                const selected = selectedVisionModel === vm.id;
                return (
                  <button
                    key={vm.id}
                    type="button"
                    onClick={() => setSelectedVisionModel(vm.id)}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      selected
                        ? "border-emerald-500 bg-emerald-500/10"
                        : "border-token hover:border-cyan-500/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-bold truncate">{vm.label}</span>
                      <Chip tone={vm.tier === "flagship" ? "emerald" : vm.tier === "vision" ? "cyan" : "neutral"}>
                        {vm.tier.toUpperCase()}
                      </Chip>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-cyan-500">{vm.id}</p>
                    <p className="mt-0.5 text-[10.5px] text-secondary-token leading-snug">{vm.note}</p>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
