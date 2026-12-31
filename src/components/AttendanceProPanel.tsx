"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Clock,
  Download,
  FileUp,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  UserCheck,
  Users,
} from "lucide-react";
import type { AttendanceDailyLogDto, AttendancePolicyDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { ChunkedFileUploader } from "@/components/ChunkedFileUploader";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

type Period = "daily" | "weekly" | "monthly";

export function AttendanceProPanel({
  canManage,
  isAdmin,
}: {
  canManage: boolean;
  isAdmin: boolean;
}) {
  const [period, setPeriod] = useState<Period>("daily");
  const [anchorDate, setAnchorDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [department, setDepartment] = useState("ALL");
  const [groupFilter, setGroupFilter] = useState<"ALL" | "student" | "office" | "workplace" | "restaurant" | "visitor">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [departments, setDepartments] = useState<string[]>([]);
  const [policy, setPolicy] = useState<AttendancePolicyDto | null>(null);
  const [kpis, setKpis] = useState({
    rosterCount: 0,
    attendanceRatePct: 100,
    onTimePct: 100,
    latePct: 0,
    absentPct: 0,
    liveOnsiteCount: 0,
    avgHoursPerDay: 0,
  });
  const [trend, setTrend] = useState<Array<{ dateKey: string; attendancePct: number; attended: number; late: number; absent: number; total: number }>>([]);
  const [scorecards, setScorecards] = useState<
    Array<{
      memberCode: string;
      fullName: string;
      department: string;
      roleType: string;
      shift: string;
      daysTotal: number;
      daysAttended: number;
      daysLate: number;
      daysAbsent: number;
      attendancePct: number;
      totalHours: number;
      riskFlag: "HIGH_RISK" | "CHRONIC_LATE" | "GOOD";
    }>
  >([]);
  const [logs, setLogs] = useState<AttendanceDailyLogDto[]>([]);
  const [schedules, setSchedules] = useState<Array<{ id: number; name: string; groupType: string; groupName: string; dayOfWeek: string; expectedArrivalTime: string; lateAfterMinutes: number; absentAfterMinutes: number }>>([]);
  const [schedForm, setSchedForm] = useState({ name: "", groupType: "student", groupName: "", dayOfWeek: "all", expectedArrivalTime: "09:00", lateAfterMinutes: 15, absentAfterMinutes: 60 });
  const [historyModal, setHistoryModal] = useState<{ memberCode: string; attendancePct: number; totalDays: number; attendedDays: number; history: Array<{ dateKey: string; status: string; lateMinutes: number; checkInAt: string | null; notes: string }> } | null>(null);

  const [manual, setManual] = useState({
    studentCode: "",
    studentName: "",
    department: "General",
    dateKey: new Date().toISOString().slice(0, 10),
    checkInTime: "09:00",
    checkOutTime: "17:00",
    status: "AUTO" as "AUTO" | "PRESENT" | "LATE" | "ABSENT" | "EARLY_LEAVE" | "OVERTIME" | "EXCUSED" | "ON_LEAVE",
    notes: "",
  });

  const [enrollForm, setEnrollForm] = useState({
    memberCode: "",
    fullName: "",
    department: "General",
    shiftStart: "09:00",
    shiftEnd: "17:00",
    photos: [] as File[],
  });

  const handleEnrollPerson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollForm.memberCode.trim() || !enrollForm.fullName.trim()) {
      setError("Enter both ID and Full Name to enroll.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const rRes = await fetch("/api/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          memberCode: enrollForm.memberCode.trim(),
          fullName: enrollForm.fullName.trim(),
          department: enrollForm.department.trim() || "General",
          roleType: "student",
          shiftStart: enrollForm.shiftStart,
          shiftEnd: enrollForm.shiftEnd,
        }),
      });
      if (!rRes.ok) {
        const d = (await rRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || "Roster enrollment failed.");
      }
      let photoCount = 0;
      for (const file of enrollForm.photos) {
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Could not read photo."));
          reader.readAsDataURL(file);
        });
        const gRes = await fetch("/api/universal/gallery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            entity_id: enrollForm.memberCode.trim(),
            full_name: enrollForm.fullName.trim(),
            category: "person",
            role_or_subcategory: "Student",
            department_or_branch: enrollForm.department.trim() || "General",
            image_base64: b64,
            image_filename: file.name,
            pose: `pose_${photoCount + 1}`,
          }),
        });
        if (gRes.ok) photoCount += 1;
      }
      setNotice(`Enrolled ${enrollForm.fullName.trim()} (${enrollForm.memberCode.trim()}) with ${photoCount} face photo(s).`);
      setEnrollForm({ memberCode: "", fullName: "", department: "General", shiftStart: "09:00", shiftEnd: "17:00", photos: [] });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enrollment failed.");
    } finally {
      setBusy(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.attendancePro({ period, date: anchorDate, department });
      setDepartments(res.departments);
      setPolicy(res.policy);
      setKpis(res.kpis);
      setTrend(res.trend);
      setScorecards(res.scorecards);
      setLogs(res.logs);
      const sRes = await fetch("/api/attendance/schedules", { cache: "no-store" }).catch(() => null);
      if (sRes && sRes.ok) {
        const sd = (await sRes.json()) as { schedules?: typeof schedules };
        setSchedules(sd.schedules ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Pro Attendance.");
    } finally {
      setLoading(false);
    }
  }, [anchorDate, department, period]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manual.studentCode.trim() || !manual.studentName.trim()) {
      setError("Enter both Member Code and Full Name.");
      return;
    }
    if (manual.notes.trim().length < 3) {
      setError("A reason (minimum 3 characters) is required for every manual attendance edit.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.attendanceManualOverride({
        studentCode: manual.studentCode.trim(),
        studentName: manual.studentName.trim(),
        department: manual.department.trim() || "General",
        dateKey: manual.dateKey,
        checkInTime: manual.status === "ABSENT" ? null : manual.checkInTime || null,
        checkOutTime: manual.status === "ABSENT" ? null : manual.checkOutTime || null,
        status: manual.status,
        notes: manual.notes.trim(),
      });
      setNotice(`Manual attendance override saved (status: ${res.status}). Protected from camera overwrites.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRosterUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/roster/upload", { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { error?: string; imported?: number; sha256?: string };
      if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status})`);
      setNotice(`Imported ${data.imported ?? 0} roster members from ${file.name} (SHA-256 ${data.sha256?.slice(0, 10)}).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Roster upload failed.");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  };

  const runAbsentSweep = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.attendanceAutoAbsentSweep(anchorDate, true);
      setNotice(`Auto-Absent sweep finished for ${anchorDate}: marked ${res.markedAbsent} missing member(s) ABSENT.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sweep failed.");
    } finally {
      setBusy(false);
    }
  };

  const savePolicy = async () => {
    if (!isAdmin || !policy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateAttendancePolicy({
        defaultShiftStart: policy.defaultShiftStart,
        defaultShiftEnd: policy.defaultShiftEnd,
        lateGraceMinutes: policy.lateGraceMinutes,
        absentCutoffTime: policy.absentCutoffTime,
        workingDays: policy.workingDays,
      });
      setNotice("Global shift & auto-absent policy saved.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save policy.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar & KPIs */}
      <Panel
        title="Enterprise Pro Attendance, Come/Out & Workforce Analytics"
        subtitle="Automatic camera Come/Out time-tracking, shift-based Late/Early-Leave/Overtime scoring, Auto-Absent sweep & Word/PDF/CSV Roster Upload."
        icon={<UserCheck className="h-4 w-4 text-emerald-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {(["daily", "weekly", "monthly"] as Period[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={period === p ? buttonPrimary : buttonGhost}
              >
                {p[0]!.toUpperCase() + p.slice(1)}
              </button>
            ))}
            <input
              type="date"
              value={anchorDate}
              onChange={(e) => setAnchorDate(e.target.value)}
              className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs"
            />
            <select
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className="rounded-lg border border-token bg-transparent px-2 py-1 text-xs"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <a
              href={`/api/attendance/export?period=${period}&date=${anchorDate}&department=${encodeURIComponent(department)}&format=csv`}
              className={buttonGhost}
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </a>
            <a
              href={`/api/attendance/export?period=${period}&date=${anchorDate}&department=${encodeURIComponent(department)}&format=xlsx`}
              className={buttonGhost}
            >
              <Download className="h-3.5 w-3.5 text-emerald-500" /> Excel
            </a>
            <a
              href={`/api/attendance/export?period=${period}&date=${anchorDate}&department=${encodeURIComponent(department)}&format=pdf`}
              className={buttonGhost}
            >
              <Download className="h-3.5 w-3.5 text-rose-500" /> PDF
            </a>
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {([
              ["ALL", "All Groups"],
              ["student", "Students"],
              ["office", "Office"],
              ["workplace", "Workers"],
              ["restaurant", "Restaurant"],
              ["visitor", "Visitors"],
            ] as const).map(([key, lbl]) => (
              <button
                key={key}
                type="button"
                onClick={() => setGroupFilter(key)}
                className={groupFilter === key ? buttonPrimary : buttonGhost}
              >
                {lbl}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name or ID..."
            className={`${inputClass} max-w-[220px]`}
          />
        </div>

        <div className="mt-3 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <MetricTile label="Attendance Rate %" value={`${kpis.attendanceRatePct}%`} hint={`${kpis.rosterCount} in roster`} tone={kpis.attendanceRatePct >= 85 ? "emerald" : "amber"} />
          <MetricTile label="On-Time Punctuality" value={`${kpis.onTimePct}%`} hint="Within grace period" tone="cyan" />
          <MetricTile label="Late %" value={`${kpis.latePct}%`} hint="Past shift grace" tone={kpis.latePct > 15 ? "amber" : "default"} />
          <MetricTile label="Absent %" value={`${kpis.absentPct}%`} hint="Auto & manual absent" tone={kpis.absentPct > 10 ? "red" : "default"} />
          <MetricTile label="Live On-Site Now" value={kpis.liveOnsiteCount} hint="Active camera headcount" tone="emerald" />
          <MetricTile label="Avg Hours / Day" value={`${kpis.avgHoursPerDay} h`} hint="Come to Out duration" />
        </div>

        {/* Trend Bars */}
        {trend.length > 0 && (
          <div className="mt-4 border-t border-token pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-token">
              <Calendar className="h-3.5 w-3.5 text-cyan-500" /> Attendance % Trend ({period})
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2">
              {trend.slice(-7).map((t) => (
                <div key={t.dateKey} className="surface-elevated rounded-lg p-2 text-center">
                  <p className="font-mono text-[10px] text-muted-token">{t.dateKey.slice(5)}</p>
                  <p
                    className={`tabular-nums-mono text-sm font-bold ${
                      t.attendancePct >= 85 ? "text-emerald-500" : t.attendancePct >= 70 ? "text-amber-500" : "text-red-500"
                    }`}
                  >
                    {t.attendancePct}%
                  </p>
                  <p className="text-[9.5px] text-secondary-token">
                    {t.attended}/{t.total} · {t.late}L {t.absent}A
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>

      {/* Scorecards & Come/Out Table */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-5">
          <Panel
            title="Daily Come / Out Time-Tracking Ledger"
            subtitle="First camera sighting locks Come; subsequent/exit sightings update Out & duration."
            icon={<Clock className="h-4 w-4 text-cyan-500" />}
            actions={
              canManage && (
                <div className="flex flex-wrap gap-2">
                  <label className={buttonGhost}>
                    <FileUp className="h-3.5 w-3.5 text-cyan-500" /> Quick Upload (.docx/.pdf/.csv/.xlsx)
                    <input
                      type="file"
                      accept=".docx,.pdf,.csv,.xlsx,.xls,.txt,.json"
                      onChange={(e) => void handleRosterUpload(e)}
                      className="hidden"
                    />
                  </label>
                  <button type="button" onClick={() => void runAbsentSweep()} disabled={busy} className={buttonGhost}>
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-500" /> Run Auto-Absent Sweep
                  </button>
                </div>
              )
            }
          >
            {canManage && (
              <div className="mb-3">
                <ChunkedFileUploader
                  target="student"
                  title="Import Student / Office Roster or Face Dataset (up to 2 GB resumable)"
                  subtitle="Accepts CSV, Excel (.xlsx/.xls), PDF, DOCX, TXT, JSON, images, folders, or ZIP."
                  onComplete={() => void load()}
                />
              </div>
            )}
            {logs.length === 0 ? (
              <EmptyState title="No Come/Out records in this period" hint="Camera sightings or manual overrides will appear here." />
            ) : (
              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                    <tr>
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3">Person</th>
                      <th className="py-2 pr-3">Expected</th>
                      <th className="py-2 pr-3">Come</th>
                      <th className="py-2 pr-3">Out</th>
                      <th className="py-2 pr-3">Min Late</th>
                      <th className="py-2 pr-3">Duration</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-500/15">
                    {logs
                      .filter((r) => {
                        const q = searchQuery.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          r.studentName.toLowerCase().includes(q) ||
                          r.studentCode.toLowerCase().includes(q) ||
                          r.department.toLowerCase().includes(q)
                        );
                      })
                      .map((row) => (
                      <tr key={row.id}>
                        <td className="py-2 pr-3 font-mono text-[11px]">{row.dateKey}</td>
                        <td className="py-2 pr-3">
                          <span className="font-semibold block">{row.studentName}</span>
                          <span className="font-mono text-[10px] text-muted-token">
                            {row.studentCode} · {row.department}
                          </span>
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-secondary-token">
                          {row.expectedStartTime ?? policy?.defaultShiftStart ?? "09:00"}
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono">
                          {row.checkInAt ? new Date(row.checkInAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono">
                          {row.checkOutAt ? new Date(row.checkOutAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—"}
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono font-semibold text-amber-500">
                          {row.lateMinutes > 0 ? `+${row.lateMinutes}m` : "0"}
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono">
                          {row.durationMinutes > 0 ? `${Math.floor(row.durationMinutes / 60)}h ${row.durationMinutes % 60}m` : "—"}
                        </td>
                        <td className="py-2 pr-3">
                          <Chip
                            tone={
                              row.status === "PRESENT" || row.status === "OVERTIME"
                                ? "emerald"
                                : row.status === "LATE" || row.status === "EARLY_LEAVE"
                                ? "amber"
                                : row.status === "ABSENT"
                                ? "red"
                                : "cyan"
                            }
                          >
                            {row.status}
                            {row.lateMinutes > 0 ? ` (+${row.lateMinutes}m)` : ""}
                          </Chip>
                        </td>
                        <td className="py-2 text-[10px] text-secondary-token">{row.entrySource}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Individual Attendance Scorecards & Risk Flags"
            subtitle="Auto-flags HIGH_RISK (<75% attendance) and CHRONIC_LATE (≥3 late days)."
            icon={<Users className="h-4 w-4 text-emerald-500" />}
          >
            {scorecards.length === 0 ? (
              <EmptyState title="No roster members loaded" hint="Upload a Word, PDF, or CSV roster above." />
            ) : (
              <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                    <tr>
                      <th className="py-2 pr-3">Member</th>
                      <th className="py-2 pr-3">Department · Shift</th>
                      <th className="py-2 pr-3">Attendance %</th>
                      <th className="py-2 pr-3">Late / Absent</th>
                      <th className="py-2 pr-3">Hours</th>
                      <th className="py-2">Risk Flag</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-500/15">
                    {scorecards.map((s) => (
                      <tr key={s.memberCode}>
                        <td className="py-2 pr-3 font-semibold">
                          <button
                            type="button"
                            onClick={() => {
                              void fetch(`/api/attendance/pro?memberCode=${encodeURIComponent(s.memberCode)}`, { cache: "no-store" })
                                .then((r) => r.json())
                                .then((d) => setHistoryModal(d))
                                .catch(() => undefined);
                            }}
                            className="text-left hover:text-sky-500 underline-offset-2 hover:underline"
                          >
                            {s.fullName}
                          </button>{" "}
                          <span className="font-mono text-[10px] text-muted-token">({s.memberCode})</span>
                        </td>
                        <td className="py-2 pr-3 text-secondary-token">
                          {s.department} · <span className="font-mono">{s.shift}</span>
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono font-bold">{s.attendancePct}%</td>
                        <td className="py-2 pr-3 tabular-nums-mono text-secondary-token">
                          {s.daysLate}L · {s.daysAbsent}A
                        </td>
                        <td className="py-2 pr-3 tabular-nums-mono">{s.totalHours}h</td>
                        <td className="py-2">
                          <Chip tone={s.riskFlag === "HIGH_RISK" ? "red" : s.riskFlag === "CHRONIC_LATE" ? "amber" : "emerald"}>
                            {s.riskFlag}
                          </Chip>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        {/* Right column: Manual Override & Shift Policy */}
        <div className="xl:col-span-4 space-y-5">
          {canManage && (
            <Panel
              title="Enroll Person (Name, ID, Expected Time & Photos)"
              subtitle="Adds to roster and generates InsightFace 512-D embeddings."
              icon={<Users className="h-4 w-4 text-emerald-500" />}
            >
              <form onSubmit={(e) => void handleEnrollPerson(e)} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Member ID">
                    <input
                      value={enrollForm.memberCode}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, memberCode: e.target.value }))}
                      placeholder="79209"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Full Name">
                    <input
                      value={enrollForm.fullName}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, fullName: e.target.value }))}
                      placeholder="Muhammad Abdullah Ali"
                      className={inputClass}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Dept">
                    <input
                      value={enrollForm.department}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, department: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Expected In">
                    <input
                      type="time"
                      value={enrollForm.shiftStart}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, shiftStart: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Expected Out">
                    <input
                      type="time"
                      value={enrollForm.shiftEnd}
                      onChange={(e) => setEnrollForm((p) => ({ ...p, shiftEnd: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label={`Face Photos (${enrollForm.photos.length} selected)`}>
                  <input
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={(e) => setEnrollForm((p) => ({ ...p, photos: Array.from(e.target.files ?? []) }))}
                    className="block w-full text-xs text-secondary-token"
                  />
                </Field>
                <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
                  Enroll Person & Photos
                </button>
              </form>
            </Panel>
          )}

          {canManage && (
            <Panel
              title="Manual Come / Out / Status Override"
              subtitle="Protected from automatic camera overwrites."
              icon={<Plus className="h-4 w-4 text-cyan-500" />}
            >
              <form onSubmit={(e) => void handleManualSubmit(e)} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Member Code">
                    <input
                      value={manual.studentCode}
                      onChange={(e) => setManual((p) => ({ ...p, studentCode: e.target.value }))}
                      placeholder="STU-2026-001"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Date">
                    <input
                      type="date"
                      value={manual.dateKey}
                      onChange={(e) => setManual((p) => ({ ...p, dateKey: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label="Full Name">
                  <input
                    value={manual.studentName}
                    onChange={(e) => setManual((p) => ({ ...p, studentName: e.target.value }))}
                    placeholder="Ayesha Siddiqui"
                    className={inputClass}
                  />
                </Field>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Come Time">
                    <input
                      type="time"
                      value={manual.checkInTime}
                      onChange={(e) => setManual((p) => ({ ...p, checkInTime: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Out Time">
                    <input
                      type="time"
                      value={manual.checkOutTime}
                      onChange={(e) => setManual((p) => ({ ...p, checkOutTime: e.target.value }))}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label="Status Override">
                  <select
                    value={manual.status}
                    onChange={(e) => setManual((p) => ({ ...p, status: e.target.value as typeof manual.status }))}
                    className={inputClass}
                  >
                    <option value="AUTO">AUTO (Classify from Come/Out)</option>
                    <option value="PRESENT">PRESENT</option>
                    <option value="LATE">LATE</option>
                    <option value="ABSENT">ABSENT</option>
                    <option value="EARLY_LEAVE">EARLY_LEAVE</option>
                    <option value="OVERTIME">OVERTIME</option>
                    <option value="EXCUSED">EXCUSED</option>
                    <option value="ON_LEAVE">ON_LEAVE</option>
                  </select>
                </Field>
                <Field label="Reason for Manual Edit (required)">
                  <input
                    required
                    minLength={3}
                    value={manual.notes}
                    onChange={(e) => setManual((p) => ({ ...p, notes: e.target.value }))}
                    placeholder="e.g., Medical note approved by HR"
                    className={inputClass}
                  />
                </Field>
                <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
                  {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Manual Attendance
                </button>
              </form>
            </Panel>
          )}

          {canManage && (
            <Panel
              title="Class / Shift / Day Schedules"
              subtitle="Set expected arrival, late-after and absent-after minutes per group."
              icon={<Calendar className="h-4 w-4 text-sky-500" />}
            >
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={schedForm.name}
                    onChange={(e) => setSchedForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Schedule name (e.g., CS Morning)"
                    className={inputClass}
                  />
                  <select value={schedForm.groupType} onChange={(e) => setSchedForm((p) => ({ ...p, groupType: e.target.value }))} className={inputClass}>
                    <option value="student">Students</option>
                    <option value="office">Office Staff</option>
                    <option value="workplace">Workers</option>
                    <option value="restaurant">Restaurant</option>
                    <option value="visitor">Visitors</option>
                  </select>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Expected">
                    <input type="time" value={schedForm.expectedArrivalTime} onChange={(e) => setSchedForm((p) => ({ ...p, expectedArrivalTime: e.target.value }))} className={inputClass} />
                  </Field>
                  <Field label="Late (m)">
                    <input type="number" min={0} value={schedForm.lateAfterMinutes} onChange={(e) => setSchedForm((p) => ({ ...p, lateAfterMinutes: Number(e.target.value) }))} className={inputClass} />
                  </Field>
                  <Field label="Absent (m)">
                    <input type="number" min={1} value={schedForm.absentAfterMinutes} onChange={(e) => setSchedForm((p) => ({ ...p, absentAfterMinutes: Number(e.target.value) }))} className={inputClass} />
                  </Field>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!schedForm.name.trim()) return;
                    void fetch("/api/attendance/schedules", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify(schedForm),
                    }).then(async (r) => {
                      if (r.ok) {
                        setSchedForm({ name: "", groupType: "student", groupName: "", dayOfWeek: "all", expectedArrivalTime: "09:00", lateAfterMinutes: 15, absentAfterMinutes: 60 });
                        setNotice("Attendance schedule saved.");
                        await load();
                      }
                    });
                  }}
                  className={`${buttonPrimary} w-full`}
                >
                  <Plus className="h-3.5 w-3.5" /> Add Schedule
                </button>
                {schedules.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-token">
                    {schedules.map((sc) => (
                      <div key={sc.id} className="flex items-center justify-between gap-2 text-[11px] rounded-lg surface-elevated px-2.5 py-1.5">
                        <span className="truncate font-semibold">{sc.name} ({sc.expectedArrivalTime})</span>
                        <span className="text-muted-token shrink-0">+{sc.lateAfterMinutes}m / +{sc.absentAfterMinutes}m</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Panel>
          )}

          {isAdmin && policy && (
            <Panel
              title="Admin Shift & Auto-Absent Policy"
              subtitle="Controls Late grace, Auto-Absent cutoff, and working days."
              icon={<Clock className="h-4 w-4 text-amber-500" />}
            >
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Shift Start">
                    <input
                      type="time"
                      value={policy.defaultShiftStart}
                      onChange={(e) => setPolicy({ ...policy, defaultShiftStart: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Shift End">
                    <input
                      type="time"
                      value={policy.defaultShiftEnd}
                      onChange={(e) => setPolicy({ ...policy, defaultShiftEnd: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Late Grace (min)">
                    <input
                      type="number"
                      value={policy.lateGraceMinutes}
                      onChange={(e) => setPolicy({ ...policy, lateGraceMinutes: Number(e.target.value) })}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Absent Cutoff">
                    <input
                      type="time"
                      value={policy.absentCutoffTime}
                      onChange={(e) => setPolicy({ ...policy, absentCutoffTime: e.target.value })}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <Field label="Working Days (1=Mon..7=Sun)">
                  <input
                    value={policy.workingDays}
                    onChange={(e) => setPolicy({ ...policy, workingDays: e.target.value })}
                    className={`${inputClass} font-mono`}
                  />
                </Field>
                <button type="button" onClick={() => void savePolicy()} disabled={busy} className={`${buttonPrimary} w-full`}>
                  <Save className="h-3.5 w-3.5" /> Save Shift Policy
                </button>
              </div>
            </Panel>
          )}
        </div>
      </div>

      {historyModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setHistoryModal(null)}>
          <div className="w-full max-w-lg rounded-2xl border border-token glass-surface p-5 space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-primary-token">Attendance History — {historyModal.memberCode}</h3>
                <p className="text-xs text-secondary-token">
                  Attendance: <strong>{historyModal.attendancePct}%</strong> ({historyModal.attendedDays}/{historyModal.totalDays} days)
                </p>
              </div>
              <button type="button" onClick={() => setHistoryModal(null)} className={buttonGhost}>Close</button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-500/15 text-xs">
              {historyModal.history.map((h, i) => (
                <div key={i} className="py-2 flex items-center justify-between gap-2">
                  <span className="font-mono">{h.dateKey}</span>
                  <Chip tone={h.status === "PRESENT" ? "emerald" : h.status === "LATE" ? "amber" : "red"}>{h.status}</Chip>
                  <span className="text-muted-token">{h.lateMinutes > 0 ? `+${h.lateMinutes}m late` : "on time"}</span>
                  <span className="truncate text-secondary-token max-w-[140px]">{h.notes || "—"}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
