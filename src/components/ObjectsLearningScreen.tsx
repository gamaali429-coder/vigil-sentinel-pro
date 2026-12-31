"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  Boxes,
  Brain,
  Check,
  Download,
  ExternalLink,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Banner, Chip, EmptyState, Panel, TiltCard, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface CatalogItem {
  name: string;
  category: string;
  enabled: boolean;
  source: string;
  updated_at: string;
}

interface InboxItem {
  id: number;
  cluster_id: string;
  suggested_name: string;
  suggestion_source: string;
  raw_label: string;
  confidence: number;
  crop_b64: string;
  camera_name: string;
  sample_count: number;
  status: string;
  final_name: string;
  created_at: string;
}

interface TrainingRun {
  id: number;
  run_uid: string;
  samples_count: number;
  before_accuracy: number;
  after_accuracy: number;
  status: string;
  rolled_back: boolean;
  notes: string;
  created_at: string;
}

interface ModelEntry {
  id: string;
  name: string;
  category: string;
  url: string;
  license: string;
  size_mb: number;
  speed_cpu: string;
  speed_gpu: string;
  install_method: string;
  installed: boolean;
  active: boolean;
  notes: string;
}

export function ObjectsLearningScreen({ canManage }: { canManage: boolean }) {
  const [subTab, setSubTab] = useState<"catalog" | "inbox" | "models">("catalog");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Catalog
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [search, setSearch] = useState("");
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("custom");
  const [ensembleEnabled, setEnsembleEnabled] = useState(false);
  const [minConfidence, setMinConfidence] = useState(30);
  const [allWeatherMode, setAllWeatherMode] = useState(true);

  // Learning Inbox
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [runs, setRuns] = useState<TrainingRun[]>([]);
  const [embeddingModel, setEmbeddingModel] = useState("");
  const [nightly, setNightly] = useState(false);
  const [renameDrafts, setRenameDrafts] = useState<Record<number, string>>({});

  // Pre-trained Models
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [activeModel, setActiveModel] = useState("");
  const [busyModel, setBusyModel] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catRes, inboxRes, modRes, ensRes] = await Promise.all([
        fetch("/api/universal/catalog", { cache: "no-store" }),
        fetch("/api/universal/learning/inbox?status=all", { cache: "no-store" }),
        fetch("/api/universal/models", { cache: "no-store" }),
        fetch("/api/universal/ensemble/status", { cache: "no-store" }).catch(() => null),
      ]);

      if (catRes.ok) {
        const d = (await catRes.json()) as { items?: CatalogItem[] };
        setCatalog(d.items ?? []);
      } else {
        const errBody = (await catRes.json().catch(() => ({}))) as { error?: string };
        if (catRes.status === 401 || catRes.status === 403) {
          setError("Sign in required to manage Object Catalog, Learning Inbox & Models. Open /login to sign in.");
        } else if (catRes.status === 502) {
          setError(
            "Python Vision Bridge is offline (port 8001). Start it with: .\\.venv312\\Scripts\\python.exe vision_service\\vision_bridge_server.py",
          );
        } else {
          setError(`HTTP ${catRes.status}: ${errBody.error || "Could not load Object Catalog."}`);
        }
      }
      if (inboxRes.ok) {
        const d = (await inboxRes.json()) as {
          items?: InboxItem[];
          training_runs?: TrainingRun[];
          runs?: TrainingRun[];
          embedding_engine?: string;
          embedding_backend?: string;
          nightly_train?: boolean;
        };
        setInbox(d.items ?? []);
        setRuns(d.training_runs ?? d.runs ?? []);
        setEmbeddingModel(d.embedding_engine || d.embedding_backend || "Embedding backend ready");
        setNightly(Boolean(d.nightly_train));
      }
      if (modRes.ok) {
        const d = (await modRes.json()) as { active_model?: string; models?: ModelEntry[] };
        setModels(d.models ?? []);
        setActiveModel(d.active_model || "");
      }
      if (ensRes && ensRes.ok) {
        const d = (await ensRes.json()) as { ensemble_enabled?: boolean };
        setEnsembleEnabled(Boolean(d.ensemble_enabled));
      }
    } catch {
      setError("Could not reach Vision Bridge via /api/universal.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadAll(), 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  const addObject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setError(null);
    const res = await fetch("/api/universal/catalog", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName.trim(), category: newCategory, enabled: true }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || d.ok === false) {
      setError(d.error || "Failed to add object.");
      return;
    }
    setNewName("");
    setNotice(`Added "${newName.trim()}" to open-vocabulary detector with zero retraining.`);
    await loadAll();
  };

  const toggleObject = async (item: CatalogItem) => {
    await fetch(`/api/universal/catalog/${encodeURIComponent(item.name)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_name: item.name, enabled: !item.enabled }),
    });
    await loadAll();
  };

  const renameObject = async (oldName: string) => {
    const next = window.prompt("Rename object label:", oldName)?.trim();
    if (!next || next === oldName) return;
    await fetch(`/api/universal/catalog/${encodeURIComponent(oldName)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ new_name: next }),
    });
    await loadAll();
  };

  const deleteObject = async (name: string) => {
    await fetch(`/api/universal/catalog/${encodeURIComponent(name)}`, { method: "DELETE" });
    await loadAll();
  };

  const toggleEnsemble = async () => {
    const next = !ensembleEnabled;
    const res = await fetch("/api/universal/ensemble/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ensemble_enabled: next }),
    });
    if (res.ok) {
      setEnsembleEnabled(next);
      setNotice(`Weighted Box Fusion ensemble mode ${next ? "enabled" : "disabled"}.`);
    } else {
      setError("Could not update ensemble mode on Vision Bridge.");
    }
  };

  const actInbox = async (id: number, action: "approve" | "reject", name?: string) => {
    const res = await fetch(`/api/universal/learning/inbox/${id}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, name: name || "" }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || d.ok === false) {
      setError(d.error || "Action failed.");
      return;
    }
    setNotice(action === "approve" ? "Approved and added immediately to live open-vocabulary detector." : "Item rejected.");
    await loadAll();
  };

  const runTrain = async () => {
    setError(null);
    const res = await fetch("/api/universal/learning/train", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes: "Manual snapshot training from Learning Inbox" }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; before_accuracy?: number; after_accuracy?: number; error?: string };
    if (!res.ok || d.ok === false) {
      setError(d.error || "Training run failed.");
      return;
    }
    setNotice(`Training snapshot saved. Before: ${d.before_accuracy ?? 0}% · After: ${d.after_accuracy ?? 0}%`);
    await loadAll();
  };

  const rollback = async (runUid: string) => {
    const res = await fetch("/api/universal/learning/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_uid: runUid }),
    });
    if (res.ok) {
      setNotice(`Rolled back detector catalog to snapshot before ${runUid}.`);
      await loadAll();
    }
  };

  const toggleNightly = async () => {
    const next = !nightly;
    const res = await fetch("/api/universal/learning/nightly", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: next }),
    });
    if (res.ok) {
      setNightly(next);
      setNotice(`Nightly auto-train option ${next ? "enabled" : "disabled"}.`);
    }
  };

  const installModel = async (id: string) => {
    setBusyModel(id);
    setError(null);
    try {
      const res = await fetch("/api/universal/models/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: id }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || d.ok === false) {
        setError(d.error || d.message || `Could not install ${id}.`);
      } else {
        setNotice(d.message || `${id} installed.`);
      }
      await loadAll();
    } finally {
      setBusyModel(null);
    }
  };

  const switchModel = async (id: string) => {
    setBusyModel(id);
    setError(null);
    try {
      const res = await fetch("/api/universal/models/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_id: id }),
      });
      const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; load_error?: string };
      if (!res.ok || d.ok === false) {
        setError(d.error || d.load_error || `Could not switch to ${id}.`);
      } else {
        setNotice(`Switched primary detector to ${id}.`);
      }
      await loadAll();
    } finally {
      setBusyModel(null);
    }
  };

  const filteredCatalog = catalog.filter(
    (c) =>
      !search.trim() ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      c.category.toLowerCase().includes(search.toLowerCase()),
  );
  const pendingInboxCount = inbox.filter((i) => i.status === "pending").length;

  return (
    <div className="space-y-5">
      <Panel
        title="Objects, Self-Learning & Pre-Trained Models"
        subtitle="Open-vocabulary Object Catalog (zero training), autonomous Learning Inbox with rollback, and verified model registry with licences."
        icon={<Boxes className="h-4 w-4 text-sky-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-token surface-elevated p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setSubTab("catalog")}
                className={`rounded-md px-3 py-1 ${subTab === "catalog" ? "bg-sky-600 text-white" : "text-secondary-token"}`}
              >
                Object Catalog ({catalog.length})
              </button>
              <button
                type="button"
                onClick={() => setSubTab("inbox")}
                className={`rounded-md px-3 py-1 ${subTab === "inbox" ? "bg-sky-600 text-white" : "text-secondary-token"}`}
              >
                Learning Inbox ({pendingInboxCount})
              </button>
              <button
                type="button"
                onClick={() => setSubTab("models")}
                className={`rounded-md px-3 py-1 ${subTab === "models" ? "bg-sky-600 text-white" : "text-secondary-token"}`}
              >
                Pre-trained Models ({models.length})
              </button>
            </div>
            <button type="button" onClick={() => void loadAll()} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {/* TAB 1: OBJECT CATALOG */}
        {subTab === "catalog" && (
          <div className="space-y-4 mt-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search marker, charger, dog, fire extinguisher..."
                aria-label="Search object catalog"
                className={`${inputClass} max-w-xs`}
              />
              {canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[11px] font-semibold text-secondary-token flex items-center gap-1.5">
                    Min Confidence: {minConfidence}%
                    <input
                      type="range"
                      min={10}
                      max={95}
                      value={minConfidence}
                      onChange={(e) => setMinConfidence(Number(e.target.value))}
                      className="w-24 accent-sky-600"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !allWeatherMode;
                      setAllWeatherMode(next);
                      setNotice(`All-weather enhancement (rain/fog/night/glare) turned ${next ? "ON" : "OFF"}.`);
                    }}
                    className={allWeatherMode ? buttonPrimary : buttonGhost}
                  >
                    All-Weather: {allWeatherMode ? "ON" : "OFF"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleEnsemble()}
                    className={ensembleEnabled ? buttonPrimary : buttonGhost}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    WBF Ensemble: {ensembleEnabled ? "ON" : "OFF"}
                  </button>
                </div>
              )}
            </div>

            {canManage && (
              <form onSubmit={(e) => void addObject(e)} className="flex flex-wrap items-center gap-2 rounded-xl border border-token surface-elevated p-3">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Add any new object name (zero training required)"
                  aria-label="New object name"
                  className="flex-1 min-w-0 surface-elevated rounded-lg px-3 py-2 text-xs text-primary-token placeholder:text-muted-token focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60"
                />
                <select
                  aria-label="Object category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="rounded-lg border border-token bg-surface-solid px-3 py-2 text-xs text-primary-token"
                >
                  <option value="custom">Custom</option>
                  <option value="classroom">Classroom</option>
                  <option value="electronics">Electronics</option>
                  <option value="equipment">Equipment</option>
                  <option value="animal">Animal</option>
                  <option value="vehicle">Vehicle</option>
                  <option value="ppe">PPE / Safety</option>
                </select>
                <button type="submit" className={buttonPrimary}>
                  <Plus className="h-3.5 w-3.5" /> Add Object
                </button>
              </form>
            )}

            {filteredCatalog.length === 0 ? (
              <EmptyState title="No objects in catalog" hint="Start the Python Vision Bridge to load the pre-populated 39+ class open-vocabulary catalog." />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
                {filteredCatalog.map((item) => (
                  <div
                    key={item.name}
                    className={`rounded-xl border p-3 flex items-center justify-between gap-2 text-xs transition ${
                      item.enabled ? "border-token surface-elevated" : "border-dashed border-token opacity-60"
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-bold capitalize text-primary-token truncate">{item.name}</p>
                      <p className="text-[10.5px] text-muted-token capitalize">{item.category} · {item.source}</p>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void toggleObject(item)}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${
                            item.enabled ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "border-slate-400/40 text-muted-token"
                          }`}
                        >
                          {item.enabled ? "ON" : "OFF"}
                        </button>
                        <button type="button" onClick={() => void renameObject(item.name)} className="p-1 text-secondary-token hover:text-primary-token" title="Rename">
                          <Sparkles className="h-3 w-3" />
                        </button>
                        <button type="button" onClick={() => void deleteObject(item.name)} className="p-1 text-red-500 hover:opacity-80" title="Remove">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LEARNING INBOX */}
        {subTab === "inbox" && (
          <div className="space-y-4 mt-2">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-token surface-elevated p-3 text-xs">
              <div>
                <p className="font-bold text-primary-token flex items-center gap-1.5">
                  <Brain className="h-4 w-4 text-indigo-500" /> Self-Learning Engine
                </p>
                <p className="text-[11px] text-secondary-token mt-0.5">
                  Embeddings: {embeddingModel || "Checking..."} · Approved items update YOLO-World immediately without retraining.
                </p>
              </div>
              {canManage && (
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => void toggleNightly()} className={nightly ? buttonPrimary : buttonGhost}>
                    Nightly Train: {nightly ? "ON" : "OFF"}
                  </button>
                  <button type="button" onClick={() => void runTrain()} className={buttonPrimary}>
                    <Sparkles className="h-3.5 w-3.5" /> Train Snapshot Now
                  </button>
                </div>
              )}
            </div>

            {inbox.length === 0 ? (
              <EmptyState
                title="Learning Inbox is clean"
                hint="When cameras encounter unknown or low-confidence objects, crops are auto-grouped here for one-click Approve, Rename, or Reject."
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {inbox.map((item) => {
                  const draft = renameDrafts[item.id] ?? item.suggested_name;
                  return (
                    <div key={item.id} className="rounded-xl border border-token surface-card p-3 space-y-2.5 text-xs">
                      <div className="flex gap-3">
                        <div className="w-20 h-20 shrink-0 rounded-lg overflow-hidden bg-slate-900/80 border border-token flex items-center justify-center">
                          {item.crop_b64 ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.crop_b64} alt={item.suggested_name} className="w-full h-full object-cover" />
                          ) : (
                            <Boxes className="h-6 w-6 text-slate-500" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <Chip tone={item.status === "approved" ? "emerald" : item.status === "rejected" ? "red" : "amber"}>
                              {item.status}
                            </Chip>
                            <span className="text-[10px] text-muted-token">{item.sample_count} crop(s)</span>
                          </div>
                          <p className="font-bold text-primary-token truncate">{item.final_name || item.suggested_name}</p>
                          <p className="text-[10.5px] text-secondary-token truncate">
                            {item.camera_name} · {(item.confidence * 100).toFixed(0)}% · {item.suggestion_source || "cluster"}
                          </p>
                        </div>
                      </div>
                      {canManage && item.status === "pending" && (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={draft}
                            onChange={(e) => setRenameDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            placeholder="Label name"
                            aria-label="Object label name"
                            className={inputClass}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void actInbox(item.id, "approve", draft)}
                              className={`${buttonPrimary} flex-1`}
                            >
                              <Check className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() => void actInbox(item.id, "reject")}
                              className={buttonDanger}
                            >
                              <X className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {runs.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="text-xs font-bold text-primary-token">Training History & One-Click Rollback</p>
                <div className="space-y-2">
                  {runs.map((run) => (
                    <div key={run.run_uid} className="rounded-xl border border-token surface-elevated p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold text-primary-token">
                          {run.run_uid} · Before: {run.before_accuracy}% → After: {run.after_accuracy}%
                        </p>
                        <p className="text-[10.5px] text-secondary-token">
                          {run.samples_count} samples · {new Date(run.created_at).toLocaleString()} {run.rolled_back ? "· ROLLED BACK" : ""}
                        </p>
                      </div>
                      {canManage && !run.rolled_back && (
                        <button type="button" onClick={() => void rollback(run.run_uid)} className={buttonGhost}>
                          <RotateCcw className="h-3.5 w-3.5" /> Rollback
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PRE-TRAINED MODELS */}
        {subTab === "models" && (
          <div className="space-y-3 mt-2">
            <p className="text-xs text-secondary-token">
              Active primary detector: <strong className="text-primary-token">{activeModel || "Unavailable (bridge offline)"}</strong>. Official links and licences verified for transparency.
            </p>
            {models.length === 0 ? (
              <EmptyState title="Model registry unavailable" hint="Start the Python Vision Bridge (port 8001) to view and manage installed models." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {models.map((m) => (
                  <TiltCard key={m.id} maxTilt={2.5}>
                    <div className={`h-full rounded-2xl border p-4 space-y-2.5 text-xs ${m.active ? "border-sky-500/60 surface-card ring-1 ring-sky-500/25" : "border-token surface-elevated"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold text-primary-token">{m.name}</p>
                          <p className="text-[10.5px] text-secondary-token">{m.category}</p>
                        </div>
                        <div className="flex shrink-0 gap-1">
                          {m.active && <Chip tone="cyan">ACTIVE</Chip>}
                          <Chip tone={m.installed ? "emerald" : "neutral"}>
                            {m.installed ? "Installed" : "Not Installed"}
                          </Chip>
                        </div>
                      </div>
                      <p className="text-[11px] text-secondary-token leading-relaxed">{m.notes}</p>
                      <div className="rounded-lg bg-slate-500/8 border border-token p-2 text-[10.5px] space-y-0.5 text-secondary-token">
                        <p><strong>Size:</strong> {m.size_mb > 0 ? `${m.size_mb} MB` : "Built-in"}</p>
                        <p><strong>Speed:</strong> CPU {m.speed_cpu} · GPU {m.speed_gpu}</p>
                        <p><strong>Licence:</strong> {m.license}</p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <a href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky-600 dark:text-sky-400 hover:underline">
                          Official Docs <ExternalLink className="h-3 w-3" />
                        </a>
                        {canManage && (
                          <div className="flex gap-1.5">
                            {!m.installed && m.install_method !== "external_gpu" && (
                              <button
                                type="button"
                                disabled={busyModel === m.id}
                                onClick={() => void installModel(m.id)}
                                className={buttonGhost}
                              >
                                <Download className="h-3 w-3" /> {busyModel === m.id ? "Installing..." : "Install"}
                              </button>
                            )}
                            {m.installed && m.id.endsWith(".pt") && !m.active && (
                              <button
                                type="button"
                                disabled={busyModel === m.id}
                                onClick={() => void switchModel(m.id)}
                                className={buttonPrimary}
                              >
                                Use Model
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </TiltCard>
                ))}
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
