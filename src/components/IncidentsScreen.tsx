"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Download,
  FileJson,
  FileSpreadsheet,
  HardHat,
  Loader2,
  Printer,
  Save,
  ScanLine,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
} from "lucide-react";
import type { IncidentDto } from "@/types/vigilai";
import type { IncidentStatus } from "@/db/schema";
import { api } from "@/lib/api";
import {
  Banner,
  Chip,
  EmptyState,
  Field,
  MetricTile,
  Panel,
  SeverityBadge,
  StatusBadge,
  buttonGhost,
  buttonPrimary,
  inputClass,
} from "@/components/ui";

const SEVERITIES = ["ALL", "CRITICAL", "HIGH", "WARNING", "INFO"] as const;
const CATEGORIES = ["ALL", "ROAD_TRAFFIC", "UNETHICAL_MOVEMENT", "PPE", "SITE_HAZARD"] as const;
const STATUSES = ["ALL", "OPEN", "ACKNOWLEDGED", "IN_REVIEW", "RESOLVED"] as const;

export function IncidentsScreen({
  incidents,
  isAdmin,
  onRefresh,
  onOpenRecordings,
}: {
  incidents: IncidentDto[];
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onOpenRecordings?: () => void;
}) {
  const [search, setSearch] = useState("");
  const [severity, setSeverity] = useState<string>("ALL");
  const [category, setCategory] = useState<string>("ALL");
  const [status, setStatus] = useState<string>("ALL");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const [assignedTo, setAssignedTo] = useState("");
  const [notes, setNotes] = useState("");
  const [workflow, setWorkflow] = useState<IncidentStatus>("OPEN");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printSheet, setPrintSheet] = useState(false);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return incidents.filter((incident) => {
      if (severity !== "ALL" && incident.severity !== severity) return false;
      if (category !== "ALL" && incident.category !== category) return false;
      if (status !== "ALL" && incident.status !== status) return false;
      if (!query) return true;
      return [
        incident.incidentCode,
        incident.title,
        incident.violationType,
        incident.cameraName,
        incident.licensePlate ?? "",
        incident.notes,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query);
    });
  }, [category, incidents, search, severity, status]);

  const selected = useMemo(
    () => filtered.find((incident) => incident.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId]
  );

  /*
   * React's "adjust state when a prop changes" pattern: syncing during render
   * avoids an extra commit that a mount/update effect would cause.
   */
  const [syncedIncidentId, setSyncedIncidentId] = useState<number | null>(null);
  if (selected && selected.id !== syncedIncidentId) {
    setSyncedIncidentId(selected.id);
    setAssignedTo(selected.assignedTo ?? "");
    setNotes(selected.notes ?? "");
    setWorkflow(selected.status);
  }

  const saveIncident = async (acknowledge: boolean) => {
    if (!selected || !isAdmin) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateIncident(selected.id, {
        status: acknowledge ? "ACKNOWLEDGED" : workflow,
        assignedTo: assignedTo.trim() || null,
        notes,
        acknowledge,
      });
      setNotice(acknowledge ? `${selected.incidentCode} acknowledged and stamped.` : `${selected.incidentCode} updated.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update incident.");
    } finally {
      setSaving(false);
    }
  };

  const removeIncident = async (incident: IncidentDto) => {
    if (!isAdmin) return;
    try {
      await api.deleteIncident(incident.id);
      setSelectedId(null);
      setNotice(`${incident.incidentCode} deleted.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete incident.");
    }
  };

  const clearAllIncidents = async () => {
    if (!isAdmin || !window.confirm("Delete ALL incident records from PostgreSQL?")) return;
    try {
      const res = await fetch("/api/incidents?all=1", { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSelectedId(null);
      setNotice("All incidents cleared.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear incidents.");
    }
  };

  const openPrintSheet = () => {
    setPrintSheet(true);
    window.setTimeout(() => window.print(), 220);
  };

  const counts = {
    open: incidents.filter((i) => i.status === "OPEN").length,
    critical: incidents.filter((i) => i.severity === "CRITICAL").length,
    plates: incidents.filter((i) => Boolean(i.licensePlate)).length,
    resolved: incidents.filter((i) => i.status === "RESOLVED").length,
    live: incidents.filter((i) => !i.isSimulation).length,
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Incident Operations & Audit Reports"
        subtitle="Triage severity, inspect evidence and ANPR telemetry, assign officers, record notes, and export CSV / JSON / PDF audit packs."
        icon={<ShieldAlert className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <a href="/api/reports/export?format=csv" className={buttonGhost}>
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
              Incidents CSV
            </a>
            <a href="/api/reports/export?format=anpr_csv" className={buttonGhost}>
              <Download className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              ANPR CSV
            </a>
            <a href="/api/reports/export?format=ppe_csv" className={buttonGhost}>
              <HardHat className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              PPE CSV
            </a>
            <a href="/api/reports/export?format=json" className={buttonGhost}>
              <FileJson className="w-3.5 h-3.5 text-sky-500" aria-hidden="true" />
              JSON Audit
            </a>
            <button type="button" onClick={openPrintSheet} className={buttonPrimary}>
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              Print / PDF
            </button>
            {onOpenRecordings && (
              <button type="button" onClick={onOpenRecordings} className={buttonGhost}>
                Event Gallery &amp; Clips
              </button>
            )}
            {isAdmin && incidents.length > 0 && (
              <button type="button" onClick={() => void clearAllIncidents()} className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/12 px-3 py-1.5 text-xs font-semibold text-red-500 hover:bg-red-500/20">
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear All
              </button>
            )}
          </>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <MetricTile label="Total Logged" value={incidents.length} />
          <MetricTile label="Open Triage" value={counts.open} tone="amber" />
          <MetricTile label="Critical" value={counts.critical} tone="red" />
          <MetricTile label="ANPR Linked" value={counts.plates} tone="cyan" />
          <MetricTile label="Resolved" value={counts.resolved} tone="emerald" />
          <MetricTile label="Live Camera Events" value={counts.live} hint="From live cameras" />
        </div>
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="surface-card rounded-xl p-3.5 flex flex-wrap items-center gap-2.5 no-print">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-muted-token absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search code, violation, camera, plate or note…"
            aria-label="Search incidents"
            className={`${inputClass} pl-8`}
          />
        </div>
        <select aria-label="Filter severity" value={severity} onChange={(event) => setSeverity(event.target.value)} className={`${inputClass} w-auto`}>
          {SEVERITIES.map((value) => (
            <option key={value} value={value}>
              {value === "ALL" ? "All severities" : value}
            </option>
          ))}
        </select>
        <select aria-label="Filter category" value={category} onChange={(event) => setCategory(event.target.value)} className={`${inputClass} w-auto`}>
          {CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {value === "ALL" ? "All categories" : value.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <select aria-label="Filter status" value={status} onChange={(event) => setStatus(event.target.value)} className={`${inputClass} w-auto`}>
          {STATUSES.map((value) => (
            <option key={value} value={value}>
              {value === "ALL" ? "All statuses" : value.replace(/_/g, " ")}
            </option>
          ))}
        </select>
        <span className="tabular-nums-mono text-[11px] text-muted-token">{filtered.length} rows</span>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start no-print">
        <div className="xl:col-span-7 surface-card rounded-xl overflow-hidden">
          <div className="overflow-x-auto max-h-[620px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">Incident log</caption>
              <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                <tr>
                  <th scope="col" className="py-2.5 px-3">Incident</th>
                  <th scope="col" className="py-2.5 px-2">Severity</th>
                  <th scope="col" className="py-2.5 px-2">ANPR / Speed</th>
                  <th scope="col" className="py-2.5 px-2">Status</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Logged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/15">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-6">
                      <EmptyState title="No incidents match these filters" hint="Reset severity, category or status filters." />
                    </td>
                  </tr>
                ) : (
                  filtered.map((incident) => {
                    const isSelected = selected?.id === incident.id;
                    return (
                      <tr
                        key={incident.id}
                        onClick={() => setSelectedId(incident.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") setSelectedId(incident.id);
                        }}
                        tabIndex={0}
                        role="button"
                        aria-pressed={isSelected}
                        className={`cursor-pointer transition-colors ${isSelected ? "bg-cyan-500/10" : "hover:bg-slate-500/8"}`}
                      >
                        <td className="py-2.5 px-3">
                          <p className="font-bold leading-snug line-clamp-2">{incident.title}</p>
                          <p className="flex flex-wrap items-center gap-1.5 text-[10px] text-secondary-token mt-1">
                            <span className="tabular-nums-mono text-cyan-500 dark:text-cyan-400">{incident.incidentCode}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate max-w-[190px]">{incident.cameraName}</span>
                            {incident.isSimulation && <Chip tone="amber">SAMPLE</Chip>}
                          </p>
                        </td>
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <SeverityBadge severity={incident.severity} />
                        </td>
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          {incident.licensePlate ? (
                            <Chip tone="cyan">{incident.licensePlate}</Chip>
                          ) : incident.speedKmh !== null ? (
                            <span className="tabular-nums-mono text-[11px] font-semibold">{incident.speedKmh.toFixed(1)} km/h</span>
                          ) : (
                            <span className="text-muted-token">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 whitespace-nowrap">
                          <StatusBadge status={incident.status} />
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums-mono text-[10px] text-secondary-token whitespace-nowrap">
                          {new Date(incident.createdAt).toLocaleString([], {
                            month: "short",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5">
          {!selected ? (
            <EmptyState title="Select an incident" hint="Open a row to inspect evidence, ANPR telemetry and the triage workflow." />
          ) : (
            <Panel
              title={selected.title}
              subtitle={`${selected.incidentCode} · ${selected.cameraName} · ${selected.mode}`}
              actions={
                isAdmin && (
                  <button
                    type="button"
                    aria-label={`Delete ${selected.incidentCode}`}
                    onClick={() => void removeIncident(selected)}
                    className="p-1.5 rounded-lg text-muted-token hover:text-red-500 hover:bg-red-500/10"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                )
              }
            >
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <SeverityBadge severity={selected.severity} />
                  <StatusBadge status={selected.status} />
                  <Chip tone="cyan">{selected.category.replace(/_/g, " ")}</Chip>
                  {selected.isSimulation && <Chip tone="amber">SAMPLE HISTORY</Chip>}
                  <Chip>
                    Track #{selected.trackId ?? "—"}
                  </Chip>
                  <Chip tone="emerald">{Math.round(selected.confidence * 100)}% conf</Chip>
                </div>

                {selected.evidenceUrl && (
                  <figure className="rounded-lg overflow-hidden border border-token bg-slate-950">
                    {/* Runtime data: URL captured from the live canvas; next/image
                        cannot optimise data URIs and adds a needless loader hop. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={selected.evidenceUrl}
                      alt={`Evidence snapshot for ${selected.incidentCode}`}
                      className="w-full h-44 object-cover"
                    />
                    <figcaption className="px-3 py-2 text-[10px] text-secondary-token">
                      Evidence capture · overall compliance at event {selected.overallCompliancePct.toFixed(1)}%
                    </figcaption>
                  </figure>
                )}

                <p className="text-xs text-secondary-token leading-relaxed">{selected.description}</p>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="surface-elevated rounded-lg p-2.5">
                    <span className="block text-[10px] text-muted-token">Violation rule</span>
                    <span className="font-semibold">{selected.violationType.replace(/_/g, " ")}</span>
                  </div>
                  <div className="surface-elevated rounded-lg p-2.5">
                    <span className="block text-[10px] text-muted-token">Logged at</span>
                    <span className="tabular-nums-mono font-semibold flex items-center gap-1">
                      <Clock className="w-3 h-3 text-cyan-500" aria-hidden="true" />
                      {new Date(selected.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {selected.speedKmh !== null && (
                    <div className="surface-elevated rounded-lg p-2.5">
                      <span className="block text-[10px] text-muted-token">Measured speed</span>
                      <span className="tabular-nums-mono font-bold text-red-500 dark:text-red-400">
                        {selected.speedKmh.toFixed(1)} km/h
                        {selected.speedLimitKmh !== null && (
                          <span className="text-muted-token font-normal"> / limit {selected.speedLimitKmh}</span>
                        )}
                      </span>
                    </div>
                  )}
                  {selected.licensePlate && (
                    <div className="surface-elevated rounded-lg p-2.5">
                      <span className="block text-[10px] text-muted-token">ANPR plate</span>
                      <span className="tabular-nums-mono font-bold text-amber-500 dark:text-amber-300 flex items-center gap-1">
                        <ScanLine className="w-3.5 h-3.5" aria-hidden="true" />
                        {selected.licensePlate}
                        {selected.plateConfidence !== null && ` (${(selected.plateConfidence * 100).toFixed(0)}%)`}
                      </span>
                    </div>
                  )}
                </div>

                <div className="space-y-3 pt-3 border-t border-token">
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Workflow status">
                      <select
                        disabled={!isAdmin}
                        value={workflow}
                        onChange={(event) => setWorkflow(event.target.value as IncidentStatus)}
                        className={inputClass}
                      >
                        {(["OPEN", "ACKNOWLEDGED", "IN_REVIEW", "RESOLVED"] as IncidentStatus[]).map((value) => (
                          <option key={value} value={value}>
                            {value.replace(/_/g, " ")}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Assigned officer">
                      <input
                        type="text"
                        disabled={!isAdmin}
                        value={assignedTo}
                        placeholder="Assign operator…"
                        onChange={(event) => setAssignedTo(event.target.value)}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <Field label="Operator investigation notes">
                    <textarea
                      rows={3}
                      disabled={!isAdmin}
                      value={notes}
                      placeholder="Verification detail, citation number, corrective site action…"
                      onChange={(event) => setNotes(event.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  {selected.acknowledgedBy && (
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      Acknowledged by {selected.acknowledgedBy}
                      {selected.acknowledgedAt && ` · ${new Date(selected.acknowledgedAt).toLocaleString()}`}
                    </p>
                  )}
                  {selected.resolvedAt && (
                    <p className="text-[11px] text-cyan-600 dark:text-cyan-400 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Resolved {new Date(selected.resolvedAt).toLocaleString()}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!isAdmin || saving}
                      onClick={() => void saveIncident(true)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-45"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      disabled={!isAdmin || saving}
                      onClick={() => void saveIncident(false)}
                      className={`flex-1 ${buttonPrimary}`}
                    >
                      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                      Save Changes
                    </button>
                  </div>
                  {!isAdmin && (
                    <p className="text-[11px] text-muted-token">
                      Viewer role: triage controls are read-only. Export reports remain available.
                    </p>
                  )}
                </div>
              </div>
            </Panel>
          )}
        </div>
      </div>

      {printSheet && (
        <section className="surface-card rounded-xl p-6 space-y-4 print-sheet">
          <header className="flex items-start justify-between gap-4 border-b border-token pb-3">
            <div>
              <h2 className="text-lg font-bold">VigiAI Sentinel Pro — Executive Safety, Ethics & ANPR Audit Report</h2>
              <p className="text-xs text-secondary-token">Generated {new Date().toLocaleString()}</p>
            </div>
            <button type="button" onClick={() => setPrintSheet(false)} className="no-print text-xs font-semibold underline">
              Close print preview
            </button>
          </header>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <MetricTile label="Incidents in view" value={filtered.length} />
            <MetricTile label="Critical" value={filtered.filter((i) => i.severity === "CRITICAL").length} tone="red" />
            <MetricTile label="ANPR plates" value={filtered.filter((i) => i.licensePlate).length} tone="cyan" />
            <MetricTile label="Resolved" value={filtered.filter((i) => i.status === "RESOLVED").length} tone="emerald" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <caption className="sr-only">Printable incident register</caption>
              <thead>
                <tr className="border-b border-token">
                  <th scope="col" className="py-1.5 pr-2">Code</th>
                  <th scope="col" className="py-1.5 pr-2">Violation</th>
                  <th scope="col" className="py-1.5 pr-2">Severity</th>
                  <th scope="col" className="py-1.5 pr-2">ANPR Plate</th>
                  <th scope="col" className="py-1.5 pr-2">Speed</th>
                  <th scope="col" className="py-1.5 pr-2">Status</th>
                  <th scope="col" className="py-1.5">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/20">
                {filtered.slice(0, 30).map((incident) => (
                  <tr key={incident.id}>
                    <td className="py-1.5 pr-2 font-mono">{incident.incidentCode}</td>
                    <td className="py-1.5 pr-2">{incident.title}</td>
                    <td className="py-1.5 pr-2 font-bold">{incident.severity}</td>
                    <td className="py-1.5 pr-2 font-mono">{incident.licensePlate ?? "—"}</td>
                    <td className="py-1.5 pr-2 font-mono">
                      {incident.speedKmh !== null ? `${incident.speedKmh.toFixed(1)} km/h` : "—"}
                    </td>
                    <td className="py-1.5 pr-2">{incident.status}</td>
                    <td className="py-1.5">{incident.notes || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
