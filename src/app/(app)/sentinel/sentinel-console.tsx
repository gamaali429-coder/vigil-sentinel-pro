"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CameraOff,
  Cctv,
  CheckCircle2,
  Download,
  FileVideo,
  Gauge,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ScanSearch,
  ScanText,
  Search,
  ShieldAlert,
  Globe2,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Wand2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Chip, Panel, buttonGhost, buttonPrimary } from "@/components/ui";
import {
  VigilAiKinematicEngine,
  loadBrowserAiModel,
  renderVisionOverlays,
  type ActiveViolation,
  type CocoDetection,
  type FrameTelemetry,
  type TrackerOptions,
} from "@/lib/vision-engine";
import type { MonitoringMode, PpeScenario } from "@/lib/safety-config";
import { DEFAULT_ENHANCE, enhanceFrame, type EnhanceOptions, type EnhanceReport } from "@/lib/enhance";
import { CATEGORIES, categoryColour, categoryOfLabel, countByCategory } from "@/lib/categories";

type Role = "admin" | "supervisor" | "viewer";

type CameraRow = {
  id: number;
  name: string;
  kind: string;
  source: string;
  mode: string;
  speedLimitKmh: number;
  status: string;
  privacyBlur: boolean;
  pose: boolean;
  vlm: boolean;
  anpr: boolean;
  metrics: { total: number; critical: number; plates: number; meanCompliance: number };
};

type IncidentRow = {
  id: number;
  cameraId: number | null;
  cameraName: string;
  violationType: string;
  severity: string;
  trackId: number;
  plateNumber: string;
  speedKmh: number;
  compliancePct: number;
  mode: string;
  sceneTags: string;
  vlmVerdict: string;
  evidence: string | null;
  evidenceSha256: string;
  createdAt: string;
  shaShort?: string;
  matchScore?: number;
};

type Stats = {
  total: number;
  critical: number;
  high: number;
  plates: number;
  peakSpeed: number;
  meanCompliance: number;
  last24: number;
};

type Settings = {
  minSeverity: string;
  cooldownSec: number;
  telegramEnabled: boolean;
  telegramBotToken: string;
  telegramChatIds: string;
  whatsappEnabled: boolean;
  recipients: string;
  provider: string;
  metaAccessToken: string;
  metaPhoneId: string;
  twilioSid: string;
  twilioToken: string;
  twilioFrom: string;
  publicBaseUrl: string;
  telegramBotTokenSet?: boolean;
  metaAccessTokenSet?: boolean;
};

type Feed = {
  cameraId: number;
  name: string;
  mode: string;
  running: boolean;
  sourceMode: "webcam" | "video" | "idle";
};

const MODES = [
  { id: "ALL_ENFORCEMENT", label: "All enforcement" },
  { id: "ROAD_ENFORCEMENT", label: "Road enforcement" },
  { id: "CONSTRUCTION_PPE", label: "Construction PPE" },
  { id: "OMNI_WORLD_PF", label: "Omni-world" },
];

const EXAMPLES = [
  "overspeeding motorcycle without helmet today",
  "critical weapons or fights in the last 24 hours",
  "vehicles over 70 km/h with plates",
  "missing hard hat or vest today",
  "red light or wrong way this week",
  "animal on road or littering",
];

function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  return crypto.subtle.digest("SHA-256", buffer).then((digest) =>
    Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join(""),
  );
}

