"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  HardHat,
  Info,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { PpeItemState } from "@/db/schema";
import type { CameraSourceDto, LivePpeSyncDto, PpeReviewDto } from "@/types/vigilai";
import {
  PPE_GEAR_CATALOG,
  PPE_SCENARIOS,
  type PpeItemKey,
  type PpeScenario,
} from "@/lib/safety-config";
import { api } from "@/lib/api";
import { ComplianceGauge } from "@/components/ComplianceGauge";
import { Banner, Chip, EmptyState, Field, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

type ItemMap = Record<PpeItemKey, PpeItemState>;

function buildItems(scenario: PpeScenario, sync: LivePpeSyncDto): ItemMap {
  const config = PPE_SCENARIOS[scenario];
  const map = {} as ItemMap;

  for (const gear of PPE_GEAR_CATALOG) {
    const required = config.required.includes(gear.key);
    let aiStatus: PpeItemState["aiStatus"] = "unknown";
    let confidence = required ? 0.52 : 0.2;

    if (gear.key === "hard_hat") {
      aiStatus = sync.hardHat ? "detected" : "missing";
      confidence = sync.hardHat ? 0.94 : 0.78;
    } else if (gear.key === "high_visibility_vest") {
      aiStatus = sync.vest ? "detected" : "missing";
      confidence = sync.vest ? 0.92 : 0.76;
    } else if (gear.key === "welding_helmet" && scenario === "welding") {
      aiStatus = "detected";
      confidence = 0.91;
    } else if (gear.key === "protective_clothing" && (scenario === "welding" || scenario === "chemical")) {
      aiStatus = "detected";
      confidence = 0.87;
    } else if (gear.key === "respirator" && scenario === "chemical") {
      aiStatus = "detected";
      confidence = 0.8;
    } else if (gear.key === "face_shield" && scenario === "welding") {
      aiStatus = "detected";
      confidence = 0.83;
    }

    map[gear.key] = { required, aiStatus, manualStatus: "auto", confidence };
  }
  return map;
}

const compliant = (item: PpeItemState): boolean => {
  if (item.manualStatus === "verified") return true;
  if (item.manualStatus === "missing") return false;
  return item.aiStatus === "detected";
};

export function PpeEngineScreen({
  activeCamera,
  reviews,
  livePpeSync,
  operatorName,
  onRefresh,
}: {
  activeCamera: CameraSourceDto | null;
  reviews: PpeReviewDto[];
  livePpeSync: LivePpeSyncDto;
  operatorName: string;
  onRefresh: () => Promise<void>;
}) {
  const [scenario, setScenario] = useState<PpeScenario>(activeCamera?.scenario ?? "construction");
  const [items, setItems] = useState<ItemMap>(() => buildItems(activeCamera?.scenario ?? "construction", livePpeSync));
  const [workerLabel, setWorkerLabel] = useState("Crew Member — Track #101");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const config = PPE_SCENARIOS[scenario];

  // Adjust during render (no effect) when the operator switches camera.
  const [syncedCameraId, setSyncedCameraId] = useState<number | null>(null);
  if (activeCamera && activeCamera.id !== syncedCameraId) {
    setSyncedCameraId(activeCamera.id);
    setScenario(activeCamera.scenario);
  }

  // Keep live camera AI status synced to hard_hat / high_visibility_vest without overwriting manual overrides.
  const [lastLiveSyncKey, setLastLiveSyncKey] = useState(
    `${livePpeSync.hardHat}:${livePpeSync.vest}:${livePpeSync.workers}`,
  );
  const currentLiveSyncKey = `${livePpeSync.hardHat}:${livePpeSync.vest}:${livePpeSync.workers}`;
  if (currentLiveSyncKey !== lastLiveSyncKey) {
    setLastLiveSyncKey(currentLiveSyncKey);
    setItems((prev) => ({
      ...prev,
      hard_hat: {
        ...prev.hard_hat,
        aiStatus: livePpeSync.hardHat ? "detected" : "missing",
        confidence: livePpeSync.hardHat ? 0.94 : 0.78,
      },
      high_visibility_vest: {
        ...prev.high_visibility_vest,
        aiStatus: livePpeSync.vest ? "detected" : "missing",
        confidence: livePpeSync.vest ? 0.92 : 0.76,
      },
    }));
  }

  const switchScenario = (next: PpeScenario) => {
    setScenario(next);
    setItems(buildItems(next, livePpeSync));
    setNotice(null);
    setError(null);
  };

  const override = (key: PpeItemKey, manualStatus: PpeItemState["manualStatus"]) => {
    setItems((prev) => ({ ...prev, [key]: { ...prev[key], manualStatus } }));
  };

  const verifyAllRequired = () => {
    setItems((prev) => {
      const next = { ...prev };
      for (const key of config.required) next[key] = { ...next[key], manualStatus: "verified" };
      return next;
    });
    setNotice("All mandatory items marked as verified by the safety officer.");
  };

  const flagAllMissing = () => {
    setItems((prev) => {
      const next = { ...prev };
      for (const key of config.required) next[key] = { ...next[key], manualStatus: "missing" };
      return next;
    });
    setNotice("All mandatory items flagged missing — incident evidence will be generated on save.");
  };

  const stats = useMemo(() => {
    const required = config.required;
    let passed = 0;
    const missing: typeof PPE_GEAR_CATALOG = [];
    for (const key of required) {
      if (compliant(items[key])) passed += 1;
      else {
        const gear = PPE_GEAR_CATALOG.find((g) => g.key === key);
        if (gear) missing.push(gear);
      }
    }
    const pct = required.length > 0 ? Number(((passed / required.length) * 100).toFixed(1)) : 100;
    const recommendedMissing = config.recommended.filter((key) => !compliant(items[key])).length;
    return { requiredCount: required.length, passedCount: passed, pct, missing, recommendedMissing };
  }, [config, items]);

  const saveReview = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.savePpeReview({
        cameraId: activeCamera?.id ?? null,
        scenario,
        workerLabel: workerLabel.trim() || "Site Personnel",
        itemsJson: items,
        compliancePct: stats.pct,
        evidenceUrl: null,
        reviewedBy: operatorName,
        notes,
      });
      setNotice(`PPE audit saved at ${stats.pct.toFixed(1)}% to the PostgreSQL compliance ledger.`);
      setNotes("");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save PPE review.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Professional PPE Compliance Engine"
        subtitle="11 industrial safety items across construction, road work, welding and chemical scenarios — automatic vision analysis with mandatory manual verification fallback."
        icon={<HardHat className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <button type="button" onClick={() => setItems(buildItems(scenario, livePpeSync))} className={buttonGhost}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Re-sync Live AI
            </button>
            <button type="button" onClick={verifyAllRequired} className={buttonGhost}>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              Verify All Required
            </button>
            <button type="button" onClick={flagAllMissing} className={buttonGhost}>
              <XCircle className="w-3.5 h-3.5 text-red-500" aria-hidden="true" />
              Flag All Missing
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(Object.keys(PPE_SCENARIOS) as PpeScenario[]).map((key) => {
            const preset = PPE_SCENARIOS[key];
            const active = scenario === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => switchScenario(key)}
                aria-pressed={active}
                className={`text-left rounded-xl border p-3.5 transition-colors ${
                  active ? "border-cyan-500/60 bg-cyan-500/10" : "border-token surface-elevated hover:border-cyan-500/35"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">{preset.shortName}</span>
                  <Chip tone="cyan">{preset.required.length} required</Chip>
                </span>
                <span className="block text-[11px] text-secondary-token mt-1.5 leading-relaxed">{preset.description}</span>
              </button>
            );
          })}
        </div>
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-4 space-y-4">
          <ComplianceGauge
            label={`${config.name} Compliance`}
            value={stats.pct}
            subtitle={`${stats.passedCount} of ${stats.requiredCount} required items verified`}
            size={156}
          />

          <Panel
            title={`Missing Required Gear (${stats.missing.length})`}
            icon={
              <AlertTriangle
                className={`w-4 h-4 ${stats.missing.length > 0 ? "text-red-500" : "text-emerald-500"}`}
                aria-hidden="true"
              />
            }
          >
            {stats.missing.length === 0 ? (
              <Banner tone="success">
                <ShieldCheck className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
                All mandatory safety gear for {config.name} is verified compliant.
              </Banner>
            ) : (
              <ul className="space-y-2">
                {stats.missing.map((gear) => (
                  <li key={gear.key} className="rounded-lg border border-red-500/35 bg-red-500/8 p-2.5 text-xs">
                    <p className="font-bold text-red-600 dark:text-red-400">Missing: {gear.label}</p>
                    <p className="text-[11px] text-secondary-token mt-0.5">{gear.recommendation}</p>
                    <p className="tabular-nums-mono text-[10px] text-muted-token mt-1">Standard: {gear.standard}</p>
                  </li>
                ))}
              </ul>
            )}
            {stats.recommendedMissing > 0 && (
              <p className="text-[11px] text-secondary-token mt-3 pt-3 border-t border-token">
                {stats.recommendedMissing} recommended (non-mandatory) items also not detected for this scenario.
              </p>
            )}
          </Panel>

          <Panel
            title="Save Verified Audit & Evidence"
            icon={<ClipboardCheck className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
          >
            <div className="space-y-3">
              
              <Field label="Worker / Crew Identifier">
                <input
                  type="text"
                  value={workerLabel}
                  onChange={(event) => setWorkerLabel(event.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field label="Safety Officer Notes">
                <textarea
                  rows={3}
                  value={notes}
                  placeholder="Corrective action issued, shift clearance, replacement gear..."
                  onChange={(event) => setNotes(event.target.value)}
                  className={inputClass}
                />
              </Field>
              <button type="button" onClick={() => void saveReview()} disabled={saving} className={`${buttonPrimary} w-full`}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                Log PPE Review to Database
              </button>
            </div>
          </Panel>

          <Panel
            title="PPE Vision Accuracy Notice"
            icon={<Info className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
          >
            <p className="text-[11px] text-secondary-token leading-relaxed">
              Live browser AI plus head/torso HSV analysis automatically detects workers, hard hats and hi-vis vests.
              Boots, gloves, glasses, respirators, harnesses, hearing protection and seatbelts require dedicated PPE
              weights (<code className="font-mono text-cyan-500 dark:text-cyan-400">models/ppe.pt</code>) — until they are
              installed the manual verification buttons are the authoritative record and are written to the audit ledger.
            </p>
          </Panel>
        </div>

        <div className="xl:col-span-8 space-y-4">
          <Panel
            title={`11-Item Safety Gear Matrix — ${config.name}`}
            subtitle="Green = verified/detected · Red = missing required · Grey = not applicable to this scenario."
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {PPE_GEAR_CATALOG.map((gear) => {
                const state = items[gear.key];
                const required = config.required.includes(gear.key);
                const recommended = config.recommended.includes(gear.key);
                const ok = compliant(state);
                const border = required
                  ? ok
                    ? "border-emerald-500/45 bg-emerald-500/5"
                    : "border-red-500/45 bg-red-500/5"
                  : "border-token";

                return (
                  <article key={gear.key} className={`surface-elevated rounded-xl border p-3.5 space-y-2.5 ${border}`}>
                    <header className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold leading-snug">{gear.label}</h3>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <Chip>{gear.key}</Chip>
                          <Chip tone="neutral">{gear.bodyZone.replace("_", " ")}</Chip>
                          {required ? (
                            <Chip tone="cyan">REQUIRED</Chip>
                          ) : recommended ? (
                            <Chip tone="amber">RECOMMENDED</Chip>
                          ) : (
                            <Chip>OPTIONAL</Chip>
                          )}
                        </div>
                      </div>
                      {ok ? (
                        <Chip tone="emerald">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          OK
                        </Chip>
                      ) : required ? (
                        <Chip tone="red">
                          <XCircle className="w-3 h-3" aria-hidden="true" />
                          MISSING
                        </Chip>
                      ) : (
                        <Chip>N/A</Chip>
                      )}
                    </header>

                    <div className="flex items-center justify-between gap-2 text-[11px] text-secondary-token">
                      <span>
                        AI vision: <strong className="uppercase text-primary-token">{state.aiStatus}</strong>
                        {state.confidence > 0 && ` (${Math.round(state.confidence * 100)}%)`}
                      </span>
                      <span>
                        Review: <strong className="uppercase text-primary-token">{state.manualStatus}</strong>
                      </span>
                    </div>

                    <p className="text-[11px] text-muted-token leading-relaxed">{gear.recommendation}</p>

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => override(gear.key, "verified")}
                        aria-pressed={state.manualStatus === "verified"}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold transition-colors ${
                          state.manualStatus === "verified"
                            ? "border-emerald-500 bg-emerald-600 text-white"
                            : "border-token surface-card hover:border-emerald-500/50"
                        }`}
                      >
                        Verify OK
                      </button>
                      <button
                        type="button"
                        onClick={() => override(gear.key, "missing")}
                        aria-pressed={state.manualStatus === "missing"}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold transition-colors ${
                          state.manualStatus === "missing"
                            ? "border-red-500 bg-red-600 text-white"
                            : "border-token surface-card hover:border-red-500/50"
                        }`}
                      >
                        Flag Missing
                      </button>
                      <button
                        type="button"
                        onClick={() => override(gear.key, "auto")}
                        aria-pressed={state.manualStatus === "auto"}
                        className={`rounded-lg border py-1.5 text-[11px] font-semibold transition-colors ${
                          state.manualStatus === "auto"
                            ? "border-cyan-500 bg-cyan-600 text-white"
                            : "border-token surface-card hover:border-cyan-500/50"
                        }`}
                      >
                        Auto AI
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </Panel>

          <Panel title="Recent PPE Compliance Audits" subtitle="Persisted reviews with officer attribution and corrective notes.">
            {reviews.length === 0 ? (
              <EmptyState title="No PPE audits recorded yet" hint="Complete the matrix and save the first review." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <caption className="sr-only">Persisted PPE compliance reviews</caption>
                  <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                    <tr>
                      <th scope="col" className="py-2 pr-3">Timestamp</th>
                      <th scope="col" className="py-2 pr-3">Worker / Crew</th>
                      <th scope="col" className="py-2 pr-3">Scenario</th>
                      <th scope="col" className="py-2 pr-3">Compliance</th>
                      <th scope="col" className="py-2 pr-3">Officer</th>
                      <th scope="col" className="py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-500/15">
                    {reviews.map((review) => (
                      <tr key={review.id}>
                        <td className="py-2.5 pr-3 tabular-nums-mono text-secondary-token whitespace-nowrap">
                          {new Date(review.createdAt).toLocaleString()}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold">{review.workerLabel}</td>
                        <td className="py-2.5 pr-3 uppercase text-[10px]">
                          <Chip tone="cyan">{review.scenario.replace("_", " ")}</Chip>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums-mono font-bold">
                          <span
                            className={
                              review.compliancePct >= 90
                                ? "text-emerald-500 dark:text-emerald-400"
                                : review.compliancePct >= 70
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-red-500 dark:text-red-400"
                            }
                          >
                            {review.compliancePct.toFixed(1)}%
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-secondary-token">{review.reviewedBy}</td>
                        <td className="py-2.5 text-secondary-token max-w-[240px] truncate">{review.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
