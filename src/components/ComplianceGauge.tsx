"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React from "react";

export function scoreTone(value: number): { stroke: string; label: string; text: string } {
  if (value >= 88) return { stroke: "#10b981", label: "COMPLIANT", text: "text-emerald-500 dark:text-emerald-400" };
  if (value >= 70) return { stroke: "#f59e0b", label: "CAUTION", text: "text-amber-600 dark:text-amber-400" };
  return { stroke: "#ef4444", label: "CRITICAL", text: "text-red-500 dark:text-red-400" };
}

export function ComplianceGauge({
  label,
  value,
  subtitle,
  size = 116,
}: {
  label: string;
  value: number;
  subtitle?: string;
  size?: number;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const stroke = 9;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;
  const tone = scoreTone(clamped);

  return (
    <div className="surface-card rounded-xl p-4 flex flex-col items-center gap-2 text-center">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            className="text-slate-500/20"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={tone.stroke}
            strokeWidth={stroke}
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            strokeLinecap="round"
            style={{ transition: "stroke-dashoffset 300ms ease, stroke 240ms ease" }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="tabular-nums-mono text-xl font-bold leading-none">
            {clamped.toFixed(1)}%
          </span>
          <span className={`mt-1 text-[10px] font-bold tracking-wider ${tone.text}`}>{tone.label}</span>
        </div>
      </div>
      <div className="min-w-0">
        <p className="text-xs font-semibold leading-snug">{label}</p>
        {subtitle && <p className="text-[11px] text-secondary-token mt-0.5">{subtitle}</p>}
      </div>
    </div>
  );
}

export function TelemetryBar({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const tone = scoreTone(clamped);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium truncate">{label}</span>
        <span className="tabular-nums-mono font-semibold shrink-0">
          {clamped.toFixed(1)}%
          {detail && <span className="text-muted-token font-normal"> · {detail}</span>}
        </span>
      </div>
      <div
        className="h-2 w-full rounded-full bg-slate-500/20 overflow-hidden"
        role="meter"
        aria-valuenow={Number(clamped.toFixed(1))}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className="h-full rounded-full transition-[width] duration-300"
          style={{ width: `${clamped}%`, backgroundColor: tone.stroke }}
        />
      </div>
    </div>
  );
}
