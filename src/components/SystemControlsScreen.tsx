"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  getReducedMotionServerSnapshot,
  getReducedMotionSnapshot,
  subscribeReducedMotion,
  toggleReducedMotion as toggleReducedMotionStore,
} from "@/lib/theme-store";
import {
  Bell,
  Camera,
  CheckCircle2,
  Cpu,
  Database,
  Globe,
  KeyRound,
  Lock,
  LogIn,
  LogOut,
  Loader2,
  Moon,
  RefreshCw,
  Save,
  ScanLine,
  ScrollText,
  ShieldCheck,
  Sliders,
  Sun,
  Trash2,
  Unlock,
  Volume2,
} from "lucide-react";
import type { AuditLogDto, AuthUserDto, HealthPayloadDto, SystemSettingsDto } from "@/types/vigilai";
import type { SiteAccessModeDto } from "@/components/PublicPrivateGate";
import { InstallAppButton } from "@/components/InstallAppButton";
import { api } from "@/lib/api";
import { playCriticalAlertSound, pushBrowserNotification } from "@/lib/vision-engine";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

const MODEL_OPTIONS = [
  "YOLOE-26n Open-Vocab + WebGL COCO-SSD",
  "YOLOv8n Fast Edge Detector + Kinematics",
  "YOLO26-Pose + Fall & Fight Analytics",
  "Custom PPE-v2 Hybrid Review Engine",
];

const RETENTION_OPTIONS = [
  { value: 7, label: "7 days — high-turnover edge node" },
  { value: 30, label: "30 days — standard industrial" },
  { value: 90, label: "90 days — compliance audit" },
  { value: 180, label: "180 days — enterprise archive" },
];

