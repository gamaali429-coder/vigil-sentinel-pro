"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  BarChart3,
  Bell,
  Boxes,
  BrainCircuit,
  Camera,
  Eye,
  Film,
  HardHat,
  HelpCircle,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Radar,
  RefreshCw,
  ScanLine,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  TrendingUp,
  UserCheck,
  Users,
  Volume2,
  X,
} from "lucide-react";
import type {
  ActiveTab,
  AnalyticsPayloadDto,
  AnprLogDto,
  AuditLogDto,
  AuthUserDto,
  CameraSourceDto,
  HealthPayloadDto,
  IncidentDto,
  LivePpeSyncDto,
  MediaCaptureDto,
  ModuleTogglesDto,
  PpeReviewDto,
  RoadZoneDto,
  SystemSettingsDto,
} from "@/types/vigilai";
import { api } from "@/lib/api";
import { normaliseRole } from "@/lib/rbac";
import {
  getReducedMotionServerSnapshot,
  getReducedMotionSnapshot,
  getThemeServerSnapshot,
  getThemeSnapshot,
  subscribeReducedMotion,
  subscribeTheme,
  toggleReducedMotion as toggleReducedMotionStore,
  toggleTheme as toggleThemeStore,
} from "@/lib/theme-store";
import { ObjectsLearningScreen } from "@/components/ObjectsLearningScreen";
import { ScanPhotoScreen } from "@/components/ScanPhotoScreen";
import { VoiceCommandBar } from "@/components/VoiceCommandBar";
import { InstallAppButton } from "@/components/InstallAppButton";
import { PublicPrivateGate, type SiteAccessModeDto } from "@/components/PublicPrivateGate";
import { CameraStreamProvider, useCameraStreamRegistry } from "@/lib/camera-stream-registry";
import { SimultaneousCameraWall } from "@/components/SimultaneousCameraWall";
import { PeopleScreen } from "@/components/PeopleScreen";
import { RecordingsScreen } from "@/components/RecordingsScreen";
import { RulesScreen } from "@/components/RulesScreen";
import { FirstRunGuide } from "@/components/FirstRunGuide";
import { AttendanceProPanel } from "@/components/AttendanceProPanel";
import { CameraManagerScreen } from "@/components/CameraManagerScreen";
import { IncidentsScreen } from "@/components/IncidentsScreen";
import { SystemControlsScreen } from "@/components/SystemControlsScreen";
import { YoloWorldLiveView } from "@/components/YoloWorldLiveView";
import { UniversalIdentityHubPanel } from "@/components/UniversalIdentityHubPanel";
import { ComplianceProPanel } from "@/components/ComplianceProPanel";
import { AcousticSoundPanel } from "@/components/AcousticSoundPanel";
import { SelfLearningScreen } from "@/components/SelfLearningScreen";
import { GeminiAnalystScreen } from "@/components/GeminiAnalystScreen";
import { NextGenAIFactoryCyberPanel } from "@/components/NextGenAIFactoryCyberPanel";
import { MasterTogglePanel } from "@/components/MasterTogglePanel";
import { ApiAutoSetupPanel } from "@/components/ApiAutoSetupPanel";
import { LiveCommandScreen } from "@/components/LiveCommandScreen";
import { PpeEngineScreen } from "@/components/PpeEngineScreen";
import { RoadSafetyStudioScreen } from "@/components/RoadSafetyStudioScreen";
import { AnalyticsScreen } from "@/components/AnalyticsScreen";
import { CommandPalette } from "@/components/CommandPalette";
import { useRealtimeEvents } from "@/lib/use-realtime-events";
import type { RealtimeEvent } from "@/lib/realtime-bus";
import { playCriticalAlertSound } from "@/lib/vision-engine";
import { Banner, Chip, buttonGhost } from "@/components/ui";

/** Exact 8 simple Presentation Mode left-menu items */
const PRIMARY_NAV: Array<{ id: ActiveTab; label: string; icon: typeof Eye }> = [
  { id: "vision", label: "Live View", icon: Eye },
  { id: "scan", label: "Scan Photo / PDF", icon: ScanLine },
  { id: "attendance", label: "Attendance", icon: UserCheck },
  { id: "rules", label: "PPE & Rules", icon: ShieldAlert },
  { id: "people", label: "People", icon: Users },
  { id: "cameras", label: "Cameras", icon: Camera },
  { id: "incidents", label: "Alerts", icon: Bell },
  { id: "system", label: "Settings", icon: Settings },
];

