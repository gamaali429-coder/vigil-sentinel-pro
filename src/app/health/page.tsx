"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Cpu, Database, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { Chip, buttonGhost, buttonPrimary } from "@/components/ui";

interface HealthResponse {
  ok?: boolean;
  uptimeSeconds?: number;
  components?: {
    database?: { ok?: boolean; latencyMs?: number };
    cameraFleet?: { online?: number; total?: number };
  };
  counts?: {
    cameras?: number;
    incidents?: number;
    zones?: number;
  };
}

interface BridgeResponse {
  reachable?: boolean;
  model?: string;
  device?: string;
  loaded?: boolean;
  error?: string;
  cameras?: Array<{ cameraId: string; health: string }>;
}

export default function HealthPage() {
  const [apiHealth, setApiHealth] = useState<HealthResponse | null>(null);
  const [bridge, setBridge] = useState<BridgeResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, bRes] = await Promise.all([
        fetch("/api/health", { cache: "no-store" }).then((r) => r.json()).catch(() => null),
        fetch("/api/cameras/bridge", { cache: "no-store" }).then((r) => r.json()).catch(() => null),
      ]);
      setApiHealth(hRes as HealthResponse | null);
      setBridge(bRes as BridgeResponse | null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(t);
  }, [refresh]);

  const dbOk = Boolean(apiHealth?.ok);
  const bridgeOk = Boolean(bridge?.reachable);

  return (
    <div className="min-h-screen p-6 bg-canvas-token">
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="rounded-2xl border border-token glass-surface p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-sky-500/15 border border-sky-500/30 grid place-items-center">
              <ShieldCheck className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-primary-token">Vigil Sentinel Pro — System Health</h1>
              <p className="text-xs text-secondary-token">Live diagnostics for PostgreSQL, Vision Bridge, models and cameras.</p>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => void refresh()} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
            <Link href="/" className={buttonPrimary}>
              <ArrowLeft className="h-3.5 w-3.5" /> Open App
            </Link>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-token glass-surface p-5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold flex items-center gap-1.5 text-primary-token">
                <Database className="h-4 w-4 text-emerald-500" /> PostgreSQL Database
              </span>
              <Chip tone={dbOk ? "emerald" : "red"}>
                {dbOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                {dbOk ? "ONLINE" : "CHECK"}
              </Chip>
            </div>
            <p className="text-secondary-token">
              Latency: <strong>{apiHealth?.components?.database?.latencyMs ?? "--"} ms</strong>
            </p>
            <p className="text-secondary-token">
              Configured cameras: <strong>{apiHealth?.counts?.cameras ?? 0}</strong> · Incidents: <strong>{apiHealth?.counts?.incidents ?? 0}</strong>
            </p>
          </div>

          <div className="rounded-2xl border border-token glass-surface p-5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold flex items-center gap-1.5 text-primary-token">
                <Cpu className="h-4 w-4 text-sky-500" /> Python Vision Bridge (8001)
              </span>
              <Chip tone={bridgeOk ? "emerald" : "amber"}>
                {bridgeOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                {bridgeOk ? "ONLINE" : "OFFLINE"}
              </Chip>
            </div>
            <p className="text-secondary-token">
              Model: <strong>{bridge?.model ?? (bridge?.error || "Sign in or start port 8001")}</strong>
            </p>
            <p className="text-secondary-token">
              Device: <strong>{bridge?.device ?? "--"}</strong> · Active streams: <strong>{bridge?.cameras?.length ?? 0}</strong>
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-token glass-surface p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-secondary-token">Need to start both services together on Windows? Run <code className="font-mono text-primary-token">.\start.bat</code></span>
          <div className="flex gap-2">
            <Link href="/setup" className={buttonGhost}>Setup Status</Link>
            <Link href="/login" className={buttonGhost}>Sign In</Link>
          </div>
        </div>
      </div>
    </div>
  );
}
