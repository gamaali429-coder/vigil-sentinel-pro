"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import { Check, Plus, RefreshCw, ShieldAlert, Trash2, X } from "lucide-react";
import { ChunkedFileUploader } from "@/components/ChunkedFileUploader";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface RuleRow {
  id: number;
  title: string;
  body: string;
  kind: string;
  scope: string;
  violationType: string;
  severity: string;
  weight?: number;
  enabled: boolean;
  createdAt: string;
}

interface ComplianceSummary {
  overallPct: number;
  breakWeight: number;
  perRule: Array<{ ruleId: number; title: string; weight: number; compliantCount: number; possibleViolationCount: number; compliancePct: number }>;
  perCamera: Array<{ cameraName: string; compliantCount: number; possibleViolationCount: number; compliancePct: number }>;
  reviewerQueue: Array<{ id: number; eventUid: string; label: string; cameraName: string; personName: string; confidence: number; reviewStatus: string; createdAt: string }>;
}

export function RulesScreen({ canManage }: { canManage: boolean }) {
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [compliance, setCompliance] = useState<ComplianceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState<"LOW" | "MEDIUM" | "HIGH" | "CRITICAL">("MEDIUM");
  const [weight, setWeight] = useState(2.5);
  const [thresholdPct, setThresholdPct] = useState(50);
  const [refImages, setRefImages] = useState<string[]>([]);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/sentinel/rules?includeCompliance=1", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { rules?: RuleRow[]; compliance?: ComplianceSummary };
        setRules(d.rules ?? []);
        setCompliance(d.compliance ?? null);
      }
    } catch {
      setError("Failed to load rules.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void loadRules(), 0);
    return () => clearTimeout(t);
  }, [loadRules]);

  const addRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    setNotice(null);
    const res = await fetch("/api/sentinel/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        body: body.trim() || title.trim(),
        severity,
        weight: Number(weight),
        kind: refImages.length > 0 ? "visual" : "policy",
        images: refImages,
      }),
    });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(d.error || "Could not create rule.");
      return;
    }
    setTitle("");
    setBody("");
    setRefImages([]);
    setNotice("Rule card created and indexed.");
    await loadRules();
  };

  const toggleRule = async (r: RuleRow) => {
    await fetch("/api/sentinel/rules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: r.id, enabled: !r.enabled }),
    });
    await loadRules();
  };

  const removeRule = async (id: number) => {
    await fetch(`/api/sentinel/rules?id=${id}`, { method: "DELETE" });
    await loadRules();
  };

  const reviewItem = async (id: number, status: "confirmed" | "dismissed") => {
    const res = await fetch("/api/event-captures", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, reviewStatus: status }),
    });
    if (res.ok) {
      setNotice(`Reviewer queue item marked ${status}.`);
      await loadRules();
    }
  };

  const pendingQueue = (compliance?.reviewerQueue ?? []).filter((q) => q.reviewStatus === "pending");

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricTile
          label="Overall Weighted Compliance"
          value={`${compliance?.overallPct ?? 100}%`}
          hint={`Rule breaks weighted ${compliance?.breakWeight ?? 2.5}× higher`}
          tone={(compliance?.overallPct ?? 100) >= 85 ? "emerald" : "amber"}
        />
        <MetricTile label="Active Rule Cards" value={rules.filter((r) => r.enabled).length} hint={`${rules.length} total`} tone="cyan" />
        <MetricTile label="Cameras Tracked" value={compliance?.perCamera.length ?? 0} hint="Per-camera compliance active" />
        <MetricTile label="Reviewer Queue" value={pendingQueue.length} hint="Possible violations needing review" tone={pendingQueue.length > 0 ? "amber" : "emerald"} />
      </div>

      <Panel
        title="Rules, Documents & Weighted Compliance"
        subtitle="Upload PDF, DOCX, TXT, CSV, Excel, scans or images to turn regulations into editable rule cards. All alerts use 'Possible violation — needs review' wording."
        icon={<ShieldAlert className="h-4 w-4 text-amber-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-[11px] font-semibold text-secondary-token flex items-center gap-1.5">
              Flag below %
              <input
                type="number"
                min={5}
                max={100}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(Number(e.target.value) || 50)}
                className="w-16 rounded-lg border border-token bg-surface-solid px-2 py-1 text-xs"
              />
            </label>
            <button type="button" onClick={() => void loadRules()} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {canManage && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-2">
            <form onSubmit={(e) => void addRule(e)} className="rounded-xl border border-token surface-elevated p-4 space-y-3">
              <p className="text-xs font-bold text-primary-token">Add Rule Card Manually</p>
              <Field label="Rule Title">
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Helmet required · No phones · No food in Lab B"
                  className={inputClass}
                />
              </Field>
              <Field label="Description">
                <textarea
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={2}
                  placeholder="Flag as 'possible violation, needs review' if observed for more than 5 seconds."
                  className={inputClass}
                />
              </Field>
              <Field label={`Reference Photos (${refImages.length} attached)`}>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={async (e) => {
                    const files = Array.from(e.target.files ?? []).slice(0, 6);
                    const urls: string[] = [];
                    for (const f of files) {
                      const u = await new Promise<string>((resolve) => {
                        const r = new FileReader();
                        r.onload = () => resolve(String(r.result || ""));
                        r.readAsDataURL(f);
                      });
                      if (u) urls.push(u);
                    }
                    setRefImages(urls);
                  }}
                  className="block w-full text-[11px] text-secondary-token"
                />
              </Field>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as typeof severity)}
                    className="rounded-lg border border-token bg-surface-solid px-2.5 py-1.5 text-xs text-primary-token"
                  >
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="CRITICAL">CRITICAL</option>
                  </select>
                  <label className="text-[11px] text-secondary-token flex items-center gap-1">
                    Weight
                    <input
                      type="number"
                      min={0.5}
                      max={10}
                      step={0.5}
                      value={weight}
                      onChange={(e) => setWeight(Number(e.target.value))}
                      className="w-16 rounded-lg border border-token bg-surface-solid px-2 py-1 text-xs"
                    />
                  </label>
                </div>
                <button type="submit" className={buttonPrimary}>
                  <Plus className="h-3.5 w-3.5" /> Save Rule Card
                </button>
              </div>
            </form>

            <ChunkedFileUploader
              target="rules"
              title="Import Rule Documents (PDF, DOCX, TXT, CSV, Excel, Scans, Images)"
              subtitle="Supports resumable upload up to 2 GB. Each extracted rule becomes an editable card."
              accept=".csv,.xlsx,.xls,.pdf,.docx,.txt,.md,.json,.zip,image/*"
              onComplete={() => void loadRules()}
            />
          </div>
        )}
      </Panel>

      {/* Reviewer Queue */}
      <Panel
        title="Reviewer Queue — Possible Violations"
        subtitle="System never declares a crime or accusation. Every flagged item awaits human review."
      >
        {pendingQueue.length === 0 ? (
          <EmptyState title="Reviewer queue is empty" hint="No unreviewed possible violations pending right now." />
        ) : (
          <div className="space-y-2">
            {pendingQueue.map((item) => (
              <div key={item.id} className="rounded-xl border border-amber-500/35 bg-amber-500/8 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <p className="font-bold text-primary-token">{item.label}</p>
                  <p className="text-[11px] text-secondary-token">
                    {item.cameraName} · Subject: {item.personName} · {(item.confidence * 100).toFixed(0)}% · {new Date(item.createdAt).toLocaleString()}
                  </p>
                </div>
                {canManage && (
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => void reviewItem(item.id, "confirmed")} className={buttonPrimary}>
                      <Check className="h-3.5 w-3.5" /> Confirm
                    </button>
                    <button type="button" onClick={() => void reviewItem(item.id, "dismissed")} className={buttonDanger}>
                      <X className="h-3.5 w-3.5" /> Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Per-Camera Compliance */}
      {compliance && compliance.perCamera.length > 0 && (
        <Panel title="Compliance % by Camera" subtitle="Possible rule breaks are weighted higher than compliant checks.">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {compliance.perCamera.map((cam) => (
              <div key={cam.cameraName} className="rounded-xl border border-token surface-elevated p-3 text-xs space-y-1">
                <p className="font-bold text-primary-token truncate">{cam.cameraName}</p>
                <p className="text-lg font-extrabold tabular-nums-mono text-sky-600 dark:text-sky-400">{cam.compliancePct}%</p>
                <p className="text-[10.5px] text-muted-token">
                  {cam.compliantCount} compliant · {cam.possibleViolationCount} possible break(s)
                </p>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Editable Rule Cards */}
      {rules.length === 0 ? (
        <EmptyState title="No rules configured yet" hint="Create a rule card manually or import a document above." />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {rules.map((r) => {
            const stat = compliance?.perRule.find((p) => p.ruleId === r.id);
            return (
              <div key={r.id} className="rounded-xl border border-token surface-card p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-primary-token">{r.title}</p>
                    <p className="mt-0.5 text-[11px] text-secondary-token line-clamp-3">{r.body}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Chip tone={r.severity === "CRITICAL" ? "red" : r.severity === "HIGH" ? "amber" : "cyan"}>
                      {r.severity}
                    </Chip>
                    {canManage && (
                      <button type="button" onClick={() => void removeRule(r.id)} className={buttonGhost} title="Delete">
                        <Trash2 className="h-3.5 w-3.5 text-red-500" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-token text-[10.5px] text-muted-token">
                  <span className="flex flex-wrap items-center gap-1.5">
                    {r.violationType || r.kind} · weight: {r.weight ?? 2}× · compliance:{" "}
                    <strong className={(stat?.compliancePct ?? 100) < thresholdPct ? "text-red-500" : "text-primary-token"}>
                      {stat?.compliancePct ?? 100}%
                    </strong>
                    {(stat?.compliancePct ?? 100) < thresholdPct && (
                      <Chip tone="red">Below {thresholdPct}% — needs review</Chip>
                    )}
                  </span>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => void toggleRule(r)}
                      className={`font-semibold ${r.enabled ? "text-emerald-600 dark:text-emerald-400" : "text-slate-400"}`}
                    >
                      {r.enabled ? "ENABLED" : "DISABLED"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
