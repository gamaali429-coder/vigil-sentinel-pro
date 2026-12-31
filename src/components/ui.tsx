"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "framer-motion";
import { AlertTriangle, CheckCircle2, Info, Loader2, TriangleAlert } from "lucide-react";
import { SEVERITY_META, STATUS_META } from "@/lib/safety-config";
import { getReducedMotionServerSnapshot, getReducedMotionSnapshot, subscribeReducedMotion } from "@/lib/theme-store";
import type { IncidentStatus, Severity } from "@/db/schema";

export function Panel({
  title,
  subtitle,
  icon,
  actions,
  children,
  className = "",
}: {
  title?: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`surface-card rounded-xl overflow-visible ${className}`}>
      {(title || actions) && (
        <header className="flex flex-col gap-2.5 px-4 py-3 border-b border-token overflow-visible">
          {title && (
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-tight flex items-center gap-2">
                {icon}
                {title}
              </h2>
              {subtitle && <p className="text-[11px] text-secondary-token mt-0.5">{subtitle}</p>}
            </div>
          )}
          {actions && <div className="flex flex-wrap items-center gap-1.5 w-full min-w-0 overflow-visible">{actions}</div>}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const meta = SEVERITY_META[severity] ?? SEVERITY_META.INFO;
  const Icon = severity === "INFO" ? Info : AlertTriangle;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.chip}`}
    >
      <Icon className="w-3 h-3" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function StatusBadge({ status }: { status: IncidentStatus }) {
  const meta = STATUS_META[status] ?? STATUS_META.OPEN;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${meta.chip}`}>
      {meta.label}
    </span>
  );
}

export function Chip({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "cyan" | "emerald" | "amber" | "red";
}) {
  const tones: Record<string, string> = {
    neutral: "bg-slate-500/12 border-slate-500/30 text-secondary-token",
    cyan: "bg-cyan-500/12 border-cyan-500/35 text-cyan-500 dark:text-cyan-400",
    emerald: "bg-emerald-500/12 border-emerald-500/35 text-emerald-600 dark:text-emerald-400",
    amber: "bg-amber-500/12 border-amber-500/35 text-amber-600 dark:text-amber-400",
    red: "bg-red-500/12 border-red-500/35 text-red-600 dark:text-red-400",
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function MetricTile({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  hint?: string;
  tone?: "default" | "emerald" | "amber" | "red" | "cyan";
}) {
  const tones: Record<string, string> = {
    default: "text-primary-token",
    emerald: "text-emerald-500 dark:text-emerald-400",
    amber: "text-amber-600 dark:text-amber-400",
    red: "text-red-500 dark:text-red-400",
    cyan: "text-cyan-600 dark:text-cyan-400",
  };
  return (
    <div className="surface-elevated rounded-xl p-3">
      <p className="text-[11px] text-secondary-token truncate">{label}</p>
      <p className={`tabular-nums-mono text-xl font-bold mt-0.5 ${tones[tone]}`}>{value}</p>
      {hint && <p className="text-[10px] text-muted-token mt-0.5 truncate">{hint}</p>}
    </div>
  );
}

export function Banner({
  tone,
  children,
  onDismiss,
}: {
  tone: "info" | "success" | "warning" | "error";
  children: React.ReactNode;
  onDismiss?: () => void;
}) {
  const styles = {
    info: "bg-cyan-500/10 border-cyan-500/35 text-cyan-600 dark:text-cyan-400",
    success: "bg-emerald-500/10 border-emerald-500/35 text-emerald-600 dark:text-emerald-400",
    warning: "bg-amber-500/10 border-amber-500/35 text-amber-700 dark:text-amber-400",
    error: "bg-red-500/10 border-red-500/35 text-red-600 dark:text-red-400",
  }[tone];
  const Icon = tone === "success" ? CheckCircle2 : tone === "error" ? TriangleAlert : tone === "warning" ? AlertTriangle : Info;

  return (
    <div role="status" className={`rounded-xl border p-3 flex items-start justify-between gap-3 text-xs ${styles}`}>
      <span className="flex items-start gap-2">
        <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <span className="leading-relaxed">{children}</span>
      </span>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="font-semibold underline shrink-0">
          Dismiss
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-token px-4 py-8 text-center">
      <p className="text-xs font-semibold text-secondary-token">{title}</p>
      {hint && <p className="text-[11px] text-muted-token mt-1">{hint}</p>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-secondary-token">
      <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-semibold text-secondary-token">{label}</span>
      {children}
      {hint && <span className="block text-[10px] text-muted-token">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full surface-elevated rounded-lg px-3 py-2 text-xs text-primary-token placeholder:text-muted-token focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60 disabled:opacity-50";

export const buttonPrimary =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold bg-cyan-600 text-white hover:bg-cyan-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors";

export const buttonGhost =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold surface-elevated hover:border-cyan-500/50 disabled:opacity-45 disabled:cursor-not-allowed transition-colors";

export const buttonDanger =
  "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold border border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 disabled:opacity-45 disabled:cursor-not-allowed transition-colors";

/**
 * GPU-only subtle 3D tilt wrapper powered by Framer Motion.
 * Automatically disables motion when user enables Reduced Motion.
 */
export function TiltCard({
  children,
  className = "",
  maxTilt = 4,
}: {
  children: React.ReactNode;
  className?: string;
  maxTilt?: number;
}) {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );
  const [rot, setRot] = useState({ rx: 0, ry: 0 });
  const ref = useRef<HTMLDivElement | null>(null);

  if (reducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      ref={ref}
      className={`tilt-gpu ${className}`}
      onMouseMove={(e) => {
        const el = ref.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const px = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
        const py = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
        setRot({ rx: -py * maxTilt * 2, ry: px * maxTilt * 2 });
      }}
      onMouseLeave={() => setRot({ rx: 0, ry: 0 })}
      animate={{ rotateX: rot.rx, rotateY: rot.ry }}
      transition={{ type: "spring", stiffness: 260, damping: 24, mass: 0.4 }}
      style={{ transformPerspective: 900 }}
    >
      {children}
    </motion.div>
  );
}

/**
 * Lightweight fixed-height virtualized list for zero-lag rendering of large
 * event, catalog, or attendance lists.
 */
export function VirtualList<T>({
  items,
  itemHeight,
  containerHeight = 420,
  overscan = 4,
  renderItem,
  getKey,
}: {
  items: T[];
  itemHeight: number;
  containerHeight?: number;
  overscan?: number;
  renderItem: (item: T, index: number) => React.ReactNode;
  getKey: (item: T, index: number) => string | number;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const totalHeight = items.length * itemHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
  const visibleCount = Math.ceil(containerHeight / itemHeight) + overscan * 2;
  const endIndex = Math.min(items.length, startIndex + visibleCount);

  const slice = useMemo(() => items.slice(startIndex, endIndex), [items, startIndex, endIndex]);

  return (
    <div
      className="overflow-y-auto relative"
      style={{ height: Math.min(containerHeight, Math.max(itemHeight, totalHeight)) }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ height: totalHeight, position: "relative" }}>
        {slice.map((item, offset) => {
          const idx = startIndex + offset;
          return (
            <div
              key={getKey(item, idx)}
              style={{
                position: "absolute",
                top: idx * itemHeight,
                left: 0,
                right: 0,
                height: itemHeight,
              }}
            >
              {renderItem(item, idx)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
