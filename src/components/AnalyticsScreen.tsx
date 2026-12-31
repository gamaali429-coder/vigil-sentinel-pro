"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Gauge, ScanLine, ShieldAlert, TrendingUp } from "lucide-react";
import type { AnalyticsPayloadDto } from "@/types/vigilai";
import { ComplianceGauge, TelemetryBar } from "@/components/ComplianceGauge";
import { Chip, EmptyState, MetricTile, Panel } from "@/components/ui";

const tooltipStyle = {
  backgroundColor: "var(--bg-elevated)",
  border: "1px solid var(--border-strong)",
  borderRadius: "10px",
  fontSize: "12px",
  color: "var(--text-primary)",
} as const;

const axisTick = { fontSize: 11, fill: "var(--text-secondary)" } as const;

export function AnalyticsScreen({ analytics }: { analytics: AnalyticsPayloadDto | null }) {
  if (!analytics) {
    return <EmptyState title="Loading compliance telemetry" hint="Fetching time-series, ANPR and violation aggregates…" />;
  }

  const { summary, timeSeries, bySeverity, byCategory, topViolations, perCamera } = analytics;

  return (
    <div className="space-y-5">
      <Panel
        title="Compliance Analytics & Behavioural Telemetry"
        subtitle="Rolling ethical compliance trends, PPE adherence, traffic volumes, peak calibrated speed and violation distribution."
        icon={<BarChart3 className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <span className="inline-flex items-center gap-1.5 surface-elevated rounded-lg px-3 py-1.5 text-[11px]">
              <Gauge className="w-3.5 h-3.5 text-red-500" aria-hidden="true" />
              Peak <strong className="tabular-nums-mono">{summary.peakSpeedKmh} km/h</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 surface-elevated rounded-lg px-3 py-1.5 text-[11px]">
              <ScanLine className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              ANPR <strong className="tabular-nums-mono">{summary.totalAnprCaptures}</strong>
              <span className="text-muted-token">({summary.verifiedPlates} verified)</span>
            </span>
          </>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <MetricTile label="Overall Ethical & Safety" value={`${summary.overallCompliancePct}%`} tone="cyan" />
          <MetricTile label="PPE Compliance" value={`${summary.ppeCompliancePct}%`} tone="emerald" />
          <MetricTile label="Road & Speed" value={`${summary.roadSpeedCompliancePct}%`} tone="amber" />
          <MetricTile label="Movement Ethics" value={`${summary.movementEthicsPct}%`} />
          <MetricTile label="Hazard Safety" value={`${summary.hazardSafetyPct}%`} tone="emerald" />
          <MetricTile label="Cameras Online" value={`${summary.onlineCameras}/${summary.totalCameras}`} />
        </div>
      </Panel>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <ComplianceGauge label="Overall Ethical & Safety" value={summary.overallCompliancePct} subtitle="Session composite" />
        <ComplianceGauge label="PPE & Safety Wear" value={summary.ppeCompliancePct} subtitle="Gear audits" />
        <ComplianceGauge label="Road & Speed Compliance" value={summary.roadSpeedCompliancePct} subtitle="Speed, signals, lanes" />
        <ComplianceGauge
          label="Movement & Hazard Safety"
          value={(summary.movementEthicsPct + summary.hazardSafetyPct) / 2}
          subtitle="Street ethics + perimeters"
        />
      </div>

      <Panel
        title="Compliance Percentage Trends"
        subtitle="Target corridor threshold is 90% overall compliance."
        icon={<TrendingUp className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
      >
        {timeSeries.length === 0 ? (
          <EmptyState title="No telemetry snapshots recorded yet" hint="Run Live Command for 45 seconds to post the first snapshot." />
        ) : (
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={timeSeries} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="gradOverall" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#06b6d4" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gradPpe" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={axisTick} />
                <YAxis domain={[50, 100]} tick={axisTick} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Area type="monotone" dataKey="overallPct" name="Overall %" stroke="#06b6d4" strokeWidth={2.2} fill="url(#gradOverall)" />
                <Area type="monotone" dataKey="ppePct" name="PPE %" stroke="#10b981" strokeWidth={2} fill="url(#gradPpe)" />
                <Area type="monotone" dataKey="roadSpeedPct" name="Road & Speed %" stroke="#f59e0b" strokeWidth={2} fill="none" />
                <Area type="monotone" dataKey="movementEthicsPct" name="Movement Ethics %" stroke="#a855f7" strokeWidth={1.8} fill="none" />
                <Area type="monotone" dataKey="hazardSafetyPct" name="Hazard Safety %" stroke="#38bdf8" strokeWidth={1.6} fill="none" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Panel className="lg:col-span-7" title="Tracked Entity Volume" subtitle="People, cars, two-wheelers and heavy vehicles per interval.">
          {timeSeries.length === 0 ? (
            <EmptyState title="No entity volume recorded" />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="label" tick={axisTick} />
                  <YAxis tick={axisTick} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Bar dataKey="carsCount" name="Cars" stackId="a" fill="#06b6d4" />
                  <Bar dataKey="bikesCount" name="Bikes / Moto" stackId="a" fill="#f59e0b" />
                  <Bar dataKey="peopleCount" name="People" stackId="a" fill="#10b981" />
                  <Bar dataKey="trucksCount" name="Trucks / Heavy" stackId="a" fill="#6366f1" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel
          className="lg:col-span-5"
          title="Violation Breakdown"
          icon={<ShieldAlert className="w-4 h-4 text-red-500 dark:text-red-400" aria-hidden="true" />}
        >
          <div className="space-y-4">
            <div className="grid grid-cols-4 gap-2 text-center">
              {bySeverity.map((row) => (
                <div key={row.severity} className="surface-elevated rounded-lg p-2">
                  <span className="block text-[10px] font-bold text-muted-token">{row.severity}</span>
                  <span
                    className={`tabular-nums-mono text-lg font-bold ${
                      row.severity === "CRITICAL"
                        ? "text-red-500 dark:text-red-400"
                        : row.severity === "HIGH"
                        ? "text-orange-500 dark:text-orange-400"
                        : row.severity === "WARNING"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-sky-600 dark:text-sky-400"
                    }`}
                  >
                    {row.count}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {byCategory.map((row) => (
                <Chip key={row.category} tone="cyan">
                  {row.category.replace(/_/g, " ")} · {row.count}
                </Chip>
              ))}
            </div>

            <div className="space-y-2.5 pt-2 border-t border-token">
              <h3 className="text-xs font-semibold text-secondary-token">Top logged rule violations</h3>
              {topViolations.length === 0 ? (
                <p className="text-[11px] text-muted-token">No violations recorded in this window.</p>
              ) : (
                topViolations.map((row) => (
                  <TelemetryBar
                    key={row.violationType}
                    label={row.violationType.replace(/_/g, " ")}
                    value={summary.totalIncidents > 0 ? (row.count / summary.totalIncidents) * 100 : 0}
                    detail={`${row.count} events`}
                  />
                ))
              )}
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="Peak Speed & Per-Camera Compliance" subtitle="Highest calibrated speed per interval alongside camera-level incident pressure.">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 h-56 w-full">
            {timeSeries.length === 0 ? (
              <EmptyState title="No speed telemetry yet" />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={timeSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                  <XAxis dataKey="label" tick={axisTick} />
                  <YAxis tick={axisTick} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: "12px" }} />
                  <Line type="monotone" dataKey="peakSpeedKmh" name="Peak km/h" stroke="#ef4444" strokeWidth={2.2} dot={false} />
                  <Line type="monotone" dataKey="overallPct" name="Overall %" stroke="#06b6d4" strokeWidth={1.8} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="lg:col-span-5 overflow-x-auto">
            {perCamera.length === 0 ? (
              <EmptyState title="No per-camera incidents yet" />
            ) : (
              <table className="w-full text-left text-xs">
                <caption className="sr-only">Per-camera incident and compliance summary</caption>
                <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th scope="col" className="py-2 pr-3">Camera</th>
                    <th scope="col" className="py-2 pr-3">Incidents</th>
                    <th scope="col" className="py-2">Avg Compliance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {perCamera.map((row) => (
                    <tr key={row.cameraName}>
                      <td className="py-2 pr-3 font-semibold max-w-[200px] truncate">{row.cameraName}</td>
                      <td className="py-2 pr-3 tabular-nums-mono">{row.incidents}</td>
                      <td className="py-2 tabular-nums-mono font-bold">
                        <span
                          className={
                            row.compliancePct >= 90
                              ? "text-emerald-500 dark:text-emerald-400"
                              : row.compliancePct >= 70
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-red-500 dark:text-red-400"
                          }
                        >
                          {row.compliancePct.toFixed(1)}%
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}
