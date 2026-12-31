"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Ban,
  CheckCircle2,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  Sliders,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import type { FeatureFlagDto, HardNegativeDto, ManagedUserDto, ModuleTogglesDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Field, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

export function MasterTogglePanel({
  isAdmin,
  isOrganizer,
  toggles,
  onTogglesChange,
  onFlagsChange,
}: {
  isAdmin: boolean;
  isOrganizer: boolean;
  toggles: ModuleTogglesDto | null;
  onTogglesChange: (next: ModuleTogglesDto) => void;
  onFlagsChange: (map: Record<string, boolean>) => void;
}) {
  const [flags, setFlags] = useState<FeatureFlagDto[]>([]);
  const [hardNegs, setHardNegs] = useState<HardNegativeDto[]>([]);
  const [usersList, setUsersList] = useState<ManagedUserDto[]>([]);
  const [scope, setScope] = useState<"all" | "non_admin">("non_admin");
  const [sectorList, setSectorList] = useState<Array<{ key: string; label: string; roles: string[]; ppe_checklist: string[] }>>([]);
  const [activeSector, setActiveSector] = useState<string>("education");
  const [zoneRules, setZoneRules] = useState<Array<{ id: number; sectorKey: string; buildingFloor: string; zoneName: string; allowedRolesJson: string[]; requiredPpeJson: string[]; denySeverity: string }>>([]);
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
      const [fRes, hnRes, uRes, sRes] = await Promise.all([
        api.flags().catch(() => null),
        api.hardNegatives().catch(() => null),
        api.users().catch(() => null),
        fetch("/api/sectors", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      if (fRes) {
        setFlags(fRes.flags);
        onFlagsChange(fRes.map);
      }
      if (hnRes) setHardNegs(hnRes.hardNegatives);
      if (uRes) {
        setUsersList(uRes.users);
        setScope(uRes.scope);
      }
      if (sRes?.taxonomy?.sectors) {
        setSectorList(Object.values(sRes.taxonomy.sectors));
        setActiveSector(sRes.config?.activeSectorKey || "education");
        setZoneRules(sRes.zones || []);
      }
    } finally {
      setLoading(false);
    }
  }, [onFlagsChange]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const groupedFlags = useMemo(() => {
    const map = new Map<string, FeatureFlagDto[]>();
    for (const f of flags) {
      const arr = map.get(f.category) ?? [];
      arr.push(f);
      map.set(f.category, arr);
    }
    return Array.from(map.entries());
  }, [flags]);

  const toggleFlag = async (flagKey: string, enabled: boolean) => {
    if (!isAdmin) return;
    setError(null);
    setNotice(null);
    try {
      const res = await api.updateFlag(flagKey, enabled);
      setFlags(res.flags);
      onFlagsChange(res.map);
      if (toggles && (flagKey === "student_attendance" || flagKey === "ppe_safety_engine")) {
        onTogglesChange({
          ...toggles,
          studentAttendance: flagKey === "student_attendance" ? enabled : toggles.studentAttendance,
          ppeSafety: flagKey === "ppe_safety_engine" ? enabled : toggles.ppeSafety,
        });
      }
      setNotice(`Live toggle '${flagKey}' set to ${enabled ? "ON" : "OFF"} & queued for Python Vision Bridge hot-sync.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update live flag.");
    }
  };

  const toggleLegacyVisibility = async (showOtherModules: boolean) => {
    if (!isAdmin) return;
    try {
      const res = await api.updateModules({ showOtherModules });
      onTogglesChange(res.toggles);
      setNotice(`Legacy modules visibility set to ${showOtherModules ? "VISIBLE" : "HIDDEN"}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update module toggle.");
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
    try {
      await api.updateUser(id, { role });
      setNotice(`Role updated to ${role.toUpperCase()}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Role update failed.");
    }
  };

  const handleDeleteUser = async (id: number) => {
    try {
      await api.deleteUser(id);
      setNotice("User removed.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const removeHardNegative = async (id: number) => {
    try {
      await api.deleteHardNegative(id);
      setNotice("Hard-negative suppressor removed & synced.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove suppressor.");
    }
  };

  if (!isAdmin && !isOrganizer) {
    return (
      <Banner tone="warning">
        Viewer accounts have read-only stream access and cannot access the Master Toggle Switchboard or user directory.
      </Banner>
    );
  }

  const applySectorPreset = async (sectorKey: string) => {
    if (!isAdmin) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/sectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply_preset", sectorKey }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || "Failed to apply sector preset.");
      setActiveSector(sectorKey);
      setZoneRules(out.zones || []);
      setNotice(`Applied 18-sector preset "${out.appliedPreset}" — domain toggles & zone access rules synced.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sector update failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {/* Master Granular Toggle Switchboard */}
      {isAdmin && (
        <Panel
          title={`Master Granular Toggle Switchboard (${flags.length} Live Functions)`}
          subtitle="Toggle any detector, anti-FP realism layer, compliance control, attendance rule, auto-trainer, free AI provider, or alert channel ON/OFF with zero camera restart."
          icon={<Sliders className="h-4 w-4 text-cyan-500" />}
          actions={
            <div className="flex items-center gap-2">
              {toggles && (
                <label className="surface-elevated flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={toggles.showOtherModules}
                    onChange={(e) => void toggleLegacyVisibility(e.target.checked)}
                    className="accent-cyan-500"
                  />
                  <span className="font-semibold">Show Legacy Tabs</span>
                </label>
              )}
              <button type="button" onClick={() => void load()} className={buttonGhost}>
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            </div>
          }
        >
          <div className="space-y-5">
            {groupedFlags.map(([category, items]) => (
              <div key={category} className="space-y-2">
                <h3 className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wider text-cyan-500">
                  <span>{category}</span>
                  <span className="font-mono text-[10px] text-muted-token">
                    {items.filter((i) => i.enabled).length}/{items.length} ON
                  </span>
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {items.map((flag) => (
                    <label
                      key={flag.flagKey}
                      className={`surface-elevated flex items-start justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                        flag.enabled ? "border-cyan-500/40 bg-cyan-500/8" : "border-token opacity-75"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold leading-tight">{flag.label}</p>
                        <p className="mt-0.5 text-[10.5px] text-secondary-token">{flag.description}</p>
                        <p className="mt-1 font-mono text-[9.5px] text-muted-token">{flag.flagKey}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={flag.enabled}
                        onChange={(e) => void toggleFlag(flag.flagKey, e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-cyan-500 shrink-0"
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Layer-7 Hard-Negative False-Positive Suppressors */}
      {isAdmin && (
        <Panel
          title="Layer-7 Active Hard-Negative Feedback Suppressors"
          subtitle="Objects/zones flagged as False Positives by Admins are suppressed automatically across live cameras."
          icon={<Ban className="h-4 w-4 text-amber-500" />}
        >
          {hardNegs.length === 0 ? (
            <EmptyState
              title="No hard-negative suppressors registered"
              hint="Click 'Mark False Positive' on any event in Compliance Studio to suppress recurring false alerts."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
              {hardNegs.map((hn) => (
                <div key={hn.id} className="surface-elevated flex items-center justify-between gap-2 rounded-lg p-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold truncate">
                      {hn.label} <span className="text-[10px] text-muted-token">· {hn.cameraName}</span>
                    </p>
                    <p className="text-[10.5px] text-secondary-token truncate">{hn.reason}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeHardNegative(hn.id)}
                    className="rounded p-1 text-red-500 hover:bg-red-500/15"
                    title="Remove suppressor"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Panel>
      )}

      {/* RBAC Credential Directory */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Panel
          className="xl:col-span-8"
          title="Internal RBAC Credential System (Admin / Organizer / Viewer)"
          subtitle={
            scope === "all"
              ? "Admin view: full control over all accounts, bcrypt credentials, and role permissions."
              : "Organizer view: can add Viewer/Organizer users. Admin accounts remain hidden."
          }
          icon={<Users className="h-4 w-4 text-emerald-500" />}
        >
          {usersList.length === 0 ? (
            <EmptyState title="No accounts visible" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                  <tr>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Tier</th>
                    <th className="py-2 pr-3">Department</th>
                    {isAdmin && <th className="py-2">Manage</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-500/15">
                  {usersList.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 pr-3 font-semibold">{u.name}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-secondary-token">{u.email}</td>
                      <td className="py-2 pr-3">
                        {isAdmin ? (
                          <select
                            value={u.role === "operator" || u.role === "supervisor" ? "organizer" : u.role}
                            onChange={(e) => void handleRoleChange(u.id, e.target.value as "admin" | "organizer" | "viewer")}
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
                      <td className="py-2 pr-3 text-secondary-token">{u.department}</td>
                      {isAdmin && (
                        <td className="py-2">
                          <button type="button" onClick={() => void handleDeleteUser(u.id)} className={buttonDanger}>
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
          subtitle="Passwords hashed with bcrypt before storage."
          icon={<UserPlus className="h-4 w-4 text-cyan-500" />}
        >
          <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-3">
            <Field label="Full Name">
              <input value={newUser.name} onChange={(e) => setNewUser((p) => ({ ...p, name: e.target.value }))} required className={inputClass} />
            </Field>
            <Field label="Email">
              <input type="email" value={newUser.email} onChange={(e) => setNewUser((p) => ({ ...p, email: e.target.value }))} required className={inputClass} />
            </Field>
            <Field label="Password (min 6 chars)">
              <input type="password" minLength={6} value={newUser.password} onChange={(e) => setNewUser((p) => ({ ...p, password: e.target.value }))} required className={inputClass} />
            </Field>
            <Field label="Role Tier">
              <select
                value={newUser.role}
                onChange={(e) => setNewUser((p) => ({ ...p, role: e.target.value as "admin" | "organizer" | "viewer" }))}
                className={inputClass}
              >
                <option value="viewer">Viewer (Read-Only)</option>
                <option value="organizer">Organizer (Manage Users &amp; Streams)</option>
                {isAdmin && <option value="admin">Admin (Full Control)</option>}
              </select>
            </Field>
            <Field label="Department">
              <input value={newUser.department} onChange={(e) => setNewUser((p) => ({ ...p, department: e.target.value }))} className={inputClass} />
            </Field>
            <button type="submit" disabled={busy} className={`${buttonPrimary} w-full`}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Create Account
            </button>
          </form>
          <div className="mt-3 flex items-center gap-1.5 text-[10.5px] text-emerald-500">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>3-tier RBAC + live flag sync enforced server-side.</span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-[10.5px] text-muted-token">
            <Shield className="h-3.5 w-3.5 shrink-0" />
            <span>Zero-demo mode · SHA-256 uploads · 50MB max</span>
          </div>
        </Panel>
      </div>

      {/* 18-Sector Global Institution Preset & Zone Access Control Matrix */}
      {sectorList.length > 0 && (
        <Panel
          title="18-Sector Global Institution Preset & Zone Access Rules"
          subtitle="Organization → Branch / Campus → Building / Floor → Zone Access Control (200+ roles across 18 global sectors)."
          icon={<Shield className="h-4 w-4 text-emerald-500" />}
        >
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={activeSector}
                onChange={(e) => setActiveSector(e.target.value)}
                className={`${inputClass} flex-1 min-w-[240px]`}
              >
                {sectorList.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label} ({s.roles.length} roles · PPE: {s.ppe_checklist.join(", ")})
                  </option>
                ))}
              </select>
              {isAdmin && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void applySectorPreset(activeSector)}
                  className={buttonPrimary}
                >
                  Apply Sector Preset
                </button>
              )}
            </div>
            {zoneRules.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
                {zoneRules.slice(0, 9).map((z) => (
                  <div key={z.id} className="surface-elevated rounded-lg border border-token p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold truncate">{z.zoneName}</span>
                      <Chip tone={z.denySeverity === "CRITICAL" ? "red" : "amber"}>{z.denySeverity}</Chip>
                    </div>
                    <p className="text-[10px] text-secondary-token">{z.buildingFloor} · {z.sectorKey}</p>
                    <p className="text-[10px] text-cyan-400 truncate">Roles: {z.allowedRolesJson.slice(0, 3).join(", ")}</p>
                    <p className="text-[10px] text-amber-400 truncate">PPE: {z.requiredPpeJson.join(", ") || "None"}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
