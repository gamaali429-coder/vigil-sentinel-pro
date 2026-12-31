"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Download,
  Globe,
  Maximize2,
  Minus,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "@/lib/api";
import { useRealtimeEvents } from "@/lib/use-realtime-events";
import {
  WORLDWIDE_DOMAINS,
  classifyWorldwideAsset,
  type EvaluatedWatchAlert,
  type InventoryRiskTier,
  type InventoryWindowKey,
  type WorldwideInventoryAnalytics,
} from "@/lib/worldwide-inventory";
import type { InventoryRuleMode, InventoryWatchRuleRow } from "@/db/schema";
import type { DetectedInventoryDto } from "@/types/vigilai";
import { Chip, EmptyState, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

type RawInventoryItem = DetectedInventoryDto & {
  worldwide?: ReturnType<typeof classifyWorldwideAsset>;
};

type WatchRuleDto = Omit<InventoryWatchRuleRow, "updatedAt"> & { updatedAt: string };

const RISK_TONES: Record<InventoryRiskTier, "red" | "amber" | "cyan" | "neutral"> = {
  HAZARD: "red",
  RESTRICTED: "amber",
  HIGH_VALUE: "cyan",
  NORMAL: "neutral",
};

const WINDOW_OPTIONS: Array<{ key: InventoryWindowKey; label: string }> = [
  { key: "1h", label: "1h" },
  { key: "24h", label: "24h" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
  { key: "all", label: "All" },
];

export function WorldwideInventoryPanel({
  isAuthenticated = false,
  canManage = false,
  isAdmin = false,
  refreshSignal = 0,
}: {
  isAuthenticated?: boolean;
  canManage?: boolean;
  isAdmin?: boolean;
  refreshSignal?: number;
}) {
  const [windowKey, setWindowKey] = useState<InventoryWindowKey>("all");
  const [domainFilter, setDomainFilter] = useState<string>("all");
  const [cameraFilter, setCameraFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [minConf, setMinConf] = useState<number>(0);
  const [studioOpen, setStudioOpen] = useState<boolean>(false);
  const [ledgerMode, setLedgerMode] = useState<"grouped" | "raw">("grouped");

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [rawRows, setRawRows] = useState<RawInventoryItem[]>([]);
  const [worldwide, setWorldwide] = useState<WorldwideInventoryAnalytics | null>(null);
  const [watchRules, setWatchRules] = useState<WatchRuleDto[]>([]);

  // Manual Asset Reconciliation form state
  const [manualLabel, setManualLabel] = useState<string>("");
  const [manualCamera, setManualCamera] = useState<string>("Manual Scanner Audit");
  const [manualQty, setManualQty] = useState<number>(1);
  const [manualConf, setManualConf] = useState<number>(0.96);
  const [manualBusy, setManualBusy] = useState<boolean>(false);

  // Watch Rule builder state
  const [rulePattern, setRulePattern] = useState<string>("");
  const [ruleDomain, setRuleDomain] = useState<string>("all");
  const [ruleMode, setRuleMode] = useState<InventoryRuleMode>("restricted_ban");
  const [ruleThreshold, setRuleThreshold] = useState<number>(1);
  const [ruleCamera, setRuleCamera] = useState<string>("ALL");
  const [ruleSeverity, setRuleSeverity] = useState<"INFO" | "WARNING" | "HIGH" | "CRITICAL">("HIGH");
  const [ruleBusy, setRuleBusy] = useState<boolean>(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchInventory = useCallback(
    async (silent = false) => {
      if (!isAuthenticated) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const res = await api.inventory({
          window: windowKey,
          domain: domainFilter,
          camera: cameraFilter,
          search: searchQuery.trim() || undefined,
          minConf: minConf > 0 ? minConf : undefined,
          limit: studioOpen ? 400 : 180,
        });
        setRawRows(res.inventory);
        setWorldwide(res.worldwide);
        setWatchRules(res.worldwide.watchRules ?? []);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : "Failed to load worldwide inventory totals.");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [cameraFilter, domainFilter, isAuthenticated, minConf, searchQuery, studioOpen, windowKey],
  );

  useEffect(() => {
    const t = setTimeout(() => void fetchInventory(false), 0);
    return () => clearTimeout(t);
  }, [fetchInventory, refreshSignal]);

  // Listen for CommandPalette trigger
  useEffect(() => {
    const onOpen = () => setStudioOpen(true);
    window.addEventListener("vigil:open-worldwide-inventory", onOpen);
    return () => window.removeEventListener("vigil:open-worldwide-inventory", onOpen);
  }, []);

  // Sub-100ms SSE real-time updates (debounced 500ms to prevent thrashing under burst frames)
  useRealtimeEvents(
    useCallback(
      (ev) => {
        const kind = ev.payload?.kind;
        if (kind === "inventory_update" || ev.type === "incident") {
          if (debounceRef.current) clearTimeout(debounceRef.current);
          debounceRef.current = setTimeout(() => {
            void fetchInventory(true);
          }, 500);
        }
      },
      [fetchInventory],
    ),
    isAuthenticated,
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  const manualPreview = useMemo(
    () => (manualLabel.trim() ? classifyWorldwideAsset(manualLabel) : null),
    [manualLabel],
  );

  const exportUrl = useCallback(
    (format: "csv" | "json") => {
      const sp = new URLSearchParams({ format, window: windowKey });
      if (domainFilter !== "all") sp.set("domain", domainFilter);
      if (cameraFilter !== "all") sp.set("camera", cameraFilter);
      if (searchQuery.trim()) sp.set("search", searchQuery.trim());
      return `/api/inventory/export?${sp.toString()}`;
    },
    [cameraFilter, domainFilter, searchQuery, windowKey],
  );

  const handleLogManualItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualLabel.trim() || !canManage) return;
    setManualBusy(true);
    setNotice(null);
    setError(null);
    try {
      const res = await api.logInventoryItem({
        label: manualLabel.trim(),
        cameraName: manualCamera.trim() || "Manual Scanner Audit",
        quantity: manualQty,
        confidence: manualConf,
      });
      setManualLabel("");
      setManualQty(1);
      const alertSuffix =
        res.breachedAlerts.length > 0 ? ` · ${res.breachedAlerts.length} WATCH RULE BREACH(ES)!` : "";
      setNotice(
        `Logged ${manualQty}x "${res.worldwideClass.displayLabel}" under ${res.worldwideClass.domainCode}${alertSuffix}`,
      );
      await fetchInventory(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to log manual asset.");
    } finally {
      setManualBusy(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rulePattern.trim() || !canManage) return;
    setRuleBusy(true);
    setNotice(null);
    setError(null);
    try {
      await api.upsertInventoryRule({
        labelPattern: rulePattern.trim(),
        worldDomain: ruleDomain,
        ruleMode,
        thresholdCount: ruleThreshold,
        cameraScope: ruleCamera.trim() || "ALL",
        severity: ruleSeverity,
        active: true,
      });
      setRulePattern("");
      setNotice("Inventory watch rule saved and evaluated live.");
      await fetchInventory(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save watch rule.");
    } finally {
      setRuleBusy(false);
    }
  };

  const handleToggleRule = async (rule: WatchRuleDto) => {
    try {
      await api.upsertInventoryRule({
        id: rule.id,
        labelPattern: rule.labelPattern,
        worldDomain: rule.worldDomain,
        ruleMode: rule.ruleMode,
        thresholdCount: rule.thresholdCount,
        cameraScope: rule.cameraScope,
        severity: rule.severity,
        active: !rule.active,
        notes: rule.notes,
      });
      await fetchInventory(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle watch rule.");
    }
  };

  const handleDeleteRule = async (id: number) => {
    try {
      await api.deleteInventoryRule(id);
      await fetchInventory(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete rule.");
    }
  };

  const handleDeleteRawRow = async (id: number) => {
    if (!isAdmin) return;
    try {
      await api.deleteInventoryRow(id);
      setNotice(`Removed false-positive inventory record #${id}.`);
      await fetchInventory(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete inventory record.");
    }
  };

  const activeDomains = useMemo(
    () => (worldwide?.byWorldDomain ?? []).filter((d) => d.count > 0),
    [worldwide],
  );

  const totalAlerts = (worldwide?.totals.watchViolationsCount ?? 0) + (worldwide?.totals.highRiskCount ?? 0);

  const trendBadge = (trend: "RISING" | "FALLING" | "STABLE") => {
    if (trend === "RISING") {
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-500">
          <ArrowUpRight className="h-3 w-3" /> Up
        </span>
      );
    }
    if (trend === "FALLING") {
      return (
        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-500">
          <ArrowDownRight className="h-3 w-3" /> Down
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] text-muted-token">
        <Minus className="h-3 w-3" /> Steady
      </span>
    );
  };

  const ruleAlertMap = useMemo(() => {
    const map = new Map<number, EvaluatedWatchAlert>();
    for (const a of worldwide?.watchAlerts ?? []) {
      map.set(a.ruleId, a);
    }
    return map;
  }, [worldwide]);

  return (
    <>
      {/* ---------------------------------------------------------------- */}
      {/* COMPACT SIDEBAR CARD (embedded in Live Vision View)              */}
      {/* ---------------------------------------------------------------- */}
      <section className="surface-card rounded-xl">
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-token px-3.5 py-2.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-sm font-bold tracking-tight">
              <Globe className="h-4 w-4 text-cyan-500 shrink-0" />
              <span className="truncate">Worldwide Inventory Totals</span>
            </h2>
            <p className="mt-0.5 text-[10px] text-secondary-token">
              10 global domains · unique deduplication · live watch rules
            </p>
          </div>
          <div className="flex items-center gap-1">
            {isAuthenticated && (
              <a
                href={exportUrl("csv")}
                className="inline-flex items-center gap-1 rounded-md border border-token surface-elevated px-2 py-1 text-[10px] font-semibold hover:border-cyan-500/40"
                title="Export CSV"
              >
                <Download className="h-3 w-3 text-emerald-500" /> CSV
              </a>
            )}
            <button
              type="button"
              onClick={() => setStudioOpen(true)}
              className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/12 px-2 py-1 text-[10px] font-bold text-cyan-600 dark:text-cyan-300 hover:bg-cyan-500/20"
            >
              <Maximize2 className="h-3 w-3" /> Studio
            </button>
          </div>
        </header>

        <div className="p-3.5 space-y-3">
          {/* Time Window Selector */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-token bg-black/10 p-0.5 dark:bg-black/25">
              {WINDOW_OPTIONS.filter((w) => w.key !== "30d").map((w) => (
                <button
                  key={w.key}
                  type="button"
                  onClick={() => setWindowKey(w.key)}
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                    windowKey === w.key
                      ? "bg-cyan-600 text-white"
                      : "text-secondary-token hover:text-primary-token"
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void fetchInventory(false)}
              className="inline-flex items-center gap-1 text-[10px] font-semibold text-secondary-token hover:text-primary-token"
              title="Refresh Inventory"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin text-cyan-500" : ""}`} />
              Sync
            </button>
          </div>

          {/* 4 Live KPI Tiles */}
          <div className="grid grid-cols-2 gap-2">
            <div className="surface-elevated rounded-lg px-2.5 py-2">
              <p className="text-[10px] text-secondary-token">Total Detections</p>
              <p className="tabular-nums-mono text-base font-bold text-cyan-500">
                {worldwide?.totals.totalDetections ?? 0}
              </p>
            </div>
            <div className="surface-elevated rounded-lg px-2.5 py-2">
              <p className="text-[10px] text-secondary-token">Est. Unique Items</p>
              <p className="tabular-nums-mono text-base font-bold text-emerald-500">
                {worldwide?.totals.uniqueAssetInstances ?? 0}
              </p>
            </div>
            <div className="surface-elevated rounded-lg px-2.5 py-2">
              <p className="text-[10px] text-secondary-token">Active Domains</p>
              <p className="tabular-nums-mono text-base font-bold text-purple-400">
                {worldwide?.totals.activeDomainsCount ?? 0}
                <span className="text-[10px] font-normal text-muted-token"> / 10</span>
              </p>
            </div>
            <div className="surface-elevated rounded-lg px-2.5 py-2">
              <p className="text-[10px] text-secondary-token">Risk / Rule Alerts</p>
              <p
                className={`tabular-nums-mono text-base font-bold ${
                  (worldwide?.totals.watchViolationsCount ?? 0) > 0
                    ? "text-red-500"
                    : (worldwide?.totals.highRiskCount ?? 0) > 0
                      ? "text-amber-500"
                      : "text-primary-token"
                }`}
              >
                {totalAlerts}
              </p>
            </div>
          </div>

          {/* Watch Breach Banner */}
          {(worldwide?.watchAlerts.length ?? 0) > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[10px] text-red-600 dark:text-red-300">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="min-w-0">
                <p className="font-bold">
                  {worldwide!.watchAlerts.length} Watch Rule Breach(es) Active
                </p>
                <p className="truncate">{worldwide!.watchAlerts[0]!.message}</p>
              </div>
            </div>
          )}

          {/* Worldwide Domain Breakdown Bars */}
          {activeDomains.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] font-semibold text-secondary-token">
                <span>Active Worldwide Domains</span>
                {domainFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setDomainFilter("all")}
                    className="text-cyan-500 hover:underline"
                  >
                    Clear filter
                  </button>
                )}
              </div>
              <div className="space-y-1.5 max-h-[168px] overflow-y-auto pr-0.5">
                {activeDomains.map((d) => {
                  const selected = domainFilter === d.domainKey;
                  return (
                    <button
                      key={d.domainKey}
                      type="button"
                      onClick={() => setDomainFilter(selected ? "all" : d.domainKey)}
                      className={`w-full rounded-lg border px-2 py-1.5 text-left transition ${
                        selected
                          ? "border-cyan-500/60 bg-cyan-500/12"
                          : "border-transparent surface-elevated hover:border-token"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[10px]">
                        <span className="flex items-center gap-1.5 min-w-0 font-semibold">
                          <span className={`h-2 w-2 rounded-full shrink-0 ${d.dotClass}`} />
                          <span className="truncate">{d.shortLabel}</span>
                          <span className="font-mono text-[9px] text-muted-token">{d.code}</span>
                        </span>
                        <span className="tabular-nums-mono shrink-0 font-bold">
                          {d.count}
                          <span className="ml-1 font-normal text-muted-token">({d.sharePct}%)</span>
                        </span>
                      </div>
                      <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-black/15 dark:bg-white/10">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${Math.max(4, d.sharePct)}%`, backgroundColor: d.hexColor }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Search */}
          {isAuthenticated && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-token" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any item, SKU, domain, or camera…"
                className={`${inputClass} w-full py-1.5 pl-8 pr-2 text-[11px]`}
              />
            </div>
          )}

          {error && <p className="text-[10px] text-red-500">{error}</p>}

          {/* Top Assets List */}
          {!isAuthenticated ? (
            <EmptyState title="Sign in to sync totals" hint="Live worldwide inventory streams automatically after login." />
          ) : (worldwide?.topAssets.length ?? 0) === 0 ? (
            <EmptyState title="No assets in this window" hint="Detections appear here across all 10 worldwide domains." />
          ) : (
            <ul className="space-y-1.5 max-h-[190px] overflow-y-auto pr-0.5 text-[11px]">
              {worldwide!.topAssets.slice(0, 10).map((asset) => (
                <li
                  key={asset.label}
                  className="flex items-center justify-between gap-2 rounded-lg border border-token/60 surface-elevated px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{asset.displayLabel}</span>
                      {asset.riskTier !== "NORMAL" && (
                        <Chip tone={RISK_TONES[asset.riskTier]}>{asset.riskTier.replace("_", " ")}</Chip>
                      )}
                    </div>
                    <p className="truncate font-mono text-[9px] text-muted-token">
                      {asset.assetCode} · {asset.domainShort} · {asset.cameraCount} cam
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums-mono">
                    <p className="text-[11px] font-bold">
                      {asset.count}x <span className="text-[9px] font-normal text-muted-token">({asset.uniqueInstances}u)</span>
                    </p>
                    <p className="text-[9px] text-secondary-token">{asset.avgConfidence}% avg</p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            onClick={() => setStudioOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-token surface-elevated py-1.5 text-[11px] font-semibold hover:border-cyan-500/40"
          >
            <Globe className="h-3.5 w-3.5 text-cyan-500" />
            Open Full Worldwide Inventory Studio
          </button>
        </div>
      </section>

      {/* ---------------------------------------------------------------- */}
      {/* FULL WORLDWIDE INVENTORY STUDIO MODAL                            */}
      {/* ---------------------------------------------------------------- */}
      {studioOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm">
          <div className="flex max-h-[94vh] w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-cyan-500/35 bg-[#090f1d] text-slate-100 shadow-2xl">
            {/* Studio Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-base font-bold tracking-tight text-white">
                  <Globe className="h-5 w-5 text-cyan-400" />
                  Worldwide Detected Inventory Studio
                </h2>
                <p className="text-[11px] text-slate-400">
                  10 global domains · ISO/UNSPSC-style SKU coding · watch-rule alerts · deduplicated counts · real-time SSE sync
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={exportUrl("csv")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  <Download className="h-3.5 w-3.5" /> Export CSV
                </a>
                <a
                  href={exportUrl("json")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/12 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20"
                >
                  <Download className="h-3.5 w-3.5" /> Export JSON
                </a>
                <button
                  type="button"
                  onClick={() => setStudioOpen(false)}
                  className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white"
                  aria-label="Close Worldwide Inventory Studio"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Studio Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5">
              {/* Filter Toolbar */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                  {WINDOW_OPTIONS.map((w) => (
                    <button
                      key={w.key}
                      type="button"
                      onClick={() => setWindowKey(w.key)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${
                        windowKey === w.key ? "bg-cyan-600 text-white" : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {w.label}
                    </button>
                  ))}
                </div>

                <select
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                >
                  <option value="all">All 10 Worldwide Domains</option>
                  {WORLDWIDE_DOMAINS.map((d) => (
                    <option key={d.key} value={d.key}>
                      [{d.code}] {d.shortLabel}
                    </option>
                  ))}
                </select>

                <select
                  value={cameraFilter}
                  onChange={(e) => setCameraFilter(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                >
                  <option value="all">All Cameras & Sources</option>
                  {(worldwide?.byCamera ?? []).map((c) => (
                    <option key={c.cameraName} value={c.cameraName}>
                      {c.cameraName} ({c.total})
                    </option>
                  ))}
                </select>

                <select
                  value={String(minConf)}
                  onChange={(e) => setMinConf(Number(e.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 outline-none focus:border-cyan-500"
                >
                  <option value="0">Any Confidence</option>
                  <option value="0.5">≥ 50% Conf</option>
                  <option value="0.7">≥ 70% Conf</option>
                  <option value="0.85">≥ 85% High Precision</option>
                </select>

                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter label, asset SKU, domain code, camera..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-2 text-xs text-slate-100 outline-none focus:border-cyan-500"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void fetchInventory(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold hover:border-cyan-500/60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-cyan-400" : ""}`} />
                  Refresh
                </button>
              </div>

              {notice && (
                <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-xs text-emerald-300">
                  {notice}
                </div>
              )}
              {error && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/12 px-3 py-2 text-xs text-red-300">
                  {error}
                </div>
              )}

              {/* Active Watch Breaches */}
              {(worldwide?.watchAlerts.length ?? 0) > 0 && (
                <div className="rounded-xl border border-red-500/45 bg-red-950/35 p-3.5 space-y-2">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-red-300">
                    <AlertTriangle className="h-4 w-4" />
                    Active Worldwide Inventory Watch Breaches ({worldwide!.watchAlerts.length})
                  </p>
                  <div className="grid gap-2 md:grid-cols-2">
                    {worldwide!.watchAlerts.map((alert) => (
                      <div
                        key={alert.ruleId}
                        className="flex items-start justify-between gap-2 rounded-lg border border-red-500/30 bg-black/30 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-red-200">{alert.message}</p>
                          <p className="text-[10px] text-slate-400">
                            Mode: {alert.ruleMode} · Domain: {alert.worldDomain} · Scope: {alert.cameraScope}
                          </p>
                        </div>
                        <Chip tone={alert.severity === "CRITICAL" || alert.severity === "HIGH" ? "red" : "amber"}>
                          {alert.severity}
                        </Chip>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 10-Domain Worldwide Bento Grid */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    10 Worldwide Object Domains ({worldwide?.totals.activeDomainsCount ?? 0} active)
                  </h3>
                  <span className="tabular-nums-mono text-[11px] text-slate-400">
                    Avg Confidence: <strong className="text-cyan-300">{worldwide?.totals.avgConfidence ?? 0}%</strong> ·{" "}
                    Unique Classes: <strong className="text-white">{worldwide?.totals.uniqueClasses ?? 0}</strong> ·{" "}
                    Active Cameras: <strong className="text-white">{worldwide?.totals.activeCameras ?? 0}</strong>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                  {(worldwide?.byWorldDomain ?? []).map((d) => {
                    const selected = domainFilter === d.domainKey;
                    return (
                      <button
                        key={d.domainKey}
                        type="button"
                        onClick={() => setDomainFilter(selected ? "all" : d.domainKey)}
                        className={`rounded-xl border p-3 text-left transition ${
                          selected
                            ? "border-cyan-400 bg-cyan-500/15"
                            : "border-slate-800 bg-slate-900/65 hover:border-slate-600"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                            <span className={`h-2 w-2 rounded-full ${d.dotClass}`} />
                            {d.code}
                          </span>
                          <span className="tabular-nums-mono text-[10px] text-slate-400">{d.sharePct}%</span>
                        </div>
                        <p className="mt-1 truncate text-xs font-bold text-slate-100">{d.shortLabel}</p>
                        <div className="mt-1.5 flex items-baseline justify-between gap-1 tabular-nums-mono">
                          <span className="text-lg font-bold" style={{ color: d.count > 0 ? d.hexColor : "#64748b" }}>
                            {d.count}
                          </span>
                          <span className="text-[10px] text-slate-400">
                            {d.uniqueInstances}u · {d.uniqueClasses} cls
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${d.count > 0 ? Math.max(4, d.sharePct) : 0}%`, backgroundColor: d.hexColor }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Analytics Charts Row */}
              <div className="grid gap-4 lg:grid-cols-3">
                <div className="lg:col-span-2 min-w-0 rounded-xl border border-slate-800 bg-slate-900/65 p-4">
                  <h3 className="mb-2 text-xs font-bold text-slate-200">
                    Worldwide Detection Velocity Timeline ({windowKey.toUpperCase()})
                  </h3>
                  {(worldwide?.hourlyTimeline.length ?? 0) === 0 ? (
                    <div className="flex h-[210px] items-center justify-center text-xs text-slate-400">
                      No timeline detections in selected window.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={210}>
                      <AreaChart data={worldwide!.hourlyTimeline} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                        <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" />
                        <XAxis dataKey="label" tick={{ fill: "#94a3b8", fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fill: "#94a3b8", fontSize: 10 }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: "#0f172a",
                            borderColor: "#334155",
                            borderRadius: "0.5rem",
                            fontSize: "11px",
                            color: "#f8fafc",
                          }}
                        />
                        <Area type="monotone" dataKey="electronics" stackId="1" stroke="#06b6d4" fill="#06b6d4" fillOpacity={0.35} name="Electronics & IT" />
                        <Area type="monotone" dataKey="ppe" stackId="1" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.35} name="PPE & Safety" />
                        <Area type="monotone" dataKey="vehicles" stackId="1" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.35} name="Vehicles" />
                        <Area type="monotone" dataKey="hazmat" stackId="1" stroke="#ef4444" fill="#ef4444" fillOpacity={0.45} name="Hazmat/Threats" />
                        <Area type="monotone" dataKey="other" stackId="1" stroke="#a855f7" fill="#a855f7" fillOpacity={0.28} name="Other Domains" />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>

                {/* Camera & Confidence Breakdown */}
                <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/65 p-4">
                  <h3 className="text-xs font-bold text-slate-200">Confidence Quality Tiers</h3>
                  <div className="grid grid-cols-3 gap-2 text-center tabular-nums-mono">
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2">
                      <p className="text-sm font-bold text-emerald-400">{worldwide?.confidenceTiers.high ?? 0}</p>
                      <p className="text-[9px] text-slate-400">≥ 85% High</p>
                    </div>
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2">
                      <p className="text-sm font-bold text-amber-400">{worldwide?.confidenceTiers.medium ?? 0}</p>
                      <p className="text-[9px] text-slate-400">60–84% Med</p>
                    </div>
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2">
                      <p className="text-sm font-bold text-red-400">{worldwide?.confidenceTiers.low ?? 0}</p>
                      <p className="text-[9px] text-slate-400">&lt; 60% Low</p>
                    </div>
                  </div>

                  <h4 className="pt-1 text-[11px] font-bold text-slate-300">Top Cameras / Locations</h4>
                  <div className="space-y-1.5 max-h-[100px] overflow-y-auto text-[11px]">
                    {(worldwide?.byCamera ?? []).slice(0, 6).map((cam) => (
                      <div key={cam.cameraName} className="flex items-center justify-between gap-2 rounded bg-slate-950/70 px-2.5 py-1">
                        <span className="truncate text-slate-200">{cam.cameraName}</span>
                        <span className="tabular-nums-mono shrink-0 text-[10px] text-slate-400">
                          <strong className="text-cyan-300">{cam.total}</strong> · {cam.topDomainShort}
                        </span>
                      </div>
                    ))}
                  </div>

                  <h4 className="text-[11px] font-bold text-slate-300">Detection Engine Sources</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {(worldwide?.bySource ?? []).map((src) => (
                      <span
                        key={src.source}
                        className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                      >
                        {src.source}: {src.count} ({src.sharePct}%)
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Master Asset Ledger Table */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    Master Worldwide Asset Ledger
                  </h3>
                  <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setLedgerMode("grouped")}
                      className={`rounded-md px-2.5 py-1 font-semibold ${
                        ledgerMode === "grouped" ? "bg-cyan-600 text-white" : "text-slate-400 hover:text-white"
                      }`}
                    >
                      Grouped Assets ({worldwide?.topAssets.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setLedgerMode("raw")}
                      className={`rounded-md px-2.5 py-1 font-semibold ${
                        ledgerMode === "raw" ? "bg-cyan-600 text-white" : "text-slate-400 hover:text-white"
                      }`}
                    >
                      Raw Stream ({rawRows.length})
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
                  {ledgerMode === "grouped" ? (
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="px-3 py-2">Asset Code</th>
                          <th className="px-3 py-2">Object / Asset</th>
                          <th className="px-3 py-2">Worldwide Domain</th>
                          <th className="px-3 py-2">Risk Tier</th>
                          <th className="px-3 py-2 text-right">Detections</th>
                          <th className="px-3 py-2 text-right">Est. Unique</th>
                          <th className="px-3 py-2 text-right">Avg Conf</th>
                          <th className="px-3 py-2">Cameras</th>
                          <th className="px-3 py-2">Trend</th>
                          <th className="px-3 py-2">Last Seen</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {(worldwide?.topAssets ?? []).map((a) => (
                          <tr key={a.label} className="hover:bg-slate-800/40">
                            <td className="px-3 py-2 font-mono text-[10px] text-cyan-300">{a.assetCode}</td>
                            <td className="px-3 py-2 font-semibold text-white">{a.displayLabel}</td>
                            <td className="px-3 py-2">
                              <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${a.chipClass}`}>
                                {a.domainCode} · {a.domainShort}
                              </span>
                            </td>
                            <td className="px-3 py-2">
                              <Chip tone={RISK_TONES[a.riskTier]}>{a.riskTier}</Chip>
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums-mono font-bold">{a.count}</td>
                            <td className="px-3 py-2 text-right tabular-nums-mono text-emerald-400">{a.uniqueInstances}</td>
                            <td className="px-3 py-2 text-right tabular-nums-mono">{a.avgConfidence}%</td>
                            <td className="px-3 py-2 text-[10px] text-slate-300 max-w-[180px] truncate" title={a.cameras.join(", ")}>
                              {a.cameraCount} cam ({a.cameras[0]})
                            </td>
                            <td className="px-3 py-2">{trendBadge(a.trend)}</td>
                            <td className="px-3 py-2 tabular-nums-mono text-[10px] text-slate-400">
                              {new Date(a.lastSeen).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-950 text-[10px] uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="px-3 py-2">ID</th>
                          <th className="px-3 py-2">Timestamp</th>
                          <th className="px-3 py-2">Asset Code</th>
                          <th className="px-3 py-2">Label</th>
                          <th className="px-3 py-2">Domain</th>
                          <th className="px-3 py-2">Camera</th>
                          <th className="px-3 py-2 text-right">Conf</th>
                          <th className="px-3 py-2">Source</th>
                          {isAdmin && <th className="px-3 py-2 text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/80">
                        {rawRows.slice(0, 150).map((row) => {
                          const cls = row.worldwide ?? classifyWorldwideAsset(row.label, row.category);
                          return (
                            <tr key={row.id} className="hover:bg-slate-800/40">
                              <td className="px-3 py-1.5 font-mono text-[10px] text-slate-400">#{row.id}</td>
                              <td className="px-3 py-1.5 tabular-nums-mono text-[10px] text-slate-300">
                                {new Date(row.detectedAt).toLocaleString()}
                              </td>
                              <td className="px-3 py-1.5 font-mono text-[10px] text-cyan-300">{cls.assetCode}</td>
                              <td className="px-3 py-1.5 font-semibold text-white">{cls.displayLabel}</td>
                              <td className="px-3 py-1.5 text-[10px] text-slate-300">{cls.domainCode}</td>
                              <td className="px-3 py-1.5 text-[10px] text-slate-300">{row.cameraName}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums-mono">{Math.round(row.confidence * 100)}%</td>
                              <td className="px-3 py-1.5 font-mono text-[10px] text-slate-400">{row.source}</td>
                              {isAdmin && (
                                <td className="px-3 py-1.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteRawRow(row.id)}
                                    className="inline-flex items-center gap-1 rounded border border-red-500/35 px-1.5 py-0.5 text-[10px] text-red-400 hover:bg-red-500/15"
                                    title="Remove false-positive detection"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              {/* Watch Rules & Manual Asset Reconciliation Split Panel */}
              {canManage && (
                <div className="grid gap-4 lg:grid-cols-2">
                  {/* Watch Rules Manager */}
                  <div className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-3">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-200">
                      <ShieldAlert className="h-4 w-4 text-amber-400" />
                      Inventory Watch Rules & Threshold Alerts
                    </h3>
                    <form onSubmit={(e) => void handleSaveRule(e)} className="grid gap-2 sm:grid-cols-2">
                      <input
                        value={rulePattern}
                        onChange={(e) => setRulePattern(e.target.value)}
                        placeholder="Label pattern (e.g. mobile phone, knife)"
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                        required
                      />
                      <select
                        value={ruleDomain}
                        onChange={(e) => setRuleDomain(e.target.value)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="all">Any Domain</option>
                        {WORLDWIDE_DOMAINS.map((d) => (
                          <option key={d.key} value={d.key}>
                            {d.code} — {d.shortLabel}
                          </option>
                        ))}
                      </select>
                      <select
                        value={ruleMode}
                        onChange={(e) => setRuleMode(e.target.value as InventoryRuleMode)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                      >
                        <option value="restricted_ban">Restricted Ban (≥1 triggers)</option>
                        <option value="max_allowed">Max Allowed (&gt; threshold)</option>
                        <option value="min_stock">Min Stock (&lt; threshold)</option>
                      </select>
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          max={10000}
                          value={ruleThreshold}
                          onChange={(e) => setRuleThreshold(Number(e.target.value))}
                          className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                          title="Threshold Count"
                        />
                        <select
                          value={ruleSeverity}
                          onChange={(e) => setRuleSeverity(e.target.value as "INFO" | "WARNING" | "HIGH" | "CRITICAL")}
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white outline-none"
                        >
                          <option value="INFO">INFO</option>
                          <option value="WARNING">WARNING</option>
                          <option value="HIGH">HIGH</option>
                          <option value="CRITICAL">CRITICAL</option>
                        </select>
                      </div>
                      <input
                        value={ruleCamera}
                        onChange={(e) => setRuleCamera(e.target.value)}
                        placeholder="Camera scope (ALL or camera name)"
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                      />
                      <button type="submit" disabled={ruleBusy} className={buttonPrimary}>
                        <Plus className="h-3.5 w-3.5" /> {ruleBusy ? "Saving..." : "Add Watch Rule"}
                      </button>
                    </form>

                    <div className="space-y-1.5 max-h-[160px] overflow-y-auto text-xs">
                      {watchRules.length === 0 ? (
                        <p className="text-[11px] text-slate-400">No watch rules configured yet.</p>
                      ) : (
                        watchRules.map((rule) => {
                          const breached = ruleAlertMap.has(rule.id);
                          return (
                            <div
                              key={rule.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/75 px-3 py-2"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-100 truncate">
                                  &quot;{rule.labelPattern}&quot; ·{" "}
                                  <span className="font-mono text-[10px] text-cyan-300">{rule.ruleMode}</span>
                                  {rule.ruleMode !== "restricted_ban" && ` (${rule.thresholdCount})`}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                  Domain: {rule.worldDomain} · Cam: {rule.cameraScope}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Chip tone={!rule.active ? "neutral" : breached ? "red" : "emerald"}>
                                  {!rule.active ? "OFF" : breached ? "BREACHED" : "OK"}
                                </Chip>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleRule(rule)}
                                  className={buttonGhost}
                                >
                                  {rule.active ? "Pause" : "Enable"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRule(rule.id)}
                                  className="rounded border border-red-500/35 p-1 text-red-400 hover:bg-red-500/15"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Manual Asset Check-In */}
                  <div className="rounded-xl border border-slate-800 bg-slate-900/65 p-4 space-y-3">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-200">
                      <Plus className="h-4 w-4 text-emerald-400" />
                      Manual Worldwide Asset Check-In / Reconciliation
                    </h3>
                    <form onSubmit={(e) => void handleLogManualItem(e)} className="space-y-2.5">
                      <input
                        value={manualLabel}
                        onChange={(e) => setManualLabel(e.target.value)}
                        placeholder="Any object worldwide (e.g. forklift, macbook laptop, chemical drum, dog)"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white outline-none focus:border-cyan-500"
                        required
                      />
                      {manualPreview && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700/80 bg-slate-950/90 px-3 py-1.5 text-[11px]">
                          <span className="text-slate-400">Auto-Classified:</span>
                          <span className="font-mono text-cyan-300">{manualPreview.assetCode}</span>
                          <Chip tone={RISK_TONES[manualPreview.riskTier]}>{manualPreview.domainCode}</Chip>
                          <span className="text-slate-200">{manualPreview.domainLabel}</span>
                          <Chip tone={RISK_TONES[manualPreview.riskTier]}>{manualPreview.riskTier}</Chip>
                        </div>
                      )}
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          value={manualCamera}
                          onChange={(e) => setManualCamera(e.target.value)}
                          placeholder="Location / Camera"
                          className="col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                        />
                        <input
                          type="number"
                          min={1}
                          max={25}
                          value={manualQty}
                          onChange={(e) => setManualQty(Math.max(1, Math.min(25, Number(e.target.value) || 1)))}
                          className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none"
                          title="Quantity"
                        />
                      </div>
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex items-center gap-2 text-[11px] text-slate-300">
                          Confidence:
                          <input
                            type="range"
                            min={0.5}
                            max={1}
                            step={0.01}
                            value={manualConf}
                            onChange={(e) => setManualConf(Number(e.target.value))}
                            className="accent-cyan-500"
                          />
                          <span className="tabular-nums-mono font-bold text-cyan-300">
                            {Math.round(manualConf * 100)}%
                          </span>
                        </label>
                        <button type="submit" disabled={manualBusy} className={buttonPrimary}>
                          <Plus className="h-3.5 w-3.5" /> {manualBusy ? "Logging..." : "Check In Asset"}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
