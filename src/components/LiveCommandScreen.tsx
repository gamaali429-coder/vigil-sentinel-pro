"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Aperture,
  Bike,
  Camera,
  Car,
  Cpu,
  Download,
  FileJson,
  Gauge,
  Image as ImageIcon,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Save,
  ScanText,
  ShieldAlert,
  Square,
  Trash2,
  TrafficCone,
  Truck,
  Upload,
  Users,
  Video,
  WifiOff,
} from "lucide-react";
import type {
  ActiveTab,
  CameraSourceDto,
  LivePpeSyncDto,
  MediaCaptureDto,
  RoadZoneDto,
  SystemSettingsDto,
} from "@/types/vigilai";
import { MONITORING_MODES, type MonitoringMode } from "@/lib/safety-config";
import {
  VigilAiKinematicEngine,
  captureAnprPlateCrop,
  captureFrameThumbnail,
  clearPlateCache,
  loadBrowserAiModel,
  readPlateFromFrame,
  playCriticalAlertSound,
  pushBrowserNotification,
  renderVisionOverlays,
  type ActiveViolation,
  type CocoDetection,
  type FrameTelemetry,
} from "@/lib/vision-engine";
import { api } from "@/lib/api";
import { useIsEmbeddedFrame, useSecureContext } from "@/lib/browser-env";
import { AddCamerasPhonesButtons } from "@/components/AddCamerasPhonesModal";
import { ComplianceGauge, TelemetryBar } from "@/components/ComplianceGauge";
import { Banner, Chip, EmptyState, SeverityBadge, buttonGhost, buttonPrimary } from "@/components/ui";

/** Capture resolutions offered for the laptop / USB camera connection. */
const RESOLUTIONS = [
  { id: "480", label: "640×480 — fast (CPU)", width: 640, height: 480 },
  { id: "720", label: "1280×720 — balanced", width: 1280, height: 720 },
  { id: "1080", label: "1920×1080 — max detail / ANPR", width: 1920, height: 1080 },
] as const;

type ResolutionId = (typeof RESOLUTIONS)[number]["id"];

type SourceMode = "webcam" | "upload" | "bridge";
type BridgeStatus = "idle" | "connecting" | "live" | "stale" | "none";

interface HistoryEntry {
  key: string;
  time: string;
  trackId: number;
  label: string;
  confidence: number;
  speedKmh: number;
  plate?: string;
  violation?: string;
  severity?: ActiveViolation["severity"];
}

const EMPTY_TELEMETRY: FrameTelemetry = {
  fps: 0,
  latencyMs: 0,
  overallPct: 96,
  ppePct: 96,
  roadSpeedPct: 96,
  movementEthicsPct: 98,
  hazardSafetyPct: 99,
  counts: { people: 0, cars: 0, motorcycles: 0, bicycles: 0, trucks: 0, bags: 0, animals: 0, total: 0 },
  uniquePeople: 0,
  uniqueVehicles: 0,
  peakSpeedKmh: 0,
  redLightActive: false,
  detections: [],
  violations: [],
  ppeSummary: { hardHatDetected: false, vestDetected: false, workersDetected: 0, compliantWorkers: 0 },
};

interface LiveCommandScreenProps {
  cameras: CameraSourceDto[];
  activeCamera: CameraSourceDto | null;
  zones: RoadZoneDto[];
  settings: SystemSettingsDto | null;
  captures: MediaCaptureDto[];
  isAdmin: boolean;
  onSelectCamera: (camera: CameraSourceDto) => void;
  onIncidentLogged: () => void;
  onCaptureSaved: () => void;
  onLivePpeSync: (sync: LivePpeSyncDto) => void;
  onNavigate: (tab: ActiveTab) => void;
}

