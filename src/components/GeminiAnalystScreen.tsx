"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import type { AiPowerMode, FreeAiProviderId, ProviderStatusInfo } from "@/lib/ai-router";
import type { SemanticAlertDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

const QUICK_QUERIES = [
  "Why did PPE or rule compliance drop, and what safety gear is missing most?",
  "List everyone who arrived late or was absent today with exact durations.",
  "Summarize all detected electronics, chemical/fire hazards, and animal intrusions.",
];

export function GeminiAnalystScreen({ canQuery }: { canQuery: boolean }) {
  const [providers, setProviders] = useState<ProviderStatusInfo[]>([]);
  const [privacyLocalOnly, setPrivacyLocalOnly] = useState(false);
  const [configuredCount, setConfiguredCount] = useState(0);
  const [selectedProvider, setSelectedProvider] = useState<FreeAiProviderId>("auto");
  const [powerMode, setPowerMode] = useState<AiPowerMode>("flagship");
  const [lastServedBy, setLastServedBy] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<SemanticAlertDto[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.aiRouterStatus();
      setProviders(res.providers);
      setPrivacyLocalOnly(res.privacyLocalOnly);
      setConfiguredCount(res.configuredCount);
      setAlerts(res.alerts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load 7-Provider AI Router.");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const runAnalysis = async (mode: "query" | "report" | "alert", customQuestion?: string) => {
    if (!canQuery) {
      setError("Sign in as Admin or Organizer to query the 7-Provider AI Analyst.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.aiRouterAnalyze({
        mode,
        provider: selectedProvider,
        powerMode,
        question: mode === "query" ? (customQuestion ?? question).trim() || QUICK_QUERIES[0] : undefined,
      });
      if (mode === "query") setQuestion("");
      const badge = `Served by ${res.provider} (${res.model}) in ${res.latencyMs}ms`;
      setLastServedBy(badge);
      setNotice(badge);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI analysis request failed.");
    } finally {
      setBusy(false);
    }
  };

  const toggleAck = async (alert: SemanticAlertDto) => {
    try {
      await api.acknowledgeSemanticAlert(alert.id, !alert.acknowledged);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update alert.");
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="7-Provider 100% Free AI Auto-Failover Analyst Chat"
        subtitle="Grounded across live Compliance %, Incidents, Attendance Come/Out, Inventory & RAG SOP Manuals. Automatic 60s 429 failover."
        icon={<Sparkles className="w-4 h-4 text-cyan-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {privacyLocalOnly && (
              <Chip tone="amber">
                <Lock className="h-3 w-3" /> LOCAL OLLAMA ONLY
              </Chip>
            )}
            <Chip tone={configuredCount > 0 ? "emerald" : "cyan"}>
              {configuredCount} Cloud Keys + Local Ollama
            </Chip>
            <select
              value={powerMode}
              onChange={(e) => setPowerMode(e.target.value as AiPowerMode)}
              className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold text-emerald-500"
              title="Choose between strongest 100% free flagship models or fastest balanced models"
            >
              <option value="flagship">Max Power (100% Free Flagships)</option>
              <option value="balanced">Fast Balanced (100% Free)</option>
            </select>
            <select
              value={selectedProvider}
              onChange={(e) => setSelectedProvider(e.target.value as FreeAiProviderId)}
              className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold"
            >
              <option value="auto">Auto Failover (1 → 7)</option>
              <option value="gemini">1. Google Gemini</option>
              <option value="openrouter">2. OpenRouter (:free)</option>
              <option value="groq">3. Groq LPU</option>
              <option value="cerebras">4. Cerebras WSE-3</option>
              <option value="mistral">5. Mistral Experiment</option>
              <option value="github">6. GitHub Models</option>
              <option value="ollama">7. Local Ollama (Offline)</option>
            </select>
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      >
        {/* 7-Provider Status Strip */}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {providers.map((p) => (
            <span
              key={p.id}
              title={`${p.name} (${p.model}) · ${p.portal}`}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                !p.enabledByFlag
                  ? "border-slate-500/25 text-muted-token line-through"
                  : p.cooldownRemainingSec > 0
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
                  : p.configured
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-500"
                  : "border-token text-muted-token"
              }`}
            >
              {p.priority}. {p.name}
              {p.supportsVision && <span className="text-[9px] opacity-75">[V]</span>}
              {p.cooldownRemainingSec > 0 && <span>({p.cooldownRemainingSec}s)</span>}
            </span>
          ))}
        </div>

        {lastServedBy && (
          <p className="mb-3 font-mono text-[11px] text-cyan-500">{lastServedBy}</p>
        )}

        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        <div className="mt-2 flex flex-col sm:flex-row gap-2">
          <input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void runAnalysis("query");
              }
            }}
            placeholder="Ask about PPE compliance %, missing gear, late/absent staff, hazards, or SOP manuals..."
            className={`${inputClass} flex-1`}
          />
          <button type="button" disabled={busy || !canQuery} onClick={() => void runAnalysis("query")} className={buttonPrimary}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Ask AI
          </button>
          <button type="button" disabled={busy || !canQuery} onClick={() => void runAnalysis("report")} className={buttonGhost}>
            <FileText className="w-3.5 h-3.5 text-cyan-500" /> Executive Report
          </button>
          <button type="button" disabled={busy || !canQuery} onClick={() => void runAnalysis("alert")} className={buttonGhost}>
            <AlertTriangle className="w-3.5 h-3.5 text-amber-500" /> Semantic Alert
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {QUICK_QUERIES.map((q) => (
            <button
              key={q}
              type="button"
              disabled={busy || !canQuery}
              onClick={() => void runAnalysis("query", q)}
              className="rounded-full border border-token surface-elevated px-2.5 py-1 text-[11px] text-secondary-token hover:border-cyan-500/40 hover:text-primary-token"
            >
              {q}
            </button>
          ))}
        </div>
      </Panel>

      <Panel title="AI Analyst Responses, Reports & Semantic Alerts" icon={<FileText className="w-4 h-4 text-emerald-500" />}>
        {alerts.length === 0 ? (
          <EmptyState title="No AI analyses yet" hint="Run a query or generate an Executive Report above." />
        ) : (
          <div className="space-y-3">
            {alerts.map((item) => (
              <article key={item.id} className="surface-elevated rounded-xl p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Chip tone={item.kind === "report" ? "cyan" : item.severity === "CRITICAL" ? "red" : "amber"}>
                      {item.kind.toUpperCase()}
                    </Chip>
                    <h3 className="text-xs font-bold">{item.title}</h3>
                  </div>
                  <div className="flex items-center gap-2 text-[10px] text-muted-token">
                    <span className="font-mono text-cyan-500">{item.modelUsed}</span>
                    <span>· {new Date(item.createdAt).toLocaleString()}</span>
                    {canQuery && (
                      <button
                        type="button"
                        onClick={() => void toggleAck(item)}
                        className="inline-flex items-center gap-1 rounded border border-token px-2 py-0.5 text-[10px] font-semibold hover:border-emerald-500/40"
                      >
                        <CheckCircle2 className={`h-3 w-3 ${item.acknowledged ? "text-emerald-500" : "text-slate-400"}`} />
                        {item.acknowledged ? "Acknowledged" : "Acknowledge"}
                      </button>
                    )}
                  </div>
                </div>
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-secondary-token">{item.summary}</p>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
