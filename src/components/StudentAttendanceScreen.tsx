"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  UserCheck,
  XCircle,
} from "lucide-react";
import type { StudentAttendanceDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

export function StudentAttendanceScreen({
  canManage,
  cameraName,
}: {
  canManage: boolean;
  cameraName: string;
}) {
  const [rows, setRows] = useState<StudentAttendanceDto[]>([]);
  const [summary, setSummary] = useState({ total: 0, present: 0, late: 0, absent: 0 });
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [form, setForm] = useState({
    studentCode: "",
    studentName: "",
    status: "present" as "present" | "late" | "absent",
    notes: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.attendance();
      setRows(res.attendance);
      setSummary(res.summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load attendance.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.studentCode.trim() || !form.studentName.trim()) {
      setError("Enter both Student ID and Name.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await api.logAttendance({
        studentCode: form.studentCode.trim(),
        studentName: form.studentName.trim(),
        cameraName,
        status: form.status,
        confidence: 1,
        source: "manual",
        notes: form.notes.trim(),
      });
      setForm({ studentCode: "", studentName: "", status: "present", notes: "" });
      setNotice("Attendance entry recorded.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not log attendance.");
    } finally {
      setSubmitting(false);
    }
  };

  const updateStatus = async (id: number, status: "present" | "late" | "absent") => {
    setError(null);
    try {
      await api.updateAttendance({ id, status });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed.");
    }
  };

  const exportCsv = () => {
    const safe = (v: unknown) => {
      let s = String(v ?? "");
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = "ID,Student Code,Student Name,Status,Confidence,Camera,Source,Detected At\n";
    const body = rows
      .map((r) =>
        [
          r.id,
          r.studentCode,
          r.studentName,
          r.status,
          `${Math.round(r.confidence * 100)}%`,
          r.cameraName,
          r.source,
          r.detectedAt,
        ]
          .map(safe)
          .join(","),
      )
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `student-attendance-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MetricTile label="Total Logs" value={summary.total} hint="Synced via face stream" />
        <MetricTile label="Present" value={summary.present} hint="Verified arrivals" />
        <MetricTile label="Late" value={summary.late} hint="After threshold" />
        <MetricTile label="Absent" value={summary.absent} hint="Marked missing" />
      </div>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Panel
          className={canManage ? "xl:col-span-8" : "xl:col-span-12"}
          title="Student Attendance Ledger"
          subtitle="Updated asynchronously by YOLO-World face matching & manual overrides."
          icon={<UserCheck className="w-4 h-4 text-emerald-500" />}
          actions={
            <>
              <button type="button" onClick={exportCsv} className={buttonGhost} disabled={rows.length === 0}>
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button type="button" onClick={() => void load()} className={buttonGhost}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            </>
          }
        >
          {rows.length === 0 ? (
            <EmptyState
              title="No attendance records yet"
              hint="Recognized faces from Live Vision automatically appear here."
            />
          ) : (
            <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Confidence</th>
                    <th className="py-2 pr-3">Source / Camera</th>
                    <th className="py-2 pr-3">Time</th>
                    {canManage && <th className="py-2">Quick Override</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3 font-semibold">{row.studentName}</td>
                      <td className="py-2.5 pr-3 tabular-nums-mono text-secondary-token">{row.studentCode}</td>
                      <td className="py-2.5 pr-3">
                        <Chip
                          tone={row.status === "present" ? "emerald" : row.status === "late" ? "amber" : "red"}
                        >
                          {row.status.toUpperCase()}
                        </Chip>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums-mono">{Math.round(row.confidence * 100)}%</td>
                      <td className="py-2.5 pr-3 text-secondary-token">
                        {row.source} · {row.cameraName}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums-mono text-secondary-token whitespace-nowrap">
                        {new Date(row.detectedAt).toLocaleString()}
                      </td>
                      {canManage && (
                        <td className="py-2.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              title="Mark Present"
                              onClick={() => void updateStatus(row.id, "present")}
                              className="rounded p-1 hover:bg-emerald-500/15 text-emerald-500"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Mark Late"
                              onClick={() => void updateStatus(row.id, "late")}
                              className="rounded p-1 hover:bg-amber-500/15 text-amber-500"
                            >
                              <Clock className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Mark Absent"
                              onClick={() => void updateStatus(row.id, "absent")}
                              className="rounded p-1 hover:bg-red-500/15 text-red-500"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {canManage && (
          <Panel
            className="xl:col-span-4"
            title="Manual Attendance Entry"
            subtitle="Available to Admin and Organizer roles."
            icon={<Plus className="w-4 h-4 text-cyan-500" />}
          >
            <form onSubmit={(e) => void handleAdd(e)} className="space-y-3">
              <Field label="Student ID / Code">
                <input
                  value={form.studentCode}
                  onChange={(e) => setForm((p) => ({ ...p, studentCode: e.target.value }))}
                  placeholder="STU-2026-042"
                  className={inputClass}
                />
              </Field>
              <Field label="Student Full Name">
                <input
                  value={form.studentName}
                  onChange={(e) => setForm((p) => ({ ...p, studentName: e.target.value }))}
                  placeholder="Fatima Noor"
                  className={inputClass}
                />
              </Field>
              <Field label="Status">
                <select
                  value={form.status}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, status: e.target.value as "present" | "late" | "absent" }))
                  }
                  className={inputClass}
                >
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="absent">Absent</option>
                </select>
              </Field>
              <Field label="Notes">
                <input
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Verified at front gate"
                  className={inputClass}
                />
              </Field>
              <button type="submit" disabled={submitting} className={`${buttonPrimary} w-full`}>
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Record Attendance
              </button>
            </form>
          </Panel>
        )}
      </div>
    </div>
  );
}
