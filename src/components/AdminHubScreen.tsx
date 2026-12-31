"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import type { ManagedUserDto, ModuleTogglesDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

export function AdminHubScreen({
  isAdmin,
  isOrganizer,
  toggles,
  onTogglesChange,
}: {
  isAdmin: boolean;
  isOrganizer: boolean;
  toggles: ModuleTogglesDto | null;
  onTogglesChange: (next: ModuleTogglesDto) => void;
}) {
  const [usersList, setUsersList] = useState<ManagedUserDto[]>([]);
  const [scope, setScope] = useState<"all" | "non_admin">("non_admin");
  const [queueStats, setQueueStats] = useState<{
    activeWorkers: number;
    maxConcurrency: number;
    pendingJobs: number;
    completedJobs: number;
    failedJobs: number;
    droppedJobs: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newUser, setNewUser] = useState({
    name: "",
    email: "",
    password: "",
    role: "viewer" as "admin" | "organizer" | "viewer",
    department: "Operations",
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, qRes] = await Promise.all([
        api.users().catch(() => null),
        api.queueStatus().catch(() => null),
      ]);
      if (uRes) {
        setUsersList(uRes.users);
        setScope(uRes.scope);
      }
      if (qRes) setQueueStats(qRes.queue);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const flipToggle = async (key: keyof Pick<ModuleTogglesDto, "studentAttendance" | "ppeSafety" | "showOtherModules" | "yoloWorldEnabled" | "geminiAnalysisEnabled">, value: boolean) => {
    if (!isAdmin) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateModules({ [key]: value });
      onTogglesChange(res.toggles);
      setNotice(`Module toggle '${key}' set to ${value ? "ON" : "OFF"}. Navigation updated dynamically.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update toggle.");
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.createUser(newUser);
      setNotice(`Created ${newUser.role.toUpperCase()} account for ${newUser.email}.`);
      setNewUser({ name: "", email: "", password: "", role: "viewer", department: "Operations" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create user.");
    } finally {
      setBusy(false);
    }
  };

  const handleRoleChange = async (id: number, role: "admin" | "organizer" | "viewer") => {
    setError(null);
    try {
      await api.updateUser(id, { role });
      setNotice(`Permissions updated to ${role.toUpperCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role.");
    }
  };

  const handleDeleteUser = async (id: number) => {
    setError(null);
    try {
      await api.deleteUser(id);
      setNotice("User account removed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user.");
    }
  };

  if (!isAdmin && !isOrganizer) {
    return (
      <Banner tone="warning">
        Viewer accounts have read-only stream access and cannot view or manage user credentials or feature toggles.
      </Banner>
    );
  }

  return (
    <div className="space-y-5">
      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {/* Dynamic Feature Toggles (Admin Only) */}
      {isAdmin && toggles && (
        <Panel
          title="Dynamic Feature-Toggle Settings (Admin Only)"
          subtitle="Show or hide suite modules dynamically. Turn OFF Student Attendance or PPE Safety to hide them, and keep all other legacy modules hidden."
          icon={<Sliders className="w-4 h-4 text-cyan-500" />}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              {
                key: "studentAttendance" as const,
                title: "Student Attendance Module",
                desc: "Facial recognition & attendance ledger tab.",
              },
              {
                key: "ppeSafety" as const,
                title: "PPE Safety Detection Module",
                desc: "Hard hat, high-vis vest & PPE compliance tab.",
              },
              {
                key: "showOtherModules" as const,
                title: "Show Other Legacy Modules",
                desc: "Keep OFF to keep all other functionalities hidden.",
              },
              {
                key: "yoloWorldEnabled" as const,
                title: "YOLO-World Live Vision",
                desc: "Open-vocabulary real-time object detection stream.",
              },
              {
                key: "geminiAnalysisEnabled" as const,
                title: "Gemini AI Analyst",
                desc: "Natural language log queries & semantic alerts.",
              },
            ].map((item) => {
              const checked = toggles[item.key];
              return (
                <label
                  key={item.key}
                  className={`surface-elevated flex items-start justify-between gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                    checked ? "border-cyan-500/45 bg-cyan-500/8" : "border-token"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold">{item.title}</p>
                    <p className="mt-0.5 text-[11px] text-secondary-token">{item.desc}</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => void flipToggle(item.key, e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-cyan-500 shrink-0"
                  />
                </label>
              );
            })}
          </div>
        </Panel>
      )}

      {/* Async Worker Queue Telemetry */}
      {queueStats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <MetricTile
            label="Active Workers"
            value={`${queueStats.activeWorkers} / ${queueStats.maxConcurrency}`}
            hint="Async background threads"
          />
          <MetricTile label="Pending Jobs" value={queueStats.pendingJobs} hint="Non-blocking ingestion" />
          <MetricTile label="Completed Jobs" value={queueStats.completedJobs} hint="Attendance & inventory" />
          <MetricTile
            label="Failed / Dropped"
            value={`${queueStats.failedJobs} / ${queueStats.droppedJobs}`}
            hint="Queue health"
          />
        </div>
      )}

      {/* Internal RBAC Credential System */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Panel
          className="xl:col-span-8"
          title="Internal Credential System & RBAC Accounts"
          subtitle={
            scope === "all"
              ? "Admin view: full visibility over all accounts, bcrypt-hashed credentials, and role permissions."
              : "Organizer view: you can add Viewer or Organizer users. Admin accounts remain hidden."
          }
          icon={<Users className="w-4 h-4 text-emerald-500" />}
          actions={
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          }
        >
          {usersList.length === 0 ? (
            <EmptyState title="No accounts visible" hint="Add a Viewer or Organizer account on the right." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role / Tier</th>
                    <th className="py-2 pr-3">Department</th>
                    {isAdmin && <th className="py-2">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {usersList.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-3 font-semibold">{u.name}</td>
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-secondary-token">{u.email}</td>
                      <td className="py-2.5 pr-3">
                        {isAdmin ? (
                          <select
                            value={u.role === "operator" || u.role === "supervisor" ? "organizer" : u.role}
                            onChange={(e) =>
                              void handleRoleChange(u.id, e.target.value as "admin" | "organizer" | "viewer")
                            }
                            className="rounded border border-token bg-transparent px-2 py-1 text-[11px] font-semibold"
                          >
                            <option value="admin">ADMIN</option>
                            <option value="organizer">ORGANIZER</option>
                            <option value="viewer">VIEWER</option>
                          </select>
                        ) : (
                          <Chip tone={u.role === "organizer" ? "cyan" : "neutral"}>{u.role.toUpperCase()}</Chip>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-secondary-token">{u.department}</td>
                      {isAdmin && (
                        <td className="py-2.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteUser(u.id)}
                            className={buttonDanger}
                          >
                            <Trash2 className="h-3.5 w-3.5" /> Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel
          className="xl:col-span-4"
          title="Add User Account"
          subtitle="Passwords are securely hashed with bcrypt before storage."
          icon={<UserPlus className="w-4 h-4 text-cyan-500" />}
        >
          <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-3">
            <Field label="Full Name">
              <input
                value={newUser.name}
                onChange={(e) => setNewUser((p) => ({ ...p, name: e.target.value }))}
                placeholder="Sara Khan"
                required
                className={inputClass}
              />
            </Field>
            <Field label="Email Address">
              <input
                type="email"
                value={newUser.email}
                onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))}
                placeholder="sara@vigilai.pro"
                required
                className={inputClass}
              />
            </Field>
            <Field label="Initial Password (min 6 chars)">
              <input
                type="password"
                minLength={6}
                value={newUser.password}
                onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))}
                placeholder="••••••••"
                required
                className={inputClass}
              />
            </Field>
            <Field label="Role Tier">
              <select
                value={newUser.role}
                onChange={(e) =>
                  setNewUser((p) => ({ ...p, role: e.target.value as "admin" | "organizer" | "viewer" }))
                }
                className={inputClass}
              >
                <option value="viewer">Viewer (Read-Only Streams)</option>
                <option value="organizer">Organizer (Add Users &amp; View Streams)</option>
                {isAdmin && <option value="admin">Admin (Full Control)</option>}
              </select>
            </Field>
            <Field label="Department">
              <input
                value={newUser.department}
                onChange={(e) => setNewUser((p) => ({ ...p, department: e.target.value }))}
                placeholder="Operations"
                className={inputClass}
              />
            </Field>
            <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Create Account
            </button>
          </form>

          <div className="mt-4 border-t border-token pt-3 text-[11px] text-secondary-token space-y-1">
            <p className="flex items-center gap-1.5 font-semibold text-primary-token">
              <Shield className="h-3.5 w-3.5 text-emerald-500" /> RBAC Permission Summary
            </p>
            <p><strong>Admin:</strong> Full control, user permissions, module toggles, approvals.</p>
            <p><strong>Organizer:</strong> Add Viewer/Organizer users, streams, Gemini queries.</p>
            <p><strong>Viewer:</strong> Read-only stream access + queue submissions.</p>
          </div>
        </Panel>
      </div>

      <div className="surface-card rounded-xl p-3 text-[11px] text-secondary-token flex items-center gap-2">
        <Activity className="h-4 w-4 text-emerald-500 shrink-0" />
        <span>
          All frame ingestion, vector embedding updates, attendance logging, and Gemini semantic alerts execute
          asynchronously via the background queue so live video remains lag-free.
        </span>
      </div>
    </div>
  );
}
