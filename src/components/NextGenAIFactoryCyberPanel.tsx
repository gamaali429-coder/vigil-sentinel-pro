"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Brain,
  CheckCircle2,
  Cpu,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Unlock,
} from "lucide-react";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";
import { useRealtimeEvents } from "@/lib/use-realtime-events";

interface PredictionsData {
  generatedAt: string;
  domainForecasts: Array<{
    domain: string;
    samples14d: number;
    currentEwmaPct: number;
    predictedNext24hPct: number;
    predicted7dPct: number;
    trend: "DEGRADING" | "IMPROVING" | "STABLE";
    peakRiskHour: string;
    recommendedAction: string;
  }>;
  attendanceRisks: Array<{
    memberCode: string;
    fullName: string;
    department: string;
    absenceProbabilityPct: number;
    lateTrendAvgMins: number;
    riskTier: "CRITICAL_RISK" | "ELEVATED" | "LOW";
  }>;
  cyberForecast: {
    defconLevel: number;
    threatScorePct: number;
    attacksLast24h: number;
    attacksLast1h: number;
    activeQuarantinedIps: number;
    autoRecommendation: string;
  };
  acousticForecast?: {
    soundSafePct24h: number;
    totalSoundEvents24h: number;
    fusionConfirmedCount: number;
    industrialAnomaliesCount: number;
    audioTamperCount: number;
    recommendation: string;
  };
}

interface CustomModelItem {
  id: number;
  modelKey: string;
  modelKind: string;
  baseModel: string;
  artifactPath: string;
  metricsJson: string;
  shadowStatus?: string;
  benchmarkDelta?: number;
  isActive: boolean;
  createdAt: string;
}

interface TrainingJobItem {
  id: number;
  jobId: string;
  modelKey: string;
  modelKind: string;
  status: string;
  progressPct: number;
  epochs: number;
  datasetSamples: number;
  logTail: string;
  startedAt: string;
}

interface CyberData {
  events: Array<{
    id: number;
    severity: string;
    attackType: string;
    sourceIp: string;
    endpoint: string;
    actionTaken: string;
    payloadSample: string;
    createdAt: string;
  }>;
  blocked: Array<{
    ip: string;
    reason: string;
    strikeCount: number;
    blockedUntil: string;
  }>;
  auditIntegrity: {
    intact: boolean;
    checked: number;
    brokenAtId: number | null;
  };
  lockdownActive: boolean;
}

