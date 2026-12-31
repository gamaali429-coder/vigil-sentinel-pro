"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useState } from "react";
import { CheckCircle2, KeyRound, Loader2, RefreshCw, ShieldCheck, XCircle } from "lucide-react";
import { KNOWN_GATE_LABELS } from "./gate-labels";
import { buttonGhost, buttonPrimary } from "@/components/ui";

type IntegrityEntry = { path: string; sha256: string; sizeBytes: number; status: string };
type IntegrityReport = {
  ok: boolean;
  verifiedAt: string;
  protectedFiles: number;
  sealedFiles: number;
  tampered: IntegrityEntry[];
  missing: string[];
  entries: IntegrityEntry[];
  lockdownRecommended: boolean;
  message: string;
};

type GateRow = { key: string; label: string; section: string; enabled: boolean; requiresActivation: boolean; approvedBy: string };

export default function SecurityConsole() {
  const [report, setReport] = useState<IntegrityReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const [fingerprint, setFingerprint] = useState("");
  const [issuedKey, setIssuedKey] = useState("");
  const [presentedKey, setPresentedKey] = useState("");
  const [verifyResult, setVerifyResult] = useState("");

  const [gates, setGates] = useState<GateRow[] | null>(null);

  async function run(path: string, method: "GET" | "POST" | "PUT", body?: unknown) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError((data as { error?: string }).error ?? `Request failed (${response.status}).`);
        return null;
      }
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    const data = (await run("/api/platform/integrity", "GET")) as IntegrityReport | null;
    if (data) {
      setReport(data);
      setNotice(data.message);
    }
  }

  async function seal() {
    const data = (await run("/api/platform/integrity", "POST")) as { sealed?: number; message?: string } | null;
    if (data) setNotice(data.message ?? `Sealed ${data.sealed} files.`);
  }

  async function issue() {
    if (!fingerprint.trim()) {
      setError("Enter the hardware fingerprint of the machine to activate.");
      return;
    }
    const data = (await run("/api/platform/activation", "POST", {
      action: "issue",
      fingerprint: fingerprint.trim(),
      label: "Installer key",
      scopes: ["core", "biometrics", "marine", "paid"],
    })) as { key?: string; warning?: string } | null;
    if (data?.key) {
      setIssuedKey(data.key);
      setNotice("Key issued. Copy it now — only its SHA-256 hash is stored.");
    }
  }

  async function verifyKey() {
    if (!presentedKey.trim()) {
      setError("Paste the activation key to verify.");
      return;
    }
    const data = (await run("/api/platform/activation", "POST", {
      action: "verify",
      key: presentedKey.trim(),
      fingerprint: fingerprint.trim() || undefined,
    })) as { ok?: boolean; reason?: string; scopes?: string[] } | null;
    if (data) {
      setVerifyResult(data.ok ? `Activated · scopes: ${(data.scopes ?? []).join(", ")}` : data.reason ?? "Rejected.");
    }
  }

  async function loadGates() {
    const data = (await run("/api/platform/activation", "GET")) as { gates?: GateRow[] } | null;
    if (data?.gates) setGates(data.gates);
  }

  async function toggleGate(gate: GateRow, enabled: boolean) {
    const data = (await run("/api/platform/activation", "PUT", { key: gate.key, enabled })) as { gates?: GateRow[] } | null;
    if (data?.gates) {
      setGates(data.gates);
      setNotice(`${gate.label} ${enabled ? "approved" : "denied"}.`);
    }
  }

  return (
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={buttonPrimary} onClick={() => void verify()} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          Verify integrity
        </button>
        <button type="button" className={buttonGhost} onClick={() => void seal()} disabled={busy}>
          <RefreshCw className="h-3.5 w-3.5" /> Seal current baseline
        </button>
      </div>

      {notice && (
        <p className="flex items-start gap-2 rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-2 text-[11px] text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {notice}
        </p>
      )}
      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-400/10 px-2.5 py-2 text-[11px] text-rose-300">
          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}

      {report && (
        <div className={`rounded-lg border p-2.5 ${report.ok ? "border-emerald-400/35 bg-emerald-400/8" : "border-rose-400/45 bg-rose-400/10"}`}>
          <p className="flex items-center gap-1.5 text-[11.5px] font-bold">
            {report.ok ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" /> : <XCircle className="h-3.5 w-3.5 text-rose-400" />}
            {report.ok ? "Integrity verified" : "TAMPER DETECTED — safe lockdown recommended"}
          </p>
          <p className="mt-1 font-mono text-[10px] text-muted-token">
            {report.protectedFiles} protected · {report.sealedFiles} sealed · verified {report.verifiedAt.slice(0, 19).replace("T", " ")}
          </p>
          {report.tampered.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[10px] text-rose-300">
              {report.tampered.map((entry) => (
                <li key={entry.path} className="font-mono">MODIFIED {entry.path}</li>
              ))}
            </ul>
          )}
          {report.missing.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[10px] text-amber-300">
              {report.missing.map((path) => <li key={path} className="font-mono">MISSING {path}</li>)}
            </ul>
          )}
          {report.entries.length > 0 && (
            <details className="mt-1.5">
              <summary className="cursor-pointer text-[10px] text-muted-token">Show all {report.entries.length} hashes</summary>
              <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
                {report.entries.map((entry) => (
                  <li key={entry.path} className="font-mono text-[9.5px] text-muted-token">
                    <span className={entry.status === "ok" ? "text-emerald-400" : "text-rose-400"}>{entry.status}</span>{" "}
                    {entry.path} {entry.sha256.slice(0, 12)}…
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      <div className="rounded-lg border border-token bg-raised/40 p-2.5">
        <p className="flex items-center gap-1.5 text-[11.5px] font-bold">
          <KeyRound className="h-3.5 w-3.5 text-cyan-500" /> Activation key
        </p>
        <label className="mt-1.5 block">
          <span className="label">Hardware fingerprint</span>
          <input className="input font-mono text-[11px]" value={fingerprint}
            onChange={(event) => setFingerprint(event.target.value)}
            placeholder="32-char fingerprint from the installer host" />
        </label>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          <button type="button" className={buttonPrimary} onClick={() => void issue()} disabled={busy}>Issue key</button>
          <input className="input w-56 font-mono text-[11px]" value={presentedKey}
            onChange={(event) => setPresentedKey(event.target.value)} placeholder="paste a key to verify" />
          <button type="button" className={buttonGhost} onClick={() => void verifyKey()} disabled={busy}>Verify</button>
        </div>
        {issuedKey && (
          <p className="mt-1.5 break-all rounded border border-amber-400/35 bg-amber-400/10 px-2 py-1 font-mono text-[10.5px] text-amber-200">
            {issuedKey}
          </p>
        )}
        {verifyResult && <p className="mt-1.5 text-[10.5px] text-muted-token">{verifyResult}</p>}
      </div>

      <div className="rounded-lg border border-token bg-raised/40 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11.5px] font-bold">Approve or deny a feature</p>
          <button type="button" className={buttonGhost} onClick={() => void loadGates()} disabled={busy}>
            <RefreshCw className="h-3.5 w-3.5" /> Load gates
          </button>
        </div>
        {gates && (
          <ul className="mt-2 space-y-1.5">
            {gates.map((gate) => (
              <li key={gate.key} className="flex flex-wrap items-center gap-1.5 rounded-md border border-token bg-surface/60 px-2 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[10.5px] font-semibold">
                    {KNOWN_GATE_LABELS[gate.key] ?? gate.label}
                  </span>
                  <span className="block font-mono text-[9px] text-muted-token">
                    {gate.requiresActivation ? "needs an activation key" : "no key needed"} · {gate.approvedBy || "not approved"}
                  </span>
                </span>
                <button type="button" className="btn btn-sm" disabled={gate.enabled || busy}
                  onClick={() => void toggleGate(gate, true)}>Approve</button>
                <button type="button" className="btn btn-sm" disabled={!gate.enabled || busy}
                  onClick={() => void toggleGate(gate, false)}>Deny</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
