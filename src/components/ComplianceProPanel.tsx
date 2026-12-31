"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  BarChart3,
  Car,
  CheckCircle2,
  Download,
  Flame,
  FlaskConical,
  HardHat,
  PawPrint,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ComplianceDashboardPayload, ComplianceWindow, RiskGrade } from "@/lib/compliance-analytics";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, MetricTile, Panel, buttonGhost, buttonPrimary } from "@/components/ui";

const WINDOWS: Array<{ id: ComplianceWindow; label: string }> = [
  { id: "live", label: "Live (60m)" },
  { id: "daily", label: "Daily (24h)" },
  { id: "weekly", label: "Weekly (7d)" },
  { id: "monthly", label: "Monthly (30d)" },
];

function gradeTone(grade: RiskGrade): "emerald" | "cyan" | "amber" | "red" {
  if (grade === "EXCELLENT") return "emerald";
  if (grade === "GOOD") return "cyan";
  if (grade === "WARNING") return "amber";
  return "red";
}

function domainIcon(domain: string) {
  if (domain === "ppe") return <HardHat className="h-4 w-4 text-amber-500" />;
  if (domain === "traffic") return <Car className="h-4 w-4 text-cyan-500" />;
  if (domain === "chemical") return <FlaskConical className="h-4 w-4 text-purple-400" />;
  if (domain === "animal") return <PawPrint className="h-4 w-4 text-emerald-500" />;
  return <Flame className="h-4 w-4 text-red-500" />;
}