export function NextGenAIFactoryCyberPanel({ role }: { role: "admin" | "organizer" | "viewer" }) {
  const [subTab, setSubTab] = useState<"predictions" | "factory" | "cyber">("predictions");
  const [predictions, setPredictions] = useState<PredictionsData | null>(null);
  const [factoryData, setFactoryData] = useState<{ models: CustomModelItem[]; jobs: TrainingJobItem[] }>({
    models: [],
    jobs: [],
  });
  const [cyberData, setCyberData] = useState<CyberData | null>(null);
  const [selfTestRes, setSelfTestRes] = useState<{
    ok: boolean;
    ranAt: string;
    checks: Array<{ name: string; passed: boolean; detail: string }>;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Own AI Model Builder Form
  const [modelKind, setModelKind] = useState<"vision_yolo26" | "llm_ollama_gguf" | "sound_classifier">("vision_yolo26");
  const [modelKey, setModelKey] = useState("vigil-own-vision-v1");
  const [baseModel, setBaseModel] = useState("yolo26n.pt");
  const [epochs, setEpochs] = useState(35);
  const [useUnsloth, setUseUnsloth] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const pRes = await fetch("/api/predictions", { cache: "no-store" });
      if (pRes.ok) setPredictions((await pRes.json()) as PredictionsData);
      if (role !== "viewer") {
        const [fRes, cRes] = await Promise.all([
          fetch("/api/model-factory", { cache: "no-store" }),
          fetch("/api/cyber-shield", { cache: "no-store" }),
        ]);
        if (fRes.ok) setFactoryData((await fRes.json()) as { models: CustomModelItem[]; jobs: TrainingJobItem[] });
        if (cRes.ok) setCyberData((await cRes.json()) as CyberData);
      }
    } catch {
      /* non-fatal polling failure */
    }
  }, [role]);

  useEffect(() => {
    const t0 = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t0);
  }, [loadAll]);

  // Sub-100ms SSE event-driven refresh (replaces legacy 8s setInterval polling)
  useRealtimeEvents(
    useCallback(
      (ev) => {
        if (ev.type === "training_job" || ev.type === "cyber_block" || ev.type === "alert_dispatched" || ev.type === "sound_event") {
          void loadAll();
        }
      },
      [loadAll],
    ),
  );

  async function launchTraining(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/model-factory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modelKind, modelKey, baseModel, epochs: Number(epochs), useUnslothQlora: useUnsloth }),
      });
      const out = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
      if (!res.ok) throw new Error(out.error || "Failed to launch training.");
      setNotice(`Custom AI training launched (${out.jobId}). Live progress updates automatically.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Training failed.");
    } finally {
      setBusy(false);
    }
  }

  async function activateModel(mKey: string, mKind: string, action: "activate" | "rollback" = "activate") {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/model-factory", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modelKey: mKey, modelKind: mKind, action }),
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(out.error || "Action failed.");
      setNotice(
        action === "rollback"
          ? `Rolled back active model to "${mKey}" & recorded SHA-256 audit entry.`
          : `Activated your Own AI model "${mKey}" as Priority #0!`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed.");
    }
  }

  async function runSimulateAttackSelfTest() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/cyber-shield", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "self_test" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Self-test failed.");
      setSelfTestRes(data);
      setNotice(data.ok ? "All 6 Cyber Shield defense checks PASSED." : "One or more Cyber Shield checks require attention.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Self-test error.");
    } finally {
      setBusy(false);
    }
  }

  async function unbanIp(ip: string) {
    try {
      const res = await fetch(`/api/cyber-shield?ip=${encodeURIComponent(ip)}`, { method: "DELETE" });
      if (res.ok) {
        setNotice(`Removed IP ${ip} from quarantine.`);
        await loadAll();
      }
    } catch {
      setError("Failed to unban IP.");
    }
  }

  async function toggleLockdown(nextState: boolean) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/cyber-shield", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lockdown: nextState }),
      });
      if (!res.ok) throw new Error("Failed to toggle DEFCON-1 Lockdown.");
      setNotice(
        nextState
          ? "EMERGENCY DEFCON-1 LOCKDOWN ENGAGED — Admin-only access + Local Ollama AI enforced."
          : "DEFCON-1 Lockdown released. Normal operations restored.",
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lockdown toggle failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <Panel
        title="10x AI Predictive Intelligence · Own AI Factory · Cyber Self-Defense Shield"
        subtitle="Forward-predicting compliance/absenteeism/TTC risks, in-house YOLO26 & Own LLM builder, and OWASP autonomous cyber firewall."
        icon={<Brain className="h-4 w-4 text-cyan-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubTab("predictions")}
              className={subTab === "predictions" ? buttonPrimary : buttonGhost}
            >
              <TrendingUp className="h-3.5 w-3.5" /> 10x Predictions
            </button>
            {role !== "viewer" && (
              <>
                <button
                  type="button"
                  onClick={() => setSubTab("factory")}
                  className={subTab === "factory" ? buttonPrimary : buttonGhost}
                >
                  <Cpu className="h-3.5 w-3.5" /> Own AI Factory
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab("cyber")}
                  className={subTab === "cyber" ? buttonPrimary : buttonGhost}
                >
                  <ShieldAlert className="h-3.5 w-3.5" /> Cyber Shield
                </button>
              </>
            )}
            {predictions && (
              <Chip tone={predictions.cyberForecast.defconLevel <= 2 ? "red" : predictions.cyberForecast.defconLevel === 3 ? "amber" : "emerald"}>
                DEFCON-{predictions.cyberForecast.defconLevel} ({predictions.cyberForecast.threatScorePct}% Threat)
              </Chip>
            )}
            <button type="button" onClick={() => void loadAll()} className={buttonGhost}>
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {/* SUB-TAB 1: 10x AI PREDICTIVE INTELLIGENCE */}
        {subTab === "predictions" && predictions && (
          <div className="mt-3 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
              {predictions.domainForecasts.map((f) => (
                <div key={f.domain} className="surface-elevated rounded-xl p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold uppercase">{f.domain}</span>
                    <Chip tone={f.trend === "DEGRADING" ? "red" : f.trend === "IMPROVING" ? "emerald" : "cyan"}>
                      {f.trend}
                    </Chip>
                  </div>
                  <p className="tabular-nums-mono text-2xl font-extrabold">{f.predictedNext24hPct}%</p>
                  <p className="text-[10.5px] text-secondary-token">
                    Next 24h · 7d Outlook: <strong>{f.predicted7dPct}%</strong> · Peak Risk: <strong>{f.peakRiskHour}</strong>
                  </p>
                  <p className="text-[10.5px] text-muted-token leading-snug">{f.recommendedAction}</p>
                </div>
              ))}
            </div>

            <div className="surface-elevated rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <Activity className="h-4 w-4 text-cyan-500" /> Cyber Threat Surge Posture (24h)
                </p>
                <p className="text-[11px] text-secondary-token">{predictions.cyberForecast.autoRecommendation}</p>
              </div>
              <div className="flex gap-2">
                <Chip tone="cyan">{predictions.cyberForecast.attacksLast24h} blocked (24h)</Chip>
                <Chip tone="amber">{predictions.cyberForecast.activeQuarantinedIps} quarantined IPs</Chip>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-muted-token">
                Tomorrow&apos;s Predictive Absenteeism &amp; Late Drift Risk
              </h3>
              {predictions.attendanceRisks.length === 0 ? (
                <EmptyState title="No active roster members to forecast yet." />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                      <tr>
                        <th className="py-2 pr-3">ID</th>
                        <th className="py-2 pr-3">Member</th>
                        <th className="py-2 pr-3">Department</th>
                        <th className="py-2 pr-3">Predicted Absence Prob</th>
                        <th className="py-2 pr-3">Avg Late Drift</th>
                        <th className="py-2">Risk Tier</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-500/15">
                      {predictions.attendanceRisks.map((a) => (
                        <tr key={a.memberCode}>
                          <td className="py-2 pr-3 font-mono text-[11px] text-secondary-token">{a.memberCode}</td>
                          <td className="py-2 pr-3 font-semibold">{a.fullName}</td>
                          <td className="py-2 pr-3 text-secondary-token">{a.department}</td>
                          <td className="py-2 pr-3 tabular-nums-mono font-bold">{a.absenceProbabilityPct}%</td>
                          <td className="py-2 pr-3 tabular-nums-mono">{a.lateTrendAvgMins}m</td>
                          <td className="py-2">
                            <Chip tone={a.riskTier === "CRITICAL_RISK" ? "red" : a.riskTier === "ELEVATED" ? "amber" : "emerald"}>
                              {a.riskTier}
                            </Chip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* SUB-TAB 2: OWN AI MODEL FACTORY (AI BANAYEGE) */}
        {subTab === "factory" && (
          <div className="mt-3 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {role === "admin" ? (
              <form onSubmit={(e) => void launchTraining(e)} className="xl:col-span-5 surface-elevated rounded-xl p-4 space-y-3">
                <h3 className="text-xs font-bold flex items-center gap-1.5">
                  <Cpu className="h-4 w-4 text-cyan-500" /> Build &amp; Train Your Own AI Model
                </h3>
                <Field label="Model Architecture">
                  <select
                    value={modelKind}
                    onChange={(e) => {
                      const k = e.target.value as "vision_yolo26" | "llm_ollama_gguf" | "sound_classifier";
                      setModelKind(k);
                      setModelKey(k === "vision_yolo26" ? "vigil-own-vision-v1" : k === "sound_classifier" ? "vigil-own-sound-v1" : "vigil-own-ai-v1");
                      setBaseModel(k === "vision_yolo26" ? "yolo26n.pt" : k === "sound_classifier" ? "clap-64d-head" : "gemma4");
                    }}
                    className={inputClass}
                  >
                    <option value="vision_yolo26">Own Vision AI (Fine-Tune YOLO26 + ONNX Export)</option>
                    <option value="llm_ollama_gguf">Own Language AI (Unsloth QLoRA GGUF / Custom Ollama)</option>
                    <option value="sound_classifier">Own Sound AI (Fine-Tune Acoustic Classifier Head)</option>
                  </select>
                </Field>
                <Field label="Custom Model Key">
                  <input value={modelKey} onChange={(e) => setModelKey(e.target.value)} required className={inputClass} />
                </Field>
                <Field label="Base Weights / Foundation Model">
                  <input value={baseModel} onChange={(e) => setBaseModel(e.target.value)} required className={inputClass} />
                </Field>
                <div className="flex flex-wrap gap-1.5 -mt-1">
                  {(modelKind === "vision_yolo26"
                    ? ["yolo26l.pt", "yolo26m.pt", "yolo26s.pt", "yolo26n.pt", "yolo26l-seg.pt", "yoloe-26l-seg.pt", "yolov8l-worldv2.pt"]
                    : ["gemma4:26b", "gemma4", "deepseek-r1:14b", "qwen2.5vl:7b", "llama3.3"]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setBaseModel(preset)}
                      className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                        baseModel === preset
                          ? "border-emerald-500 bg-emerald-500/15 text-emerald-500"
                          : "border-token text-secondary-token hover:border-cyan-500/40"
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                {modelKind === "vision_yolo26" ? (
                  <Field label="Training Epochs (5–150)">
                    <input type="number" min={5} max={150} value={epochs} onChange={(e) => setEpochs(Number(e.target.value))} className={inputClass} />
                  </Field>
                ) : (
                  <label className="flex items-center gap-2 text-xs cursor-pointer">
                    <input type="checkbox" checked={useUnsloth} onChange={(e) => setUseUnsloth(e.target.checked)} className="accent-cyan-500" />
                    <span>Use Unsloth 4-bit QLoRA GPU Fine-Tuning (auto-falls back to Ollama Modelfile on CPU)</span>
                  </label>
                )}
                <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
                  <Play className="h-3.5 w-3.5" /> Build &amp; Train Own AI Now
                </button>
              </form>
            ) : (
              <div className="xl:col-span-5">
                <Banner tone="info">Only Admin accounts can launch Own AI Model Factory training jobs.</Banner>
              </div>
            )}

            <div className="xl:col-span-7 space-y-4">
              <div className="surface-elevated rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold">Live Training Jobs ({factoryData.jobs.length})</h3>
                {factoryData.jobs.length === 0 ? (
                  <EmptyState title="No custom training jobs yet" hint="Upload approved photos or SOP manuals, then launch training." />
                ) : (
                  factoryData.jobs.slice(0, 8).map((j) => (
                    <div key={j.jobId} className="rounded-lg border border-token p-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">
                          {j.modelKey} <span className="font-mono text-[10px] text-muted-token">({j.modelKind})</span>
                        </span>
                        <Chip tone={j.status === "COMPLETED" ? "emerald" : j.status === "FAILED" ? "red" : "cyan"}>
                          {j.status} · {j.progressPct}%
                        </Chip>
                      </div>
                      <p className="text-[11px] text-secondary-token">{j.logTail}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="surface-elevated rounded-xl p-4 space-y-2.5">
                <h3 className="text-xs font-bold">Trained Own Models ({factoryData.models.length})</h3>
                {factoryData.models.length === 0 ? (
                  <EmptyState title="No completed custom models yet" />
                ) : (
                  factoryData.models.map((m) => (
                    <div key={m.modelKey} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-token p-2.5 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold truncate">
                          {m.modelKey} <span className="text-muted-token">({m.baseModel})</span>
                        </p>
                        <p className="font-mono text-[10px] text-secondary-token truncate">{m.artifactPath}</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          <Chip tone={m.shadowStatus === "SHADOW_HOLD" ? "amber" : m.shadowStatus === "ROLLED_BACK" ? "cyan" : "emerald"}>
                            Gate: {m.shadowStatus || "PROMOTED"}
                          </Chip>
                          {typeof m.benchmarkDelta === "number" && m.benchmarkDelta !== 0 && (
                            <Chip tone={m.benchmarkDelta >= 0 ? "emerald" : "red"}>
                              Δ mAP50: {m.benchmarkDelta > 0 ? `+${m.benchmarkDelta.toFixed(4)}` : m.benchmarkDelta.toFixed(4)}
                            </Chip>
                          )}
                        </div>
                      </div>
                      {m.isActive ? (
                        <Chip tone="emerald">
                          <CheckCircle2 className="h-3 w-3" /> ACTIVE PRIORITY #0
                        </Chip>
                      ) : (
                        role === "admin" && (
                          <div className="flex gap-1.5">
                            <button type="button" onClick={() => void activateModel(m.modelKey, m.modelKind, "activate")} className={buttonPrimary}>
                              Promote #0
                            </button>
                            <button type="button" onClick={() => void activateModel(m.modelKey, m.modelKind, "rollback")} className={buttonGhost}>
                              Rollback
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUB-TAB 3: AUTONOMOUS CYBER SELF-DEFENSE SHIELD */}
        {subTab === "cyber" && cyberData && (
          <div className="mt-3 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <MetricTile
                label="SHA-256 Audit Chain"
                value={cyberData.auditIntegrity.intact ? "VERIFIED INTACT" : "TAMPER ALERT"}
                hint={`${cyberData.auditIntegrity.checked} cryptographic blocks verified`}
                tone={cyberData.auditIntegrity.intact ? "emerald" : "red"}
              />
              <MetricTile
                label="Quarantined Attacker IPs"
                value={cyberData.blocked.length}
                hint="Honeypot at /api/admin-debug active"
                tone={cyberData.blocked.length > 0 ? "amber" : "emerald"}
              />
              <div className="surface-elevated rounded-xl p-3 flex flex-col justify-between gap-2">
                <p className="text-[11px] text-secondary-token">Defense Verification &amp; DEFCON-1</p>
                {role === "admin" ? (
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runSimulateAttackSelfTest()}
                      className={buttonGhost}
                    >
                      <Activity className="h-3.5 w-3.5 text-cyan-400" /> Simulate Attack Self-Test
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const r = await fetch("/api/alerts/dispatch", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ title: "Alert Channel Verification", message: "Multi-channel dispatcher test from Cyber Shield.", severity: "WARNING" }),
                        });
                        setNotice(r.ok ? "Dispatched live multi-channel alert via SSE / Telegram / Webhook." : "Alert dispatch failed.");
                      }}
                      className={buttonGhost}
                    >
                      Test Alert Dispatch
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleLockdown(!cyberData.lockdownActive)}
                      className={cyberData.lockdownActive ? buttonPrimary : buttonDanger}
                    >
                      {cyberData.lockdownActive ? (
                        <>
                          <Unlock className="h-3.5 w-3.5" /> Release DEFCON-1
                        </>
                      ) : (
                        <>
                          <Lock className="h-3.5 w-3.5" /> DEFCON-1 Lockdown
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <Chip tone={cyberData.lockdownActive ? "red" : "emerald"}>
                    {cyberData.lockdownActive ? "LOCKDOWN ACTIVE" : "NORMAL POSTURE"}
                  </Chip>
                )}
              </div>
            </div>

            {selfTestRes && (
              <div className="surface-elevated rounded-xl p-4 space-y-2 border border-cyan-500/35">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold">Simulate Attack Self-Test Results ({new Date(selfTestRes.ranAt).toLocaleTimeString()})</span>
                  <Chip tone={selfTestRes.ok ? "emerald" : "amber"}>{selfTestRes.ok ? "6/6 PASSED" : "CHECK WARNINGS"}</Chip>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                  {selfTestRes.checks.map((ck) => (
                    <div key={ck.name} className="rounded-lg border border-token p-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{ck.name}</p>
                        <p className="text-[10px] text-secondary-token truncate">{ck.detail}</p>
                      </div>
                      <Chip tone={ck.passed ? "emerald" : "red"}>{ck.passed ? "PASS" : "FAIL"}</Chip>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="surface-elevated rounded-xl p-4 space-y-2">
              <h3 className="text-xs font-bold flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-emerald-500" /> Quarantined IPs ({cyberData.blocked.length})
              </h3>
              {cyberData.blocked.length === 0 ? (
                <p className="text-xs text-muted-token">No active quarantined IPs.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                      <tr>
                        <th className="py-1.5 pr-3">IP Address</th>
                        <th className="py-1.5 pr-3">Reason</th>
                        <th className="py-1.5 pr-3">Strikes</th>
                        <th className="py-1.5 pr-3">Until</th>
                        {role === "admin" && <th className="py-1.5">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-500/15">
                      {cyberData.blocked.map((b) => (
                        <tr key={b.ip}>
                          <td className="py-1.5 pr-3 font-mono font-bold">{b.ip}</td>
                          <td className="py-1.5 pr-3">{b.reason}</td>
                          <td className="py-1.5 pr-3 tabular-nums-mono">{b.strikeCount}</td>
                          <td className="py-1.5 pr-3 font-mono text-[11px]">{b.blockedUntil}</td>
                          {role === "admin" && (
                            <td className="py-1.5">
                              <button type="button" onClick={() => void unbanIp(b.ip)} className={buttonGhost}>
                                Unban
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="surface-elevated rounded-xl p-4 space-y-2">
              <h3 className="text-xs font-bold">Blocked Attacks, OWASP Prompt Injections &amp; Stream Spoofs ({cyberData.events.length})</h3>
              {cyberData.events.length === 0 ? (
                <p className="text-xs text-muted-token">No cyber attack events logged yet.</p>
              ) : (
                <div className="overflow-x-auto max-h-[280px] overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                      <tr>
                        <th className="py-1.5 pr-3">Time</th>
                        <th className="py-1.5 pr-3">Severity</th>
                        <th className="py-1.5 pr-3">Attack Type</th>
                        <th className="py-1.5 pr-3">Source IP</th>
                        <th className="py-1.5 pr-3">Endpoint</th>
                        <th className="py-1.5">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-500/15">
                      {cyberData.events.map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-1.5 pr-3 font-mono text-[11px]">{new Date(ev.createdAt).toLocaleTimeString()}</td>
                          <td className="py-1.5 pr-3">
                            <Chip tone={ev.severity === "CRITICAL" ? "red" : "amber"}>{ev.severity}</Chip>
                          </td>
                          <td className="py-1.5 pr-3 font-semibold">{ev.attackType}</td>
                          <td className="py-1.5 pr-3 font-mono">{ev.sourceIp}</td>
                          <td className="py-1.5 pr-3 text-secondary-token">{ev.endpoint}</td>
                          <td className="py-1.5"><Chip tone="emerald">{ev.actionTaken}</Chip></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