export function SystemControlsScreen({
  settings,
  health,
  audit,
  user,
  isAdmin,
  theme,
  onToggleTheme,
  onRefresh,
  onLogout,
  moduleToggles,
  onUpdateModules,
  onOpenModels,
  show3DHero = false,
  onToggle3DHero,
  accessMode,
  onAccessModeChange,
}: {
  settings: SystemSettingsDto | null;
  health: HealthPayloadDto | null;
  audit: AuditLogDto[];
  user: AuthUserDto | null;
  isAdmin: boolean;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onRefresh: () => Promise<void>;
  onLogout: () => Promise<void>;
  moduleToggles?: { studentAttendance: boolean; ppeSafety: boolean; showOtherModules: boolean };
  onUpdateModules?: (patch: { studentAttendance?: boolean; ppeSafety?: boolean; showOtherModules?: boolean }) => Promise<void>;
  onOpenModels?: () => void;
  show3DHero?: boolean;
  onToggle3DHero?: () => void;
  accessMode?: SiteAccessModeDto;
  onAccessModeChange?: (next: SiteAccessModeDto) => void;
}) {
  const [form, setForm] = useState({
    activeModel: settings?.activeModel ?? MODEL_OPTIONS[0]!,
    confidenceThreshold: settings?.confidenceThreshold ?? 0.25,
    inferenceSize: settings?.inferenceSize ?? 640,
    poseEnabled: settings?.poseEnabled ?? true,
    anprEnabled: settings?.anprEnabled ?? true,
    autoScreenshotCritical: settings?.autoScreenshotCritical ?? true,
    soundAlertsEnabled: settings?.soundAlertsEnabled ?? true,
    browserNotificationsEnabled: settings?.browserNotificationsEnabled ?? false,
    retentionDays: settings?.retentionDays ?? 30,
    defaultSpeedLimitKmh: settings?.defaultSpeedLimitKmh ?? 60,
    defaultHeavyLimitKmh: settings?.defaultHeavyLimitKmh ?? 40,
    defaultZoneLimitKmh: settings?.defaultZoneLimitKmh ?? 20,
    defaultMeterPerPixel: settings?.defaultMeterPerPixel ?? 0.05,
  });

  const [saving, setSaving] = useState(false);
  const [purging, setPurging] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ageGenderEnabled, setAgeGenderEnabled] = useState(true);
  const [pubTitle, setPubTitle] = useState(accessMode?.publicTitle ?? "Vigil Sentinel Pro");
  const [pubTagline, setPubTagline] = useState(
    accessMode?.publicTagline ?? "Real-Time AI Vision, Attendance & PPE Safety Platform"
  );
  const [curOwnerKey, setCurOwnerKey] = useState("");
  const [newOwnerKey, setNewOwnerKey] = useState("");
  const [confirmOwnerKey, setConfirmOwnerKey] = useState("");
  const [unlockKey, setUnlockKey] = useState("");
  const [accessBusy, setAccessBusy] = useState(false);

  const applyAccessModePatch = async (patch: {
    visibilityMode?: "private" | "public";
    publicTitle?: string;
    publicTagline?: string;
    ownerLockEnabled?: boolean;
  }) => {
    if (!isAdmin) return;
    setAccessBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/system/access-mode", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const d = (await res.json().catch(() => ({}))) as SiteAccessModeDto & { error?: string };
      if (!res.ok) {
        setError(d.error || `Failed to update website access mode (HTTP ${res.status}).`);
        return;
      }
      onAccessModeChange?.(d);
      setNotice(
        patch.visibilityMode
          ? `Website is now set to ${patch.visibilityMode.toUpperCase()} mode.`
          : patch.ownerLockEnabled !== undefined
          ? `Owner Full-Access Lock turned ${patch.ownerLockEnabled ? "ON" : "OFF"}.`
          : "Public portal details updated."
      );
    } finally {
      setAccessBusy(false);
    }
  };

  const handleSetOwnerPasskey = async () => {
    if (!isAdmin) return;
    if (newOwnerKey.length < 6) {
      setError("Owner Passkey must be at least 6 characters.");
      return;
    }
    if (newOwnerKey !== confirmOwnerKey) {
      setError("New Owner Passkey and confirmation do not match.");
      return;
    }
    setAccessBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/system/access-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set_passkey",
          currentPasskey: curOwnerKey || undefined,
          passkey: newOwnerKey,
          enableLock: true,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as SiteAccessModeDto & { error?: string };
      if (!res.ok) {
        setError(d.error || "Could not save Owner Passkey.");
        return;
      }
      onAccessModeChange?.(d);
      setCurOwnerKey("");
      setNewOwnerKey("");
      setConfirmOwnerKey("");
      setNotice("Private Owner Passkey saved and Full-Access Lock enabled (unlocked for this session).");
    } finally {
      setAccessBusy(false);
    }
  };

  const handleOwnerLockAction = async (action: "unlock" | "lock") => {
    setAccessBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/system/access-mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action === "unlock" ? { action, passkey: unlockKey } : { action }),
      });
      const d = (await res.json().catch(() => ({}))) as SiteAccessModeDto & { error?: string };
      if (!res.ok) {
        setError(d.error || `Could not ${action} Owner Full Access.`);
        return;
      }
      onAccessModeChange?.(d);
      setUnlockKey("");
      setNotice(action === "unlock" ? "Owner Full Access unlocked (12h)." : "Owner Full Access locked.");
    } finally {
      setAccessBusy(false);
    }
  };
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );

  useEffect(() => {
    void api
      .flags()
      .then((res) => {
        if (typeof res.map?.age_gender_estimation === "boolean") {
          setAgeGenderEnabled(res.map.age_gender_estimation);
        }
      })
      .catch(() => undefined);
  }, []);

  const toggleAgeGender = async () => {
    if (!isAdmin) return;
    const next = !ageGenderEnabled;
    setAgeGenderEnabled(next);
    try {
      await api.updateFlag("age_gender_estimation", next);
      setNotice(`Estimated age & gender presentation turned ${next ? "ON" : "OFF"}.`);
    } catch {
      setAgeGenderEnabled(!next);
      setError("Could not update age/gender estimation switch.");
    }
  };

  // Adjust during render (no effect) whenever persisted settings change.
  const [syncedSettingsAt, setSyncedSettingsAt] = useState<string | null>(null);
  if (settings && settings.updatedAt !== syncedSettingsAt) {
    setSyncedSettingsAt(settings.updatedAt);
    setForm({
      activeModel: settings.activeModel,
      confidenceThreshold: settings.confidenceThreshold,
      inferenceSize: settings.inferenceSize,
      poseEnabled: settings.poseEnabled,
      anprEnabled: settings.anprEnabled,
      autoScreenshotCritical: settings.autoScreenshotCritical,
      soundAlertsEnabled: settings.soundAlertsEnabled,
      browserNotificationsEnabled: settings.browserNotificationsEnabled,
      retentionDays: settings.retentionDays,
      defaultSpeedLimitKmh: settings.defaultSpeedLimitKmh,
      defaultHeavyLimitKmh: settings.defaultHeavyLimitKmh,
      defaultZoneLimitKmh: settings.defaultZoneLimitKmh,
      defaultMeterPerPixel: settings.defaultMeterPerPixel,
    });
  }

  const saveSettings = async () => {
    if (!isAdmin) {
      setError("Admin privileges are required to change system settings.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateSettings(form);
      setNotice("AI thresholds, alert policy, defaults and retention window saved to PostgreSQL.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save system settings.");
    } finally {
      setSaving(false);
    }
  };

  const enableNotifications = async () => {
    if (typeof Notification === "undefined") {
      setError("This browser does not expose the Notification API.");
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setError("Browser notification permission was denied.");
      return;
    }
    setForm((prev) => ({ ...prev, browserNotificationsEnabled: true }));
    pushBrowserNotification("VigiAI Sentinel Pro", "Critical safety and ANPR browser alerts are now enabled.");
    setNotice("Browser notifications authorised and a test alert was delivered.");
  };

  const runPurge = async () => {
    if (!isAdmin) return;
    setPurging(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.runRetentionPurge(form.retentionDays);
      const p = result.purged;
      setNotice(
        `Retention purge executed for records older than ${form.retentionDays} days: ${p.incidents} incidents, ${p.anprLogs} ANPR rows, ${p.complianceSnapshots} snapshots, ${p.mediaCaptures} captures, ${p.auditLogs} audit rows removed.`
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retention cleanup failed.");
    } finally {
      setPurging(false);
    }
  };

  const pingHealth = async () => {
    setPinging(true);
    await onRefresh();
    setPinging(false);
  };

  return (
    <div className="space-y-5">
      <Panel
        title="System Controls, AI Calibration & Health Monitor"
        subtitle="Live database, AI engine, ANPR pipeline and camera-fleet health with model thresholds, notifications, theme and retention policy."
        icon={<Sliders className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <InstallAppButton compact />
            <button type="button" onClick={onToggleTheme} className={buttonGhost}>
              {theme === "dark" ? (
                <Sun className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-cyan-600" aria-hidden="true" />
              )}
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <button type="button" onClick={() => void pingHealth()} className={buttonGhost}>
              <RefreshCw className={`w-3.5 h-3.5 text-cyan-500 ${pinging ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh Health
            </button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="surface-elevated rounded-xl p-4 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <Database className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                PostgreSQL
              </span>
              <Chip tone={health?.ok ? "emerald" : "amber"}>{health?.ok ? "HEALTHY" : "CHECK"}</Chip>
            </span>
            <p className="tabular-nums-mono text-xl font-bold">{health?.components.database.latencyMs ?? "--"} ms</p>
            <p className="text-[10px] text-secondary-token">
              {health?.counts.incidents ?? 0} incidents · {health?.counts.anprLogs ?? 0} ANPR · {health?.counts.zones ?? 0} zones
            </p>
          </div>

          <div className="surface-elevated rounded-xl p-4 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-cyan-500" aria-hidden="true" />
                AI Vision Engine
              </span>
              <Chip tone="emerald">READY</Chip>
            </span>
            <p className="text-[11px] font-semibold leading-snug">{form.activeModel}</p>
            <p className="tabular-nums-mono text-[10px] text-secondary-token">
              conf {Math.round(form.confidenceThreshold * 100)}% · imgsz {form.inferenceSize}px · pose{" "}
              {form.poseEnabled ? "on" : "off"}
            </p>
          </div>

          <div className="surface-elevated rounded-xl p-4 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <Camera className="w-4 h-4 text-amber-500" aria-hidden="true" />
                Camera Fleet
              </span>
              <Chip tone="cyan">{health?.counts.cameras ?? 0} SOURCES</Chip>
            </span>
            <p className="text-[11px] font-semibold">Webcam · USB · RTSP · Mobile · Upload</p>
            <p className="tabular-nums-mono text-[10px] text-secondary-token">
              {health?.components.cameraFleet.online ?? 0} online · uptime{" "}
              {health ? `${Math.floor(health.uptimeSeconds / 60)}m ${health.uptimeSeconds % 60}s` : "--"}
            </p>
          </div>

          <div className="surface-elevated rounded-xl p-4 space-y-1.5">
            <span className="flex items-center justify-between text-xs font-bold">
              <span className="flex items-center gap-1.5">
                <ScanLine className="w-4 h-4 text-purple-500 dark:text-purple-400" aria-hidden="true" />
                ANPR OCR Pipeline
              </span>
              <Chip tone={form.anprEnabled ? "emerald" : "amber"}>{form.anprEnabled ? "ARMED" : "PAUSED"}</Chip>
            </span>
            <p className="text-[11px] font-semibold">Auto bumper crop + plate ledger</p>
            <p className="tabular-nums-mono text-[10px] text-secondary-token">
              {health?.counts.anprLogs ?? 0} plates · {health?.counts.mediaCaptures ?? 0} evidence files
            </p>
          </div>
        </div>
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <Panel
          className="lg:col-span-7"
          title="AI Model & Inference Parameters"
          subtitle="Applies immediately to Live Command, media inspector and auto-logging."
        >
          <div className="space-y-4">
            <Field label="Active detection pipeline">
              <select
                disabled={!isAdmin}
                value={form.activeModel}
                onChange={(event) => setForm((prev) => ({ ...prev, activeModel: event.target.value }))}
                className={inputClass}
              >
                {MODEL_OPTIONS.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-secondary-token">Model confidence threshold</span>
                  <span className="tabular-nums-mono font-bold text-cyan-500 dark:text-cyan-400">
                    {Math.round(form.confidenceThreshold * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  disabled={!isAdmin}
                  min={0.1}
                  max={0.85}
                  step={0.01}
                  value={form.confidenceThreshold}
                  aria-label="Model confidence threshold"
                  onChange={(event) => setForm((prev) => ({ ...prev, confidenceThreshold: Number(event.target.value) }))}
                  className="w-full accent-cyan-500 mt-1.5"
                />
              </div>
              <Field label="Inference resolution">
                <select
                  disabled={!isAdmin}
                  value={form.inferenceSize}
                  onChange={(event) => setForm((prev) => ({ ...prev, inferenceSize: Number(event.target.value) }))}
                  className={inputClass}
                >
                  <option value={480}>480 px — fast CPU mode</option>
                  <option value={640}>640 px — balanced professional</option>
                  <option value={960}>960 px — high accuracy / ANPR</option>
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-token text-xs">
              {[
                { key: "poseEnabled", label: "Pose fall & fight analysis" },
                { key: "anprEnabled", label: "ANPR automatic plate read" },
                { key: "autoScreenshotCritical", label: "Auto-screenshot critical alerts" },
                { key: "soundAlertsEnabled", label: "Critical audio siren alarm" },
              ].map((toggle) => (
                <label
                  key={toggle.key}
                  className="surface-elevated rounded-lg p-3 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="font-semibold">{toggle.label}</span>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={Boolean(form[toggle.key as keyof typeof form])}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, [toggle.key]: event.target.checked }))
                    }
                    className="accent-cyan-500 w-4 h-4"
                  />
                </label>
              ))}
              <label className="surface-elevated rounded-lg p-3 flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold">Estimated Age &amp; Gender (Admin)</span>
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={ageGenderEnabled}
                  onChange={() => void toggleAgeGender()}
                  className="accent-sky-500 w-4 h-4"
                />
              </label>
              <label className="surface-elevated rounded-lg p-3 flex items-center justify-between gap-2 cursor-pointer">
                <span className="font-semibold">Reduced Motion (Accessibility)</span>
                <input
                  type="checkbox"
                  checked={reducedMotion}
                  onChange={() => toggleReducedMotionStore()}
                  className="accent-sky-500 w-4 h-4"
                />
              </label>
              {onToggle3DHero && (
                <label className="surface-elevated rounded-lg p-3 flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-semibold">3D Hero Scene (OFF for fast CPU)</span>
                  <input
                    type="checkbox"
                    checked={show3DHero}
                    onChange={() => onToggle3DHero()}
                    className="accent-sky-500 w-4 h-4"
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-token">
              <Field label="Default car limit">
                <input
                  type="number"
                  disabled={!isAdmin}
                  value={form.defaultSpeedLimitKmh}
                  onChange={(event) => setForm((prev) => ({ ...prev, defaultSpeedLimitKmh: Number(event.target.value) }))}
                  className={`${inputClass} tabular-nums-mono`}
                />
              </Field>
              <Field label="Default heavy limit">
                <input
                  type="number"
                  disabled={!isAdmin}
                  value={form.defaultHeavyLimitKmh}
                  onChange={(event) => setForm((prev) => ({ ...prev, defaultHeavyLimitKmh: Number(event.target.value) }))}
                  className={`${inputClass} tabular-nums-mono`}
                />
              </Field>
              <Field label="Default zone limit">
                <input
                  type="number"
                  disabled={!isAdmin}
                  value={form.defaultZoneLimitKmh}
                  onChange={(event) => setForm((prev) => ({ ...prev, defaultZoneLimitKmh: Number(event.target.value) }))}
                  className={`${inputClass} tabular-nums-mono`}
                />
              </Field>
              <Field label="Default m / pixel">
                <input
                  type="number"
                  step={0.005}
                  disabled={!isAdmin}
                  value={form.defaultMeterPerPixel}
                  onChange={(event) => setForm((prev) => ({ ...prev, defaultMeterPerPixel: Number(event.target.value) }))}
                  className={`${inputClass} tabular-nums-mono`}
                />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" onClick={() => playCriticalAlertSound()} className={buttonGhost}>
                <Volume2 className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                Test Alarm Sound
              </button>
              <button type="button" onClick={() => void enableNotifications()} className={buttonGhost}>
                <Bell className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
                Enable Browser Notifications
              </button>
              <button type="button" disabled={!isAdmin || saving} onClick={() => void saveSettings()} className={`${buttonPrimary} ml-auto`}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                Save System Controls
              </button>
            </div>
          </div>
        </Panel>

        <div className="lg:col-span-5 space-y-4">
          <Panel title="Data Retention & Audit Storage Policy" subtitle="Purges incidents, ANPR rows, telemetry, evidence and audit entries.">
            <div className="space-y-3">
              <Field label="Retention window">
                <select
                  disabled={!isAdmin}
                  value={form.retentionDays}
                  onChange={(event) => setForm((prev) => ({ ...prev, retentionDays: Number(event.target.value) }))}
                  className={inputClass}
                >
                  {RETENTION_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
              <button type="button" disabled={!isAdmin || purging} onClick={() => void runPurge()} className={`${buttonDanger} w-full`}>
                {purging ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                Run Retention Purge (&gt; {form.retentionDays} days)
              </button>
            </div>
          </Panel>

          {isAdmin && accessMode && (
            <Panel
              title="Website Visibility (Private / Public) & Owner-Only Full Access"
              subtitle="Switch between a locked Private system or a Public overview website, and protect destructive full-access controls with a private passkey only you know."
              icon={<KeyRound className="w-4 h-4 text-cyan-500" aria-hidden="true" />}
              actions={
                <div className="flex flex-wrap gap-1.5">
                  <Chip tone={accessMode.visibilityMode === "public" ? "emerald" : "amber"}>
                    {accessMode.visibilityMode === "public" ? "PUBLIC WEBSITE" : "PRIVATE SYSTEM"}
                  </Chip>
                  {accessMode.ownerLockEnabled && (
                    <Chip tone={accessMode.ownerUnlocked ? "cyan" : "red"}>
                      {accessMode.ownerUnlocked ? "OWNER UNLOCKED" : "OWNER LOCKED"}
                    </Chip>
                  )}
                </div>
              }
            >
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={accessBusy}
                    onClick={() => void applyAccessModePatch({ visibilityMode: "private" })}
                    className={accessMode.visibilityMode === "private" ? buttonPrimary : buttonGhost}
                  >
                    <Lock className="w-3.5 h-3.5" /> Private (Login Required)
                  </button>
                  <button
                    type="button"
                    disabled={accessBusy}
                    onClick={() => void applyAccessModePatch({ visibilityMode: "public" })}
                    className={accessMode.visibilityMode === "public" ? buttonPrimary : buttonGhost}
                  >
                    <Globe className="w-3.5 h-3.5" /> Public Website
                  </button>
                </div>

                <div className="space-y-2">
                  <Field label="Public Portal Title">
                    <input value={pubTitle} onChange={(e) => setPubTitle(e.target.value)} className={inputClass} />
                  </Field>
                  <Field label="Public Portal Tagline">
                    <input value={pubTagline} onChange={(e) => setPubTagline(e.target.value)} className={inputClass} />
                  </Field>
                  <button
                    type="button"
                    disabled={accessBusy}
                    onClick={() => void applyAccessModePatch({ publicTitle: pubTitle, publicTagline: pubTagline })}
                    className={buttonGhost}
                  >
                    Save Portal Text
                  </button>
                </div>

                <div className="pt-3 border-t border-token space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-primary-token">Owner-Only Full-Access Lock (Ctrl+Shift+O)</span>
                    {accessMode.ownerPasskeyConfigured && (
                      <button
                        type="button"
                        disabled={accessBusy}
                        onClick={() => void applyAccessModePatch({ ownerLockEnabled: !accessMode.ownerLockEnabled })}
                        className={buttonGhost}
                      >
                        {accessMode.ownerLockEnabled ? "Turn Lock OFF" : "Turn Lock ON"}
                      </button>
                    )}
                  </div>

                  {accessMode.ownerPasskeyConfigured && (
                    <div className="surface-elevated rounded-lg p-3 space-y-2">
                      {accessMode.ownerUnlocked ? (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-emerald-500 font-semibold flex items-center gap-1">
                            <Unlock className="w-3.5 h-3.5" /> Full Access Unlocked (this browser)
                          </span>
                          <button type="button" disabled={accessBusy} onClick={() => void handleOwnerLockAction("lock")} className={buttonDanger}>
                            <Lock className="w-3 h-3" /> Lock Now
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <input
                            type="password"
                            value={unlockKey}
                            onChange={(e) => setUnlockKey(e.target.value)}
                            placeholder="Enter your secret Owner Passkey"
                            className={`${inputClass} flex-1`}
                          />
                          <button type="button" disabled={accessBusy || !unlockKey} onClick={() => void handleOwnerLockAction("unlock")} className={buttonPrimary}>
                            <Unlock className="w-3.5 h-3.5" /> Unlock
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-semibold text-secondary-token">
                      {accessMode.ownerPasskeyConfigured ? "Change Private Owner Passkey" : "Set Private Owner Passkey (only you know)"}
                    </p>
                    {accessMode.ownerPasskeyConfigured && (
                      <input
                        type="password"
                        value={curOwnerKey}
                        onChange={(e) => setCurOwnerKey(e.target.value)}
                        placeholder="Current Owner Passkey"
                        className={inputClass}
                      />
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="password"
                        value={newOwnerKey}
                        onChange={(e) => setNewOwnerKey(e.target.value)}
                        placeholder="New Passkey (min 6 chars)"
                        className={inputClass}
                      />
                      <input
                        type="password"
                        value={confirmOwnerKey}
                        onChange={(e) => setConfirmOwnerKey(e.target.value)}
                        placeholder="Confirm Passkey"
                        className={inputClass}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={accessBusy || !newOwnerKey}
                      onClick={() => void handleSetOwnerPasskey()}
                      className={`${buttonPrimary} w-full`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {accessMode.ownerPasskeyConfigured ? "Update Passkey & Enable Lock" : "Save Passkey & Enable Owner Lock"}
                    </button>
                  </div>
                </div>
              </div>
            </Panel>
          )}

          {isAdmin && moduleToggles && onUpdateModules && (
            <Panel title="Module Visibility (Admin)" subtitle="Hide modules you do not need right now.">
              <div className="space-y-2 text-xs">
                <label className="surface-elevated rounded-lg p-2.5 flex items-center justify-between gap-2 cursor-pointer">
                  <span>Show Attendance</span>
                  <input type="checkbox" checked={moduleToggles.studentAttendance} onChange={(e) => void onUpdateModules({ studentAttendance: e.target.checked })} className="accent-sky-600" />
                </label>
                <label className="surface-elevated rounded-lg p-2.5 flex items-center justify-between gap-2 cursor-pointer">
                  <span>Show Rules &amp; PPE</span>
                  <input type="checkbox" checked={moduleToggles.ppeSafety} onChange={(e) => void onUpdateModules({ ppeSafety: e.target.checked })} className="accent-sky-600" />
                </label>
                <label className="surface-elevated rounded-lg p-2.5 flex items-center justify-between gap-2 cursor-pointer">
                  <span>Show Extra Modules</span>
                  <input type="checkbox" checked={moduleToggles.showOtherModules} onChange={(e) => void onUpdateModules({ showOtherModules: e.target.checked })} className="accent-sky-600" />
                </label>
                <button
                  type="button"
                  onClick={() => {
                    void onUpdateModules({ studentAttendance: true, ppeSafety: true, showOtherModules: false });
                    setNotice("Enabled 'Attendance & PPE only' preset.");
                  }}
                  className={`${buttonGhost} w-full`}
                >
                  Preset: Only Attendance &amp; PPE
                </button>
              </div>
            </Panel>
          )}

          <Panel
            title="Authentication & Role Access Control"
            icon={<ShieldCheck className="w-4 h-4 text-emerald-500" aria-hidden="true" />}
          >
            <div className="space-y-3">
              <div className="surface-elevated rounded-lg p-3 text-xs space-y-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-bold truncate">{user ? user.name : "Default Command Operator (preview)"}</span>
                  <Chip tone={isAdmin ? "emerald" : "amber"}>{user ? user.role.toUpperCase() : "ADMIN PREVIEW"}</Chip>
                </span>
                <span className="block text-secondary-token">
                  {user ? `${user.email} · ${user.department}` : "Sign in on the Login page to exercise Admin vs Viewer RBAC."}
                </span>
              </div>

              <ul className="text-[11px] text-secondary-token space-y-1.5">
                <li>
                  <strong className="text-primary-token">Administration:</strong> assigned only by an admin (never shown at sign-up). Full control over cameras, users, roles, age/gender switch, and security.
                </li>
                <li>
                  <strong className="text-primary-token">Control:</strong> manage rules, attendance schedules, review queues, and camera operations.
                </li>
                <li>
                  <strong className="text-primary-token">View:</strong> read-only access to live feeds, dashboards, and reports.
                </li>
              </ul>

              <div className="flex flex-wrap items-center gap-2">
                <Link href="/health" className={buttonGhost}>
                  Health Check
                </Link>
                {onOpenModels && (
                  <button type="button" onClick={onOpenModels} className={buttonGhost}>
                    Model Manager
                  </button>
                )}
                <Link href="/setup" className={buttonGhost}>
                  Setup Status
                </Link>
                <Link href="/login" className={buttonPrimary}>
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  {user ? "Switch Account" : "Open Login Page"}
                </Link>
                {user && (
                  <button type="button" onClick={() => void onLogout()} className={buttonDanger}>
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <Panel
        title="System Audit Trail"
        subtitle="Immutable operator and engine activity written by every mutating API call."
        icon={<ScrollText className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={<MetricTile label="Entries" value={audit.length} />}
      >
        {audit.length === 0 ? (
          <EmptyState title="No audit entries yet" hint="Sign in, test a camera or save a zone to populate the trail." />
        ) : (
          <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">System audit trail</caption>
              <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                <tr>
                  <th scope="col" className="py-2 pr-3">Timestamp</th>
                  <th scope="col" className="py-2 pr-3">Actor</th>
                  <th scope="col" className="py-2 pr-3">Action</th>
                  <th scope="col" className="py-2 pr-3">Target</th>
                  <th scope="col" className="py-2 pr-3">Level</th>
                  <th scope="col" className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/15">
                {audit.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2 pr-3 tabular-nums-mono text-secondary-token whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 font-semibold max-w-[180px] truncate">{entry.actor}</td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{entry.action}</td>
                    <td className="py-2 pr-3 text-secondary-token max-w-[180px] truncate">{entry.target || "—"}</td>
                    <td className="py-2 pr-3">
                      <span className="inline-flex items-center gap-1">
                        {entry.level === "info" && <CheckCircle2 className="w-3 h-3 text-emerald-500" aria-hidden="true" />}
                        <Chip tone={entry.level === "critical" ? "red" : entry.level === "warning" ? "amber" : "neutral"}>
                          {entry.level.toUpperCase()}
                        </Chip>
                      </span>
                    </td>
                    <td className="py-2 text-secondary-token max-w-[320px] truncate">{entry.detail || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