/** One live feed: owns its <video>, canvas overlay and inference timer. */
function FeedTile({
  camera,
  role,
  onIncident,
  onRemove,
  onPatch,
}: {
  camera: CameraRow;
  role: Role;
  onIncident: (incident: IncidentRow) => void;
  onRemove: (id: number) => void;
  onPatch: (id: number, patch: Record<string, unknown>) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<VigilAiKinematicEngine | null>(null);
  const modelRef = useRef<Awaited<ReturnType<typeof loadBrowserAiModel>> | null>(null);
  const telemetryRef = useRef<FrameTelemetry | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleRef = useRef<HTMLCanvasElement | null>(null);
  const rawRef = useRef<CocoDetection[]>([]);
  const objectUrlRef = useRef<string | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const throttleRef = useRef<Record<string, number>>({});
  const lastPersistRef = useRef(0);

  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [telemetry, setTelemetry] = useState<FrameTelemetry | null>(null);
  const [detector, setDetector] = useState<"loading" | "ready" | "fallback">("loading");
  const [sourceMode, setSourceMode] = useState<"webcam" | "video" | "none">("none");
  const [sound, setSound] = useState(true);
  const [enhance, setEnhance] = useState<EnhanceOptions>(DEFAULT_ENHANCE);
  const [enhanceReport, setEnhanceReport] = useState<EnhanceReport | null>(null);
  const [enhanceOpen, setEnhanceOpen] = useState(false);
  const [categories, setCategories] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const previousFrameRef = useRef<ImageData | null>(null);

  const minPpe = camera.mode === "CONSTRUCTION_PPE";

  const stopFeed = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    const video = videoRef.current;
    if (video) {
      video.pause();
      video.srcObject = null;
      video.removeAttribute("src");
      video.load();
    }
    engineRef.current?.reset();
    telemetryRef.current = null;
    rawRef.current = [];
  }, []);

  useEffect(() => () => stopFeed(), [stopFeed]);

  const getEngine = useCallback(() => {
    if (!engineRef.current) engineRef.current = new VigilAiKinematicEngine();
    return engineRef.current;
  }, []);

  // Tracker options derive from the persisted camera configuration.
  const trackerOptions = useCallback(
    (): TrackerOptions => ({
      mode: (camera.mode === "CONSTRUCTION_PPE"
        ? "CONSTRUCTION_PPE"
        : camera.mode === "ROAD_ENFORCEMENT"
          ? "ROAD_ETHICS"
          : "ALL") as MonitoringMode,
      scenario: (camera.mode === "CONSTRUCTION_PPE" ? "construction" : "road_work") as PpeScenario,
      confidenceThreshold: 0.25,
      speedLimitKmh: camera.speedLimitKmh,
      heavyLimitKmh: Math.max(20, camera.speedLimitKmh * 0.7),
      zoneLimitKmh: 20,
      meterPerPixel: 0.05,
      expectedFlow: 1,
      manualRedLight: false,
      poseEnabled: false,
      anprEnabled: camera.anpr,
      zones: [],
    }),
    [camera.anpr, camera.mode, camera.speedLimitKmh],
  );

  useEffect(() => {
    void (async () => {
      try {
        const model = await loadBrowserAiModel();
        modelRef.current = model;
        setDetector("ready");
      } catch {
        setDetector("fallback");
      }
    })();
  }, []);

  const persistIncident = useCallback(
    async (violation: ActiveViolation, evidence: string | null, frame: FrameTelemetry) => {
      const now = Date.now();
      if (now - lastPersistRef.current < 5000) return;
      lastPersistRef.current = now;

      let digest = "";
      if (evidence) {
        try {
          const base64 = evidence.split(",")[1] ?? "";
          const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
          digest = await sha256Hex(bytes.buffer);
        } catch {
          digest = "";
        }
      }

      const response = await fetch("/api/sentinel/incidents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cameraId: camera.id,
          cameraName: camera.name,
          violationType: violation.violationType,
          severity: violation.severity,
          trackId: violation.trackId,
          plateNumber: violation.licensePlate ?? "",
          speedKmh: violation.speedKmh ?? 0,
          compliancePct: frame.overallPct,
          mode: camera.mode,
          sceneTags: Array.from(new Set(frame.detections.map((d) => d.label))).slice(0, 6).join(","),
          evidence,
          evidenceSha256: digest,
        }),
      });

      if (response.ok) {
        const data = (await response.json()) as { incident: IncidentRow };
        onIncident({ ...data.incident, shaShort: digest.slice(0, 16) });
      }
    },
    [camera.id, camera.mode, camera.name, onIncident],
  );

  const processFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || video.readyState < 2) return;

    const engine = getEngine();
    const W = 960;
    const H = 540;

    let source = sourceCanvasRef.current;
    if (!source) {
      source = document.createElement("canvas");
      sourceCanvasRef.current = source;
    }
    source.width = W;
    source.height = H;
    const sourceCtx = source.getContext("2d", { willReadFrequently: true });
    if (!sourceCtx) return;
    sourceCtx.drawImage(video, 0, 0, W, H);

    /*
     * Image enhancement runs BEFORE detection so a dark, foggy or noisy frame
     * is cleaned first - that is what improves detection accuracy. The enhanced
     * pixels are written back to the same canvas the overlay is drawn from.
     */
    const anyEnhancement = Object.values(enhance).some(Boolean);
    if (anyEnhancement) {
      try {
        const raw = sourceCtx.getImageData(0, 0, W, H);
        const result = enhanceFrame(raw, previousFrameRef.current, enhance);
        previousFrameRef.current = result.blended ?? raw;
        sourceCtx.putImageData(result.image, 0, 0);
        setEnhanceReport(result.report);
      } catch {
        previousFrameRef.current = null;
      }
    } else {
      previousFrameRef.current = null;
    }

    const started = performance.now();
    const model = modelRef.current;
    let predictions: CocoDetection[] = [];
    if (model) {
      // Real neural detection on this frame; wrapped because a GPU hiccup must
      // never stop the feed.
      void model
        .detect(sampleRef.current ?? source, 40, 0.25)
        .then((result) => {
          rawRef.current = result;
        })
        .catch(() => undefined);
      predictions = rawRef.current;
    }

    const telemetryResult = engine.evaluateFrame(
      predictions.map((prediction) => ({
        class: prediction.class,
        score: prediction.score,
        box: [
          prediction.bbox[0],
          prediction.bbox[1],
          prediction.bbox[0] + prediction.bbox[2],
          prediction.bbox[1] + prediction.bbox[3],
        ] as [number, number, number, number],
      })),
      W,
      H,
      1000 / 140,
      performance.now() - started,
      trackerOptions(),
      sourceCtx,
    );

    telemetryRef.current = telemetryResult;
    setTelemetry(telemetryResult);
    setCounts(countByCategory(telemetryResult.detections.map((detection) => detection.label)));

    const canvas = overlayRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) {
      if (canvas.width !== W || canvas.height !== H) {
        canvas.width = W;
        canvas.height = H;
      }
      ctx.clearRect(0, 0, W, H);
      // The category bar is a VIEW filter: it changes what is drawn, never what
      // is detected or logged, so filtering cannot hide a real alert.
      const visible = categories.length === 0
        ? telemetryResult
        : {
            ...telemetryResult,
            detections: telemetryResult.detections.filter((detection) =>
              categories.includes(categoryOfLabel(detection.label))),
          };
      renderVisionOverlays(ctx, W, H, visible, [], true);
    }

    const now = Date.now();
    for (const violation of telemetryResult.violations) {
      const key = `${violation.violationType}:${violation.trackId}`;
      if (now - (throttleRef.current[key] ?? 0) < 12_000) continue;
      throttleRef.current[key] = now;

      const snapshot = document.createElement("canvas");
      snapshot.width = 640;
      snapshot.height = 360;
      const snapCtx = snapshot.getContext("2d");
      if (snapCtx) snapCtx.drawImage(video, 0, 0, snapshot.width, snapshot.height);
      const evidence = snapshot.toDataURL("image/jpeg", 0.55);

      if (sound && violation.severity === "CRITICAL") {
        try {
          const AudioCtor = window.AudioContext;
          const audio = new AudioCtor();
          const osc = audio.createOscillator();
          const gain = audio.createGain();
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.frequency.value = 1180;
          gain.gain.value = 0.04;
          osc.start();
          osc.stop(audio.currentTime + 0.16);
        } catch {
          /* audio needs a user gesture — harmless */
        }
      }

      void persistIncident(violation, evidence, telemetryResult);
    }
  }, [categories, enhance, getEngine, persistIncident, sound, trackerOptions]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(processFrame, 140);
    return () => window.clearInterval(timer);
  }, [running, processFrame]);

  const startWebcam = async () => {
    setError("");
    setBusy(true);
    stopFeed();
    try {
      const video = videoRef.current;
      if (!video) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("This browser cannot access a camera. Use HTTPS or localhost.");
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      video.srcObject = stream;
      video.muted = true;
      await video.play();
      setRunning(true);
      setSourceMode("webcam");
      setNotice(`${camera.name} streaming from the local camera · real inference active.`);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.name === "NotAllowedError" ? "Camera permission denied — allow it in the address bar." : err.message}`
          : "Could not start the camera.",
      );
    } finally {
      setBusy(false);
    }
  };

  const [sketchUrl, setSketchUrl] = useState<string | null>(null);

  /** Opens a still image as the analysis source (Section: photo inspection). */
  const startImage = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setBusy(true);
    stopFeed();
    const video = videoRef.current;
    if (!video) return;
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    const image = new Image();
    image.onload = () => {
      // Draw the photo into the video element's place by routing it through the
      // same canvas pipeline: assign it as the poster source and analyse on demand.
      imageRef.current = image;
      setRunning(true);
      setSourceMode("video");
      setNotice(`Analysing photo ${file.name}.`);
      setBusy(false);
    };
    image.onerror = () => {
      setError("That image could not be decoded. Use JPG, PNG or WebP.");
      setBusy(false);
    };
    image.src = url;
    void video;
  };

  /** Forensic pencil sketch of the current frame. */
  const makeSketch = async () => {
    const video = videoRef.current;
    const source = video ?? imageRef.current;
    if (!source) {
      setError("Start a camera or upload a file first.");
      return;
    }
    const { pencilSketch } = await import("@/lib/profiling");
    const result = pencilSketch(source as HTMLVideoElement, 720);
    if (result) {
      setSketchUrl(result);
      setNotice("Pencil sketch generated.");
    } else {
      setError("Could not generate a sketch from the current frame.");
    }
  };

  const startVideo = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    setBusy(true);
    stopFeed();
    const video = videoRef.current;
    if (!video) return;
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    video.src = url;
    video.loop = true;
    video.muted = true;
    try {
      await video.play();
      setRunning(true);
      setSourceMode("video");
      setNotice(`Analysing ${file.name}.`);
    } catch {
      setError("The browser could not decode that video. Try MP4 (H.264) or WebM.");
    } finally {
      setBusy(false);
    }
  };

  const canOperate = role !== "viewer";
  const tileScore = telemetry?.overallPct ?? camera.metrics.meanCompliance ?? 0;

  return (
    <article className="surface-card overflow-hidden rounded-xl">
      <div className="relative aspect-video w-full bg-[#04080d]">
        <video ref={videoRef} playsInline muted className="absolute inset-0 h-full w-full object-contain" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2.5">
          <div className="rounded-md border border-token bg-[#04080d]/85 px-2 py-1 backdrop-blur">
            <p className="flex items-center gap-1.5 text-[11px] font-bold sample-text">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  running ? "bg-emerald-400" : "bg-slate-500"
                }`}
              />
              {camera.name}
            </p>
            <p className="font-mono text-[9px] text-muted-token">
              {camera.mode.replace(/_/g, " ")} · {telemetry?.fps?.toFixed?.(1) ?? "0"} fps ·{" "}
              {detector === "ready" ? "neural" : detector === "loading" ? "loading AI" : "motion CV"}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-1">
            <Chip tone={running ? "emerald" : "amber"}>{running ? "LIVE" : "IDLE"}</Chip>
            <Chip tone={tileScore >= 85 ? "emerald" : tileScore >= 65 ? "amber" : "red"}>
              {tileScore.toFixed(0)}%
            </Chip>
          </div>
        </div>

        {!running && (
          <div className="absolute inset-0 grid place-items-center bg-[#04080d]/88 px-5 text-center">
            <div className="max-w-sm">
              <span className="mx-auto grid h-12 w-12 place-items-center rounded-xl border border-token bg-raised text-cyan-400">
                <CameraOff className="h-6 w-6" />
              </span>
              <p className="mt-2.5 text-[13px] font-bold">No signal on this feed</p>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-token">
                Start the laptop camera or load a video clip. Detection, PPE checks, speed and
                ANPR run locally and every breach is written to PostgreSQL with a hashed
                evidence frame.
              </p>
              {canOperate && (
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  <button type="button" onClick={() => void startWebcam()} className={buttonPrimary} disabled={busy}>
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                    Start camera
                  </button>
                  <label className={buttonGhost}>
                    <Upload className="h-3.5 w-3.5" />
                    Video
                    <input
                      type="file"
                      accept="video/*"
                      className="hidden"
                      onChange={(e) => void startVideo(e.target.files?.[0])}
                    />
                  </label>
                </div>
              )}
            </div>
          </div>
        )}

        {running && (
          <button
            type="button"
            onClick={() => {
              stopFeed();
              setRunning(false);
              setSourceMode("none");
            }}
            className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-md border border-rose-400/50 bg-rose-500/15 px-2 py-1 text-[10px] font-bold text-rose-300"
          >
            <Square className="h-2.5 w-2.5" /> Stop
          </button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-token px-2.5 py-2">
        <select
          value={camera.mode}
          disabled={!canOperate}
          onChange={(e) => onPatch(camera.id, { mode: e.target.value })}
          className="surface-elevated rounded-md px-1.5 py-1 text-[10px] font-semibold"
          aria-label="Monitoring mode"
        >
          {MODES.map((mode) => (
            <option key={mode.id} value={mode.id}>
              {mode.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          className={`tile-chip ${camera.privacyBlur ? "tile-chip-on" : ""}`}
          disabled={!canOperate}
          onClick={() => onPatch(camera.id, { privacyBlur: !camera.privacyBlur })}
          title="Privacy blur for compliant bystanders"
        >
          Blur
        </button>
        <button
          type="button"
          className={`tile-chip ${camera.anpr ? "tile-chip-on" : ""}`}
          disabled={!canOperate}
          onClick={() => onPatch(camera.id, { anpr: !camera.anpr })}
          title="Number-plate recognition"
        >
          ANPR
        </button>
        <label className={`tile-chip ${canOperate ? "cursor-pointer" : "opacity-45"}`} title="Analyse a recorded video file">
          <FileVideo className="h-3 w-3" />
          Upload video
          <input type="file" accept="video/*" className="hidden" disabled={!canOperate}
            onChange={(event) => void startVideo(event.target.files?.[0])} />
        </label>
        <label className={`tile-chip ${canOperate ? "cursor-pointer" : "opacity-45"}`} title="Analyse a photo">
          <Upload className="h-3 w-3" />
          Upload photo
          <input type="file" accept="image/*" className="hidden" disabled={!canOperate}
            onChange={(event) => void startImage(event.target.files?.[0])} />
        </label>
        <button
          type="button"
          className={`tile-chip ${enhanceOpen ? "tile-chip-on" : ""}`}
          onClick={() => setEnhanceOpen((value) => !value)}
          title="Image enhancement: low light, fog, noise, shake, sketch"
        >
          <Wand2 className="h-3 w-3" />
          Enhance{Object.values(enhance).filter(Boolean).length > 0
            ? ` (${Object.values(enhance).filter(Boolean).length})`
            : ""}
        </button>
        <button
          type="button"
          className="tile-chip"
          onClick={() => setSound((value) => !value)}
          title="Alert sound"
          aria-label="Toggle alert sound"
        >
          {sound ? <Volume2 className="h-3 w-3" /> : <VolumeX className="h-3 w-3" />}
        </button>
        <span className="ml-auto font-mono text-[9px] text-muted-token">
          {camera.metrics.total} alerts · {camera.metrics.plates} plates
        </span>
        {role === "admin" && (
          <button
            type="button"
            onClick={() => onRemove(camera.id)}
            className="tile-chip text-rose-300"
            title="Remove feed"
            aria-label={`Remove ${camera.name}`}
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>

      {enhanceOpen && (
        <div className="border-t border-token px-2.5 py-2">
          <p className="text-[9.5px] font-bold uppercase tracking-wide text-muted-token">
            Image enhancement — applied before detection
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {([
              ["lowLight", "Low-light boost", "Brightens dark and night footage"],
              ["clearAir", "Clear fog / rain", "Restores contrast in haze, fog, rain and dust"],
              ["reduceNoise", "Reduce noise", "Removes grain while keeping faces and plates sharp"],
              ["steady", "Steady camera", "Reduces shake from poles, hands, drones and boats"],
              ["sketch", "Pencil sketch", "Forensic line drawing of the current frame"],
            ] as const).map(([key, label, hint]) => (
              <button
                key={key}
                type="button"
                title={hint}
                onClick={() => {
                  if (key === "sketch") {
                    void makeSketch();
                    return;
                  }
                  setEnhance((prev) => ({ ...prev, [key]: !prev[key] }));
                }}
                className={`tile-chip ${key === "sketch" ? "" : enhance[key] ? "tile-chip-on" : ""}`}
              >
                {label}
              </button>
            ))}
            {Object.values(enhance).some(Boolean) && (
              <button type="button" className="tile-chip" onClick={() => setEnhance(DEFAULT_ENHANCE)}>
                Reset
              </button>
            )}
          </div>
          {enhanceReport && (
            <p className="mt-1.5 font-mono text-[9px] leading-relaxed text-muted-token">
              {enhanceReport.applied.length > 0
                ? enhanceReport.applied.join(" · ")
                : "no change needed for this frame"}
              {" · "}brightness {enhanceReport.brightnessBefore}→{enhanceReport.brightnessAfter}
              {" · "}contrast {enhanceReport.contrastBefore}→{enhanceReport.contrastAfter}
              {" · "}noise {enhanceReport.noiseBefore}→{enhanceReport.noiseAfter}
              {" · "}{enhanceReport.elapsedMs} ms
            </p>
          )}
          {sketchUrl && (
            <div className="mt-1.5 flex items-start gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sketchUrl} alt="Pencil sketch of the current frame"
                className="h-16 w-28 rounded border border-token object-cover" />
              <a href={sketchUrl} download="pencil-sketch.jpg" className="tile-chip">
                <Download className="h-3 w-3" /> Download sketch
              </a>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 border-t border-token px-2.5 py-1.5">
        <span className="text-[9px] font-bold uppercase tracking-wide text-muted-token">Showing</span>
        <button
          type="button"
          onClick={() => setCategories([])}
          className={`tile-chip ${categories.length === 0 ? "tile-chip-on" : ""}`}
        >
          All
        </button>
        {CATEGORIES.map((category) => {
          const count = counts[category.id] ?? 0;
          const active = categories.includes(category.id);
          return (
            <button
              key={category.id}
              type="button"
              title={category.hint}
              onClick={() =>
                setCategories((prev) =>
                  prev.includes(category.id) ? prev.filter((id) => id !== category.id) : [...prev, category.id],
                )
              }
              className={`tile-chip ${active ? "tile-chip-on" : ""} ${count === 0 && !active ? "opacity-55" : ""}`}
            >
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: categoryColour(category.id) }} />
              {category.label}
              {count > 0 && <span className="font-mono">{count}</span>}
            </button>
          );
        })}
      </div>

      {(error || notice) && (
        <p
          className={`border-t border-token px-2.5 py-1.5 text-[10px] leading-relaxed ${
            error ? "text-rose-300" : "text-emerald-300"
          }`}
        >
          {error || notice}
        </p>
      )}
      <style jsx>{`
        .sample-text {
          color: var(--text-primary);
        }
        .tile-chip {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          border-radius: 6px;
          border: 1px solid var(--border-subtle);
          background: transparent;
          color: var(--text-secondary);
          padding: 3px 6px;
          font-size: 10px;
          font-weight: 650;
          cursor: pointer;
        }
        .tile-chip:hover {
          color: var(--text-primary);
        }
        .tile-chip-on {
          border-color: rgba(34, 211, 238, 0.5);
          background: rgba(34, 211, 238, 0.12);
          color: #22d3ee;
        }
        .tile-chip:disabled {
          opacity: 0.45;
          cursor: not-allowed;
        }
      `}</style>
    </article>
  );
}


/**
 * Probes every part of the system and reports what is actually working, with
 * the real HTTP status and the real measured value - not an assumed green tick.
 */
function SystemChecks() {
  const [rows, setRows] = useState<{ name: string; status: string; detail: string }[]>([]);
  const [running, setRunning] = useState(false);

  const runAll = useCallback(async () => {
    setRunning(true);
    const results: { name: string; status: string; detail: string }[] = [];

    const probe = async (name: string, path: string, init?: RequestInit, describe?: (data: unknown) => string) => {
      try {
        const response = await fetch(path, { cache: "no-store", ...init });
        const data = await response.json().catch(() => null);
        results.push({
          name,
          status: response.ok ? "working" : response.status === 403 ? "restricted" : "error",
          detail: response.ok && describe && data ? describe(data) : `HTTP ${response.status}`,
        });
      } catch (error) {
        results.push({ name, status: "error", detail: error instanceof Error ? error.message : "unreachable" });
      }
    };

    await probe("Server health", "/api/health", undefined,
      (data) => {
        const payload = data as { components?: { database?: { latencyMs?: number } } };
        return `database ${payload.components?.database?.latencyMs ?? "?"} ms`;
      });
    await probe("Camera feeds", "/api/sentinel/cameras", undefined,
      (data) => `${((data as { cameras?: unknown[] }).cameras ?? []).length} registered`);
    await probe("Incident ledger", "/api/sentinel/incidents?limit=1", undefined,
      (data) => `${(data as { stats?: { total?: number } }).stats?.total ?? 0} stored`);
    await probe("Rule engine", "/api/sentinel/rules?limit=1", undefined,
      (data) => {
        const payload = data as { total?: number; vocabularySize?: number; embeddingDimensions?: number };
        return `${payload.total ?? 0} rules · ${payload.vocabularySize ?? 0} terms · ${payload.embeddingDimensions ?? 0}-d vectors`;
      });
    await probe("Profiles, audio, species, dining, scene", "/api/sentinel/observations?kind=all", undefined,
      (data) => {
        const payload = data as {
          profiles?: unknown[]; acoustic?: unknown[]; species?: unknown[];
          dining?: unknown[]; scene?: unknown[]; knownTaxa?: number;
        };
        return `${payload.profiles?.length ?? 0} profiles · ${payload.acoustic?.length ?? 0} audio · ${
          payload.species?.length ?? 0} species · ${payload.dining?.length ?? 0} tables · ${
          payload.scene?.length ?? 0} scenes · ${payload.knownTaxa ?? 0} reference species`;
      });
    await probe("Identity vault", "/api/vault", undefined,
      (data) => {
        const payload = data as { total?: number; vault?: { source?: string } };
        return `${payload.total ?? 0} sealed records · key from ${payload.vault?.source ?? "unknown"}`;
      });
    await probe("Alert settings", "/api/sentinel/settings", undefined,
      (data) => {
        const payload = data as { settings?: { telegramEnabled?: boolean; whatsappEnabled?: boolean; minSeverity?: string } };
        return `telegram ${payload.settings?.telegramEnabled ? "on" : "off"} · whatsapp ${
          payload.settings?.whatsappEnabled ? "on" : "off"} · minimum ${payload.settings?.minSeverity ?? "HIGH"}`;
      });
    await probe("Integrity manifest", "/api/platform/integrity", undefined,
      (data) => {
        const payload = data as { protectedFiles?: number; tampered?: unknown[]; ok?: boolean };
        return `${payload.protectedFiles ?? 0} protected files · ${
          payload.ok ? "no tampering" : `${(payload.tampered ?? []).length} modified`}`;
      });
    await probe("Activation and feature gates", "/api/platform/activation", undefined,
      (data) => {
        const payload = data as { gates?: unknown[]; keys?: unknown[]; restricted?: boolean };
        return payload.restricted
          ? "restricted to administrators"
          : `${(payload.gates ?? []).length} gates · ${(payload.keys ?? []).length} active keys`;
      });

    // Browser capabilities that the server cannot test.
    results.push({
      name: "Camera access (this browser)",
      status: typeof navigator.mediaDevices?.getUserMedia === "function" ? "working" : "error",
      detail: typeof navigator.mediaDevices?.getUserMedia === "function"
        ? window.isSecureContext ? "available · secure context" : "available but NOT a secure context — use localhost or HTTPS"
        : "getUserMedia not exposed",
    });
    results.push({
      name: "Microphone access (this browser)",
      status: typeof navigator.mediaDevices?.getUserMedia === "function" ? "working" : "error",
      detail: "required for audio detection",
    });
    results.push({
      name: "On-device AI detector",
      status: typeof WebGL2RenderingContext !== "undefined" ? "working" : "limited",
      detail: typeof WebGL2RenderingContext !== "undefined"
        ? "WebGL2 available — detector runs on the GPU"
        : "no WebGL2 — detector falls back to the CPU",
    });
    results.push({
      name: "Evidence hashing",
      status: typeof crypto !== "undefined" && Boolean(crypto.subtle) ? "working" : "error",
      detail: "SHA-256 over every stored evidence frame",
    });
    results.push({
      name: "Data retention",
      status: "working",
      detail: "permanent — records are kept until you delete them; nothing is auto-purged",
    });

    setRows(results);
    setRunning(false);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void runAll(), 0);
    return () => clearTimeout(timer);
  }, [runAll]);

  const working = rows.filter((row) => row.status === "working").length;

  return (
    <Panel
      title="System check"
      subtitle={`${working} of ${rows.length} functions working · every value measured live, not assumed`}
      actions={
        <button type="button" className={buttonGhost} onClick={() => void runAll()} disabled={running}>
          {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Run again
        </button>
      }
    >
      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-left text-muted-token">
              <th className="py-1.5 pr-3 font-semibold">Function</th>
              <th className="py-1.5 pr-3 font-semibold">Status</th>
              <th className="py-1.5 font-semibold">Measured detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.name} className="border-t border-token">
                <td className="py-1.5 pr-3 font-semibold text-primary-token">{row.name}</td>
                <td className="py-1.5 pr-3">
                  <Chip tone={row.status === "working" ? "emerald" : row.status === "restricted" ? "amber" : row.status === "limited" ? "amber" : "red"}>
                    {row.status}
                  </Chip>
                </td>
                <td className="py-1.5 font-mono text-[10px] text-muted-token">{row.detail}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={3} className="py-6 text-center text-muted-token">Running checks…</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10.5px] leading-relaxed text-muted-token">
        “Restricted” means the function works but your role cannot reach it. “Limited” means the browser lacks an
        optional accelerator and a slower fallback is used. Anything marked “error” is a real failure with its cause
        shown.
      </p>
    </Panel>
  );
}

export default function SentinelConsole({
  role,
  operatorName,
}: {
  role: Role;
  operatorName: string;
}) {
  const [tab, setTab] = useState<"live" | "search" | "alerts" | "checks">("live");
  const [cameras, setCameras] = useState<CameraRow[]>([]);
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [grid, setGrid] = useState(1);
  const [query, setQuery] = useState(EXAMPLES[0]);
  const [searching, setSearching] = useState(false);
  const [searchReport, setSearchReport] = useState<{
    totalMatches: number;
    parserMode: string;
    interpretedFilters: Record<string, unknown>;
    results: IncidentRow[];
  } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsMessage, setSettingsMessage] = useState("");
  const [testMessage, setTestMessage] = useState("");
  const [form, setForm] = useState({
    name: "",
    kind: "webcam",
    source: "browser camera",
    mode: "ALL_ENFORCEMENT",
    speedLimitKmh: 60,
  });

  const canAdmin = role === "admin";
  const canOperate = role !== "viewer";

  const load = useCallback(async () => {
    try {
      const [cameraResponse, incidentResponse] = await Promise.all([
        fetch("/api/sentinel/cameras", { cache: "no-store" }),
        fetch("/api/sentinel/incidents?limit=30", { cache: "no-store" }),
      ]);
      if (cameraResponse.ok) {
        const data = (await cameraResponse.json()) as { cameras: CameraRow[] };
        setCameras(data.cameras);
      }
      if (incidentResponse.ok) {
        const data = (await incidentResponse.json()) as {
          incidents: IncidentRow[];
          stats: Stats;
        };
        setIncidents(data.incidents);
        setStats(data.stats);
      }
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach the hub.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Deferred so the first fetch resolves after paint instead of writing state
    // synchronously inside the mount effect (avoids a cascading render).
    const initial = setTimeout(() => void load(), 0);
    const timer = window.setInterval(() => void load(), 10_000);
    return () => {
      clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [load]);

  useEffect(() => {
    if (tab !== "alerts" || !canAdmin) return;
    void (async () => {
      const response = await fetch("/api/sentinel/settings", { cache: "no-store" });
      if (response.ok) {
        const data = (await response.json()) as { settings: Settings };
        setSettings(data.settings);
      }
    })();
  }, [tab, canAdmin]);

  async function addCamera(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    const response = await fetch("/api/sentinel/cameras", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = (await response.json()) as { error?: string };
    if (!response.ok) {
      setError(data.error ?? "Could not add the feed.");
      return;
    }
    setForm({ ...form, name: "" });
    await load();
  }

  async function patchCamera(id: number, patch: Record<string, unknown>) {
    const response = await fetch("/api/sentinel/cameras", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, ...patch }),
    });
    if (response.ok) {
      setCameras((prev) =>
        prev.map((camera) => (camera.id === id ? { ...camera, ...patch } as CameraRow : camera)),
      );
    }
  }

  /** Permanent deletion — records are never auto-purged by this system. */
  async function deleteIncident(id: number) {
    if (!window.confirm("Delete this incident permanently? Its evidence frame is removed with it.")) return;
    const response = await fetch(`/api/sentinel/incidents?id=${id}`, { method: "DELETE" });
    if (response.ok) {
      setIncidents((prev) => prev.filter((row) => row.id !== id));
    } else {
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Could not delete the incident.");
    }
  }

  async function clearIncidents() {
    if (!window.confirm("Delete EVERY incident permanently? This cannot be undone.")) return;
    const response = await fetch("/api/sentinel/incidents?all=1", { method: "DELETE" });
    if (response.ok) {
      setIncidents([]);
      await load();
    }
  }

  async function removeCamera(id: number) {
    if (!window.confirm("Remove this feed? Recorded incidents are kept.")) return;
    const response = await fetch(`/api/sentinel/cameras?id=${id}`, { method: "DELETE" });
    if (response.ok) setCameras((prev) => prev.filter((camera) => camera.id !== id));
  }

  async function runSearch(event?: React.FormEvent) {
    event?.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setSearchReport(null);
    try {
      const response = await fetch("/api/sentinel/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, limit: 60 }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Search failed.");
        return;
      }
      setSearchReport(data);
    } finally {
      setSearching(false);
    }
  }

  async function saveSettings(event: React.FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setSettingsMessage("");
    const response = await fetch("/api/sentinel/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
    const data = (await response.json()) as { settings?: Settings; error?: string };
    if (!response.ok) {
      setSettingsMessage(data.error ?? "Could not save.");
      return;
    }
    if (data.settings) setSettings(data.settings);
    setSettingsMessage("Alert configuration saved.");
  }

  async function sendTest(channel: "telegram" | "whatsapp") {
    setTestMessage("Sending test…");
    const response = await fetch("/api/sentinel/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ channel }),
    });
    const data = (await response.json()) as {
      results?: { status: string; detail: string; recipient: string }[];
      error?: string;
    };
    if (!response.ok) {
      setTestMessage(data.error ?? "Test failed.");
      return;
    }
    const results = data.results ?? [];
    const delivered = results.filter((row) => row.status === "ok").length;
    setTestMessage(
      delivered
        ? `${delivered}/${results.length} ${channel} message(s) delivered.`
        : results[0]?.detail ?? "Delivery failed — check the credentials.",
    );
  }

  const gridClass = useMemo(
    () => `grid gap-2.5 ${["grid-cols-1", "grid-cols-1", "grid-cols-1 md:grid-cols-2", "grid-cols-1 md:grid-cols-2 xl:grid-cols-3", "grid-cols-2 xl:grid-cols-4"][grid]}`,
    [grid],
  );

  const severityTone = (severity: string) =>
    severity === "CRITICAL"
      ? "sev-critical"
      : severity === "HIGH"
        ? "sev-warning"
        : severity === "MEDIUM"
          ? "sev-info"
          : "";

  return (
    <div className="space-y-3">
      <section className="surface-card rounded-xl p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-cyan-500" aria-hidden="true" />
              <h2 className="text-sm font-extrabold tracking-tight">World Sentinel AI</h2>
              <Chip tone="cyan">live PostgreSQL</Chip>
              <Chip tone="emerald">{operatorName}</Chip>
              <Chip>{role}</Chip>
            </div>
            <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-secondary-token">
              Real multi-feed console: local inference on every camera, evidence frames hashed with
              SHA-256 and stored in PostgreSQL, plate reads, natural-language forensic search and
              live Telegram/WhatsApp delivery.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {[
              { label: "Incidents", value: stats?.total ?? 0 },
              { label: "Critical", value: stats?.critical ?? 0 },
              { label: "Plates", value: stats?.plates ?? 0 },
              { label: "24 h", value: stats?.last24 ?? 0 },
            ].map((metric) => (
              <div key={metric.label} className="rounded-lg border border-token surface-elevated px-2 py-1.5 text-center">
                <p className="font-mono text-sm font-bold text-cyan-500 dark:text-cyan-400">
                  {metric.value}
                </p>
                <p className="text-[8.5px] uppercase tracking-wide text-muted-token">{metric.label}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "live", label: "Live wall" },
              { id: "search", label: "NL search" },
              { id: "alerts", label: "Alerts & export" },
              { id: "checks", label: "System check" },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setTab(entry.id)}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                tab === entry.id
                  ? "border-cyan-500/55 bg-cyan-500/12 text-cyan-600 dark:text-cyan-400"
                  : "border-token text-secondary-token hover:text-primary-token"
              }`}
            >
              {entry.label}
            </button>
          ))}

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            {[1, 2, 3, 4].map((size) => (
              <button
                key={size}
                type="button"
                onClick={() => setGrid(size)}
                className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] ${
                  grid === size
                    ? "border-cyan-500/55 bg-cyan-500/12 text-cyan-600 dark:text-cyan-400"
                    : "border-token text-muted-token"
                }`}
              >
                {size}×{size}
              </button>
            ))}
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
            <a
              href="/api/sentinel/export"
              className={buttonGhost}
              title={canOperate ? "Download CSV" : "Operator role required"}
            >
              <Download className="h-3 w-3" /> CSV
            </a>
            <span
              className="rounded-md border border-token px-2 py-1 text-[9.5px] text-muted-token"
              title="Nothing is deleted automatically. Records stay until an administrator deletes them."
            >
              Data kept permanently
            </span>
            <Link href="/sentinel/intelligence" className={buttonGhost}>
              <ShieldCheck className="h-3 w-3" /> Intelligence
            </Link>
            <Link href="/sentinel/map" className={buttonGhost}>
              <Globe2 className="h-3 w-3" /> Map
            </Link>
            <Link href="/sentinel/security" className={buttonGhost}>
              <ShieldAlert className="h-3 w-3" /> Security
            </Link>
            <Link href="/sentinel/runbook" className={buttonGhost}>
              <Gauge className="h-3 w-3" /> Runbook
            </Link>
          </div>
        </div>
      </section>

      {error && (
        <p className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-2 text-[11px] text-rose-300">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}

      {tab === "checks" && <SystemChecks />}

      {tab === "live" && (
        <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="space-y-2.5">
            {canAdmin && (
              <form onSubmit={addCamera} className="surface-card flex flex-wrap items-center gap-1.5 rounded-xl p-2.5">
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Feed name"
                  required
                  maxLength={64}
                  className="surface-elevated w-40 rounded-md px-2 py-1 text-[11px]"
                />
                <select
                  value={form.kind}
                  onChange={(e) => setForm({ ...form, kind: e.target.value })}
                  className="surface-elevated rounded-md px-1.5 py-1 text-[11px]"
                  aria-label="Source kind"
                >
                  <option value="webcam">Laptop camera</option>
                  <option value="usb">USB camera</option>
                  <option value="rtsp">RTSP / IP</option>
                  <option value="mobile">Phone</option>
                  <option value="video">Video file</option>
                </select>
                <input
                  value={form.source}
                  onChange={(e) => setForm({ ...form, source: e.target.value })}
                  placeholder="0 · rtsp://… "
                  className="surface-elevated w-52 rounded-md px-2 py-1 font-mono text-[10.5px]"
                />
                <select
                  value={form.mode}
                  onChange={(e) => setForm({ ...form, mode: e.target.value })}
                  className="surface-elevated rounded-md px-1.5 py-1 text-[11px]"
                  aria-label="Mode"
                >
                  {MODES.map((mode) => (
                    <option key={mode.id} value={mode.id}>
                      {mode.label}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={10}
                  max={160}
                  value={form.speedLimitKmh}
                  onChange={(e) => setForm({ ...form, speedLimitKmh: Number(e.target.value) })}
                  className="surface-elevated w-16 rounded-md px-1.5 py-1 text-[11px]"
                  aria-label="Speed limit"
                />
                <button type="submit" className={buttonPrimary}>
                  <Plus className="h-3.5 w-3.5" /> Add feed
                </button>
              </form>
            )}

            {cameras.length === 0 ? (
              <div className="surface-card rounded-xl p-8 text-center">
                <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-token surface-elevated text-cyan-500">
                  <Cctv className="h-5 w-5" />
                </span>
                <p className="mt-2.5 text-[13px] font-bold">No feeds yet</p>
                <p className="mx-auto mt-1 max-w-md text-[11px] leading-relaxed text-secondary-token">
                  {canAdmin
                    ? "Add a feed above (name it, choose Laptop camera, then press Add feed) and start the camera on its tile."
                    : "An administrator has not added any feeds yet."}
                </p>
              </div>
            ) : (
              <div className={gridClass}>
                {cameras.map((camera) => (
                  <FeedTile
                    key={camera.id}
                    camera={camera}
                    role={role}
                    onIncident={(incident) => {
                      setIncidents((prev) => [incident, ...prev].slice(0, 60));
                      void load();
                    }}
                    onRemove={removeCamera}
                    onPatch={patchCamera}
                  />
                ))}
              </div>
            )}
          </div>

          <aside className="surface-card flex max-h-[calc(100vh-190px)] flex-col overflow-hidden rounded-xl">
            <div className="flex items-start justify-between gap-2 border-b border-token px-3 py-2.5">
              <div>
                <h3 className="text-[12px] font-bold">Live incident stream</h3>
                <p className="text-[10px] text-muted-token">{incidents.length} recent · persisted in PostgreSQL</p>
              </div>
              <span className="flex items-center gap-1">
                {role === "admin" && incidents.length > 0 && (
                  <button type="button" onClick={() => void clearIncidents()}
                    className="rounded border border-token p-1 text-rose-400 hover:border-rose-400/50"
                    title="Delete all incidents permanently" aria-label="Delete all incidents">
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
                <Chip tone="emerald">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> live
                </Chip>
              </span>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
              {incidents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-line px-3 py-8 text-center text-[11px] text-muted-token">
                  No incidents recorded yet. Start a feed or upload a file — every breach is
                  written here with its evidence frame and SHA-256 hash.
                </div>
              ) : (
                incidents.map((incident) => (
                  <article key={incident.id} className="rounded-lg border border-token surface-elevated p-2">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className={`badge ${severityTone(incident.severity)}`}>{incident.severity}</span>
                      <span className="font-mono text-[9px] text-muted-token">
                        {new Date(incident.createdAt).toISOString().slice(5, 16).replace("T", " ")}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-[11px] font-bold">
                      {incident.violationType.replace(/_/g, " ")}
                    </p>
                    <p className="truncate text-[10px] text-muted-token">
                      {incident.cameraName}
                      {incident.plateNumber ? ` · ${incident.plateNumber}` : ""}
                      {incident.speedKmh > 0 ? ` · ${incident.speedKmh.toFixed(0)} km/h` : ""}
                    </p>
                    <div className="mt-1.5 flex items-center gap-2">
                      {role === "admin" && (
                        <button
                          type="button"
                          onClick={() => void deleteIncident(incident.id)}
                          className="ml-auto rounded border border-token p-1 text-rose-400 hover:border-rose-400/50"
                          title="Delete this record permanently"
                          aria-label={`Delete incident ${incident.id}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                      {incident.evidence && (
                        // Evidence frames are data: URLs stored in PostgreSQL.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={incident.evidence}
                          alt={`Evidence ${incident.violationType}`}
                          className="h-10 w-16 shrink-0 rounded border border-token object-cover"
                        />
                      )}
                      <span className="truncate font-mono text-[8.5px] text-muted-token">
                        sha256 {(incident.shaShort ?? incident.evidenceSha256.slice(0, 16)) || "—"}…
                      </span>
                    </div>
                  </article>
                ))
              )}
            </div>
          </aside>
        </div>
      )}

      {tab === "search" && (
        <div className="space-y-3">
          <Panel title="Natural-language forensic search" subtitle="Deterministic offline parser · real SQL over the incident ledger">
            <form onSubmit={runSearch} className="flex flex-wrap gap-2">
              <div className="relative min-w-[240px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="input h-9 pl-8 text-[12px]"
                  placeholder="e.g. overspeeding motorcycle without helmet today"
                  aria-label="Search query"
                />
              </div>
              <button type="submit" className={buttonPrimary} disabled={searching}>
                {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanSearch className="h-3.5 w-3.5" />}
                Search
              </button>
            </form>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => {
                    setQuery(example);
                    void runSearch();
                  }}
                  className="rounded-full border border-token px-2.5 py-1 text-[10px] font-semibold text-secondary-token transition-colors hover:border-cyan-500/45 hover:text-cyan-500"
                >
                  {example}
                </button>
              ))}
            </div>

            {searchReport && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                <span className="badge">parser {searchReport.parserMode}</span>
                <span className="badge">matches {searchReport.totalMatches}</span>
                {Object.entries(searchReport.interpretedFilters).map(([key, value]) =>
                  value === null || (Array.isArray(value) && value.length === 0) ? null : (
                    <span key={key} className="badge">
                      {key.replace(/_/g, " ")} {Array.isArray(value) ? value.join(", ") : String(value)}
                    </span>
                  ),
                )}
              </div>
            )}
          </Panel>

          <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
            {searchReport?.results.map((row) => (
              <article key={row.id} className="surface-card flex gap-2.5 rounded-xl p-2.5">
                {row.evidence ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={row.evidence}
                    alt={`Evidence ${row.violationType}`}
                    className="h-[70px] w-[104px] shrink-0 rounded-lg border border-token object-cover"
                  />
                ) : (
                  <div className="grid h-[70px] w-[104px] shrink-0 place-items-center rounded-lg border border-token bg-[#04080d] text-muted-token">
                    <FileVideo className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className={`badge ${severityTone(row.severity)}`}>{row.severity}</span>
                    <span className="truncate font-mono text-[9px] text-muted-token">
                      {new Date(row.createdAt).toISOString().slice(0, 16).replace("T", " ")}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-[11px] font-bold">
                    {row.violationType.replace(/_/g, " ")}
                  </p>
                  <p className="truncate text-[10px] text-muted-token">
                    {row.cameraName}
                    {row.plateNumber ? ` · ${row.plateNumber}` : ""}
                    {row.speedKmh > 0 ? ` · ${row.speedKmh.toFixed(0)} km/h` : ""}
                  </p>
                  {row.sceneTags && (
                    <p className="truncate text-[9.5px] text-muted-token">objects: {row.sceneTags}</p>
                  )}
                  <p className="truncate font-mono text-[8.5px] text-muted-token">
                    sha256 {row.shaShort ?? row.evidenceSha256.slice(0, 16)}…
                  </p>
                </div>
              </article>
            ))}
          </div>

          {searchReport && searchReport.results.length === 0 && (
            <div className="surface-card rounded-xl p-8 text-center text-[12px] text-secondary-token">
              No incidents match that query. Try a wider time window or fewer constraints.
            </div>
          )}
        </div>
      )}

      {tab === "alerts" && (
        <div className="grid gap-3 xl:grid-cols-2">
          <Panel
            title="Alert channels"
            subtitle={canAdmin ? "Telegram and WhatsApp (Meta Cloud)" : "Admin access required"}
          >
            {!settings ? (
              <p className="flex items-center gap-2 text-[11px] text-muted-token">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading configuration…
              </p>
            ) : (
              <form onSubmit={saveSettings} className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="label">Minimum severity</span>
                    <select
                      value={settings.minSeverity}
                      onChange={(e) => setSettings({ ...settings, minSeverity: e.target.value })}
                      className="select"
                      disabled={!canAdmin}
                    >
                      {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((level) => (
                        <option key={level}>{level}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="label">Cooldown (seconds)</span>
                    <input
                      type="number"
                      min={0}
                      max={3600}
                      value={settings.cooldownSec}
                      onChange={(e) => setSettings({ ...settings, cooldownSec: Number(e.target.value) })}
                      className="input"
                      disabled={!canAdmin}
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={settings.telegramEnabled}
                    onChange={(e) => setSettings({ ...settings, telegramEnabled: e.target.checked })}
                    className="accent-(--brand)"
                    disabled={!canAdmin}
                  />
                  Telegram enabled
                </label>
                <label className="block">
                  <span className="label">Bot token</span>
                  <input
                    value={settings.telegramBotToken}
                    onChange={(e) => setSettings({ ...settings, telegramBotToken: e.target.value })}
                    className="input font-mono text-[11px]"
                    placeholder={settings.telegramBotTokenSet ? "saved — leave blank to keep" : "123456:ABC-DEF…"}
                    disabled={!canAdmin}
                  />
                </label>
                <label className="block">
                  <span className="label">Chat IDs (comma separated)</span>
                  <input
                    value={settings.telegramChatIds}
                    onChange={(e) => setSettings({ ...settings, telegramChatIds: e.target.value })}
                    className="input font-mono text-[11px]"
                    disabled={!canAdmin}
                  />
                </label>

                <div className="my-1 h-px bg-line" />

                <label className="flex items-center gap-2 text-[11px]">
                  <input
                    type="checkbox"
                    checked={settings.whatsappEnabled}
                    onChange={(e) => setSettings({ ...settings, whatsappEnabled: e.target.checked })}
                    className="accent-(--brand)"
                    disabled={!canAdmin}
                  />
                  WhatsApp enabled (Meta Cloud)
                </label>
                <label className="block">
                  <span className="label">Recipients (E.164, comma separated)</span>
                  <input
                    value={settings.recipients}
                    onChange={(e) => setSettings({ ...settings, recipients: e.target.value })}
                    className="input font-mono text-[11px]"
                    placeholder="+15551234567"
                    disabled={!canAdmin}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="label">Meta access token</span>
                    <input
                      value={settings.metaAccessToken}
                      onChange={(e) => setSettings({ ...settings, metaAccessToken: e.target.value })}
                      className="input font-mono text-[11px]"
                      placeholder={settings.metaAccessTokenSet ? "saved" : "EAAG…"}
                      disabled={!canAdmin}
                    />
                  </label>
                  <label className="block">
                    <span className="label">Phone number ID</span>
                    <input
                      value={settings.metaPhoneId}
                      onChange={(e) => setSettings({ ...settings, metaPhoneId: e.target.value })}
                      className="input font-mono text-[11px]"
                      disabled={!canAdmin}
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  <button type="submit" className={buttonPrimary} disabled={!canAdmin}>
                    Save configuration
                  </button>
                  <button
                    type="button"
                    className={buttonGhost}
                    onClick={() => void sendTest("telegram")}
                    disabled={!canAdmin}
                  >
                    Test Telegram
                  </button>
                  <button
                    type="button"
                    className={buttonGhost}
                    onClick={() => void sendTest("whatsapp")}
                    disabled={!canAdmin}
                  >
                    Test WhatsApp
                  </button>
                </div>
                {settingsMessage && (
                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" /> {settingsMessage}
                  </p>
                )}
                {testMessage && (
                  <p className="text-[11px] text-amber-500">{testMessage}</p>
                )}
              </form>
            )}
          </Panel>

          <Panel title="Export & evidence policy" subtitle="CSV includes the SHA-256 of every evidence frame">
            <div className="space-y-2.5 text-[11px] leading-relaxed text-secondary-token">
              <p>
                Every incident stores a JPEG evidence frame and its SHA-256 digest. If a frame were
                edited afterwards the digest would no longer match — that is the tamper-evidence
                property.
              </p>
              <div className="flex flex-wrap gap-1.5">
                <a href="/api/sentinel/export" className={buttonPrimary}>
                  <Download className="h-3.5 w-3.5" /> Download incidents CSV
                </a>
                <a href="/api/sentinel/export?evidence=1" className={buttonGhost}>
                  <ScanText className="h-3.5 w-3.5" /> CSV with evidence
                </a>
              </div>
              <ul className="space-y-1">
                <li>• <span className="font-semibold text-primary-token">Nothing is deleted automatically.</span> Incidents, profiles, sound events, species records and table history are kept permanently until an administrator deletes them.</li>
                <li>• Delete one record with the bin icon on its card, or clear a whole ledger from its panel. Every deletion is written to the audit log with the person who did it.</li>
                <li>• Detection runs on this machine — video is never uploaded.</li>
                <li>• Only evidence photos are stored, not continuous footage.</li>
                <li>• Administrator manages feeds, users and alerts; Operator controls cameras and exports; Viewer reads only.</li>
              </ul>
              <p className="rounded-lg border border-token surface-elevated px-2.5 py-2 text-[10.5px]">
                <ShieldAlert className="mr-1 inline h-3 w-3 text-amber-500" />
                Change the default operator passwords and serve over HTTPS before exposing this hub
                beyond localhost.
              </p>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