/** Extra enterprise tools revealed in Advanced mode */
const ADVANCED_NAV: Array<{ id: ActiveTab; label: string; icon: typeof Eye }> = [
  { id: "recordings", label: "Recordings & Clips", icon: Film },
  { id: "objects", label: "Model Manager & Catalog", icon: Boxes },
  { id: "live", label: "Single-Cam HUD", icon: ScanLine },
  { id: "compliance", label: "Compliance %", icon: BarChart3 },
  { id: "ppe", label: "PPE Audit", icon: HardHat },
  { id: "sound", label: "Sound AI", icon: Volume2 },
  { id: "gemini", label: "AI Analyst", icon: Sparkles },
  { id: "learning", label: "Training Studio", icon: BrainCircuit },
  { id: "universal", label: "Universal Files", icon: Radar },
  { id: "road", label: "Road & ANPR", icon: ScanLine },
  { id: "analytics", label: "Analytics", icon: BarChart3 },
  { id: "nextgen", label: "AI Factory & Cyber", icon: TrendingUp },
  { id: "admin", label: "Feature Toggles", icon: Shield },
  { id: "api_vault", label: "API Vault", icon: KeyRound },
];

export function SentinelAppShell() {
  return (
    <CameraStreamProvider>
      <SentinelAppShellInner />
    </CameraStreamProvider>
  );
}

