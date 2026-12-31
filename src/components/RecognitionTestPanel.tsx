"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ScanFace,
  Sparkles,
  Upload,
} from "lucide-react";
import { Banner, Chip, EmptyState, MetricTile, Panel, buttonGhost, buttonPrimary } from "@/components/ui";

interface RecognizedFace {
  index: number;
  entity_id: string;
  name: string;
  role_or_subcategory: string;
  status: "Identified" | "Unknown";
  similarity: number;
  second_similarity: number;
  match_pct: number;
  det_score: number;
  box: number[];
  ref_image: string;
  crop_base64: string;
}

interface RecognitionResult {
  ok: boolean;
  engine: string;
  engine_ready: boolean;
  embedding_dim: number;
  threshold_used: number;
  enrolled_with_matching_dim: number;
  image_size: { width: number; height: number };
  faces_detected: number;
  faces_identified: number;
  faces: RecognizedFace[];
  annotated_base64?: string;
  ground_truth?: {
    total_detected?: number;
    detections?: Array<{ label: string; name: string; sap_id: string; role: string; status: string }>;
  };
  error?: string;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(new Error("Could not read photo."));
    r.readAsDataURL(file);
  });
}

export function RecognitionTestPanel() {
  const [engineInfo, setEngineInfo] = useState<{
    face_engine?: string;
    face_engine_ready?: boolean;
    face_embedding_dim?: number;
    count?: number;
    face_load_error?: string | null;
  } | null>(null);
  const [threshold, setThreshold] = useState(0.36);
  const [multiscale, setMultiscale] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reindexing, setReindexing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<RecognitionResult | null>(null);

  const loadEngine = useCallback(async () => {
    try {
      const res = await fetch("/api/universal/gallery", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as {
          face_engine?: string;
          face_engine_ready?: boolean;
          face_embedding_dim?: number;
          count?: number;
          face_load_error?: string | null;
          default_similarity_threshold?: number;
        };
        setEngineInfo(d);
        if (typeof d.default_similarity_threshold === "number") {
          setThreshold(d.default_similarity_threshold);
        }
      }
    } catch {
      /* bridge offline */
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadEngine(), 0);
    return () => clearTimeout(t);
  }, [loadEngine]);

  const runTest = async (payload: { image_base64?: string; sample?: string }) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/universal/gallery/recognize-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          threshold,
          multiscale,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RecognitionResult & { detail?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || data.detail || `Recognition test failed (HTTP ${res.status}).`);
      }
      setResult(data);
      setNotice(
        `Detected ${data.faces_detected} face(s) — identified ${data.faces_identified} using ${data.engine} (threshold ${data.threshold_used}).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Recognition test failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (file: File | null) => {
    if (!file) return;
    try {
      const b64 = await fileToDataUrl(file);
      await runTest({ image_base64: b64 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read uploaded image.");
    }
  };

  const handleReindex = async () => {
    setReindexing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/universal/gallery/reindex-datasets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: true }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        people_processed?: number;
        total_photos?: number;
        faces_embedded?: number;
        engine?: string;
        embedding_dim?: number;
        error?: string;
        detail?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || data.detail || `Re-index failed (HTTP ${res.status}).`);
      }
      setNotice(
        `Re-indexed ${data.people_processed} people (${data.faces_embedded}/${data.total_photos} photos embedded at ${data.embedding_dim}-D) using ${data.engine}.`,
      );
      await loadEngine();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Dataset re-index failed.");
    } finally {
      setReindexing(false);
    }
  };

  return (
    <div className="space-y-4">
      <Panel
        title="Multi-Person Face Recognition Test"
        subtitle="Upload any single or group photo to verify separate per-person detection with Name, ID, Match %, and raw cosine similarity."
        icon={<ScanFace className="h-4 w-4 text-emerald-500" />}
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={reindexing || busy}
              onClick={() => void handleReindex()}
              className={buttonGhost}
            >
              {reindexing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Re-index Dataset Folders
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runTest({ sample: "IMG_0472" })}
              className={buttonGhost}
            >
              <Sparkles className="h-3.5 w-3.5 text-cyan-500" />
              Test Sample Group (IMG_0472)
            </button>
            <label className={buttonPrimary}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload Test Photo
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  void handleUpload(f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <MetricTile
            label="Face Engine"
            value={engineInfo?.face_engine_ready ? "InsightFace 512-D" : "Fallback / Offline"}
            hint={engineInfo?.face_engine || "Checking Python bridge…"}
            tone={engineInfo?.face_engine_ready ? "emerald" : "amber"}
          />
          <MetricTile
            label="Enrolled People"
            value={engineInfo?.count ?? 0}
            hint={`Embedding dim: ${engineInfo?.face_embedding_dim ?? "—"}`}
            tone="cyan"
          />
          <MetricTile
            label="Last Test Faces"
            value={result ? `${result.faces_identified} / ${result.faces_detected}` : "—"}
            hint="Identified / detected"
          />
          <div className="surface-elevated rounded-xl p-3 flex flex-col justify-between">
            <label className="text-[10px] font-bold uppercase tracking-wider text-muted-token">
              Match Threshold ({threshold.toFixed(2)})
            </label>
            <input
              type="range"
              min={0.2}
              max={0.85}
              step={0.02}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="mt-1 accent-cyan-500"
            />
            <label className="mt-1 inline-flex items-center gap-1.5 text-[10px] text-secondary-token cursor-pointer">
              <input
                type="checkbox"
                checked={multiscale}
                onChange={(e) => setMultiscale(e.target.checked)}
                className="accent-cyan-500"
              />
              Multi-scale group scan (640 + 1024)
            </label>
          </div>
        </div>

        {engineInfo?.face_load_error && (
          <div className="mt-3">
            <Banner tone="warning">
              InsightFace warning: {engineInfo.face_load_error}
            </Banner>
          </div>
        )}
        {error && (
          <div className="mt-3">
            <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>
          </div>
        )}
        {notice && (
          <div className="mt-3">
            <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>
          </div>
        )}
      </Panel>

      {!result ? (
        <EmptyState
          title="No recognition test run yet"
          hint="Click 'Upload Test Photo' or 'Test Sample Group (IMG_0472)' to inspect every detected face separately."
        />
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          <div className="xl:col-span-7 surface-card rounded-xl p-3">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-muted-token">
              Annotated Result ({result.image_size.width}×{result.image_size.height}) · {result.engine}
            </p>
            {result.annotated_base64 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={result.annotated_base64}
                alt="Annotated recognition test result"
                className="w-full max-h-[560px] object-contain rounded-lg bg-slate-950"
              />
            )}
          </div>

          <div className="xl:col-span-5 surface-card rounded-xl p-3 space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-token">
              Detected People ({result.faces.length}) — Separate Per-Face Matches
            </p>
            {result.faces.length === 0 ? (
              <p className="text-xs text-secondary-token py-4">No faces detected in this image.</p>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {result.faces.map((f) => {
                  const ok = f.status === "Identified";
                  return (
                    <div
                      key={f.index}
                      className={`flex items-center gap-3 rounded-lg border p-2 ${
                        ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/40 bg-amber-500/5"
                      }`}
                    >
                      {f.crop_base64 ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={f.crop_base64}
                          alt={f.name}
                          className="h-14 w-14 shrink-0 rounded-lg object-cover border border-token bg-slate-950"
                        />
                      ) : (
                        <div className="h-14 w-14 shrink-0 rounded-lg border border-token grid place-items-center bg-slate-900">
                          <ScanFace className="h-5 w-5 text-muted-token" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate font-bold text-primary-token">{f.name}</p>
                          <Chip tone={ok ? "emerald" : "amber"}>
                            {ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertCircle className="h-3 w-3" />}
                            {f.match_pct}%
                          </Chip>
                        </div>
                        <p className="font-mono text-[10.5px] text-secondary-token">
                          ID: {f.entity_id} · cos={f.similarity.toFixed(3)} · 2nd={f.second_similarity.toFixed(3)}
                        </p>
                        <p className="text-[10px] text-muted-token">
                          Det conf: {Math.round(f.det_score * 100)}% · Box [{f.box.map((v) => Math.round(v)).join(", ")}]
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {result.ground_truth?.detections && (() => {
              const detectedIds = new Set(
                result.faces.filter((f) => f.status === "Identified").map((f) => f.entity_id),
              );
              const expectedKnown = result.ground_truth.detections.filter(
                (gt) => gt.sap_id && gt.sap_id !== "UNKNOWN" && gt.status.toLowerCase() !== "unknown",
              );
              const missed = expectedKnown.filter((gt) => !detectedIds.has(gt.sap_id));
              const found = expectedKnown.length - missed.length;
              const accPct = expectedKnown.length > 0 ? Math.round((found / expectedKnown.length) * 100) : 0;
              return (
                <div className="mt-3 border-t border-token pt-2.5 space-y-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-token">
                    Measured Accuracy vs Reference ({found}/{expectedKnown.length} known matched · {accPct}%)
                  </p>
                  <ul className="space-y-0.5 text-[10.5px] text-secondary-token">
                    {result.ground_truth.detections.map((gt) => {
                      const hit = detectedIds.has(gt.sap_id);
                      return (
                        <li key={gt.label} className={hit ? "text-emerald-600 dark:text-emerald-400" : "text-secondary-token"}>
                          <strong>{gt.name}</strong> ({gt.sap_id}) — {hit ? "MATCHED" : gt.status}
                        </li>
                      );
                    })}
                  </ul>
                  {missed.length > 0 && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[10.5px] text-amber-700 dark:text-amber-300">
                      <strong>Missed known people ({missed.length}):</strong>{" "}
                      {missed.map((m) => `${m.name} (${m.sap_id})`).join(", ")}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
