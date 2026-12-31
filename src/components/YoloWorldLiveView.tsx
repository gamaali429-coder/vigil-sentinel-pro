"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  Camera,
  Cpu,
  Grid,
  HardHat,
  Loader2,
  Monitor,
  Package,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Square,
  SwitchCamera,
  Upload,
  UserCheck,
  WifiOff,
  Zap,
} from "lucide-react";
import type { ActiveTab, CameraSourceDto } from "@/types/vigilai";
import { api } from "@/lib/api";
import { loadBrowserAiModel, type CocoModel } from "@/lib/vision-engine";
import { categorizeDetectionLabel } from "@/lib/vector-store";
import { AddCamerasPhonesButtons } from "@/components/AddCamerasPhonesModal";
import { Banner, Chip, EmptyState, MetricTile, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";
import { CameraRoiPolygonEditor } from "@/components/CameraRoiPolygonEditor";
import { WorldwideInventoryPanel } from "@/components/WorldwideInventoryPanel";
import { MassCameraCommandHub } from "@/components/MassCameraCommandHub";
import {
  broadcastDetectorState,
  readStoredDetectorState,
  saveStoredDetectorState,
  type DetectorMode,
  type DetectorState,
} from "@/lib/detector-mode";

interface LiveBox {
  label: string;
  confidence: number;
  box: [number, number, number, number]; // x1, y1, x2, y2
  category: "everyday" | "electronics" | "ppe" | "face" | "custom";
  source: string;
  matchedName?: string | null;
  trackId?: string;
  ppeStatus?: { hardHat: boolean; highVisVest: boolean; missing: string[] };
}

interface LiveRuleStats {
  masterFollowPct: number;
  grade: "EXCELLENT" | "GOOD" | "WARNING" | "CRITICAL";
  totalSubjects: number;
  compliantSubjects: number;
  violatingSubjects: number;
  hardHatPct: number;
  vestPct: number;
  hazardFreePct: number;
  missingHardHatPct: number;
  missingVestPct: number;
  activeHazards: string[];
}

const CATEGORY_COLOR: Record<string, string> = {
  electronics: "#06b6d4",
  ppe: "#f59e0b",
  face: "#10b981",
  everyday: "#8b5cf6",
  custom: "#ef4444",
};

const QUICK_OPEN_VOCAB_HINTS = [
  "person",
  "mobile phone",
  "laptop",
  "charger",
  "power bank",
  "earbuds",
  "backpack",
  "water bottle",
  "hard hat",
  "high-vis vest",
  "safety glasses",
  "fire",
  "smoke",
  "dog",
  "face",
];

const ANIMAL_SET = new Set(["dog", "cat", "bird", "cow", "horse", "sheep", "bear", "zebra", "giraffe"]);

/** Real pixel-level HSV analysis on a person's head & torso ROI for live PPE verification. */
function analyzePersonPpePixels(
  ctx: CanvasRenderingContext2D,
  box: [number, number, number, number],
  frameW: number,
  frameH: number,
): { hardHat: boolean; highVisVest: boolean; missing: string[] } {
  const [x1, y1, x2, y2] = box;
  const bw = Math.max(1, x2 - x1);
  const bh = Math.max(1, y2 - y1);

  const checkRegion = (rx: number, ry: number, rw: number, rh: number, mode: "hat" | "vest"): boolean => {
    const sx = Math.max(0, Math.floor(rx));
    const sy = Math.max(0, Math.floor(ry));
    const sw = Math.min(frameW - sx, Math.max(4, Math.floor(rw)));
    const sh = Math.min(frameH - sy, Math.max(4, Math.floor(rh)));
    if (sw < 4 || sh < 4) return false;
    const data = ctx.getImageData(sx, sy, sw, sh).data;
    let hits = 0;
    let total = 0;
    for (let i = 0; i < data.length; i += 16) {
      const r = data[i]! / 255;
      const g = data[i + 1]! / 255;
      const b = data[i + 2]! / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const d = max - min;
      const s = max === 0 ? 0 : d / max;
      let h = 0;
      if (d > 0.001) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
      }
      total += 1;
      if (mode === "hat") {
        const yellowOrange = h >= 18 && h <= 65 && s >= 0.42 && max >= 0.45;
        const brightWhite = s <= 0.14 && max >= 0.84;
        const safetyBlue = h >= 195 && h <= 235 && s >= 0.5 && max >= 0.4;
        if (yellowOrange || brightWhite || safetyBlue) hits += 1;
      } else {
        const neonYellowGreen = h >= 42 && h <= 105 && s >= 0.45 && max >= 0.48;
        const highVisOrange = h >= 8 && h <= 36 && s >= 0.55 && max >= 0.5;
        if (neonYellowGreen || highVisOrange) hits += 1;
      }
    }
    return total > 0 && hits / total >= (mode === "hat" ? 0.17 : 0.14);
  };

  const hardHat = checkRegion(x1 + bw * 0.18, y1, bw * 0.64, bh * 0.24, "hat");
  const highVisVest = checkRegion(x1 + bw * 0.12, y1 + bh * 0.24, bw * 0.76, bh * 0.4, "vest");
  const missing: string[] = [];
  if (!hardHat) missing.push("hard_hat");
  if (!highVisVest) missing.push("high_vis_vest");
  return { hardHat, highVisVest, missing };
}

/** Real pixel check for fire/flame hotspots on frame. */
function detectFlameHazardPct(ctx: CanvasRenderingContext2D, w: number, h: number): number {
  const data = ctx.getImageData(0, 0, w, h).data;
  let flamePixels = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 64) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    total += 1;
    if (r > 235 && g > 110 && g < 225 && b < 85 && r - b > 150) {
      flamePixels += 1;
    }
  }
  return total === 0 ? 0 : Number(((flamePixels / total) * 100).toFixed(2));
}

const BRIDGE_CAM_TYPES = new Set(["rtsp", "onvif", "mjpeg", "hls", "rtmp", "webrtc"]);

function LocalWallCamTile({
  camera,
  deviceId,
  onOpenSingle,
}: {
  camera: CameraSourceDto;
  deviceId?: string;
  onOpenSingle: () => void;
}) {
  const vRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [active, setActive] = useState(false);
  const [tileError, setTileError] = useState<string | null>(null);

  const stopTile = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (vRef.current) vRef.current.srcObject = null;
    setActive(false);
  }, []);

  useEffect(() => () => stopTile(), [stopTile]);

  const startTile = async () => {
    setTileError(null);
    try {
      const videoConstraint: MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 360 } }
        : { width: { ideal: 640 }, height: { ideal: 360 } };
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
      streamRef.current = stream;
      if (vRef.current) {
        vRef.current.srcObject = stream;
        await vRef.current.play();
      }
      setActive(true);
    } catch (err) {
      setTileError(err instanceof Error ? err.message : "Camera permission denied or busy.");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-token bg-black/85">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 text-[11px] text-slate-200">
        <span className="font-bold truncate">{camera.name}</span>
        <Chip tone={active ? "emerald" : "amber"}>{active ? "LIVE LOCAL" : camera.type.toUpperCase()}</Chip>
      </div>
      <div className="relative aspect-video flex items-center justify-center bg-slate-950">
        <video ref={vRef} muted playsInline autoPlay className={`h-full w-full object-contain ${active ? "block" : "hidden"}`} />
        {!active && (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-slate-300">
            <Camera className="h-6 w-6 text-slate-500" />
            <p className="font-mono text-[10px] text-slate-400 break-all max-w-60">{camera.endpointUrl}</p>
            {tileError && <p className="text-[10px] text-red-400">{tileError}</p>}
            <div className="flex flex-wrap justify-center gap-1.5">
              <button type="button" onClick={() => void startTile()} className={buttonPrimary}>
                <Play className="h-3.5 w-3.5" /> Stream Live Here
              </button>
              <button type="button" onClick={onOpenSingle} className={buttonGhost}>
                Expand 1×1
              </button>
            </div>
          </div>
        )}
      </div>
      {active && (
        <div className="flex items-center justify-between border-t border-white/10 px-3 py-1.5 text-[10px]">
          <button type="button" onClick={onOpenSingle} className="text-cyan-400 hover:underline font-semibold">
            Expand 1×1 HUD
          </button>
          <button type="button" onClick={stopTile} className="text-red-400 hover:underline font-semibold">
            Stop
          </button>
        </div>
      )}
    </div>
  );
}