function SentinelAppShellInner() {
  const { activeCount: activeLocalCams } = useCameraStreamRegistry();
  const [tab, setTab] = useState<ActiveTab>("vision");
  const [uiMode, setUiMode] = useState<"simple" | "advanced">("simple");
  const [showGuide, setShowGuide] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showLegacySingleCam, setShowLegacySingleCam] = useState(false);

  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getThemeServerSnapshot);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot,
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [moduleToggles, setModuleToggles] = useState<ModuleTogglesDto>({
    id: 1,
    studentAttendance: true,
    ppeSafety: true,
    showOtherModules: false,
    yoloWorldEnabled: true,
    geminiAnalysisEnabled: true,
    updatedBy: "System",
    updatedAt: new Date(0).toISOString(),
  });
  const [flagMap, setFlagMap] = useState<Record<string, boolean>>({});
  const [cameras, setCameras] = useState<CameraSourceDto[]>([]);
  const [activeCameraId, setActiveCameraId] = useState<number | null>(null);
  const [zones, setZones] = useState<RoadZoneDto[]>([]);
  const [incidents, setIncidents] = useState<IncidentDto[]>([]);
  const [anprLogs, setAnprLogs] = useState<AnprLogDto[]>([]);
  const [ppeReviews, setPpeReviews] = useState<PpeReviewDto[]>([]);
  const [captures, setCaptures] = useState<MediaCaptureDto[]>([]);
  const [audit, setAudit] = useState<AuditLogDto[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsPayloadDto | null>(null);
  const [settings, setSettings] = useState<SystemSettingsDto | null>(null);
  const [health, setHealth] = useState<HealthPayloadDto | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [bridgeInfo, setBridgeInfo] = useState<{
    reachable: boolean;
    model?: string;
    device?: string;
    backend?: string;
    faceGalleryCount?: number;
    faceEngineReady?: boolean;
  }>({ reachable: false });
  const [show3DHero, setShow3DHero] = useState(false);
  const [rosterCount, setRosterCount] = useState(0);
  const [accessMode, setAccessMode] = useState<SiteAccessModeDto>({
    visibilityMode: "private",
    publicTitle: "Vigil Sentinel Pro",
    publicTagline: "Real-Time AI Vision, Attendance & PPE Safety Platform",
    ownerLockEnabled: false,
    ownerPasskeyConfigured: false,
    ownerUnlocked: false,
  });

  const [livePpeSync, setLivePpeSync] = useState<LivePpeSyncDto>({ hardHat: true, vest: true, workers: 0 });
  const [toasts, setToasts] = useState<
    Array<{
      id: string;
      title: string;
      message: string;
      severity: string;
      photoUrl?: string;
      clipUrl?: string;
      clipStatus?: string;
    }>
  >([]);

  const loadedTabsRef = useRef<Set<string>>(new Set());

  // Restore saved UI mode and guide dismissal
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const savedMode = window.localStorage.getItem("vigil_ui_mode");
        if (savedMode === "advanced" || savedMode === "simple") setUiMode(savedMode);
        const guideHidden = window.localStorage.getItem("vigil_hide_guide");
        if (guideHidden === "1") setShowGuide(false);
        const hero3d = window.localStorage.getItem("vigil_show_3d_hero");
        if (hero3d === "1") setShow3DHero(true);
      } catch {
        /* ignore storage errors */
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const switchUiMode = (mode: "simple" | "advanced") => {
    setUiMode(mode);
    try {
      window.localStorage.setItem("vigil_ui_mode", mode);
    } catch {
      /* ignore */
    }
    if (mode === "simple" && ADVANCED_NAV.some((a) => a.id === tab)) {
      setTab("vision");
    }
  };

  const dismissGuide = () => {
    setShowGuide(false);
    try {
      window.localStorage.setItem("vigil_hide_guide", "1");
    } catch {
      /* ignore */
    }
  };

  const pushToast = useCallback(
    (
      title: string,
      message: string,
      severity = "INFO",
      media?: { photoUrl?: string; clipUrl?: string; clipStatus?: string },
    ) => {
      const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [{ id, title, message, severity, ...media }, ...prev].slice(0, 4));
      if (severity === "CRITICAL" || severity === "HIGH") {
        try {
          playCriticalAlertSound();
        } catch {
          /* ignore audio autoplay blocks */
        }
      }
      setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 8000);
    },
    [],
  );

  useRealtimeEvents(
    useCallback(
      (ev: RealtimeEvent) => {
        const p = ev.payload ?? {};
        pushToast(ev.title, ev.message, ev.severity, {
          photoUrl: typeof p.photoUrl === "string" ? p.photoUrl : undefined,
          clipUrl: typeof p.clipUrl === "string" ? p.clipUrl : undefined,
          clipStatus: typeof p.clipStatus === "string" ? p.clipStatus : undefined,
        });
      },
      [pushToast],
    ),
    Boolean(user),
  );

  // Fast core boot fetch (NO 13-request mount storm!)
  const loadCore = useCallback(async () => {
    setError(null);
    try {
      const [auth, healthData, bridgeRes, accessRes] = await Promise.all([
        api.me().catch(() => ({ authenticated: false, user: null, workspace: null })),
        fetch("/api/health", { cache: "no-store" })
          .then((res) => res.json())
          .catch(() => null),
        fetch("/api/cameras/bridge", { cache: "no-store", credentials: "same-origin" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/system/access-mode", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      setUser(auth.user);
      const cams = auth.user
        ? await api.cameras().catch(() => ({ cameras: [] as CameraSourceDto[] }))
        : { cameras: [] as CameraSourceDto[] };
      if (accessRes && typeof accessRes === "object") {
        const am = accessRes as Partial<SiteAccessModeDto>;
        setAccessMode({
          visibilityMode: am.visibilityMode === "public" ? "public" : "private",
          publicTitle: am.publicTitle || "Vigil Sentinel Pro",
          publicTagline: am.publicTagline || "Real-Time AI Vision, Attendance & PPE Safety Platform",
          ownerLockEnabled: Boolean(am.ownerLockEnabled),
          ownerPasskeyConfigured: Boolean(am.ownerPasskeyConfigured),
          ownerUnlocked: Boolean(am.ownerUnlocked),
        });
      }
      setCameras(cams.cameras);
      setActiveCameraId((prev) => {
        if (prev !== null && cams.cameras.some((camera) => camera.id === prev)) return prev;
        const active = cams.cameras.find((camera) => camera.isActive) ?? cams.cameras[0];
        return active?.id ?? null;
      });
      setHealth(healthData as HealthPayloadDto | null);
      const bi = (bridgeRes as {
        reachable?: boolean;
        model?: string;
        device?: string;
        backend?: string;
        faceGalleryCount?: number;
        faceEngineReady?: boolean;
      } | null) ?? { reachable: false };
      setBridgeOnline(Boolean(bi.reachable));
      setBridgeInfo({
        reachable: Boolean(bi.reachable),
        model: bi.model,
        device: bi.device,
        backend: bi.backend,
        faceGalleryCount: bi.faceGalleryCount ?? 0,
        faceEngineReady: Boolean(bi.faceEngineReady),
      });

      if (auth.user) {
        void fetch("/api/roster", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { total?: number } | null) => {
            if (typeof d?.total === "number") setRosterCount(d.total);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} Verify PostgreSQL is running and schema is pushed (npx drizzle-kit push).`
          : "Failed to initialize workspace.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Lazy per-tab dataset loader (only queries authenticated endpoints when signed in)
  const loadTabData = useCallback(async (targetTab: ActiveTab, force = false) => {
    if (!user) return;
    const key = force ? `${targetTab}_${Date.now()}` : targetTab;
    if (!force && loadedTabsRef.current.has(targetTab)) return;
    loadedTabsRef.current.add(targetTab);
    void key;

    try {
      if (targetTab === "incidents") {
        const res = await api.incidents().catch(() => ({ incidents: [] as IncidentDto[] }));
        setIncidents(res.incidents);
      } else if (targetTab === "recordings") {
        const res = await api.media().catch(() => ({ captures: [] as MediaCaptureDto[] }));
        setCaptures(res.captures);
      } else if (targetTab === "system" || targetTab === "live") {
        const [sRes, aRes, mRes, fRes] = await Promise.all([
          api.settings().catch(() => ({ settings: null })),
          api.audit().catch(() => ({ logs: [] as AuditLogDto[] })),
          api.modules().catch(() => null),
          api.flags().catch(() => null),
        ]);
        setSettings(sRes.settings);
        setAudit(aRes.logs);
        if (mRes?.toggles) setModuleToggles(mRes.toggles);
        if (fRes?.map) setFlagMap(fRes.map);
      } else if (targetTab === "road") {
        const [zRes, anprRes] = await Promise.all([
          api.zones().catch(() => ({ zones: [] as RoadZoneDto[] })),
          api.anpr().catch(() => ({ anprLogs: [] as AnprLogDto[] })),
        ]);
        setZones(zRes.zones);
        setAnprLogs(anprRes.anprLogs);
      } else if (targetTab === "ppe") {
        const res = await api.ppeReviews().catch(() => ({ reviews: [] as PpeReviewDto[] }));
        setPpeReviews(res.reviews);
      } else if (targetTab === "analytics") {
        const res = await api.analytics().catch(() => null);
        setAnalytics(res);
      } else if (targetTab === "admin") {
        const [mRes, fRes] = await Promise.all([
          api.modules().catch(() => null),
          api.flags().catch(() => null),
        ]);
        if (mRes?.toggles) setModuleToggles(mRes.toggles);
        if (fRes?.map) setFlagMap(fRes.map);
      }
    } catch {
      /* individual tabs handle their own errors */
    }
  }, [user]);

  useEffect(() => {
    const t = setTimeout(() => void loadCore(), 0);
    return () => clearTimeout(t);
  }, [loadCore]);

  // Automatic AI Engine heartbeat & reconnect (4s when offline, 15s when online)
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      if (cancelled || document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/cameras/bridge", {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok || cancelled) return;
        const bi = (await res.json()) as {
          reachable?: boolean;
          model?: string;
          device?: string;
          backend?: string;
          faceGalleryCount?: number;
          faceEngineReady?: boolean;
        };
        if (cancelled) return;
        setBridgeOnline(Boolean(bi.reachable));
        setBridgeInfo({
          reachable: Boolean(bi.reachable),
          model: bi.model,
          device: bi.device,
          backend: bi.backend,
          faceGalleryCount: bi.faceGalleryCount ?? 0,
          faceEngineReady: Boolean(bi.faceEngineReady),
        });
      } catch {
        if (!cancelled) setBridgeOnline(false);
      }
    };
    const timer = window.setInterval(() => void poll(), bridgeOnline ? 15_000 : 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bridgeOnline]);

  useEffect(() => {
    if (!loading) {
      const t = setTimeout(() => void loadTabData(tab), 0);
      return () => clearTimeout(t);
    }
  }, [loadTabData, loading, tab]);

  const refresh = useCallback(async () => {
    setSyncing(true);
    loadedTabsRef.current.clear();
    await Promise.all([loadCore(), loadTabData(tab, true)]);
    setSyncing(false);
  }, [loadCore, loadTabData, tab]);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (refreshTimerRef.current) return;
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null;
      void refresh();
    }, 2500);
  }, [refresh]);

  useEffect(() => () => { if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current); }, []);

  // Owner secret shortcut: Ctrl+Shift+O jumps to Owner Full-Access Lock/Unlock in Settings
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        setTab("system");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const activeCamera = useMemo(
    () => cameras.find((camera) => camera.id === activeCameraId) ?? cameras[0] ?? null,
    [activeCameraId, cameras],
  );

  const effectiveRole = user ? normaliseRole(user.role) : null;
  const isAdmin = effectiveRole === "admin";
  const isOrganizer = effectiveRole === "organizer";
  const canManage = isAdmin || isOrganizer;

  const selectCamera = useCallback(
    async (camera: CameraSourceDto) => {
      setActiveCameraId(camera.id);
      if (!isAdmin) return;
      try {
        await api.updateCamera(camera.id, { isActive: true });
      } catch {
        /* ignore */
      }
    },
    [isAdmin],
  );

  const activateAndOpen = useCallback(
    (camera: CameraSourceDto, target: ActiveTab) => {
      void selectCamera(camera);
      setTab(target);
    },
    [selectCamera],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      await loadCore();
    }
  }, [loadCore]);

  const openAlerts = incidents.filter((i) => i.status === "OPEN").length;

  const navClick = (next: ActiveTab) => {
    setTab(next);
    setMobileMenuOpen(false);
  };

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col">
      {/* Brand */}
      <div className="flex items-center justify-between gap-2 border-b border-token px-4 py-3.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/12">
            <Shield className="h-4 w-4 text-cyan-500" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-extrabold tracking-tight text-primary-token">
              Vigil Sentinel
            </p>
            <p className="truncate text-[9.5px] text-muted-token">
              {health?.ok ? "System Online" : "Checking…"}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden rounded p-1 text-muted-token hover:text-primary-token"
          aria-label="Close menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Simple / Advanced Switch */}
      <div className="px-3 py-2.5 border-b border-token">
        <div className="grid grid-cols-2 rounded-lg border border-token surface-elevated p-0.5 text-[10.5px] font-bold">
          <button
            type="button"
            onClick={() => switchUiMode("simple")}
            className={`rounded-md py-1 transition-colors ${
              uiMode === "simple" ? "bg-cyan-600 text-white" : "text-secondary-token hover:text-primary-token"
            }`}
          >
            Simple
          </button>
          <button
            type="button"
            onClick={() => switchUiMode("advanced")}
            className={`rounded-md py-1 transition-colors ${
              uiMode === "advanced" ? "bg-cyan-600 text-white" : "text-secondary-token hover:text-primary-token"
            }`}
          >
            Advanced
          </button>
        </div>
      </div>

      {/* Exact 8 Primary Menu Items (respects Admin module visibility) */}
      <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-1">
        {PRIMARY_NAV.filter((item) => {
          if (item.id === "attendance" && !moduleToggles.studentAttendance) return false;
          if (item.id === "rules" && !moduleToggles.ppeSafety) return false;
          if (
            !moduleToggles.showOtherModules &&
            (item.id === "recordings" || item.id === "incidents")
          ) {
            // Keep Alerts & Recordings visible by default unless strictly hidden via local preset
            return true;
          }
          return true;
        }).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => navClick(item.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300 border border-cyan-500/40"
                  : "border border-transparent text-secondary-token hover:bg-slate-500/10 hover:text-primary-token"
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === "incidents" && openAlerts > 0 && (
                <span className="rounded-full bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-500">
                  {openAlerts}
                </span>
              )}
              {item.id === "cameras" && cameras.length > 0 && (
                <span className="text-[10px] font-mono text-muted-token">{cameras.length}</span>
              )}
            </button>
          );
        })}

        {/* Advanced Section (hidden in Simple mode) */}
        {uiMode === "advanced" && (
          <div className="pt-3 mt-3 border-t border-token space-y-1">
            <p className="px-3 pb-1 text-[9.5px] font-bold uppercase tracking-widest text-muted-token">
              Advanced Tools
            </p>
            {ADVANCED_NAV.filter((item) => {
              if (item.id === "admin") return isAdmin || isOrganizer;
              if (item.id === "api_vault") return isAdmin;
              return true;
            }).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navClick(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"
                      : "text-secondary-token hover:bg-slate-500/10 hover:text-primary-token"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </nav>

      {/* Bottom User / Status Footer */}
      <div className="border-t border-token p-3 space-y-2 text-xs">
        <button
          type="button"
          onClick={() => {
            setShowGuide(true);
            setTab("vision");
            try {
              window.localStorage.removeItem("vigil_hide_guide");
            } catch {
              /* ignore */
            }
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-secondary-token hover:bg-slate-500/10"
        >
          <HelpCircle className="h-3.5 w-3.5 text-cyan-500" /> First-Run Guide
        </button>

        {user ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-token surface-elevated px-2.5 py-2">
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold text-primary-token">
                {user.name.split("(")[0]!.trim()}
              </p>
              <Chip tone={isAdmin ? "emerald" : isOrganizer ? "cyan" : "amber"}>
                {effectiveRole?.toUpperCase() || "USER"}
              </Chip>
            </div>
            <button
              type="button"
              onClick={() => void logout()}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-muted-token hover:text-red-500"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 text-xs font-semibold text-white hover:bg-cyan-500"
          >
            <LogIn className="h-3.5 w-3.5" /> Sign In
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col border-r border-token bg-surface-token sticky top-0 h-screen z-30 no-print">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] h-full bg-surface-token border-r border-token shadow-2xl z-10">
            {renderSidebarContent()}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-token bg-surface-header backdrop-blur px-4 py-2.5 lg:px-6 no-print">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden rounded-lg border border-token p-1.5 text-secondary-token"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="truncate text-sm font-extrabold tracking-tight text-primary-token">
              {PRIMARY_NAV.find((n) => n.id === tab)?.label ??
                ADVANCED_NAV.find((n) => n.id === tab)?.label ??
                "Live View"}
            </h1>
            {bridgeOnline ? (
              <Chip tone="emerald">
                {`AI Engine: Online · ${(bridgeInfo.device || "cpu").toUpperCase()}/ONNX · ${bridgeInfo.model || "YOLO26"}${bridgeInfo.faceEngineReady ? " + InsightFace" : ""} · ${bridgeInfo.faceGalleryCount ?? 0} faces · ${activeLocalCams} cam`}
              </Chip>
            ) : (
              <button
                type="button"
                onClick={() => void refresh()}
                title="Python Vision Bridge offline on port 8001. Run start.bat (or start-https.bat) to start it."
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/45 bg-amber-500/12 px-2.5 py-0.5 text-[10px] font-bold text-amber-500 hover:bg-amber-500/20"
              >
                AI Engine: Offline (port 8001) · Retry
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {isAdmin && (
              <button
                type="button"
                onClick={() => setTab("system")}
                title="Click to toggle Private / Public website mode"
                className={`hidden sm:inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                  accessMode.visibilityMode === "public"
                    ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-500"
                    : "border-amber-500/40 bg-amber-500/12 text-amber-500"
                }`}
              >
                {accessMode.visibilityMode === "public" ? "Public" : "Private"}
              </button>
            )}
            {isAdmin && accessMode.ownerLockEnabled && (
              <button
                type="button"
                onClick={() => setTab("system")}
                title="Owner Full-Access Passkey Lock (Ctrl+Shift+O)"
                className={`hidden sm:inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                  accessMode.ownerUnlocked
                    ? "border-cyan-500/40 bg-cyan-500/12 text-cyan-500"
                    : "border-red-500/40 bg-red-500/12 text-red-500"
                }`}
              >
                {accessMode.ownerUnlocked ? "Owner Unlocked" : "Owner Locked"}
              </button>
            )}
            <InstallAppButton compact />
            <VoiceCommandBar onNavigate={(next) => setTab(next)} />
            {tab === "vision" && uiMode === "advanced" && (
              <button
                type="button"
                onClick={() => setShowLegacySingleCam((v) => !v)}
                className={buttonGhost}
              >
                {showLegacySingleCam ? "Multi-Cam Wall" : "YOLO Single View"}
              </button>
            )}
            <button
              type="button"
              onClick={toggleReducedMotionStore}
              aria-label="Toggle reduced motion"
              title={reducedMotion ? "Reduced motion ON" : "3D motion ON"}
              className="rounded-lg surface-elevated px-2.5 py-1.5 text-[11px] font-semibold text-secondary-token hover:text-primary-token"
            >
              {reducedMotion ? "Motion: Off" : "3D Motion"}
            </button>
            <button
              type="button"
              onClick={toggleThemeStore}
              aria-label="Toggle colour theme"
              className="rounded-lg surface-elevated p-2"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4 text-amber-500" />
              ) : (
                <Moon className="h-4 w-4 text-cyan-600" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void refresh()}
              aria-label="Refresh"
              className="rounded-lg surface-elevated p-2"
            >
              <RefreshCw className={`h-4 w-4 text-cyan-500 ${syncing ? "animate-spin" : ""}`} />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-screen-2xl flex-1 p-4 lg:p-6">
          {loading && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-token surface-elevated px-3 py-2 text-xs">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
              <span className="font-semibold">Loading workspace…</span>
            </div>
          )}

          {!loading && !user && (
            <PublicPrivateGate accessMode={accessMode} healthOk={Boolean(health?.ok)} />
          )}

          {!loading && user && (
          <>
          {error && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Banner tone="error">{error}</Banner>
              <button type="button" onClick={() => void refresh()} className={buttonGhost}>
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          )}

          {showGuide && tab === "vision" && (
            <FirstRunGuide
              bridgeOnline={bridgeOnline}
              camerasCount={cameras.length}
              rosterCount={rosterCount}
              onNavigate={(next) => setTab(next as ActiveTab)}
              onDismiss={dismissGuide}
            />
          )}

          {tab === "vision" && !showLegacySingleCam && (
            <SimultaneousCameraWall
              cameras={cameras}
              canManage={canManage}
              isAuthenticated={Boolean(user)}
              showHero3D={show3DHero}
              onRefresh={() => void refresh()}
            />
          )}

          {tab === "scan" && (
            <ScanPhotoScreen canManage={canManage} onOpenLive={() => setTab("vision")} />
          )}

          {tab === "vision" && showLegacySingleCam && (
            <YoloWorldLiveView
              activeCamera={activeCamera}
              cameras={cameras}
              yoloEnabled={moduleToggles.yoloWorldEnabled}
              isAuthenticated={Boolean(user)}
              canIngest={canManage}
              isAdmin={isAdmin}
              onInventoryUpdated={scheduleRefresh}
              onLivePpeSync={setLivePpeSync}
              onSelectCamera={(camera) => void selectCamera(camera)}
              onNavigate={(next) => setTab(next)}
            />
          )}

          {tab === "attendance" && (
            <AttendanceProPanel canManage={canManage} isAdmin={isAdmin} />
          )}

          {tab === "people" && <PeopleScreen canManage={canManage} />}

          {tab === "cameras" && (
            <CameraManagerScreen
              cameras={cameras}
              isAdmin={isAdmin}
              canManage={canManage}
              onRefresh={refresh}
              onActivateAndOpen={activateAndOpen}
            />
          )}

          {tab === "incidents" && (
            <IncidentsScreen
              incidents={incidents}
              isAdmin={isAdmin}
              onRefresh={refresh}
              onOpenRecordings={() => setTab("recordings")}
            />
          )}

          {tab === "recordings" && (
            <RecordingsScreen captures={captures} canManage={canManage} onRefresh={() => void refresh()} />
          )}

          {tab === "rules" && <RulesScreen canManage={canManage} />}

          {tab === "objects" && <ObjectsLearningScreen canManage={canManage} />}

          {tab === "system" && (
            <SystemControlsScreen
              settings={settings}
              health={health}
              audit={audit}
              user={user}
              isAdmin={isAdmin}
              theme={theme}
              onToggleTheme={toggleThemeStore}
              onRefresh={refresh}
              onLogout={logout}
              moduleToggles={moduleToggles}
              show3DHero={show3DHero}
              onToggle3DHero={() => {
                setShow3DHero((prev) => {
                  const next = !prev;
                  try {
                    window.localStorage.setItem("vigil_show_3d_hero", next ? "1" : "0");
                  } catch {
                    /* ignore */
                  }
                  return next;
                });
              }}
              onUpdateModules={async (patch) => {
                const res = await api.updateModules(patch);
                setModuleToggles(res.toggles);
              }}
              onOpenModels={() => setTab("objects")}
              accessMode={accessMode}
              onAccessModeChange={setAccessMode}
            />
          )}

          {/* Advanced mode panels */}
          {tab === "live" && (
            <LiveCommandScreen
              cameras={cameras}
              activeCamera={activeCamera}
              zones={zones}
              settings={settings}
              captures={captures}
              isAdmin={isAdmin}
              onSelectCamera={(camera) => void selectCamera(camera)}
              onIncidentLogged={scheduleRefresh}
              onCaptureSaved={scheduleRefresh}
              onLivePpeSync={setLivePpeSync}
              onNavigate={(next) => setTab(next)}
            />
          )}
          {tab === "compliance" && <ComplianceProPanel isAdmin={isAdmin} />}
          {tab === "ppe" && (
            <PpeEngineScreen
              activeCamera={activeCamera}
              reviews={ppeReviews}
              livePpeSync={livePpeSync}
              operatorName={user?.name ?? "Viewer"}
              onRefresh={refresh}
            />
          )}
          {tab === "sound" && <AcousticSoundPanel enabled={flagMap.acoustic_universal_engine ?? true} />}
          {tab === "gemini" && <GeminiAnalystScreen canQuery={canManage} />}
          {tab === "learning" && <SelfLearningScreen isAdmin={isAdmin} isAuthenticated={Boolean(user)} />}
          {tab === "universal" && <UniversalIdentityHubPanel canManage={canManage} />}
          {tab === "road" && (
            <RoadSafetyStudioScreen
              cameras={cameras}
              activeCamera={activeCamera}
              zones={zones}
              anprLogs={anprLogs}
              isAdmin={isAdmin}
              onSelectCamera={(camera) => void selectCamera(camera)}
              onRefresh={refresh}
            />
          )}
          {tab === "analytics" && <AnalyticsScreen analytics={analytics} />}
          {tab === "nextgen" && (
            <NextGenAIFactoryCyberPanel role={isAdmin ? "admin" : isOrganizer ? "organizer" : "viewer"} />
          )}
          {tab === "admin" && (isAdmin || isOrganizer) && (
            <MasterTogglePanel
              isAdmin={isAdmin}
              isOrganizer={isOrganizer}
              toggles={moduleToggles}
              onTogglesChange={setModuleToggles}
              onFlagsChange={setFlagMap}
            />
          )}
          {tab === "api_vault" && isAdmin && <ApiAutoSetupPanel isAdmin={isAdmin} />}
          </>
          )}
        </main>
      </div>

      <CommandPalette onNavigate={(next) => setTab(next)} onNotify={(msg) => pushToast("Command Palette", msg, "INFO")} />

      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[92vw] no-print">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`rounded-xl border px-3 py-2.5 text-xs shadow-xl backdrop-blur ${
                t.severity === "CRITICAL"
                  ? "border-red-500/60 bg-red-950/90 text-red-100"
                  : t.severity === "HIGH"
                  ? "border-amber-500/60 bg-amber-950/90 text-amber-100"
                  : "border-cyan-500/45 bg-slate-900/92 text-slate-100"
              }`}
            >
              <div className="flex items-start gap-2.5">
                {t.photoUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={t.photoUrl}
                    alt={t.title}
                    className="h-11 w-11 shrink-0 rounded-lg object-cover border border-white/20"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-bold truncate">{t.title}</p>
                  <p className="text-[11px] opacity-85 line-clamp-2">{t.message}</p>
                  {(t.clipUrl || t.clipStatus) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {t.clipStatus && (
                        <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono uppercase">
                          {t.clipStatus.replace(/_/g, " ")}
                        </span>
                      )}
                      {t.clipUrl && (
                        <a href={t.clipUrl} target="_blank" rel="noreferrer" className="underline text-cyan-300 font-semibold">
                          Play Clip
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