export function LiveCommandScreen({
  cameras,
  activeCamera,
  zones,
  settings,
  captures,
  isAdmin,
  onSelectCamera,
  onIncidentLogged,
  onCaptureSaved,
  onLivePpeSync,
  onNavigate,
}: LiveCommandScreenProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadedImageRef = useRef<HTMLImageElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const engineRef = useRef(new VigilAiKinematicEngine());
  const cooldownRef = useRef(new Map<string, number>());
  const captureCooldownRef = useRef(0);
  const snapshotAtRef = useRef(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  /** Frames pushed by tools/rtsp_bridge.py for server-attached CCTV/USB sources. */
  const bridgeImageRef = useRef<HTMLImageElement | null>(null);
  const bridgeSrcRef = useRef("");
  const bridgeLastFetchRef = useRef(0);
  const bridgeStatusRef = useRef<BridgeStatus>("idle");

  const [sourceMode, setSourceMode] = useState<SourceMode>("webcam");
  const [mode, setMode] = useState<MonitoringMode>("ALL");
  const [running, setRunning] = useState(true);
  const [manualRedLight, setManualRedLight] = useState(false);
  const [showTrails, setShowTrails] = useState(true);
  const [poseEnabled, setPoseEnabled] = useState(settings?.poseEnabled ?? true);
  const [anprEnabled, setAnprEnabled] = useState(settings?.anprEnabled ?? true);
  const [autoLog, setAutoLog] = useState(true);
  const [speedLimit, setSpeedLimit] = useState(activeCamera?.speedLimitKmh ?? 60);
  const [meterPerPixel, setMeterPerPixel] = useState(activeCamera?.meterPerPixel ?? 0.05);
  const [expectedFlow, setExpectedFlow] = useState(activeCamera?.expectedFlow ?? 1);

  const [aiStatus, setAiStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState("");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [resolution, setResolution] = useState<ResolutionId>("720");
  const [actualResolution, setActualResolution] = useState("");
  /** Live browser permission state so the panel explains itself before you click. */
  const [permission, setPermission] = useState<"unknown" | "prompt" | "granted" | "denied" | "unsupported">("unknown");
  const secureContext = useSecureContext();
  const embeddedFrame = useIsEmbeddedFrame();
  /** Set once the uploaded image has decoded, so render never reads a ref. */
  const [imageReady, setImageReady] = useState(false);
  const [uploadName, setUploadName] = useState<string | null>(null);
  const [uploadKind, setUploadKind] = useState<"video" | "image" | null>(null);
  const [recording, setRecording] = useState(false);
  const [telemetry, setTelemetry] = useState<FrameTelemetry>(EMPTY_TELEMETRY);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [lastShot, setLastShot] = useState<{
    url: string;
    caption: string;
    at: string;
    fileBase: string;
  } | null>(null);

  /**
   * Detector lifecycle is deliberately decoupled from the camera: frames start
   * rendering the instant permission is granted, and bounding boxes appear when
   * the weights finish loading. A failed download never blocks the live feed.
   */
  const [detectorStatus, setDetectorStatus] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");
  const [detectorError, setDetectorError] = useState<string | null>(null);
  const detectorStateRef = useRef<"idle" | "loading" | "ready" | "unavailable">("idle");
  const [videoReady, setVideoReady] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus>("idle");
  /** Manual ANPR read result, with the plate crop the operator can verify. */
  const [plateScan, setPlateScan] = useState<{
    plate: string;
    confidence: number;
    crop: string | null;
    trackId: number;
    speedKmh: number;
    at: string;
  } | null>(null);
  const [plateScanning, setPlateScanning] = useState(false);
  /** Running count of breaches this session, so detection is visibly working. */
  const [eventsLogged, setEventsLogged] = useState(0);
  const [plateMessage, setPlateMessage] = useState<string | null>(null);
  const [bridgeMessage, setBridgeMessage] = useState<string | null>(null);

  const cameraZones = useMemo(
    () => zones.filter((z) => !activeCamera || z.cameraId === activeCamera.id),
    [zones, activeCamera]
  );

  // React's "adjust state when a prop changes" pattern — no extra commit.
  const [syncedCameraId, setSyncedCameraId] = useState<number | null>(null);
  if (activeCamera && activeCamera.id !== syncedCameraId) {
    setSyncedCameraId(activeCamera.id);
    // A laptop/USB/phone camera is a general-purpose sensor, so it always runs
    // every rule family. Only fixed installations inherit their configured mode
    // — otherwise a webcam on a ROAD_ETHICS camera never checked PPE at all.
    const browserCam =
      activeCamera.type === "laptop" || activeCamera.type === "usb" || activeCamera.type === "mobile";
    setMode(browserCam ? "ALL" : activeCamera.monitoringMode);
    setSpeedLimit(activeCamera.speedLimitKmh);
    setMeterPerPixel(activeCamera.meterPerPixel);
    setExpectedFlow(activeCamera.expectedFlow);
  }


  /** Switching cameras must not keep showing the previous camera's frames. */
  useEffect(() => {
    bridgeImageRef.current = null;
    bridgeSrcRef.current = "";
    bridgeLastFetchRef.current = 0;
  }, [activeCamera]);

  

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current.pause();
    }
  }, []);

  useEffect(() => stopStream, [stopStream]);

  const scanDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const cams = list.filter((d) => d.kind === "videoinput");
      setDevices(cams);
      setDeviceId((prev) => prev || cams[0]?.deviceId || "");
    } catch {
      /* permission not granted yet */
    }
  }, []);

  useEffect(() => {
    // Deferred so enumerateDevices() resolves after first paint.
    const timer = setTimeout(() => void scanDevices(), 0);
    return () => clearTimeout(timer);
  }, [scanDevices]);

  /** Keeps the permission badge and device list truthful without polling. */
  useEffect(() => {
    let cancelled = false;
    const permissions = (
      navigator as Navigator & {
        permissions?: { query: (descriptor: { name: string }) => Promise<PermissionStatus> };
      }
    ).permissions;

    if (permissions?.query) {
      permissions
        .query({ name: "camera" })
        .then((status) => {
          if (cancelled) return;
          const sync = () => setPermission(status.state as "prompt" | "granted" | "denied");
          sync();
          status.addEventListener?.("change", sync);
        })
        .catch(() => undefined);
    }

    const onDeviceChange = () => {
      if (!cancelled) void scanDevices();
    };
    navigator.mediaDevices?.addEventListener?.("devicechange", onDeviceChange);

    return () => {
      cancelled = true;
      navigator.mediaDevices?.removeEventListener?.("devicechange", onDeviceChange);
    };
  }, [scanDevices]);

  const ensureDetector = useCallback(async () => {
    const current = detectorStateRef.current;
    if (current === "loading" || current === "ready") return;
    detectorStateRef.current = "loading";
    setDetectorStatus("loading");
    try {
      await loadBrowserAiModel();
      detectorStateRef.current = "ready";
      setDetectorStatus("ready");
      setDetectorError(null);
    } catch (err) {
      detectorStateRef.current = "unavailable";
      setDetectorStatus("unavailable");
      setDetectorError(
        err instanceof Error ? err.message : "Detector weights could not be loaded on this device."
      );
    }
  }, []);

  const retryDetector = useCallback(() => {
    detectorStateRef.current = "idle";
    setDetectorStatus("idle");
    setDetectorError(null);
    void ensureDetector();
  }, [ensureDetector]);

  /** Pulls the newest frame pushed by tools/rtsp_bridge.py for this camera. */
  const fetchBridgeFrame = useCallback(async () => {
    if (!activeCamera) return;
    try {
      const response = await fetch(`/api/ingest?cameraId=${activeCamera.id}`, { cache: "no-store" });
      const data = (await response.json()) as { ok?: boolean; reason?: string; frame?: string; message?: string };

      if (response.ok && data.ok && data.frame) {
        if (bridgeSrcRef.current !== data.frame) {
          bridgeSrcRef.current = data.frame;
          const image = new Image();
          image.onload = () => {
            bridgeImageRef.current = image;
          };
          image.src = data.frame;
        }
        if (bridgeStatusRef.current !== "live") {
          bridgeStatusRef.current = "live";
          setBridgeStatus("live");
          setBridgeMessage(null);
        }
        return;
      }

      bridgeImageRef.current = null;
      bridgeSrcRef.current = "";
      const next: BridgeStatus = data.reason === "stale" ? "stale" : "none";
      if (bridgeStatusRef.current !== next) {
        bridgeStatusRef.current = next;
        setBridgeStatus(next);
        setBridgeMessage(data.message ?? "No frames are being pushed for this camera.");
      }
    } catch {
      if (bridgeStatusRef.current !== "none") {
        bridgeStatusRef.current = "none";
        setBridgeStatus("none");
        setBridgeMessage("Cannot reach the frame ingest API — is the dev server still running?");
      }
    }
  }, [activeCamera]);

  /** Switches the workspace onto real CCTV/USB frames from the bridge process. */
  const startBridge = useCallback(() => {
    setError(null);
    stopStream();
    setVideoReady(false);
    engineRef.current.reset();
    setHistory([]);
    bridgeImageRef.current = null;
    bridgeSrcRef.current = "";
    bridgeLastFetchRef.current = 0;
    bridgeStatusRef.current = "connecting";
    setBridgeStatus("connecting");
    setBridgeMessage(null);
    setSourceMode("bridge");
    setRunning(true);
    void ensureDetector();
  }, [ensureDetector, stopStream]);

  /** Maps raw getUserMedia failures to instructions an operator can act on. */
  const describeCameraError = (err: unknown): string => {
    const name = (err as { name?: string; message?: string })?.name ?? "";
    const detail = (err as { message?: string })?.message ?? "";
    if (!window.isSecureContext) {
      return "Camera access requires a secure context. Open this preview over HTTPS (or localhost), then press Connect Laptop Camera again.";
    }
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "Camera permission was denied. Click the camera icon in the browser address bar, choose Allow, then press Connect Laptop Camera again. In an embedded preview frame, open the page in a full tab first.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No camera device was found on this machine. Plug in a USB webcam, then press Scan Hardware on the Camera Manager and retry, or use the CCTV Bridge Feed.";
    }
    if (name === "NotReadableError" || name === "AbortError" || name === "TrackStartError") {
      return "The camera is already in use by another tab or application. Close the other user, then press Connect Laptop Camera again.";
    }
    if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
      return "The selected camera cannot provide 1280×720. Press Connect Laptop Camera to retry at the device's default resolution.";
    }
    return `Live camera failed${detail ? `: ${detail}` : ""}. Check the device is connected, then retry, or analyse a recorded file with Upload Video / Image.`;
  };

  const startWebcam = useCallback(
    async (
      overrideDevice?: string,
      overrideFacing?: "user" | "environment",
      overrideResolution?: ResolutionId
    ) => {
      setError(null);
      stopStream();
      setVideoReady(false);
      engineRef.current.reset();
      setHistory([]);

      if (typeof window !== "undefined" && !window.isSecureContext) {
        setAiStatus("error");
        setError(
          "Camera access requires HTTPS or localhost. Open this preview over HTTPS (or http://localhost:3000), then press Connect Laptop Camera again."
        );
        setPermission("unsupported");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setAiStatus("error");
        setError(
          "This browser does not expose getUserMedia. Use a current Chrome, Edge, Firefox or Safari build over HTTPS or localhost."
        );
        setPermission("unsupported");
        return;
      }

      try {
        setAiStatus("loading");
        const useDevice = overrideDevice ?? deviceId;
        const target =
          RESOLUTIONS.find((entry) => entry.id === (overrideResolution ?? resolution)) ?? RESOLUTIONS[1]!;
        const size = { width: { ideal: target.width }, height: { ideal: target.height } };
        const wanted = useDevice
          ? { deviceId: { exact: useDevice }, ...size }
          : { facingMode: overrideFacing ?? facingMode, ...size };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: wanted });
        } catch (firstErr) {
          // Many built-in webcams cannot serve the requested size. Retry
          // unconstrained instead of failing, so a laptop camera always connects.
          const firstName = (firstErr as { name?: string })?.name ?? "";
          if (firstName !== "OverconstrainedError" && firstName !== "ConstraintNotSatisfiedError") {
            throw firstErr;
          }
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: useDevice ? { deviceId: { exact: useDevice } } : { facingMode: overrideFacing ?? facingMode },
          });
        }

        const track = stream.getVideoTracks()[0];
        if (track) {
          const s = track.getSettings();
          setActualResolution(`${s.width ?? "?"}×${s.height ?? "?"}`);
        }

        // Device unplugged or permission revoked mid-session.
        stream.getVideoTracks().forEach((track) => {
          track.addEventListener("ended", () => {
            setError(
              "Camera stream ended (device disconnected or permission revoked). Press Connect Laptop Camera to reconnect."
            );
            setVideoReady(false);
          });
        });

        streamRef.current = stream;

        const video = videoRef.current;
        if (video) {
          video.pause();
          video.removeAttribute("src");
          video.srcObject = stream;
          video.muted = true;
          video.defaultMuted = true;
          video.playsInline = true;
          video.playbackRate = 1;
          try {
            await video.play();
          } catch (playErr) {
            // Autoplay can be rejected before a user gesture; retry silently once.
            if ((playErr as { name?: string })?.name !== "NotAllowedError") throw playErr;
          }
        }

        await scanDevices();
        setPermission("granted");
        setAiStatus("ready");
        setSourceMode("webcam");
        setRunning(true);

        // Non-blocking: live frames render immediately, boxes appear when ready.
        void ensureDetector();
      } catch (err) {
        setAiStatus("error");
        const failedName = (err as { name?: string })?.name ?? "";
        setPermission(
          failedName === "NotAllowedError" || failedName === "SecurityError" ? "denied" : "prompt"
        );
        setError(describeCameraError(err));
      }
    },
    [deviceId, ensureDetector, facingMode, resolution, scanDevices, stopStream]
  );

  /**
   * If the operator already granted camera permission in this browser, start the
   * live feed automatically instead of requiring another click. A first-time
   * visitor stays on "prompt" and is never auto-nagged for permission.
   */
  const didAutoStartRef = useRef(false);
  useEffect(() => {
    if (didAutoStartRef.current) return;
    const permissions = (
      navigator as Navigator & { permissions?: { query: (descriptor: { name: string }) => Promise<{ state: string }> } }
    ).permissions;
    if (!permissions?.query) return;
    let cancelled = false;
    permissions
      .query({ name: "camera" })
      .then((status) => {
        if (cancelled || status.state !== "granted" || didAutoStartRef.current) return;
        didAutoStartRef.current = true;
        void startWebcam();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [startWebcam]);

  const handleUpload = useCallback(
    async (file: File) => {
      setError(null);
      stopStream();
      setVideoReady(false);
      engineRef.current.reset();
      setHistory([]);
      setImageReady(false);
      setUploadName(file.name);

      const url = URL.createObjectURL(file);
      if (file.type.startsWith("image/")) {
        const image = new Image();
        image.onload = () => {
          uploadedImageRef.current = image;
          setImageReady(true);
          setUploadKind("image");
          setAiStatus("ready");
          setSourceMode("upload");
          setRunning(true);
          void ensureDetector();
        };
        image.onerror = () => {
          setAiStatus("error");
          setError("Image could not be decoded. Try a JPG or PNG file.");
        };
        image.src = url;
        return;
      }

      if (file.type.startsWith("video/")) {
        const video = videoRef.current;
        if (!video) return;
        video.pause();
        video.srcObject = null;
        video.loop = true;
        video.muted = true;
        video.defaultMuted = true;
        video.playsInline = true;
        video.src = url;
        try {
          await video.play();
          setUploadKind("video");
          setAiStatus("ready");
          setSourceMode("upload");
          setRunning(true);
          void ensureDetector();
        } catch {
          setAiStatus("error");
          setError("Video playback was blocked by the browser. Press Resume to retry, or upload a different file.");
        }
        return;
      }

      URL.revokeObjectURL(url);
      setAiStatus("error");
      setError("Unsupported media type. Upload MP4, WebM, MOV, JPG or PNG.");
    },
    [ensureDetector, stopStream]
  );

  // Consumed only via loopCfgRef, so memoisation is unnecessary (and the
  // compiler cannot preserve it) — plain functions keep identity churn out of
  // the inference loop entirely.
  const saveCapture = async (
    canvas: HTMLCanvasElement,
    caption: string,
    kind: MediaCaptureDto["kind"],
    violation?: ActiveViolation
  ) => {
      const thumb = captureFrameThumbnail(canvas, 440, 0.6);
      if (!thumb) return;
      try {
        await api.saveCapture({
          cameraId: activeCamera?.id ?? null,
          cameraName: activeCamera?.name ?? "Workstation Feed",
          kind,
          caption,
          mimeType: "image/jpeg",
          dataUrl: thumb.dataUrl,
          sizeKb: thumb.sizeKb,
          violationType: violation?.violationType ?? null,
          severity: violation?.severity ?? null,
          licensePlate: violation?.licensePlate ?? null,
        });
        onCaptureSaved();
      } catch {
        /* evidence persistence is best-effort */
      }
  };

  const persistViolations = async (
    list: ActiveViolation[],
    overallPct: number,
    canvas: HTMLCanvasElement
  ) => {
      if (!autoLog || list.length === 0) return;
      const now = Date.now();

      for (const violation of list) {
        /*
         * EVERY severity is logged. Previously WARNING and INFO breaches were
         * discarded here, so littering, loitering, illegal stopping,
         * tailgating and aggressive acceleration never reached the database —
         * the main reason unethical acts appeared to go undetected.
         * Cooldowns scale with severity so minor acts cannot flood the ledger.
         */
        const cooldownMs =
          violation.severity === "CRITICAL"
            ? 6_000
            : violation.severity === "HIGH"
            ? 12_000
            : violation.severity === "WARNING"
            ? 25_000
            : 60_000;
        const key = `${violation.violationType}_${violation.trackId}`;
        if (now - (cooldownRef.current.get(key) ?? 0) < cooldownMs) continue;
        cooldownRef.current.set(key, now);
        setEventsLogged((prev) => prev + 1);

        if (violation.severity === "CRITICAL" && (settings?.soundAlertsEnabled ?? true)) {
          playCriticalAlertSound();
        }
        if (violation.severity === "CRITICAL" && settings?.browserNotificationsEnabled) {
          pushBrowserNotification(
            `VigiAI CRITICAL — ${violation.title}`,
            `${activeCamera?.name ?? "Active feed"}: ${violation.message}`
          );
        }

        // Evidence images are captured for CRITICAL/HIGH only, so the library
        // stays useful; lower-severity acts are still fully logged as text.
        const wantsEvidence =
          (settings?.autoScreenshotCritical ?? true) &&
          (violation.severity === "CRITICAL" || violation.severity === "HIGH");

        let evidenceUrl: string | null = null;
        if (wantsEvidence) {
          try {
            const crop = violation.licensePlate ? captureAnprPlateCrop(canvas, violation.box) : null;
            const full = canvas.toDataURL("image/jpeg", 0.62);
            evidenceUrl = crop ?? full;
            setLastShot({
              url: canvas.toDataURL("image/jpeg", 0.78),
              caption: `${violation.title}${violation.licensePlate ? ` · ANPR ${violation.licensePlate}` : ""}`,
              at: new Date().toLocaleTimeString(),
              fileBase: `vigilai-evidence-${now}`,
            });
            if (now - captureCooldownRef.current > 20_000) {
              captureCooldownRef.current = now;
              await saveCapture(canvas, violation.message, violation.licensePlate ? "anpr_crop" : "screenshot", violation);
            }
          } catch {
            evidenceUrl = null;
          }
        }

        try {
          await api.createIncident({
            cameraId: activeCamera?.id ?? null,
            cameraName: activeCamera?.name ?? "Workstation Feed",
            mode,
            category: violation.category,
            violationType: violation.violationType,
            title: violation.title,
            description: `${violation.message} — detected on ${activeCamera?.name ?? "active stream"} (live AI vision) at ${overallPct.toFixed(1)}% overall compliance.`,
            severity: violation.severity,
            trackId: violation.trackId,
            confidence: 0.91,
            speedKmh: violation.speedKmh ?? null,
            speedLimitKmh: violation.speedLimitKmh ?? speedLimit,
            licensePlate: violation.licensePlate ?? null,
            plateConfidence: violation.plateConfidence ?? null,
            vehicleType: violation.vehicleType ?? "car",
            overallCompliancePct: overallPct,
            evidenceUrl,
            isSimulation: false,
          });
          onIncidentLogged();
        } catch {
          /* keep the loop alive on transient API errors */
        }
      }
  };

  const appendHistory = useCallback((result: FrameTelemetry) => {
    if (result.detections.length === 0) return;
    const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const bucket = Math.floor(Date.now() / 1800);
    setHistory((prev) => {
      const next: HistoryEntry[] = result.detections.slice(0, 5).map((d) => ({
        key: `${d.id}-${bucket}`,
        time,
        trackId: d.id,
        label: d.label,
        confidence: d.confidence,
        speedKmh: d.speedKmh,
        plate: d.licensePlate,
        violation: d.violations[0]?.message,
        severity: d.violations[0]?.severity,
      }));
      const merged = new Map<string, HistoryEntry>();
      for (const item of [...next, ...prev]) {
        if (!merged.has(item.key)) merged.set(item.key, item);
      }
      return Array.from(merged.values()).slice(0, 26);
    });
  }, []);

  /*
   * The inference loop is started exactly once and reads its configuration from
   * this ref on every tick. Previously the loop effect depended on ~20 values
   * (including callbacks whose identity changed on each parent render), so it
   * tore down and restarted continuously — resetting FPS smoothing, track
   * history and detection IDs. That was the root cause of unstable detection.
   */
  const loopCfgRef = useRef({
    running,
    sourceMode,
    mode,
    activeCamera,
    cameraZones,
    settings,
    speedLimit,
    meterPerPixel,
    expectedFlow,
    manualRedLight,
    poseEnabled,
    anprEnabled,
    showTrails,
    uploadKind,
    videoReady,
    bridgeStatus,
    fetchBridgeFrame,
    ensureDetector,
    appendHistory,
    persistViolations,
    onLivePpeSync,
  });
  // Written after commit (never during render) so the loop always reads a
  // consistent snapshot without the render phase touching a ref.
  useEffect(() => {
    loopCfgRef.current = {
      running,
      sourceMode,
      mode,
      activeCamera,
      cameraZones,
      settings,
      speedLimit,
      meterPerPixel,
      expectedFlow,
      manualRedLight,
      poseEnabled,
      anprEnabled,
      showTrails,
      uploadKind,
      videoReady,
      bridgeStatus,
      fetchBridgeFrame,
      ensureDetector,
      appendHistory,
      persistViolations,
      onLivePpeSync,
    };
  });

  useEffect(() => {
    let cancelled = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let fpsSmooth = 24;
    let lastFrame = performance.now();
    let lastStatePush = 0;

    const tick = async () => {
      if (cancelled) return;

      const {
        running,
        sourceMode,
        mode,
        activeCamera,
        cameraZones,
        settings,
        speedLimit,
        meterPerPixel,
        expectedFlow,
        manualRedLight,
        poseEnabled,
        anprEnabled,
        showTrails,
        uploadKind,
        videoReady,
        bridgeStatus,
        fetchBridgeFrame,
        ensureDetector,
        appendHistory,
        persistViolations,
        onLivePpeSync,
      } = loopCfgRef.current;

      // Paused: keep the loop alive but do no work, so resuming is instant and
      // nothing is torn down.
      if (!running) {
        timer = setTimeout(() => void tick(), 200);
        return;
      }
      const canvas = canvasRef.current;
      if (!canvas || busy) {
        timer = setTimeout(() => void tick(), 90);
        return;
      }
      busy = true;

      const start = performance.now();
      const dt = Math.max(8, start - lastFrame);
      lastFrame = start;
      fpsSmooth = 0.85 * fpsSmooth + 0.15 * (1000 / dt);

      const W = 960;
      const H = 540;
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      if (!sourceCanvasRef.current) sourceCanvasRef.current = document.createElement("canvas");
      sourceCanvasRef.current.width = W;
      sourceCanvasRef.current.height = H;

      const ctx = canvas.getContext("2d");
      const srcCtx = sourceCanvasRef.current.getContext("2d", { willReadFrequently: true });

      try {
        if (ctx && srcCtx) {
          const options = {
            mode,
            scenario: activeCamera?.scenario ?? "construction",
            confidenceThreshold: settings?.confidenceThreshold ?? 0.25,
            speedLimitKmh: speedLimit,
            heavyLimitKmh: activeCamera?.heavyLimitKmh ?? 40,
            zoneLimitKmh: activeCamera?.zoneLimitKmh ?? 20,
            meterPerPixel,
            expectedFlow,
            manualRedLight,
            poseEnabled,
            anprEnabled,
            zones: cameraZones,
          };

          {
            let hasFrame = false;
            if (sourceMode === "bridge") {
              const nowTs = Date.now();
              if (nowTs - bridgeLastFetchRef.current > 110) {
                bridgeLastFetchRef.current = nowTs;
                void fetchBridgeFrame();
              }
              const bridgeImage = bridgeImageRef.current;
              if (bridgeImage && bridgeImage.complete && bridgeImage.naturalWidth > 0) {
                ctx.drawImage(bridgeImage, 0, 0, W, H);
                srcCtx.drawImage(bridgeImage, 0, 0, W, H);
                hasFrame = true;
              }
            } else if (sourceMode === "upload" && uploadKind === "image" && uploadedImageRef.current) {
              ctx.drawImage(uploadedImageRef.current, 0, 0, W, H);
              srcCtx.drawImage(uploadedImageRef.current, 0, 0, W, H);
              hasFrame = true;
            } else if (videoRef.current && videoRef.current.readyState >= 2) {
              ctx.drawImage(videoRef.current, 0, 0, W, H);
              srcCtx.drawImage(videoRef.current, 0, 0, W, H);
              hasFrame = true;
            }

            if (hasFrame) {
              // Frames render immediately; boxes appear once the detector is ready.
              let predictions: CocoDetection[] = [];
              if (detectorStateRef.current === "ready") {
                try {
                  const model = await loadBrowserAiModel();
                  // 40 boxes (was 20) so busy scenes do not silently drop objects.
                  predictions = await model.detect(sourceCanvasRef.current, 40, options.confidenceThreshold);
                } catch {
                  predictions = [];
                }
              } else if (detectorStateRef.current === "idle") {
                void ensureDetector();
              }

              const result = engineRef.current.evaluateFrame(
                predictions.map((p) => ({
                  class: p.class,
                  score: p.score,
                  box: [p.bbox[0], p.bbox[1], p.bbox[0] + p.bbox[2], p.bbox[1] + p.bbox[3]] as [
                    number,
                    number,
                    number,
                    number,
                  ],
                })),
                W,
                H,
                fpsSmooth,
                performance.now() - start,
                options,
                srcCtx
              );
              renderVisionOverlays(ctx, W, H, result, cameraZones, showTrails);

              /*
               * Canvas overlays redraw at full rate, but React state is only
               * pushed ~5x/second. Pushing 11+ times per second re-rendered
               * this large component (and its parent) every frame, which was
               * the second half of the instability.
               */
              const nowTs2 = Date.now();
              if (nowTs2 - lastStatePush > 200) {
                lastStatePush = nowTs2;
                setTelemetry(result);
                onLivePpeSync({
                  hardHat: result.ppeSummary.hardHatDetected,
                  vest: result.ppeSummary.vestDetected,
                  workers: result.ppeSummary.workersDetected,
                });
                appendHistory(result);
              }

              await persistViolations(result.violations, result.overallPct, canvas);

              if (Date.now() - snapshotAtRef.current > 45_000) {
                snapshotAtRef.current = Date.now();
                void api
                  .saveSnapshot({
                    cameraId: activeCamera?.id ?? null,
                    overallPct: result.overallPct,
                    ppePct: result.ppePct,
                    roadSpeedPct: result.roadSpeedPct,
                    movementEthicsPct: result.movementEthicsPct,
                    hazardSafetyPct: result.hazardSafetyPct,
                    peopleCount: result.counts.people,
                    carsCount: result.counts.cars,
                    bikesCount: result.counts.motorcycles + result.counts.bicycles,
                    trucksCount: result.counts.trucks,
                    peakSpeedKmh: result.peakSpeedKmh,
                    violationsLogged: result.violations.length,
                  })
                  .catch(() => undefined);
              }
            } else if (ctx) {
              ctx.fillStyle = "#070b14";
              ctx.fillRect(0, 0, W, H);
              ctx.fillStyle = "#94a3b8";
              ctx.font = "600 15px ui-monospace, SFMono-Regular, monospace";
              const waiting =
                sourceMode === "bridge"
                  ? bridgeStatus === "live"
                    ? "DECODING LATEST CCTV FRAME…"
                    : "WAITING FOR CCTV BRIDGE FRAMES — start tools/rtsp_bridge.py"
                  : sourceMode === "webcam"
                  ? videoReady
                    ? "PREPARING FIRST CAMERA FRAME…"
                    : "CONNECTING TO CAMERA — waiting for permission and the first decoded frame…"
                  : "WAITING FOR MEDIA FRAME — press Resume or re-select the source";
              ctx.fillText(waiting, 28, H / 2 - 8);
              ctx.fillStyle = "#64748b";
              ctx.font = "500 12px ui-monospace, SFMono-Regular, monospace";
              ctx.fillText("Live mode renders real frames only — it never fabricates alerts.", 28, H / 2 + 16);
            }
          }
        }
      } catch (err) {
        console.error("Vision loop error:", err);
      } finally {
        busy = false;
      }

      if (!cancelled) timer = setTimeout(() => void tick(), 88);
    };

    void tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // Intentionally empty: the loop starts once and reads loopCfgRef each tick.
  }, []);

  /**
   * Manual number-plate read: runs the real OCR pipeline over the largest
   * vehicle currently in frame and shows the crop so the operator can verify
   * or correct it before it enters the ANPR ledger.
   */
  const scanPlateNow = async () => {
    const source = sourceCanvasRef.current;
    const ctx = source?.getContext("2d", { willReadFrequently: true });
    if (!source || !ctx) {
      setPlateMessage("No frame is available yet — connect a camera or upload media first.");
      return;
    }

    const vehicleLabels = new Set(["car", "truck", "bus", "motorcycle"]);
    const vehicles = telemetry.detections
      .filter((d) => vehicleLabels.has(d.label))
      .sort(
        (a, b) =>
          (b.box[2] - b.box[0]) * (b.box[3] - b.box[1]) -
          (a.box[2] - a.box[0]) * (a.box[3] - a.box[1])
      );

    if (vehicles.length === 0) {
      setPlateScan(null);
      setPlateMessage(
        "No vehicle is in frame. Plates can only be read from a detected car, truck, bus or motorcycle."
      );
      return;
    }

    setPlateScanning(true);
    setPlateMessage(null);
    try {
      clearPlateCache();
      let best: { plate: string; confidence: number; region: [number, number, number, number] } | null = null;
      let bestBox: [number, number, number, number] | null = null;
      let bestSpeed = 0;
      let bestId = 0;

      for (const vehicle of vehicles.slice(0, 4)) {
        const read = readPlateFromFrame(ctx, vehicle.box, source.width, source.height, vehicle.id);
        if (read && (!best || read.confidence > best.confidence)) {
          best = read;
          bestBox = vehicle.box;
          bestSpeed = vehicle.speedKmh;
          bestId = vehicle.id;
        }
      }

      if (!best || !bestBox) {
        setPlateScan(null);
        setPlateMessage(
          "No legible plate found in this frame. Move closer, improve lighting, or raise the capture resolution to 1920×1080 — plate OCR needs roughly 60+ pixels of plate width."
        );
        return;
      }

      setPlateScan({
        plate: best.plate,
        confidence: best.confidence,
        crop: captureAnprPlateCrop(source, best.region),
        trackId: bestId,
        speedKmh: bestSpeed,
        at: new Date().toLocaleTimeString(),
      });
      setPlateMessage(null);
    } catch (err) {
      setPlateMessage(err instanceof Error ? err.message : "Plate scan failed.");
    } finally {
      setPlateScanning(false);
    }
  };

  /** Persists a verified manual plate read into the ANPR ledger. */
  const savePlateRead = async () => {
    if (!plateScan) return;
    try {
      await api.createAnpr({
        plateNumber: plateScan.plate,
        vehicleType: "car",
        violationType: "MANUAL_PLATE_CAPTURE",
        speedKmh: plateScan.speedKmh,
        speedLimitKmh: speedLimit,
        ocrConfidence: plateScan.confidence,
        cameraId: activeCamera?.id ?? null,
        cameraName: activeCamera?.name ?? "Workstation Feed",
        plateCropUrl: plateScan.crop,
        verified: true,
      });
      setPlateMessage(`Plate ${plateScan.plate} saved to the ANPR ledger and audit trail.`);
      onCaptureSaved();
    } catch (err) {
      setPlateMessage(err instanceof Error ? err.message : "Could not save the plate read.");
    }
  };

  const takeScreenshot = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
    const caption = `Manual snapshot — ${activeCamera?.name ?? "Live feed"} (${telemetry.overallPct.toFixed(1)}%)`;
    const stamp = Date.now();
    setLastShot({ url: dataUrl, caption, at: new Date().toLocaleTimeString(), fileBase: `vigilai-snapshot-${stamp}` });
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `vigilai-snapshot-${Date.now()}.jpg`;
    link.click();
    await saveCapture(canvas, caption, "screenshot");
  };

  const toggleRecording = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "video/webm" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `vigilai-recording-${Date.now()}.webm`;
        link.click();
        URL.revokeObjectURL(url);
        void api.logAudit({
          action: "media.recording.export",
          target: activeCamera?.name ?? "Live feed",
          detail: `WebM annotated recording exported (${Math.round(blob.size / 1024)} KB).`,
          level: "info",
        });
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
    } catch {
      setError("MediaRecorder WebM capture is not supported in this browser.");
    }
  };

  const deleteCapture = async (id: number) => {
    if (!isAdmin) return;
    try {
      await api.deleteCapture(id);
      onCaptureSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete evidence capture.");
    }
  };

  /** True only while no real frames are reaching the canvas. */
  const streamingFrames =
    (sourceMode === "webcam" && videoReady) ||
    (sourceMode === "bridge" && bridgeStatus === "live") ||
    (sourceMode === "upload" && (uploadKind === "image" ? imageReady : videoReady));
  const showConnectOverlay = !streamingFrames && sourceMode !== "upload";

  const sourceBadge =
    sourceMode === "bridge" ? (
      <Chip tone={bridgeStatus === "live" ? "emerald" : bridgeStatus === "connecting" ? "amber" : "red"}>
        <Radio className="w-3 h-3" aria-hidden="true" />
        {bridgeStatus === "live"
          ? "CCTV BRIDGE · LIVE FRAMES"
          : bridgeStatus === "connecting"
          ? "CCTV BRIDGE · CONNECTING"
          : bridgeStatus === "stale"
          ? "CCTV BRIDGE · STREAM LOST"
          : "CCTV BRIDGE · NO FRAMES"}
      </Chip>
    ) : sourceMode === "webcam" ? (
      videoReady ? (
        <Chip tone="emerald">
          <Radio className="w-3 h-3 animate-pulse" aria-hidden="true" />
          LAPTOP CAMERA · LIVE
        </Chip>
      ) : (
        <Chip tone="amber">
          <Camera className="w-3 h-3" aria-hidden="true" />
          CAMERA NOT CONNECTED
        </Chip>
      )
    ) : (
      <Chip tone="cyan">
        <Upload className="w-3 h-3" aria-hidden="true" />
        MEDIA INSPECTOR · {uploadName ?? "file"}
      </Chip>
    );

  return (
    <div className="space-y-5">
      {/*
        Kept in the render tree (off-screen rather than display:none) so Chrome,
        Safari and iOS keep decoding frames for canvas.drawImage().
      */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-hidden="true"
        tabIndex={-1}
        onLoadedData={() => setVideoReady(true)}
        onCanPlay={() => setVideoReady(true)}
        onPlaying={() => setVideoReady(true)}
        onWaiting={() => setVideoReady(false)}
        onPause={() => setVideoReady(false)}
        onError={() => {
          if (sourceMode === "webcam") {
            setError("The camera stream stopped decoding. Press Connect Laptop Camera to reconnect.");
          }
        }}
        className="pointer-events-none fixed left-0 top-0 -z-10 h-px w-px opacity-0"
      />

      {/* Command bar */}
      <div className="surface-card rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-token">Feed</span>
            <select
              aria-label="Select camera profile"
              value={activeCamera?.id ?? ""}
              onChange={(event) => {
                const cam = cameras.find((c) => c.id === Number(event.target.value));
                if (cam) onSelectCamera(cam);
              }}
              className="surface-elevated rounded-lg px-3 py-1.5 text-xs font-semibold max-w-[290px]"
            >
              {cameras.map((cam) => (
                <option key={cam.id} value={cam.id}>
                  {cam.name}
                </option>
              ))}
            </select>
            {sourceBadge}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void startWebcam()} className={buttonPrimary}>
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              Connect Laptop Camera
            </button>
            <label className={buttonGhost}>
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Upload Video / Image
              <input
                type="file"
                accept="video/*,image/*"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleUpload(file);
                  event.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              onClick={startBridge}
              title="Pull real RTSP/USB frames pushed by tools/rtsp_bridge.py"
              className={`${buttonGhost} ${
                sourceMode === "bridge"
                  ? "!border-cyan-500/60 !bg-cyan-500/12 !text-cyan-600 dark:!text-cyan-400"
                  : ""
              }`}
            >
              <Radio className="w-3.5 h-3.5" aria-hidden="true" />
              CCTV Bridge Feed
            </button>

            
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-token">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg p-0.5 surface-elevated" role="group" aria-label="Monitoring mode">
              {MONITORING_MODES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  title={option.hint}
                  onClick={() => setMode(option.id)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                    mode === option.id
                      ? "bg-cyan-600 text-white"
                      : "text-secondary-token hover:text-primary-token"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setManualRedLight((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                manualRedLight || telemetry.redLightActive
                  ? "border-red-500/45 bg-red-500/12 text-red-500 dark:text-red-400"
                  : "border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
              }`}
            >
              <TrafficCone className="w-3.5 h-3.5" aria-hidden="true" />
              Signal {manualRedLight || telemetry.redLightActive ? "RED · stop line armed" : "GREEN"}
            </button>

            <div className="inline-flex items-center gap-1 surface-elevated rounded-lg px-2.5 py-1 text-[11px]">
              <Gauge className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              <span className="text-secondary-token">Limit</span>
              <button
                type="button"
                aria-label="Decrease speed limit by 5 km/h"
                onClick={() => setSpeedLimit((v) => Math.max(15, v - 5))}
                className="px-1.5 rounded font-bold hover:bg-slate-500/20"
              >
                −
              </button>
              <span className="tabular-nums-mono font-bold w-14 text-center">{speedLimit} km/h</span>
              <button
                type="button"
                aria-label="Increase speed limit by 5 km/h"
                onClick={() => setSpeedLimit((v) => Math.min(140, v + 5))}
                className="px-1.5 rounded font-bold hover:bg-slate-500/20"
              >
                +
              </button>
            </div>

            <div className="inline-flex items-center gap-1 surface-elevated rounded-lg px-2.5 py-1 text-[11px]">
              <span className="text-secondary-token">Scale</span>
              <button
                type="button"
                aria-label="Decrease metres per pixel"
                onClick={() => setMeterPerPixel((v) => Number(Math.max(0.005, v - 0.005).toFixed(3)))}
                className="px-1.5 rounded font-bold hover:bg-slate-500/20"
              >
                −
              </button>
              <span className="tabular-nums-mono font-bold w-16 text-center">{meterPerPixel.toFixed(3)}</span>
              <button
                type="button"
                aria-label="Increase metres per pixel"
                onClick={() => setMeterPerPixel((v) => Number(Math.min(0.5, v + 0.005).toFixed(3)))}
                className="px-1.5 rounded font-bold hover:bg-slate-500/20"
              >
                +
              </button>
            </div>

            <button
              type="button"
              onClick={() => setExpectedFlow((v) => (v === 1 ? -1 : v === -1 ? 0 : 1))}
              className="rounded-lg border border-token surface-elevated px-2.5 py-1.5 text-[11px] font-semibold"
            >
              Flow {expectedFlow === 1 ? "L → R" : expectedFlow === -1 ? "R → L" : "OFF"}
            </button>

            <button
              type="button"
              onClick={() => setShowTrails((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                showTrails ? "border-cyan-500/45 bg-cyan-500/12 text-cyan-500 dark:text-cyan-400" : "border-token surface-elevated text-secondary-token"
              }`}
            >
              Trails {showTrails ? "ON" : "OFF"}
            </button>
            <button
              type="button"
              onClick={() => setAnprEnabled((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                anprEnabled ? "border-cyan-500/45 bg-cyan-500/12 text-cyan-500 dark:text-cyan-400" : "border-token surface-elevated text-secondary-token"
              }`}
            >
              ANPR {anprEnabled ? "ON" : "OFF"}
            </button>
            <button
              type="button"
              onClick={() => setPoseEnabled((v) => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                poseEnabled ? "border-cyan-500/45 bg-cyan-500/12 text-cyan-500 dark:text-cyan-400" : "border-token surface-elevated text-secondary-token"
              }`}
            >
              Fall / Fight {poseEnabled ? "ON" : "OFF"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <AddCamerasPhonesButtons canManage={isAdmin} onAdded={() => onCaptureSaved?.()} />
            {sourceMode === "webcam" && devices.length > 0 && (
              <select
                aria-label="Select webcam or USB device"
                value={deviceId}
                onChange={(event) => {
                  setDeviceId(event.target.value);
                  void startWebcam(event.target.value);
                }}
                className="surface-elevated rounded-lg px-2.5 py-1.5 text-[11px] max-w-[190px]"
              >
                {devices.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Video device ${index + 1}`}
                  </option>
                ))}
              </select>
            )}
            {sourceMode === "webcam" && (
              <button
                type="button"
                onClick={() => {
                  const next = facingMode === "environment" ? "user" : "environment";
                  setFacingMode(next);
                  void startWebcam("", next);
                }}
                className={buttonGhost}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                Flip Lens
              </button>
            )}
            <button type="button" onClick={() => setRunning((r) => !r)} className={buttonGhost}>
              {running ? <Square className="w-3.5 h-3.5 text-amber-500" /> : <Play className="w-3.5 h-3.5 text-emerald-500" />}
              {running ? "Pause" : "Resume"}
            </button>
            <button
              type="button"
              onClick={() => void scanPlateNow()}
              disabled={plateScanning}
              title="Run real plate OCR on the largest vehicle in the current frame"
              className={buttonGhost}
            >
              {plateScanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ScanText className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              )}
              Scan Number Plate
            </button>
            <button type="button" onClick={() => void takeScreenshot()} className={buttonGhost}>
              <Aperture className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              Screenshot
            </button>
            <button
              type="button"
              onClick={toggleRecording}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
                recording ? "bg-red-600 text-white hover:bg-red-500" : buttonGhost
              }`}
            >
              <Video className="w-3.5 h-3.5" aria-hidden="true" />
              {recording ? "Stop REC" : "Record WebM"}
            </button>
            <a href="/api/reports/export?format=json" className={buttonGhost}>
              <FileJson className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              Session JSON
            </a>
          </div>
        </div>
      </div>

      {embeddedFrame && (
        <Banner tone="warning">
          This preview appears to be embedded in an iframe, and some hosts block camera access inside frames. If no
          permission prompt appears, open{" "}
          <button
            type="button"
            className="font-bold underline"
            onClick={() => window.open(window.location.href, "_blank", "noopener,noreferrer")}
          >
            the full-screen tab
          </button>{" "}
          and press Connect Laptop Camera there.
        </Banner>
      )}

      {aiStatus === "loading" && (
        <Banner tone="info">
          Requesting camera access. Allow the browser permission prompt to start the live feed.
        </Banner>
      )}

      {detectorStatus === "loading" && (
        <Banner tone="info">
          AI detector is downloading in the background — live frames are already rendering, and bounding boxes, PPE
          checks and speed overlays appear as soon as the weights finish.
        </Banner>
      )}

      {detectorStatus === "unavailable" && (
        <Banner tone="warning" onDismiss={() => setDetectorError(null)}>
          <span className="flex flex-wrap items-center gap-2">
            <span>{detectorError ?? "Detector weights are unavailable on this device."}</span>
            <button
              type="button"
              onClick={retryDetector}
              className="rounded-md border border-current px-2 py-0.5 text-[11px] font-bold"
            >
              Retry detector
            </button>
          </span>
        </Banner>
      )}

      {sourceMode === "bridge" && bridgeStatus !== "live" && bridgeMessage && (
        <Banner
          tone={bridgeStatus === "stale" ? "error" : "warning"}
          onDismiss={() => setBridgeMessage(null)}
        >
          <span className="block space-y-2">
            <span>{bridgeMessage}</span>
            <code className="block overflow-x-auto whitespace-pre rounded-md bg-slate-900/60 px-2 py-1.5 font-mono text-[11px]">
              {`pip install opencv-python\npython tools/rtsp_bridge.py --camera ${activeCamera?.id ?? 1} --source "rtsp://user:pass@192.168.1.50:554/stream1"`}
            </code>
          </span>
        </Banner>
      )}

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}

      {/* --------------------------------------------------------------
          Connect Camera — the primary entry point for a real feed.
          Shown until laptop/USB frames are actually streaming.
          -------------------------------------------------------------- */}
      {!streamingFrames && (
        <section className="surface-card rounded-xl border-cyan-500/35 p-5 space-y-4">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Camera className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                Connect Laptop Camera
              </h2>
              <p className="text-[11px] text-secondary-token mt-1 max-w-2xl leading-relaxed">
                Opens this workstation&rsquo;s built-in webcam or an attached USB camera through the browser, then runs
                real object detection, PPE checks, speed estimation and ANPR over the live frames.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Chip tone={permission === "granted" ? "emerald" : permission === "denied" ? "red" : "amber"}>
                {permission === "granted"
                  ? "PERMISSION GRANTED"
                  : permission === "denied"
                  ? "PERMISSION BLOCKED"
                  : permission === "unsupported"
                  ? "CAMERA UNAVAILABLE"
                  : "PERMISSION NOT REQUESTED"}
              </Chip>
              <Chip tone={secureContext ? "emerald" : "red"}>
                {secureContext ? "SECURE CONTEXT OK" : "NEEDS HTTPS / LOCALHOST"}
              </Chip>
              <Chip>{devices.length} DEVICE{devices.length === 1 ? "" : "S"} FOUND</Chip>
            </div>
          </header>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-secondary-token">Camera device</span>
              <select
                value={deviceId}
                onChange={(event) => {
                  const next = event.target.value;
                  setDeviceId(next);
                  if (next) void startWebcam(next, undefined, resolution);
                }}
                className="w-full surface-elevated rounded-lg px-3 py-2 text-xs"
              >
                <option value="">Default / built-in webcam</option>
                {devices.map((device, index) => (
                  <option key={device.deviceId || index} value={device.deviceId}>
                    {device.label || `Video device ${index + 1}`}
                  </option>
                ))}
              </select>
              <span className="block text-[10px] text-muted-token">
                {devices.length === 0
                  ? "Device names appear after the first permission grant."
                  : "Built-in laptop webcam or plugged-in USB/UVC camera."}
              </span>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] font-semibold text-secondary-token">Capture resolution</span>
              <select
                value={resolution}
                onChange={(event) => {
                  const next = event.target.value as ResolutionId;
                  setResolution(next);
                  if (sourceMode === "webcam") void startWebcam(deviceId || undefined, undefined, next);
                }}
                className="w-full surface-elevated rounded-lg px-3 py-2 text-xs"
              >
                {RESOLUTIONS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
              </select>
              <span className="block text-[10px] text-muted-token">
                {actualResolution
                  ? `Negotiated: ${actualResolution} (falls back automatically if unsupported)`
                  : "Falls back automatically if the device cannot serve it."}
              </span>
            </label>

            <div className="space-y-1">
              <span className="text-[11px] font-semibold text-secondary-token">Lens</span>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  { id: "user", label: "Front / built-in" },
                  { id: "environment", label: "Rear / mobile" },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={facingMode === option.id}
                    onClick={() => {
                      setFacingMode(option.id);
                      void startWebcam(undefined, option.id, resolution);
                    }}
                    className={`rounded-lg border py-2 text-[11px] font-semibold transition-colors ${
                      facingMode === option.id
                        ? "border-cyan-500 bg-cyan-600 text-white"
                        : "border-token surface-elevated"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <span className="block text-[10px] text-muted-token">
                Use rear/mobile only on phones; laptops use the built-in lens.
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void startWebcam(deviceId || undefined, facingMode, resolution)}
              disabled={aiStatus === "loading" || !secureContext}
              className={`${buttonPrimary} px-5 py-2.5 text-sm`}
            >
              {aiStatus === "loading" ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Camera className="w-4 h-4" aria-hidden="true" />
              )}
              {permission === "granted" && sourceMode !== "webcam"
                ? "Reconnect Laptop Camera"
                : "Connect Laptop Camera"}
            </button>

            <button type="button" onClick={() => void scanDevices()} className={buttonGhost}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Rescan Devices
            </button>

            {permission === "denied" && (
              <span className="text-[11px] text-red-500 dark:text-red-400 max-w-md leading-relaxed">
                Blocked by the browser. Click the camera icon in the address bar → <strong>Allow</strong>, then press
                Connect again.
              </span>
            )}
            {!secureContext && (
              <span className="text-[11px] text-red-500 dark:text-red-400 max-w-md leading-relaxed">
                This page is not a secure context, so browsers refuse camera access. Run it at
                <code className="font-mono"> http://localhost:3000</code> or over HTTPS.
              </span>
            )}
            {embeddedFrame && secureContext && (
              <button
                type="button"
                onClick={() => window.open(window.location.href, "_blank", "noopener,noreferrer")}
                className={buttonGhost}
              >
                Open full tab (iframes often block cameras)
              </button>
            )}
          </div>
        </section>
      )}

      {/* Workspace: unobstructed 16:9 canvas + right-hand rails */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 space-y-4">
          <div className="surface-card rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-token flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums-mono">
                <span className="font-sans font-semibold text-xs">{activeCamera?.name ?? "Primary Feed"}</span>
                <span className="text-secondary-token">FPS <strong className="text-primary-token">{telemetry.fps.toFixed(1)}</strong></span>
                <span className="text-secondary-token">Latency <strong className="text-primary-token">{telemetry.latencyMs} ms</strong></span>
                <span className="text-secondary-token">Objects <strong className="text-primary-token">{telemetry.counts.total}</strong></span>
                <span className="text-secondary-token">Peak <strong className="text-cyan-500 dark:text-cyan-400">{telemetry.peakSpeedKmh.toFixed(1)} km/h</strong></span>
                <span className="text-secondary-token">
                  Logged <strong className="text-primary-token">{eventsLogged}</strong>
                </span>
                {sourceMode === "webcam" && (
                  <Chip tone={videoReady ? "emerald" : "amber"}>
                    <Camera className="h-3 w-3" aria-hidden="true" />
                    {videoReady ? "CAMERA FRAMES LIVE" : "WAITING FOR CAMERA"}
                  </Chip>
                )}
                {(
                  <Chip
                    tone={
                      detectorStatus === "ready"
                        ? "cyan"
                        : detectorStatus === "unavailable"
                        ? "red"
                        : "amber"
                    }
                  >
                    <Cpu className="h-3 w-3" aria-hidden="true" />
                    DETECTOR {detectorStatus.toUpperCase()}
                  </Chip>
                )}
                {sourceMode === "bridge" && (
                  <Chip tone={bridgeStatus === "live" ? "emerald" : "red"}>
                    <Radio className="h-3 w-3" aria-hidden="true" />
                    {bridgeStatus === "live" ? "CCTV FRAMES LIVE" : "NO CCTV FRAMES"}
                  </Chip>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1.5">
<label className="inline-flex items-center gap-1.5 text-secondary-token cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoLog}
                    onChange={(event) => setAutoLog(event.target.checked)}
                    className="rounded accent-cyan-500"
                  />
                  Auto-log alerts, ANPR &amp; evidence
                </label>
              </div>
            </div>

            <div className="relative aspect-video w-full bg-slate-950">
              <canvas ref={canvasRef} width={960} height={540} className="block h-full w-full object-contain" />

              {/* Overlay only when no real frames are flowing — never covers video. */}
              {showConnectOverlay && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/85 px-6 text-center">
                  <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-500/40 bg-cyan-500/10">
                    <Camera className="h-7 w-7 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                  </span>
                  <div className="space-y-1">
                    <p className="text-sm font-bold">No camera connected</p>
                    <p className="text-xs text-secondary-token max-w-md leading-relaxed">
                      Press <strong className="text-primary-token">Connect Laptop Camera</strong> above and allow the
                      browser permission prompt. Real frames appear here immediately; detection boxes follow once the
                      model finishes loading.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void startWebcam(deviceId || undefined, facingMode, resolution)}
                    disabled={!secureContext}
                    className={buttonPrimary}
                  >
                    <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                    Connect Laptop Camera
                  </button>
                  <p className="tabular-nums-mono text-[10px] text-muted-token">
                    {devices.length} video device{devices.length === 1 ? "" : "s"} detected ·{" "}
                    {secureContext ? "secure context ok" : "needs HTTPS / localhost"}
                  </p>
                </div>
              )}
            </div>

            <div className="px-4 py-3 border-t border-token grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
              {[
                { label: "People", icon: Users, value: telemetry.counts.people, tone: "text-emerald-500 dark:text-emerald-400" },
                { label: "Cars", icon: Car, value: telemetry.counts.cars, tone: "text-cyan-500 dark:text-cyan-400" },
                {
                  label: "Bikes/Moto",
                  icon: Bike,
                  value: telemetry.counts.motorcycles + telemetry.counts.bicycles,
                  tone: "text-amber-500 dark:text-amber-400",
                },
                { label: "Heavy", icon: Truck, value: telemetry.counts.trucks, tone: "text-sky-500 dark:text-sky-400" },
                {
                  label: "Unique IDs",
                  icon: Activity,
                  value: telemetry.uniquePeople + telemetry.uniqueVehicles,
                  tone: "text-primary-token",
                },
                {
                  label: "Active Alerts",
                  icon: ShieldAlert,
                  value: telemetry.violations.length,
                  tone: telemetry.violations.length > 0 ? "text-red-500 dark:text-red-400" : "text-emerald-500 dark:text-emerald-400",
                },
              ].map((tile) => (
                <div key={tile.label} className="surface-elevated rounded-lg py-2 px-1.5">
                  <div className="flex items-center justify-center gap-1 text-[10px] text-secondary-token">
                    <tile.icon className="w-3 h-3" aria-hidden="true" />
                    {tile.label}
                  </div>
                  <p className={`tabular-nums-mono text-base font-bold mt-0.5 ${tile.tone}`}>{tile.value}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <ComplianceGauge label="Overall Ethical & Safety" value={telemetry.overallPct} subtitle="Weighted live index" />
            <ComplianceGauge
              label="PPE & Safety Wear"
              value={telemetry.ppePct}
              subtitle={`${telemetry.ppeSummary.compliantWorkers}/${telemetry.ppeSummary.workersDetected} workers verified`}
            />
            <ComplianceGauge label="Road & Speed Rules" value={telemetry.roadSpeedPct} subtitle={`Limit ${speedLimit} km/h`} />
            <ComplianceGauge
              label="Movement & Hazards"
              value={(telemetry.movementEthicsPct + telemetry.hazardSafetyPct) / 2}
              subtitle="Street ethics + perimeters"
            />
          </div>
        </div>

        <div className="xl:col-span-4 space-y-4">
          <div className="surface-card rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-red-500 dark:text-red-400" aria-hidden="true" />
                Live Violation Feed
              </h2>
              <button type="button" onClick={() => onNavigate("incidents")} className="text-[11px] font-semibold text-cyan-500 dark:text-cyan-400 hover:underline">
                Open operations →
              </button>
            </div>

            {telemetry.violations.length === 0 ? (
              <Banner tone="success">All monitored road, PPE, speed, ANPR and ethical rules are currently compliant.</Banner>
            ) : (
              <ul className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
                {telemetry.violations.slice(0, 7).map((violation, index) => (
                  <li
                    key={`${violation.violationType}-${violation.trackId}-${index}`}
                    className="surface-elevated rounded-lg p-2.5 space-y-1 border-l-2"
                    style={{ borderLeftColor: violation.severity === "CRITICAL" ? "#ef4444" : "#f59e0b" }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-bold leading-snug">{violation.title}</span>
                      <SeverityBadge severity={violation.severity} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-secondary-token">
                      <span className="tabular-nums-mono">Track #{violation.trackId}</span>
                      {violation.speedKmh !== undefined && (
                        <span className="tabular-nums-mono font-semibold text-red-500 dark:text-red-400">
                          {violation.speedKmh.toFixed(1)} km/h
                        </span>
                      )}
                      {violation.speedLimitKmh !== undefined && (
                        <span className="tabular-nums-mono">limit {violation.speedLimitKmh}</span>
                      )}
                      {violation.licensePlate && <Chip tone="cyan">ANPR {violation.licensePlate}</Chip>}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="pt-2 border-t border-token space-y-2">
              <TelemetryBar label="Movement & Street Ethics" value={telemetry.movementEthicsPct} />
              <TelemetryBar label="Construction Hazard Safety" value={telemetry.hazardSafetyPct} />
            </div>
          </div>

          <div className="surface-card rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Activity className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                Detection History
              </h2>
              <span className="tabular-nums-mono text-[10px] text-muted-token">{history.length} tracks</span>
            </div>
            {history.length === 0 ? (
              <EmptyState title="Awaiting detections" hint="Enable a live camera, upload a file, or start the CCTV bridge." />
            ) : (
              <ul className="space-y-1.5 max-h-[250px] overflow-y-auto pr-1">
                {history.map((item) => (
                  <li key={item.key} className="surface-elevated rounded-lg px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold uppercase">{item.label}</span>
                        <span className="tabular-nums-mono text-cyan-500 dark:text-cyan-400">#{item.trackId}</span>
                        <span className="tabular-nums-mono text-muted-token">{Math.round(item.confidence * 100)}%</span>
                        {item.plate && <Chip tone="cyan">{item.plate}</Chip>}
                      </div>
                      {item.violation && (
                        <p className="text-[10px] text-red-500 dark:text-red-400 truncate mt-0.5">{item.violation}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      {item.speedKmh > 0.5 && (
                        <div className="tabular-nums-mono font-semibold">{item.speedKmh.toFixed(0)} km/h</div>
                      )}
                      <div className="tabular-nums-mono text-[10px] text-muted-token">{item.time}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="surface-card rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <ScanText className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                Number Plate Detection (ANPR)
              </h2>
              <Chip tone={anprEnabled ? "cyan" : "amber"}>AUTO {anprEnabled ? "ON" : "OFF"}</Chip>
            </div>

            {plateScan ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center rounded border border-amber-400/50 bg-slate-900 px-3 py-1.5 font-mono text-base font-bold tracking-[0.18em] text-amber-300">
                    {plateScan.plate}
                  </span>
                  <Chip tone={plateScan.confidence >= 0.8 ? "emerald" : "amber"}>
                    {Math.round(plateScan.confidence * 100)}% OCR
                  </Chip>
                </div>
                {plateScan.crop && (
                  // Cropped from the live canvas as a data: URL — not optimisable by next/image.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={plateScan.crop}
                    alt={`Plate crop for ${plateScan.plate}`}
                    className="w-full h-20 object-contain rounded-lg border border-token bg-slate-950"
                  />
                )}
                <p className="tabular-nums-mono text-[10px] text-muted-token">
                  Track #{plateScan.trackId}
                  {plateScan.speedKmh > 0.5 ? ` · ${plateScan.speedKmh.toFixed(1)} km/h` : ""} · {plateScan.at}
                </p>
                <button type="button" onClick={() => void savePlateRead()} className={`${buttonPrimary} w-full`}>
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  Save to ANPR Ledger
                </button>
              </div>
            ) : (
              <p className="text-[11px] text-secondary-token leading-relaxed">
                Press <strong className="text-primary-token">Scan Number Plate</strong> to OCR the largest vehicle in
                the current frame. Plates are also read automatically during overspeed, red-light, wrong-way and
                swerving violations when ANPR is on.
              </p>
            )}

            {plateMessage && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 leading-relaxed">{plateMessage}</p>
            )}
          </div>

          <div className="surface-card rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                Evidence Library
              </h2>
              <span className="tabular-nums-mono text-[10px] text-muted-token">{captures.length} saved</span>
            </div>

            {lastShot && (
              <figure className="space-y-1">
                {/* Canvas snapshot data: URL — next/image cannot optimise data URIs. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lastShot.url} alt={lastShot.caption} className="w-full h-28 object-cover rounded-lg border border-token" />
                <figcaption className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="text-secondary-token truncate">{lastShot.caption}</span>
                  <a href={lastShot.url} download={`${lastShot.fileBase}.jpg`} className="inline-flex items-center gap-1 text-cyan-500 dark:text-cyan-400 font-semibold hover:underline shrink-0">
                    <Download className="w-3 h-3" aria-hidden="true" />
                    Save
                  </a>
                </figcaption>
              </figure>
            )}

            {captures.length === 0 ? (
              <EmptyState title="No persisted evidence yet" hint="Critical and high alerts auto-save thumbnails here." />
            ) : (
              <ul className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                {captures.slice(0, 8).map((capture) => (
                  <li key={capture.id} className="surface-elevated rounded-lg p-2 flex items-center gap-2">
                    {/* Stored evidence is a data: URL — next/image cannot optimise it. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={capture.dataUrl} alt={capture.caption} className="w-14 h-10 object-cover rounded border border-token shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold truncate">{capture.caption}</p>
                      <div className="flex flex-wrap items-center gap-1 text-[10px] text-muted-token">
                        <span className="tabular-nums-mono">{capture.sizeKb} KB</span>
                        <span>·</span>
                        <span>{capture.kind.replace("_", " ")}</span>
                        {capture.licensePlate && <Chip tone="cyan">{capture.licensePlate}</Chip>}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={capture.dataUrl}
                        download={`vigilai-${capture.kind}-${capture.id}.jpg`}
                        aria-label={`Download capture ${capture.id}`}
                        className="p-1.5 rounded hover:bg-slate-500/15"
                      >
                        <Download className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400" />
                      </a>
                      {isAdmin && (
                        <button
                          type="button"
                          aria-label={`Delete capture ${capture.id}`}
                          onClick={() => void deleteCapture(capture.id)}
                          className="p-1.5 rounded hover:bg-red-500/15 text-muted-token hover:text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="surface-card rounded-xl p-4 space-y-2 text-[11px]">
            <h2 className="text-xs font-bold flex items-center gap-2">
              <Cpu className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
              Active Pipeline
            </h2>
            <p className="text-secondary-token leading-relaxed">
              {settings?.activeModel ?? "YOLOE-26n Open-Vocab + WebGL COCO-SSD"} · confidence{" "}
              {Math.round((settings?.confidenceThreshold ?? 0.32) * 100)}% · image size{" "}
              {settings?.inferenceSize ?? 640}px · PPE model status{" "}
              <strong className="text-primary-token">{settings?.ppeModelStatus ?? "hybrid_cv_active"}</strong>.
            </p>
            <p className="text-muted-token flex items-start gap-1.5">
              <WifiOff className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              Live camera, uploaded media and CCTV bridge frames all use real inference exclusively — no synthetic tracks are ever generated.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