export function YoloWorldLiveView({
  activeCamera,
  cameras = [],
  yoloEnabled,
  isAuthenticated = false,
  canIngest = false,
  isAdmin = false,
  onInventoryUpdated,
  onLivePpeSync,
  onSelectCamera,
  onNavigate,
}: {
  activeCamera: CameraSourceDto | null;
  cameras?: CameraSourceDto[];
  yoloEnabled: boolean;
  isAuthenticated?: boolean;
  canIngest?: boolean;
  isAdmin?: boolean;
  onInventoryUpdated?: () => void;
  onLivePpeSync?: (sync: { hardHat: boolean; vest: boolean; workers: number }) => void;
  onSelectCamera?: (camera: CameraSourceDto) => void;
  onNavigate?: (tab: ActiveTab) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const modelRef = useRef<CocoModel | null>(null);
  const runningRef = useRef(false);
  const inFlightDetectRef = useRef(false);
  const lastIngestAtRef = useRef(0);
  const lastCompliancePushRef = useRef(0);

  // Track-deduplicated rolling session verdicts (prevents fake counters & single-frame flicker)
  const sessionTracksRef = useRef<Map<string, { hatHits: number; vestHits: number; hits: number }>>(new Map());
  const sessionFramesRef = useRef({ totalFrames: 0, hazardFrames: 0 });

  const [sourceMode, setSourceMode] = useState<"webcam" | "screen" | "bridge" | "upload">("webcam");
  const [wallLayout, setWallLayout] = useState<"1x1" | "2x2" | "3x3" | "4x4" | "5x5" | "6x6" | "10x10" | "auto">("1x1");
  const [showBulkHub, setShowBulkHub] = useState<boolean>(false);
  const [ensembleModel, setEnsembleModel] = useState<string>("yolo26l.pt");
  const [detectorMode, setDetectorMode] = useState<DetectorMode>("auto");
  const [ensembleOn, setEnsembleOn] = useState<boolean>(false);
  const [taskOverlays, setTaskOverlays] = useState<{ seg: boolean; pose: boolean; obb: boolean; cls: boolean }>({
    seg: false,
    pose: false,
    obb: false,
    cls: false,
  });
  const [autoEnhanceOn, setAutoEnhanceOn] = useState<boolean>(true);
  const [precisionMode, setPrecisionMode] = useState<"balanced" | "ultra_accurate">("balanced");
  const [weatherMode, setWeatherMode] = useState<"auto" | "storm_extreme" | "off">("auto");
  const [rangePriority, setRangePriority] = useState<"all_ranges" | "close_up" | "mid_range" | "long_range">("all_ranges");
  const [showRoiEditor, setShowRoiEditor] = useState<boolean>(false);
  const [quickVocab, setQuickVocab] = useState<string>("");
  const [hardwareDevices, setHardwareDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [bridgeUrl, setBridgeUrl] = useState<string>("http://192.168.1.50:8080/video");
  const [syncedCamId, setSyncedCamId] = useState<number | null>(null);
  if (activeCamera && activeCamera.id !== syncedCamId) {
    setSyncedCamId(activeCamera.id);
    if (BRIDGE_CAM_TYPES.has(activeCamera.type)) {
      setBridgeUrl(activeCamera.endpointUrl);
      setSourceMode("bridge");
    } else if (activeCamera.type === "screen") {
      setSourceMode("screen");
    } else if (activeCamera.type === "video") {
      setSourceMode("upload");
    } else {
      setSourceMode("webcam");
    }
  }
  const activeBridgeCamId =
    activeCamera && BRIDGE_CAM_TYPES.has(activeCamera.type) ? `cam_${activeCamera.id}` : "direct_cam";
  const [activeBridgeStreams, setActiveBridgeStreams] = useState<Array<{ cameraId: string; source: string; health: string; fps: number; paused?: boolean; proxyUrl: string }>>([]);
  const [bridgeBusyId, setBridgeBusyId] = useState<string | null>(null);
  const [uploadedKind, setUploadedKind] = useState<"image" | "video">("image");
  const [running, setRunning] = useState(false);
  const [loadingModel, setLoadingModel] = useState(false);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState(
    "Ready — start Webcam or upload Image for realistic live rule-following % & missing-gear / hazard %.",
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      const stored = readStoredDetectorState();
      if (stored) {
        setDetectorMode(stored.mode);
        setEnsembleModel(stored.model);
      }
    }, 0);
    const onDetChanged = (e: Event) => {
      const detail = (e as CustomEvent<DetectorState>).detail;
      if (detail) {
        setDetectorMode(detail.mode);
        setEnsembleModel(detail.model);
      }
    };
    window.addEventListener("vigil:detector-mode-changed", onDetChanged);
    return () => {
      clearTimeout(t);
      window.removeEventListener("vigil:detector-mode-changed", onDetChanged);
    };
  }, []);

  const syncEnsemble = useCallback(
    async (patch: { primary_model?: string; ensemble_enabled?: boolean; overlays?: { seg: boolean; pose: boolean; obb: boolean; cls: boolean } }) => {
      if (patch.primary_model) {
        const isAuto = patch.primary_model === "auto";
        const nextMode: DetectorMode = isAuto ? "auto" : "manual";
        const nextModel = isAuto ? "yolo26l.pt" : patch.primary_model;
        setDetectorMode(nextMode);
        setEnsembleModel(nextModel);
        const st: DetectorState = {
          mode: nextMode,
          model: nextModel,
          resolvedModel: nextModel,
          reason: isAuto ? "Auto Smart Detect active" : `Locked manually to ${nextModel}`,
        };
        saveStoredDetectorState(st);
        broadcastDetectorState(st);
        await fetch("/api/detector/mode", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: nextMode, model: nextModel, overlays: patch.overlays }),
        }).catch(() => undefined);
        if (isAuto) return;
      }
      if (patch.ensemble_enabled !== undefined) setEnsembleOn(patch.ensemble_enabled);
      if (patch.overlays) setTaskOverlays(patch.overlays);
      await fetch("/api/universal/ensemble/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).catch(() => undefined);
    },
    [],
  );

  const toggleAutoEnhance = useCallback(async () => {
    const next = !autoEnhanceOn;
    setAutoEnhanceOn(next);
    await fetch("/api/universal/settings/vision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ auto_enhance_low_quality: next }),
    }).catch(() => undefined);
  }, [autoEnhanceOn]);

  const updateVisionPipeline = useCallback(
    async (patch: {
      precision_mode?: "balanced" | "ultra_accurate";
      weather_mode?: "auto" | "storm_extreme" | "off";
      range_priority?: "all_ranges" | "close_up" | "mid_range" | "long_range";
    }) => {
      if (patch.precision_mode) setPrecisionMode(patch.precision_mode);
      if (patch.weather_mode) setWeatherMode(patch.weather_mode);
      if (patch.range_priority) setRangePriority(patch.range_priority);
      await fetch("/api/universal/settings/vision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).catch(() => undefined);
      setStatusMsg(
        `Pipeline updated: ${patch.precision_mode ?? precisionMode} · weather=${patch.weather_mode ?? weatherMode} · range=${patch.range_priority ?? rangePriority}`,
      );
    },
    [precisionMode, rangePriority, weatherMode],
  );

  const applyQuickVocab = useCallback(async () => {
    const term = quickVocab.trim();
    if (!term) return;
    await fetch("/api/universal/vocabulary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ add_class: term }),
    }).catch(() => undefined);
    setQuickVocab("");
    setStatusMsg(`Added "${term}" to live open-vocabulary detection.`);
  }, [quickVocab]);

  const [engineUsed, setEngineUsed] = useState<"yolo_world_python" | "browser_hybrid">("browser_hybrid");
  const [yoloOnline, setYoloOnline] = useState(false);
  const [activeClasses, setActiveClasses] = useState<string[]>(QUICK_OPEN_VOCAB_HINTS);
  const [customClassInput, setCustomClassInput] = useState("");
  const [confidenceThreshold, setConfidenceThreshold] = useState(0.3);
  const [autoStreamBackend, setAutoStreamBackend] = useState(true);

  const [fps, setFps] = useState(0);
  const [latencyMs, setLatencyMs] = useState(0);
  const [queueDepth, setQueueDepth] = useState(0);
  const [liveDetections, setLiveDetections] = useState<LiveBox[]>([]);
  const [inventoryRefreshSignal, setInventoryRefreshSignal] = useState(0);

  const [liveStats, setLiveStats] = useState<LiveRuleStats>({
    masterFollowPct: 100,
    grade: "EXCELLENT",
    totalSubjects: 0,
    compliantSubjects: 0,
    violatingSubjects: 0,
    hardHatPct: 100,
    vestPct: 100,
    hazardFreePct: 100,
    missingHardHatPct: 0,
    missingVestPct: 0,
    activeHazards: [],
  });

  const loadMeta = useCallback(async () => {
    try {
      const [statusRes, qRes, bridgeRes] = await Promise.all([
        api.visionStatus().catch(() => null),
        api.queueStatus().catch(() => null),
        isAuthenticated ? api.bridgeCameras().catch(() => null) : Promise.resolve(null),
      ]);
      if (statusRes) {
        setYoloOnline(statusRes.yoloWorld.reachable);
        if (statusRes.yoloWorld.reachable) setEngineUsed("yolo_world_python");
        const labels = statusRes.classes.map((c) => c.label);
        if (labels.length > 0) setActiveClasses(labels);
      }
      if (qRes) {
        setQueueDepth(qRes.queue.pendingJobs);
      }
      if (bridgeRes?.cameras) {
        setActiveBridgeStreams(bridgeRes.cameras);
      }
      setInventoryRefreshSignal((n) => n + 1);
    } catch {
      /* non-fatal initial poll */
    }
  }, [isAuthenticated]);

  const scanVideoDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const vids = list.filter((d) => d.kind === "videoinput");
      setHardwareDevices(vids);
      if (vids.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(vids[0]!.deviceId);
      }
    } catch {
      /* ignore */
    }
  }, [selectedDeviceId]);

  const startBridgeStream = useCallback(
    async (camId: string, source: string, name?: string) => {
      if (!canIngest) {
        setError("Sign in as Admin or Organizer to start network camera streams.");
        return;
      }
      setBridgeBusyId(camId);
      setError(null);
      try {
        await api.startBridgeCamera({ cameraId: camId, source, name });
        const refreshed = await api.bridgeCameras().catch(() => null);
        if (refreshed?.cameras) setActiveBridgeStreams(refreshed.cameras);
        setStatusMsg(`Started YOLO26 live bridge stream for "${name || camId}".`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to start bridge stream.");
      } finally {
        setBridgeBusyId(null);
      }
    },
    [canIngest],
  );

  const togglePauseBridgeStream = useCallback(async (camId: string, currentlyPaused: boolean) => {
    setBridgeBusyId(camId);
    try {
      await fetch(`/api/universal/cameras/${currentlyPaused ? "resume" : "pause"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ camera_id: camId }),
      });
      const refreshed = await api.bridgeCameras().catch(() => null);
      if (refreshed?.cameras) setActiveBridgeStreams(refreshed.cameras);
    } finally {
      setBridgeBusyId(null);
    }
  }, []);
  const stopBridgeStream = useCallback(
    async (camId: string) => {
      setBridgeBusyId(camId);
      setError(null);
      try {
        await api.stopBridgeCamera(camId);
        setActiveBridgeStreams((prev) => prev.filter((c) => c.cameraId !== camId));
        setStatusMsg(`Stopped bridge stream "${camId}".`);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to stop bridge stream.");
      } finally {
        setBridgeBusyId(null);
      }
    },
    [],
  );

  useEffect(() => {
    const t = setTimeout(() => void loadMeta(), 0);
    return () => clearTimeout(t);
  }, [loadMeta]);

  const resetLiveSession = () => {
    sessionTracksRef.current.clear();
    sessionFramesRef.current = { totalFrames: 0, hazardFrames: 0 };
    setLiveStats({
      masterFollowPct: 100,
      grade: "EXCELLENT",
      totalSubjects: 0,
      compliantSubjects: 0,
      violatingSubjects: 0,
      hardHatPct: 100,
      vestPct: 100,
      hazardFreePct: 100,
      missingHardHatPct: 0,
      missingVestPct: 0,
      activeHazards: [],
    });
  };

  const stopStream = useCallback(() => {
    runningRef.current = false;
    setRunning(false);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setFps(0);
    setStatusMsg("Stream stopped.");
  }, []);

  useEffect(() => () => stopStream(), [stopStream]);

  const drawOverlay = useCallback((boxes: LiveBox[], width: number, height: number, stats: LiveRuleStats) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    for (const det of boxes) {
      const [x1, y1, x2, y2] = det.box;
      const w = Math.max(4, x2 - x1);
      const h = Math.max(4, y2 - y1);
      const hasMissing = Boolean(det.ppeStatus && det.ppeStatus.missing.length > 0);
      const color = hasMissing ? "#ef4444" : CATEGORY_COLOR[det.category] ?? "#06b6d4";

      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x1, y1, w, h);

      const ppeTag = det.ppeStatus
        ? det.ppeStatus.missing.length === 0
          ? " · PPE 100% OK"
          : ` · MISSING: ${det.ppeStatus.missing.map((m) => m.replace("_", " ").toUpperCase()).join(", ")}`
        : "";
      const text = `${det.matchedName || det.label} ${Math.round(det.confidence * 100)}%${ppeTag}`;
      ctx.font = "bold 12px Inter, system-ui, sans-serif";
      const tw = ctx.measureText(text).width + 14;
      const tx = Math.max(2, Math.min(width - tw - 2, x1));
      const ty = y1 - 22 >= 42 ? y1 - 22 : Math.min(height - 22, Math.max(42, y2 + 4));
      ctx.fillStyle = color;
      ctx.fillRect(tx, ty, tw, 20);
      ctx.fillStyle = hasMissing ? "#ffffff" : "#0b1120";
      ctx.fillText(text, tx + 6, ty + 14);
    }

    // Live Realistic Compliance % HUD Bar drawn directly on frame
    ctx.fillStyle = "rgba(10, 15, 28, 0.84)";
    ctx.fillRect(10, 10, Math.min(width - 20, 680), 30);
    ctx.strokeStyle = stats.masterFollowPct >= 85 ? "#10b981" : stats.masterFollowPct >= 70 ? "#f59e0b" : "#ef4444";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(10, 10, Math.min(width - 20, 680), 30);
    ctx.font = "bold 12px monospace";
    ctx.fillStyle = "#e2e8f0";
    const hudText = `RULE FOLLOW: ${stats.masterFollowPct}% (${stats.grade}) | HAT: ${stats.hardHatPct}% | VEST: ${stats.vestPct}% | HAZARD-FREE: ${stats.hazardFreePct}%`;
    ctx.fillText(hudText, 18, 29);
  }, []);

  /** Fire-and-forget async ingestion to /api/vision/stream-ingest & /api/compliance. */
  const streamDetectionsAsync = useCallback(
    (boxes: LiveBox[], hazards: string[]) => {
      if (!autoStreamBackend || !isAuthenticated || !canIngest || boxes.length === 0) return;
      const now = Date.now();
      const camName = activeCamera?.name ?? (sourceMode === "webcam" ? "Live Webcam" : "Uploaded Feed");

      if (now - lastIngestAtRef.current >= 3000) {
        lastIngestAtRef.current = now;
        void api
          .streamIngest({
            cameraId: activeCamera?.id ?? null,
            cameraName: camName,
            detections: boxes.slice(0, 15).map((b) => ({
              label: b.label,
              confidence: b.confidence,
              box: b.box,
              category: b.category,
              studentName: b.matchedName ?? undefined,
              source: b.source,
            })),
          })
          .then((res) => {
            setQueueDepth(res.queueDepth);
            onInventoryUpdated?.();
          })
          .catch(() => undefined);
      }

      // Stream track-deduplicated PPE / Hazard compliance events every 5s
      if (now - lastCompliancePushRef.current >= 5000) {
        const compEvents: Array<{
          domain: "traffic" | "ppe" | "chemical" | "animal" | "hazard";
          ruleCode: string;
          cameraId?: number | null;
          cameraName: string;
          trackId: string;
          isCompliant: boolean;
          missingItems?: string[];
          hazardType?: string;
          severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
          confidence?: number;
        }> = [];

        for (const b of boxes) {
          if (b.ppeStatus) {
            const tid = b.trackId ?? "P-1";
            compEvents.push({
              domain: "ppe",
              ruleCode: "hard_hat",
              cameraId: activeCamera?.id ?? null,
              cameraName: camName,
              trackId: tid,
              isCompliant: b.ppeStatus.hardHat,
              missingItems: b.ppeStatus.hardHat ? [] : ["hard_hat"],
              hazardType: b.ppeStatus.hardHat ? "" : "missing_hard_hat",
              severity: b.ppeStatus.hardHat ? "INFO" : "HIGH",
              confidence: b.confidence,
            });
            compEvents.push({
              domain: "ppe",
              ruleCode: "high_vis_vest",
              cameraId: activeCamera?.id ?? null,
              cameraName: camName,
              trackId: tid,
              isCompliant: b.ppeStatus.highVisVest,
              missingItems: b.ppeStatus.highVisVest ? [] : ["high_vis_vest"],
              hazardType: b.ppeStatus.highVisVest ? "" : "missing_high_vis_vest",
              severity: b.ppeStatus.highVisVest ? "INFO" : "HIGH",
              confidence: b.confidence,
            });
          } else if (ANIMAL_SET.has(b.label.toLowerCase())) {
            compEvents.push({
              domain: "animal",
              ruleCode: "animal_free_zone",
              cameraId: activeCamera?.id ?? null,
              cameraName: camName,
              trackId: b.trackId ?? `AN-${b.label}`,
              isCompliant: false,
              hazardType: `animal_${b.label.toLowerCase()}`,
              severity: "WARNING",
              confidence: b.confidence,
            });
          }
        }

        if (hazards.includes("Thermal / Flame Hotspot")) {
          compEvents.push({
            domain: "hazard",
            ruleCode: "fire_smoke_free",
            cameraId: activeCamera?.id ?? null,
            cameraName: camName,
            trackId: `HAZ-${Math.floor(now / 60_000)}`,
            isCompliant: false,
            hazardType: "fire_flame_hotspot",
            severity: "CRITICAL",
            confidence: 0.85,
          });
        }

        if (compEvents.length > 0) {
          lastCompliancePushRef.current = now;
          void api.recordComplianceEvents(compEvents).catch(() => undefined);
        }
      }
    },
    [activeCamera, autoStreamBackend, canIngest, isAuthenticated, onInventoryUpdated, sourceMode],
  );

  const runLoop = useCallback(async () => {
    let lastFrameTime = performance.now();

    const tick = async () => {
      if (!runningRef.current) return;
      const useVideoEl = sourceMode === "webcam" || sourceMode === "screen" || (sourceMode === "upload" && uploadedKind === "video");
      const el = useVideoEl ? videoRef.current : imgRef.current;
      const ready = useVideoEl
        ? el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth > 0
        : el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0;

      if (el && ready && !inFlightDetectRef.current) {
        inFlightDetectRef.current = true;
        const t0 = performance.now();
        const width = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
        const height = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;

        try {
          // Prepare working canvas for pixel PPE/hazard inspection & optional Python upload
          const cap = captureCanvasRef.current ?? document.createElement("canvas");
          captureCanvasRef.current = cap;
          const scale = width > 640 ? 640 / width : 1;
          const capW = Math.max(1, Math.round(width * scale));
          const capH = Math.max(1, Math.round(height * scale));
          cap.width = capW;
          cap.height = capH;
          const cctx = cap.getContext("2d", { willReadFrequently: true });
          if (cctx) cctx.drawImage(el, 0, 0, capW, capH);

          let boxes: LiveBox[] = [];
          let usedPython = false;

          if (yoloOnline && isAuthenticated && cctx) {
            const frame = cap.toDataURL("image/jpeg", 0.65);
            const extraClasses = customClassInput
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            const res = await api.visionDetect({
              frame,
              cameraId: activeCamera?.id ?? null,
              confidenceThreshold,
              extraClasses,
            });
            if (res.ok && !res.fallback) {
              usedPython = true;
              setEngineUsed("yolo_world_python");
              const scaleX = width / (res.frameSize?.width || capW);
              const scaleY = height / (res.frameSize?.height || capH);
              boxes = res.detections.map((d, i) => ({
                label: d.label,
                confidence: d.confidence,
                box: [
                  (d.box[0] ?? 0) * scaleX,
                  (d.box[1] ?? 0) * scaleY,
                  (d.box[2] ?? 0) * scaleX,
                  (d.box[3] ?? 0) * scaleY,
                ],
                category: (d.category as LiveBox["category"]) ?? categorizeDetectionLabel(d.label),
                source: "yolo26_bridge",
                matchedName: d.matchedName,
                trackId: `T-${i + 1}`,
              }));
            }
          }

          if (!usedPython && modelRef.current) {
            setEngineUsed("browser_hybrid");
            const raw = await modelRef.current.detect(el, 20, confidenceThreshold);
            boxes = raw
              .filter((d) => d.bbox[2] >= 12 && d.bbox[3] >= 12) // Layer-1 geometric speck filter
              .map((d, i) => {
                const label = d.class === "cell phone" ? "mobile phone" : d.class;
                return {
                  label,
                  confidence: d.score,
                  box: [d.bbox[0], d.bbox[1], d.bbox[0] + d.bbox[2], d.bbox[1] + d.bbox[3]],
                  category: categorizeDetectionLabel(label),
                  source: "browser_hybrid",
                  trackId: `${label.slice(0, 2).toUpperCase()}-${Math.round(d.bbox[0] / 80)}-${i + 1}`,
                };
              });
          }

          // Compute REAL fused YOLO + pixel-verified PPE & Hazard percentages on every frame
          const activeHazards: string[] = [];
          let personIdx = 0;
          const hatBoxes = boxes.filter((bx) => {
            const lbl = bx.label.toLowerCase();
            return lbl.includes("hard hat") || lbl.includes("helmet");
          });
          const vestBoxes = boxes.filter((bx) => {
            const lbl = bx.label.toLowerCase();
            return lbl.includes("vest");
          });
          const overlapsRegion = (
            gearBox: [number, number, number, number],
            personBox: [number, number, number, number],
            yMinFrac: number,
            yMaxFrac: number,
          ): boolean => {
            const [px1, py1, px2, py2] = personBox;
            const ph = Math.max(1, py2 - py1);
            const gcx = (gearBox[0] + gearBox[2]) / 2;
            const gcy = (gearBox[1] + gearBox[3]) / 2;
            const ry = (gcy - py1) / ph;
            return gcx >= px1 - 20 && gcx <= px2 + 20 && ry >= yMinFrac && ry <= yMaxFrac;
          };

          if (cctx) {
            const flamePct = detectFlameHazardPct(cctx, capW, capH);
            if (flamePct >= 2.2) activeHazards.push(`Thermal / Flame Hotspot (${flamePct}%)`);

            for (const b of boxes) {
              if (b.label.toLowerCase() === "person") {
                personIdx += 1;
                const scaledBox: [number, number, number, number] = [
                  b.box[0] * scale,
                  b.box[1] * scale,
                  b.box[2] * scale,
                  b.box[3] * scale,
                ];
                const pixelPpe = analyzePersonPpePixels(cctx, scaledBox, capW, capH);
                const yoloHat = hatBoxes.some((hb) => overlapsRegion(hb.box, b.box, -0.15, 0.35));
                const yoloVest = vestBoxes.some((vb) => overlapsRegion(vb.box, b.box, 0.18, 0.72));
                const hardHat = yoloHat || pixelPpe.hardHat;
                const highVisVest = yoloVest || pixelPpe.highVisVest;
                const missing: string[] = [];
                if (!hardHat) missing.push("hard_hat");
                if (!highVisVest) missing.push("high_vis_vest");
                const ppe = { hardHat, highVisVest, missing };
                b.ppeStatus = ppe;
                const tid = `W-${Math.round(b.box[0] / 90)}-${personIdx}`;
                b.trackId = tid;

                const prev = sessionTracksRef.current.get(tid);
                sessionTracksRef.current.set(tid, {
                  hatHits: (prev?.hatHits ?? 0) + (hardHat ? 1 : 0),
                  vestHits: (prev?.vestHits ?? 0) + (highVisVest ? 1 : 0),
                  hits: (prev?.hits ?? 0) + 1,
                });
                if (!hardHat) activeHazards.push("Missing Hard Hat");
                if (!highVisVest) activeHazards.push("Missing High-Vis Vest");
              } else if (ANIMAL_SET.has(b.label.toLowerCase())) {
                activeHazards.push(`Animal Intrusion: ${b.label}`);
              } else if (b.label.toLowerCase() === "mobile phone") {
                activeHazards.push("Mobile Phone Detected in Zone");
              }
            }
          }

          const uniqueHazards = Array.from(new Set(activeHazards));
          sessionFramesRef.current.totalFrames += 1;
          if (uniqueHazards.length > 0) sessionFramesRef.current.hazardFrames += 1;

          // Compute realistic track-deduplicated rolling-majority percentages
          const tracks = Array.from(sessionTracksRef.current.values());
          const totalSubjects = tracks.length;
          const isHatCompliant = (t: { hatHits: number; vestHits: number; hits: number }) => t.hits > 0 && t.hatHits / t.hits >= 0.5;
          const isVestCompliant = (t: { hatHits: number; vestHits: number; hits: number }) => t.hits > 0 && t.vestHits / t.hits >= 0.5;
          const hatCompliant = tracks.filter(isHatCompliant).length;
          const vestCompliant = tracks.filter(isVestCompliant).length;
          const fullyCompliant = tracks.filter((t) => isHatCompliant(t) && isVestCompliant(t)).length;

          const hardHatPct = totalSubjects === 0 ? 100 : Number(((hatCompliant / totalSubjects) * 100).toFixed(1));
          const vestPct = totalSubjects === 0 ? 100 : Number(((vestCompliant / totalSubjects) * 100).toFixed(1));
          if (personIdx > 0) {
            onLivePpeSync?.({ hardHat: hardHatPct >= 50, vest: vestPct >= 50, workers: personIdx });
          }
          const hazardFreePct = Number(
            (
              ((sessionFramesRef.current.totalFrames - sessionFramesRef.current.hazardFrames) /
                Math.max(1, sessionFramesRef.current.totalFrames)) *
              100
            ).toFixed(1),
          );

          // Weighted live rule-following score: 40% Hard Hat + 40% High-Vis Vest + 20% Hazard-Free
          const masterFollowPct =
            totalSubjects === 0
              ? hazardFreePct
              : Number((hardHatPct * 0.4 + vestPct * 0.4 + hazardFreePct * 0.2).toFixed(1));

          const grade: LiveRuleStats["grade"] =
            masterFollowPct >= 95
              ? "EXCELLENT"
              : masterFollowPct >= 85
              ? "GOOD"
              : masterFollowPct >= 70
              ? "WARNING"
              : "CRITICAL";

          const nextStats: LiveRuleStats = {
            masterFollowPct,
            grade,
            totalSubjects,
            compliantSubjects: fullyCompliant,
            violatingSubjects: Math.max(0, totalSubjects - fullyCompliant),
            hardHatPct,
            vestPct,
            hazardFreePct,
            missingHardHatPct: Number((100 - hardHatPct).toFixed(1)),
            missingVestPct: Number((100 - vestPct).toFixed(1)),
            activeHazards: uniqueHazards,
          };

          const elapsed = Math.max(1, performance.now() - t0);
          setLatencyMs(Math.round(elapsed));
          const now = performance.now();
          const dt = Math.max(1, now - lastFrameTime);
          lastFrameTime = now;
          setFps(Number(Math.min(60, 1000 / dt).toFixed(1)));
          setLiveDetections(boxes);
          setLiveStats(nextStats);
          drawOverlay(boxes, width, height, nextStats);
          streamDetectionsAsync(boxes, uniqueHazards);
        } catch {
          /* keep video loop alive on transient frame errors */
        } finally {
          inFlightDetectRef.current = false;
        }
      }

      if (runningRef.current) {
        if (sourceMode === "upload") {
          setTimeout(() => requestAnimationFrame(() => void tick()), 900);
        } else if (yoloOnline) {
          setTimeout(() => requestAnimationFrame(() => void tick()), 250);
        } else {
          requestAnimationFrame(() => void tick());
        }
      }
    };

    requestAnimationFrame(() => void tick());
  }, [activeCamera, confidenceThreshold, customClassInput, drawOverlay, isAuthenticated, onLivePpeSync, sourceMode, streamDetectionsAsync, uploadedKind, yoloOnline]);

  const startLive = async (overrideMode?: "webcam" | "screen" | "upload") => {
    const mode = overrideMode ?? (sourceMode === "bridge" ? "webcam" : sourceMode);
    setError(null);
    setLoadingModel(true);
    resetLiveSession();
    try {
      if (!modelRef.current) {
        modelRef.current = await loadBrowserAiModel().catch(() => null);
      }

      if (mode === "screen") {
        const displayMedia = navigator.mediaDevices?.getDisplayMedia;
        if (!displayMedia) {
          throw new Error("Screen / VMS window capture is not supported in this browser.");
        }
        const stream = await displayMedia.call(navigator.mediaDevices, { video: true, audio: false });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setSourceMode("screen");
        setStatusMsg("Live Screen / VMS Capture active — analyzing any tab, YouTube Live, or CCTV desktop window.");
      } else if (mode === "webcam") {
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode };
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        void scanVideoDevices();
        setSourceMode("webcam");
        setStatusMsg(
          yoloOnline
            ? "Connected to YOLO26 Vision Bridge (127.0.0.1:8001) + 7-layer realism pipeline."
            : "Live Webcam active — real-time WebGL detector + pixel PPE/Hazard % engine active.",
        );
      } else if (!uploadedUrl) {
        setError("Upload an image or video first to analyze.");
        setLoadingModel(false);
        return;
      } else if (uploadedKind === "video" && videoRef.current) {
        videoRef.current.srcObject = null;
        videoRef.current.src = uploadedUrl;
        videoRef.current.loop = true;
        await videoRef.current.play();
        setStatusMsg("Analyzing uploaded video frame-by-frame with live rule & missing-gear % engine...");
      } else {
        setStatusMsg("Analyzing uploaded image with live rule & missing-gear % engine...");
      }

      runningRef.current = true;
      setRunning(true);
      void runLoop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not access camera or screen stream.");
    } finally {
      setLoadingModel(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopStream();
    const url = URL.createObjectURL(file);
    setUploadedKind(file.type.startsWith("video/") ? "video" : "image");
    setUploadedUrl(url);
    setSourceMode("upload");
    setError(null);
    setStatusMsg(`Loaded ${file.name} (${file.type.startsWith("video/") ? "video" : "image"}). Click Start Live Stream to analyze.`);
  };

  const pushManualSnapshot = async () => {
    if (liveDetections.length === 0) return;
    const res = await api.streamIngest({
      cameraId: activeCamera?.id ?? null,
      cameraName: activeCamera?.name ?? "Live Webcam",
      detections: liveDetections.map((d) => ({
        label: d.label,
        confidence: d.confidence,
        box: d.box,
        category: d.category,
        studentName: d.matchedName ?? undefined,
        source: d.source,
      })),
      triggerSemanticAlert: true,
    });
    setQueueDepth(res.queueDepth);
    setStatusMsg(`Enqueued ${res.count} detections + AI alert job (${res.jobId}).`);
    setTimeout(() => void loadMeta(), 800);
  };

  if (!yoloEnabled) {
    return (
      <Banner tone="warning">
        Live Vision is currently toggled OFF by the Admin in the Master Switchboard.
      </Banner>
    );
  }

  return (
    <div className="space-y-5">
      {/* REALISTIC LIVE RULE & HAZARD PERCENTAGE METRIC BAR */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <MetricTile
          label="Live Rule Following %"
          value={`${liveStats.masterFollowPct}%`}
          hint={`${liveStats.grade} · ${liveStats.compliantSubjects}/${liveStats.totalSubjects} subjects`}
          tone={
            liveStats.grade === "EXCELLENT"
              ? "emerald"
              : liveStats.grade === "GOOD"
              ? "cyan"
              : liveStats.grade === "WARNING"
              ? "amber"
              : "red"
          }
        />
        <MetricTile
          label="Hard Hat Compliance"
          value={`${liveStats.hardHatPct}%`}
          hint={`${liveStats.missingHardHatPct}% missing hard hat`}
          tone={liveStats.hardHatPct >= 85 ? "emerald" : "red"}
        />
        <MetricTile
          label="High-Vis Vest Compliance"
          value={`${liveStats.vestPct}%`}
          hint={`${liveStats.missingVestPct}% missing vest`}
          tone={liveStats.vestPct >= 85 ? "emerald" : "amber"}
        />
        <MetricTile
          label="Zone Hazard-Free %"
          value={`${liveStats.hazardFreePct}%`}
          hint={`${liveStats.activeHazards.length} active hazard(s)`}
          tone={liveStats.hazardFreePct >= 90 ? "emerald" : "red"}
        />
        <MetricTile
          label="Engine · FPS · Queue"
          value={`${fps} fps`}
          hint={`${engineUsed === "yolo_world_python" ? "YOLO26 Bridge" : "WebGL+CV"} · ${latencyMs}ms · Q:${queueDepth}`}
          tone="cyan"
        />
      </div>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <Panel
          className="xl:col-span-8"
          title="Multi-Camera Live Vision — Webcam · Phone · Screen · RTSP/ONVIF/MJPEG/HLS"
          subtitle={statusMsg}
          icon={<Camera className="w-4 h-4 text-cyan-500" />}
          actions={
            <div className="flex flex-wrap items-center gap-1.5 w-full overflow-visible">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  setSourceMode("webcam");
                  setWallLayout("1x1");
                }}
                className={`shrink-0 ${sourceMode === "webcam" && wallLayout === "1x1" ? buttonPrimary : buttonGhost}`}
              >
                <Camera className="w-3.5 h-3.5" /> Webcam / Phone
              </button>
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  setSourceMode("screen");
                  setWallLayout("1x1");
                }}
                className={`shrink-0 ${sourceMode === "screen" && wallLayout === "1x1" ? buttonPrimary : buttonGhost}`}
              >
                <Monitor className="w-3.5 h-3.5" /> Screen / VMS
              </button>
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  setSourceMode("bridge");
                  setWallLayout("1x1");
                }}
                className={`shrink-0 ${sourceMode === "bridge" && wallLayout === "1x1" ? buttonPrimary : buttonGhost}`}
              >
                <Radio className="w-3.5 h-3.5" /> IP / CCTV
              </button>
              <label className={`shrink-0 ${sourceMode === "upload" && wallLayout === "1x1" ? buttonPrimary : buttonGhost}`}>
                <Upload className="w-3.5 h-3.5" /> Media
                <input type="file" accept="image/*,video/*" onChange={handleFileUpload} className="hidden" />
              </label>
              <button
                type="button"
                onClick={() =>
                  setWallLayout((prev) =>
                    prev === "1x1"
                      ? "2x2"
                      : prev === "2x2"
                        ? "3x3"
                        : prev === "3x3"
                          ? "4x4"
                          : prev === "4x4"
                            ? "5x5"
                            : prev === "5x5"
                              ? "6x6"
                              : prev === "6x6"
                                ? "10x10"
                                : prev === "10x10"
                                  ? "auto"
                                  : "1x1",
                  )
                }
                className={`shrink-0 ${wallLayout !== "1x1" ? buttonPrimary : buttonGhost}`}
                title="Switch between 1x1, 2x2, 3x3, 4x4, 5x5, 6x6, 10x10, and Auto surveillance wall"
              >
                <Grid className="w-3.5 h-3.5" /> {wallLayout === "1x1" ? "Multi-Cam Wall" : wallLayout === "auto" ? "Wall AUTO" : `Wall ${wallLayout}`}
              </button>
              <button
                type="button"
                onClick={() => setShowBulkHub((v) => !v)}
                className={`shrink-0 ${showBulkHub ? buttonPrimary : buttonGhost}`}
                title="Open 7-Tab 100-Cam & Zero-App Phone Bulk Hub"
              >
                <Smartphone className="w-3.5 h-3.5 text-emerald-400" /> 100-Cam Bulk Hub
              </button>
              <Link href="/stream/mobile" className={`shrink-0 ${buttonGhost}`} title="Open zero-app mobile phone streamer">
                <Smartphone className="w-3.5 h-3.5 text-emerald-500" /> Phone Link
              </Link>
              <AddCamerasPhonesButtons canManage={canIngest} onAdded={() => onInventoryUpdated?.()} />
              <button type="button" onClick={resetLiveSession} className={`shrink-0 ${buttonGhost}`}>
                Reset %
              </button>
              {wallLayout === "1x1" && sourceMode !== "bridge" &&
                (running ? (
                  <button type="button" onClick={stopStream} className={`shrink-0 ${buttonGhost}`}>
                    <Square className="w-3.5 h-3.5 text-red-500" /> Stop
                  </button>
                ) : (
                  <button type="button" onClick={() => void startLive()} disabled={loadingModel} className={`shrink-0 ${buttonPrimary}`}>
                    {loadingModel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                    Start Live
                  </button>
                ))}
            </div>
          }
        >
          {/* Optional inline 6-Tab 100-Cam & Zero-App Phone Bulk Hub */}
          {showBulkHub && (
            <div className="mb-3">
              <MassCameraCommandHub
                cameras={cameras}
                canManage={canIngest}
                initialTab="webcam_phone"
                onCamerasChanged={() => void loadMeta()}
              />
            </div>
          )}

          {/* Compact Multi-YOLO Ensemble & Mode Toolbar (ui-ux-pro-max + 21st) */}
          <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-xl border border-token glass-hud px-3 py-2 text-[11px]">
            <span
              className={`rounded px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase ${
                detectorMode === "auto"
                  ? "bg-cyan-500/20 text-cyan-300"
                  : "bg-emerald-500/20 text-emerald-300"
              }`}
            >
              {detectorMode}
            </span>
            <select
              value={detectorMode === "auto" ? "auto" : ensembleModel}
              onChange={(e) => void syncEnsemble({ primary_model: e.target.value })}
              className="rounded-lg border border-token bg-slate-950/70 px-2 py-1 text-[11px] font-semibold text-cyan-400"
              title="Auto (Smart Detect) or lock any Manual YOLO model"
            >
              <option value="auto">Auto (Smart Detect)</option>
              <option value="yolo26l.pt">YOLO26 Large (Flagship)</option>
              <option value="yolo26n.pt">YOLO26 Nano (Fast CPU)</option>
              <option value="yolo11n.pt">YOLOv11 Nano</option>
              <option value="yolo12n.pt">YOLOv12 Nano</option>
              <option value="yolov10n.pt">YOLOv10 (NMS-Free)</option>
              <option value="yolov8s-worldv2.pt">YOLO-World v2 (Open-Vocab)</option>
              <option value="yoloe-26l-seg.pt">YOLOE-26L Seg (Zero-Shot)</option>
            </select>
            <button
              type="button"
              onClick={() => void syncEnsemble({ ensemble_enabled: !ensembleOn })}
              className={`rounded-md border px-2 py-1 font-bold transition ${
                ensembleOn ? "border-purple-500 bg-purple-500/20 text-purple-300" : "border-token text-secondary-token hover:border-purple-500/40"
              }`}
            >
              Ensemble WBF {ensembleOn ? "ON" : "OFF"}
            </button>
            {(["seg", "pose", "obb", "cls"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => void syncEnsemble({ overlays: { ...taskOverlays, [k]: !taskOverlays[k] } })}
                className={`rounded-md border px-2 py-1 font-semibold uppercase transition ${
                  taskOverlays[k] ? "border-cyan-500 bg-cyan-500/20 text-cyan-300" : "border-token text-muted-token hover:text-primary-token"
                }`}
              >
                {k}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void toggleAutoEnhance()}
              className={`rounded-md border px-2 py-1 font-semibold transition ${
                autoEnhanceOn ? "border-emerald-500 bg-emerald-500/15 text-emerald-400" : "border-token text-muted-token"
              }`}
            >
              Auto-Enhance {autoEnhanceOn ? "ON" : "OFF"}
            </button>
            <select
              value={precisionMode}
              onChange={(e) => void updateVisionPipeline({ precision_mode: e.target.value as "balanced" | "ultra_accurate" })}
              className="rounded-lg border border-token bg-slate-950/70 px-2 py-1 text-[11px] font-semibold text-amber-300"
              title="Detection Precision Mode"
            >
              <option value="balanced">Balanced (Real-Time)</option>
              <option value="ultra_accurate">Ultra-Accurate (SAHI+TTA+2-Stage)</option>
            </select>
            <select
              value={weatherMode}
              onChange={(e) => void updateVisionPipeline({ weather_mode: e.target.value as "auto" | "storm_extreme" | "off" })}
              className="rounded-lg border border-token bg-slate-950/70 px-2 py-1 text-[11px] font-semibold text-sky-300"
              title="All-Weather Restoration Mode"
            >
              <option value="auto">Auto-Weather</option>
              <option value="storm_extreme">Storm / Extreme</option>
              <option value="off">Weather Off</option>
            </select>
            <select
              value={rangePriority}
              onChange={(e) =>
                void updateVisionPipeline({
                  range_priority: e.target.value as "all_ranges" | "close_up" | "mid_range" | "long_range",
                })
              }
              className="rounded-lg border border-token bg-slate-950/70 px-2 py-1 text-[11px] font-semibold text-emerald-300"
              title="3-Zone Range Priority"
            >
              <option value="all_ranges">All Ranges</option>
              <option value="close_up">Close-Up</option>
              <option value="mid_range">Mid-Range</option>
              <option value="long_range">Long-Range SAHI</option>
            </select>
            <button
              type="button"
              onClick={() => setShowRoiEditor((v) => !v)}
              className={`rounded-md border px-2 py-1 font-semibold transition ${
                showRoiEditor ? "border-cyan-400 bg-cyan-500/20 text-cyan-300" : "border-token text-muted-token hover:text-primary-token"
              }`}
            >
              ROI Painter
            </button>
            <div className="flex flex-1 min-w-40 items-center gap-1">
              <input
                value={quickVocab}
                onChange={(e) => setQuickVocab(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void applyQuickVocab();
                  }
                }}
                placeholder="Quick vocab: solar panel, pepsi..."
                className="flex-1 rounded-md border border-token bg-slate-950/60 px-2 py-1 text-[11px] outline-none focus:border-cyan-500/60"
              />
              <button type="button" onClick={() => void applyQuickVocab()} className="rounded-md bg-cyan-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-cyan-500">
                +Add
              </button>
            </div>
          </div>

          {/* Registered Camera Quick-Switcher (1×1 Mode) */}
          {wallLayout === "1x1" && cameras.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-token surface-elevated px-3 py-2 text-xs">
              <span className="font-bold text-secondary-token shrink-0">Active Camera:</span>
              <select
                value={activeCamera?.id ?? ""}
                onChange={(e) => {
                  const found = cameras.find((c) => c.id === Number(e.target.value));
                  if (found) {
                    stopStream();
                    onSelectCamera?.(found);
                  }
                }}
                className="flex-1 min-w-50 rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold"
              >
                {cameras.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.type.toUpperCase()})
                  </option>
                ))}
              </select>
              {onNavigate && (
                <button type="button" onClick={() => onNavigate("cameras")} className={buttonGhost}>
                  <Plus className="w-3.5 h-3.5" /> Add / Manage
                </button>
              )}
            </div>
          )}

          {/* Webcam / USB / Phone Hardware Selector Bar */}
          {wallLayout === "1x1" && sourceMode === "webcam" && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-token surface-elevated px-3 py-2 text-xs">
              <button type="button" onClick={() => void scanVideoDevices()} className={buttonGhost}>
                <RefreshCw className="w-3 h-3 text-cyan-500" /> Scan Devices ({hardwareDevices.length})
              </button>
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                className="flex-1 min-w-40 rounded-lg border border-token bg-transparent px-2 py-1 text-xs font-semibold"
              >
                <option value="">Default Webcam / Phone Camera</option>
                {hardwareDevices.map((d, idx) => (
                  <option key={d.deviceId || idx} value={d.deviceId}>
                    {d.label || `Camera #${idx + 1}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setFacingMode((prev) => (prev === "environment" ? "user" : "environment"))}
                className={buttonGhost}
                title="Switch phone front/back lens"
              >
                <SwitchCamera className="w-3.5 h-3.5 text-cyan-500" />
                {facingMode === "environment" ? "Rear Lens" : "Front Lens"}
              </button>
            </div>
          )}

          {/* Direct IP / Phone MJPEG / RTSP / ONVIF / HLS / RTMP Bridge Bar */}
          {wallLayout === "1x1" && sourceMode === "bridge" && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-token surface-elevated px-3 py-2 text-xs">
              <input
                value={bridgeUrl}
                onChange={(e) => setBridgeUrl(e.target.value)}
                placeholder="rtsp://admin:pass@ip:554/stream1 or http://phone-ip:8080/video"
                className={`${inputClass} flex-1 min-w-55 font-mono text-xs`}
              />
              <button
                type="button"
                disabled={bridgeBusyId === activeBridgeCamId || !canIngest}
                onClick={() =>
                  void startBridgeStream(
                    activeBridgeCamId,
                    bridgeUrl,
                    activeCamera && BRIDGE_CAM_TYPES.has(activeCamera.type) ? activeCamera.name : "Direct IP / Phone Feed",
                  )
                }
                className={buttonPrimary}
              >
                {bridgeBusyId === activeBridgeCamId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Start Bridge Stream
              </button>
              {activeBridgeStreams.some((s) => s.cameraId === activeBridgeCamId) && (
                <button
                  type="button"
                  onClick={() => void stopBridgeStream(activeBridgeCamId)}
                  className={buttonGhost}
                >
                  <Square className="w-3.5 h-3.5 text-red-500" /> Stop
                </button>
              )}
              {onNavigate && (
                <button type="button" onClick={() => onNavigate("cameras")} className={buttonGhost}>
                  <Plus className="w-3.5 h-3.5" /> Manage All
                </button>
              )}
            </div>
          )}

          {/* MULTI-CAMERA WALL (2x2 / 3x3) */}
          {wallLayout !== "1x1" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold">
                  Multi-Camera Surveillance Wall ({wallLayout}) — {cameras.length} registered source(s) · {activeBridgeStreams.length} live bridge stream(s)
                </span>
                {onNavigate && (
                  <button type="button" onClick={() => onNavigate("cameras")} className={buttonPrimary}>
                    <Plus className="w-3.5 h-3.5" /> Add Camera
                  </button>
                )}
              </div>
              <div
                className={`grid gap-3 ${
                  wallLayout === "2x2"
                    ? "grid-cols-1 md:grid-cols-2"
                    : wallLayout === "3x3"
                    ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
                    : wallLayout === "5x5"
                    ? "grid-cols-2 md:grid-cols-4 xl:grid-cols-5"
                    : wallLayout === "6x6"
                    ? "grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
                    : wallLayout === "10x10"
                    ? "grid-cols-4 md:grid-cols-6 xl:grid-cols-10"
                    : "grid-cols-1 md:grid-cols-2 xl:grid-cols-4"
                }`}
              >
                {cameras.map((cam) => {
                  const cid = `cam_${cam.id}`;
                  const streamInfo = activeBridgeStreams.find((s) => s.cameraId === cid);
                  const isNetwork = BRIDGE_CAM_TYPES.has(cam.type);
                  const isLocalCam = cam.type === "laptop" || cam.type === "usb" || cam.type === "mobile";

                  if (isLocalCam) {
                    const usbMatch = /^usb:\/\/(\d+)$/.exec(cam.endpointUrl);
                    const mappedDeviceId = usbMatch ? hardwareDevices[Number(usbMatch[1])]?.deviceId : undefined;
                    return (
                      <LocalWallCamTile
                        key={cam.id}
                        camera={cam}
                        deviceId={mappedDeviceId}
                        onOpenSingle={() => {
                          onSelectCamera?.(cam);
                          setWallLayout("1x1");
                          setSourceMode("webcam");
                        }}
                      />
                    );
                  }

                  return (
                    <div key={cam.id} className="overflow-hidden rounded-xl border border-token bg-black/85">
                      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-1.5 text-[11px] text-slate-200">
                        <span className="font-bold truncate">{cam.name}</span>
                        <Chip tone={streamInfo?.health === "ONLINE" ? "emerald" : isNetwork ? "cyan" : "amber"}>
                          {streamInfo ? `${streamInfo.health} · ${streamInfo.fps}fps` : cam.type.toUpperCase()}
                        </Chip>
                      </div>
                      <div className="relative aspect-video flex items-center justify-center bg-slate-950">
                        {streamInfo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={streamInfo.proxyUrl} alt={cam.name} className="h-full w-full object-contain" />
                        ) : (
                          <div className="flex flex-col items-center gap-2 p-4 text-center text-slate-300">
                            <Radio className="h-6 w-6 text-slate-500" />
                            <p className="font-mono text-[10px] text-slate-400 break-all max-w-60">{cam.endpointUrl}</p>
                            {isNetwork ? (
                              <button
                                type="button"
                                disabled={bridgeBusyId === cid || !canIngest}
                                onClick={() => void startBridgeStream(cid, cam.endpointUrl, cam.name)}
                                className={buttonPrimary}
                              >
                                {bridgeBusyId === cid ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                                Start Live Stream
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectCamera?.(cam);
                                  setWallLayout("1x1");
                                  setSourceMode(cam.type === "screen" ? "screen" : cam.type === "video" ? "upload" : "webcam");
                                }}
                                className={buttonGhost}
                              >
                                <Play className="h-3.5 w-3.5 text-cyan-400" /> Open in Live View
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      {streamInfo && (
                        <div className="flex items-center justify-between gap-2 border-t border-white/10 px-3 py-1.5 text-[10px]">
                          <span className={streamInfo.paused ? "text-amber-400 font-mono" : "text-emerald-400 font-mono"}>
                            {streamInfo.paused ? "PAUSED" : "YOLO26 LIVE MJPEG"}
                          </span>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              disabled={bridgeBusyId === cid || !canIngest}
                              onClick={() => void togglePauseBridgeStream(cid, Boolean(streamInfo.paused))}
                              className="text-amber-400 hover:underline font-semibold"
                            >
                              {streamInfo.paused ? "Resume" : "Pause"}
                            </button>
                            <button type="button" onClick={() => void stopBridgeStream(cid)} className="text-red-400 hover:underline font-semibold">
                              Stop
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-token bg-black/85">
              <video
                ref={videoRef}
                muted
                playsInline
                className={`h-full w-full object-contain ${sourceMode === "webcam" || sourceMode === "screen" || (sourceMode === "upload" && uploadedKind === "video") ? "block" : "hidden"}`}
              />
              {sourceMode === "upload" && uploadedUrl && uploadedKind === "image" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img ref={imgRef} src={uploadedUrl} alt="Uploaded frame" className="h-full w-full object-contain" />
              )}
              {sourceMode === "bridge" && (() => {
                const live = activeBridgeStreams.find((s) => s.cameraId === activeBridgeCamId) ?? activeBridgeStreams[0];
                return live ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={live.proxyUrl} alt={live.cameraId} className="h-full w-full object-contain" />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-300">
                    <Radio className="h-8 w-8 text-slate-500" />
                    <p className="text-xs font-semibold">Paste any RTSP / ONVIF / MJPEG / Phone IP Webcam URL above</p>
                    <p className="text-[11px] text-slate-400">Runs real-time YOLO26 + 7-layer anti-FP on the Python Vision Bridge</p>
                  </div>
                );
              })()}
              <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full object-contain" />

              {!running && (sourceMode === "webcam" || sourceMode === "screen") && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-300">
                  <WifiOff className="h-8 w-8 text-slate-500" />
                  <p className="text-xs font-semibold">
                    {sourceMode === "screen" ? "Screen / VMS capture idle — click Start Live" : "Camera idle — click Start Live"}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Shows real-time Rule Following %, Missing Hard Hat/Vest %, Hazards, Electronics &amp; Faces
                  </p>
                </div>
              )}

              <div className="absolute right-3 top-3 flex flex-wrap gap-1.5">
                <Chip tone={running || (sourceMode === "bridge" && activeBridgeStreams.length > 0) ? "emerald" : "neutral"}>
                  {running || (sourceMode === "bridge" && activeBridgeStreams.length > 0) ? "LIVE ASYNC" : "STANDBY"}
                </Chip>
                <Chip tone={yoloOnline ? "cyan" : "amber"}>
                  {yoloOnline ? "YOLO26 Bridge Online" : "Hybrid WebGL + HSV Mode"}
                </Chip>
              </div>
            </div>
          )}

          {/* Live Missing Items & Active Hazards Strip */}
          {showRoiEditor && (
            <div className="mt-3">
              <CameraRoiPolygonEditor
                cameraId={activeCamera ? `cam_${activeCamera.id}` : "direct_cam"}
                onSaved={(n) => setStatusMsg(`Synced ${n} interactive ROI polygon zone(s) to live bridge.`)}
              />
            </div>
          )}

          <div className="mt-3 rounded-xl border border-token surface-elevated p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="flex items-center gap-1.5 text-xs font-bold">
                {liveStats.activeHazards.length > 0 ? (
                  <AlertTriangle className="h-4 w-4 text-red-500" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                )}
                Live Missing Gear &amp; Hazard Monitor
              </span>
              <span className="tabular-nums-mono text-[11px] text-secondary-token">
                Rule Compliance: <strong>{liveStats.masterFollowPct}%</strong> · Violating Subjects:{" "}
                <strong>{liveStats.violatingSubjects}</strong>
              </span>
            </div>
            {liveStats.activeHazards.length === 0 ? (
              <p className="text-xs text-emerald-500 font-semibold">
                All evaluated subjects and monitored zones are currently 100% hazard-free.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {liveStats.activeHazards.map((h) => (
                  <Chip key={h} tone="red">
                    {h}
                  </Chip>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-5">
              <label className="mb-1 block text-[11px] font-semibold text-secondary-token">
                Zero-shot extra prompts (comma separated)
              </label>
              <input
                value={customClassInput}
                onChange={(e) => setCustomClassInput(e.target.value)}
                placeholder="e.g. welding shield, chemical drum, id badge"
                className={inputClass}
              />
            </div>
            <div className="md:col-span-3">
              <label className="mb-1 flex justify-between text-[11px] font-semibold text-secondary-token">
                <span>Confidence</span>
                <span className="tabular-nums-mono">{Math.round(confidenceThreshold * 100)}%</span>
              </label>
              <input
                type="range"
                min={0.15}
                max={0.85}
                step={0.05}
                value={confidenceThreshold}
                onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
                className="w-full accent-cyan-500"
              />
            </div>
            <div className="md:col-span-4 flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoStreamBackend}
                  onChange={(e) => setAutoStreamBackend(e.target.checked)}
                  className="accent-cyan-500"
                />
                Sync % to DB
              </label>
              <button
                type="button"
                onClick={() => void pushManualSnapshot()}
                disabled={liveDetections.length === 0 || !canIngest}
                className={buttonGhost}
              >
                <Send className="w-3.5 h-3.5 text-cyan-500" /> Send + Alert
              </button>
            </div>
          </div>

          <div className="mt-4 border-t border-token pt-3">
            <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-token">
              <Cpu className="h-3.5 w-3.5 text-cyan-500" /> Active Open-Vocabulary Classes ({activeClasses.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {activeClasses.slice(0, 24).map((cls) => (
                <Chip key={cls} tone="neutral">
                  {cls}
                </Chip>
              ))}
            </div>
          </div>
        </Panel>

        <div className="xl:col-span-4 space-y-4">
          <Panel
            title="Live Frame Detections & Missing Gear"
            icon={<Zap className="w-4 h-4 text-amber-500" />}
            actions={
              <button type="button" onClick={() => void loadMeta()} className={buttonGhost}>
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            }
          >
            {liveDetections.length === 0 ? (
              <EmptyState title="No objects in frame yet" hint="Start the webcam or upload an image." />
            ) : (
              <ul className="space-y-2 max-h-65 overflow-y-auto">
                {liveDetections.map((det, idx) => (
                  <li
                    key={`${det.label}-${idx}`}
                    className="surface-elevated flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {det.category === "electronics" ? (
                        <Smartphone className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
                      ) : det.category === "ppe" ? (
                        <HardHat className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                      ) : det.category === "face" ? (
                        <UserCheck className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                      ) : (
                        <Package className="h-3.5 w-3.5 shrink-0 text-purple-400" />
                      )}
                      <span className="truncate font-semibold">
                        {det.matchedName || det.label}
                        {det.ppeStatus && det.ppeStatus.missing.length > 0 && (
                          <span className="ml-1 text-[10px] text-red-500">
                            (Missing: {det.ppeStatus.missing.join(", ")})
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <Chip tone={det.ppeStatus?.missing.length ? "red" : det.category === "ppe" ? "amber" : "cyan"}>
                        {det.ppeStatus ? (det.ppeStatus.missing.length ? "VIOLATION" : "PPE OK") : det.category}
                      </Chip>
                      <span className="tabular-nums-mono font-bold">{Math.round(det.confidence * 100)}%</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <WorldwideInventoryPanel
            isAuthenticated={isAuthenticated}
            canManage={canIngest}
            isAdmin={isAdmin}
            refreshSignal={inventoryRefreshSignal}
          />

          <div className="surface-card rounded-xl p-3 text-[11px] text-secondary-token">
            <p className="flex items-center gap-1.5 font-semibold text-primary-token">
              <Activity className="h-3.5 w-3.5 text-emerald-500" /> Start Python YOLO26 Vision Bridge
            </p>
            <code className="mt-1.5 block rounded bg-black/40 p-2 font-mono text-[10px] text-cyan-300">
              .\.venv\Scripts\python.exe vision_service/vision_bridge_server.py
            </code>
          </div>
        </div>
      </div>
    </div>
  );
}