export function ComplianceProPanel({ isAdmin }: { isAdmin: boolean }) {
  const [window, setWindow] = useState<ComplianceWindow>("daily");
  const [data, setData] = useState<ComplianceDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (win: ComplianceWindow) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.compliance(win);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load compliance analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(window), 0);
    return () => clearTimeout(t);
  }, [load, window]);

  const markFalsePositive = async (ev: ComplianceDashboardPayload["recentEvents"][number]) => {
    if (!isAdmin) return;
    setError(null);
    setNotice(null);
    try {
      await api.addHardNegative({
        cameraName: ev.cameraName,
        label: ev.hazardType || ev.ruleCode,
        reason: `Admin flagged ${ev.domain}/${ev.ruleCode} track ${ev.trackId} as False Positive`,
      });
      setNotice(`Added '${ev.hazardType || ev.ruleCode}' on ${ev.cameraName} to Layer-7 Hard-Negative Suppressor.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add hard-negative suppressor.");
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Window Switcher */}
      <Panel
        title="Real-Time Rule Compliance & Hazard Percentage Studio"
        subtitle="Track-deduplicated unique subject percentages across Traffic, PPE & Safety Gear, Chemical/Hazmat, Animal Intrusion & Site Hazards."
        icon={<ShieldCheck className="h-4 w-4 text-emerald-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => setWindow(w.id)}
                className={window === w.id ? buttonPrimary : buttonGhost}
              >
                {w.label}
              </button>
            ))}
            <a
              href={`/api/compliance/export?window=${window}`}
              className={buttonGhost}
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </a>
            <a
              href="/api/reports/executive?format=pdf"
              className={buttonGhost}
              title="Download branded Executive Audit PDF with SHA-256 chain hash"
            >
              <Download className="h-3.5 w-3.5 text-cyan-400" /> Exec PDF
            </a>
            <a
              href="/api/reports/executive?format=xlsx"
              className={buttonPrimary}
              title="Download Multi-Sheet Executive Audit Excel (.xlsx)"
            >
              <Download className="h-3.5 w-3.5" /> Exec XLSX
            </a>
            <button type="button" onClick={() => void load(window)} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {data && (
          <div className="mt-2 grid grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricTile
              label="Master Site Safety Score"
              value={`${data.masterSafetyScorePct}%`}
              hint={`Grade: ${data.masterRiskGrade}`}
              tone={
                data.masterRiskGrade === "EXCELLENT"
                  ? "emerald"
                  : data.masterRiskGrade === "GOOD"
                  ? "cyan"
                  : data.masterRiskGrade === "WARNING"
                  ? "amber"
                  : "red"
              }
            />
            <MetricTile
              label="Zone Hazard-Free %"
              value={`${data.overallHazardFreePct}%`}
              hint="Clear monitored minutes"
              tone={data.overallHazardFreePct >= 90 ? "emerald" : "amber"}
            />
            <MetricTile
              label="Rule-Following Subjects"
              value={`${data.totalCompliantSubjects} / ${data.totalUniqueSubjects}`}
              hint={
                data.totalUniqueSubjects > 0
                  ? `${Math.round((data.totalCompliantSubjects / data.totalUniqueSubjects) * 100)}% following rules`
                  : "No subjects in window"
              }
              tone="emerald"
            />
            <MetricTile
              label="Rule Violating Subjects"
              value={data.totalViolatingSubjects}
              hint={
                data.totalUniqueSubjects > 0
                  ? `${Math.round((data.totalViolatingSubjects / data.totalUniqueSubjects) * 100)}% violation rate`
                  : "0% violations"
              }
              tone={data.totalViolatingSubjects > 0 ? "red" : "emerald"}
            />
            <MetricTile
              label="Missing Gear / Active Hazards"
              value={data.missingGearBreakdown.length + data.activeHazards.length}
              hint="Unique hazard types flagged"
              tone={data.activeHazards.length > 0 ? "amber" : "emerald"}
            />
          </div>
        )}
      </Panel>

      {/* Domain Cards (Traffic, PPE, Chemical, Animal, Site Hazards) */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
          {data.domains.map((dom) => (
            <div key={dom.domain} className="surface-card rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-xs font-bold">
                  {domainIcon(dom.domain)}
                  <span className="truncate">{dom.label}</span>
                </span>
                <Chip tone={dom.enabled ? gradeTone(dom.grade) : "neutral"}>
                  {dom.enabled ? dom.grade : "OFF"}
                </Chip>
              </div>
              <div className="flex items-baseline justify-between">
                <span className="tabular-nums-mono text-2xl font-extrabold">{dom.compliancePct}%</span>
                <span className="tabular-nums-mono text-[10px] text-secondary-token">
                  Hazard-Free {dom.hazardFreePct}%
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/20">
                <div
                  className={`h-full rounded-full transition-all ${
                    dom.compliancePct >= 95
                      ? "bg-emerald-500"
                      : dom.compliancePct >= 85
                      ? "bg-cyan-500"
                      : dom.compliancePct >= 70
                      ? "bg-amber-500"
                      : "bg-red-500"
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, dom.compliancePct))}%` }}
                />
              </div>
              <p className="text-[10px] text-muted-token">
                {dom.compliantTracks} compliant · {dom.violatingTracks} violating · weight {dom.weight}%
              </p>

              {dom.rules.length > 0 && (
                <ul className="space-y-1 border-t border-token pt-2 text-[11px]">
                  {dom.rules.slice(0, 4).map((r) => (
                    <li key={r.ruleCode} className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-secondary-token">{r.label}</span>
                      <span
                        className={`tabular-nums-mono font-bold ${
                          r.compliancePct >= 90
                            ? "text-emerald-500"
                            : r.compliancePct >= 70
                            ? "text-amber-500"
                            : "text-red-500"
                        }`}
                      >
                        {r.compliancePct}%
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Missing Gear % & Active Hazards + Trend Chart */}
      {data && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <Panel
            className="xl:col-span-5"
            title="Missing Gear & Hazard Breakdown (%)"
            subtitle="Exact percentage of evaluated subjects missing required gear or triggering hazards."
            icon={<AlertTriangle className="h-4 w-4 text-amber-500" />}
          >
            {data.missingGearBreakdown.length === 0 && data.activeHazards.length === 0 ? (
              <EmptyState title="100% Clean — Zero Missing Gear or Active Hazards" hint="All evaluated tracks followed safety rules." />
            ) : (
              <div className="space-y-3">
                {data.missingGearBreakdown.map((m) => (
                  <div key={m.item} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">Missing: {m.item}</span>
                      <span className="tabular-nums-mono font-bold text-red-500">
                        {m.missingRatePct}% missing ({m.missingCount} tracks)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-500/20">
                      <div
                        className="h-full rounded-full bg-red-500"
                        style={{ width: `${Math.min(100, m.missingRatePct)}%` }}
                      />
                    </div>
                  </div>
                ))}

                {data.activeHazards.length > 0 && (
                  <div className="border-t border-token pt-3 space-y-1.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted-token">
                      Active Hazards Detected
                    </p>
                    {data.activeHazards.map((h) => (
                      <div
                        key={h.hazardType}
                        className="surface-elevated flex items-center justify-between rounded-lg px-3 py-2 text-xs"
                      >
                        <span className="font-semibold">{h.hazardType.replace(/_/g, " ")}</span>
                        <span className="flex items-center gap-2">
                          <span className="text-[10px] text-secondary-token">{h.cameraName}</span>
                          <Chip tone={h.severity === "CRITICAL" ? "red" : "amber"}>
                            {h.count}× · {h.severity}
                          </Chip>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Panel>

          <Panel
            className="xl:col-span-7"
            title="Compliance Percentage Trend"
            subtitle="Track-deduplicated rule compliance percentage across time buckets."
            icon={<BarChart3 className="h-4 w-4 text-cyan-500" />}
          >
            {data.trend.length === 0 ? (
              <EmptyState title="No trend points yet" hint="Run live detection to populate compliance percentages." />
            ) : (
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.18)" />
                    <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                    <Tooltip />
                    <Bar dataKey="compliancePct" name="Compliance %" fill="#06b6d4" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* Recent Track-Deduplicated Events + Layer-7 Mark False Positive */}
      {data && (
        <Panel
          title="Verified Rule & Hazard Events (Anti-FP Review)"
          subtitle="Admin can mark any incorrect alert as False Positive to train Layer-7 Hard-Negative suppression."
          icon={<ShieldAlert className="h-4 w-4 text-cyan-500" />}
        >
          {data.recentEvents.length === 0 ? (
            <EmptyState title="No compliance events recorded in this window." />
          ) : (
            <div className="overflow-x-auto max-h-[340px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Domain / Rule</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Missing / Hazard</th>
                    <th className="py-2 pr-3">Camera · Track</th>
                    <th className="py-2 pr-3">Confidence</th>
                    <th className="py-2 pr-3">Time</th>
                    {isAdmin && <th className="py-2">Layer-7 Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {data.recentEvents.map((ev) => (
                    <tr key={ev.id}>
                      <td className="py-2 pr-3 font-semibold">
                        <span className="uppercase text-[10px] text-cyan-500 mr-1.5">[{ev.domain}]</span>
                        {ev.ruleCode.replace(/_/g, " ")}
                      </td>
                      <td className="py-2 pr-3">
                        <Chip tone={ev.isCompliant ? "emerald" : ev.severity === "CRITICAL" ? "red" : "amber"}>
                          {ev.isCompliant ? (
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" /> FOLLOWED
                            </span>
                          ) : (
                            `VIOLATION · ${ev.severity}`
                          )}
                        </Chip>
                      </td>
                      <td className="py-2 pr-3 text-secondary-token">
                        {ev.missingItems.length > 0
                          ? `Missing: ${ev.missingItems.join(", ")}`
                          : ev.hazardType || "—"}
                      </td>
                      <td className="py-2 pr-3 text-secondary-token">
                        {ev.cameraName} · <span className="font-mono">{ev.trackId}</span>
                      </td>
                      <td className="py-2 pr-3 tabular-nums-mono">{Math.round(ev.confidence * 100)}%</td>
                      <td className="py-2 pr-3 tabular-nums-mono text-secondary-token whitespace-nowrap">
                        {new Date(ev.createdAt).toLocaleTimeString()}
                      </td>
                      {isAdmin && (
                        <td className="py-2">
                          {!ev.isCompliant && (
                            <button
                              type="button"
                              onClick={() => void markFalsePositive(ev)}
                              className="inline-flex items-center gap-1 rounded border border-token px-2 py-0.5 text-[10px] font-semibold hover:border-amber-500/50 text-amber-500"
                            >
                              <Ban className="h-3 w-3" /> Mark False Positive
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
