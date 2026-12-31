"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Camera,
  CheckCircle2,
  Loader2,
  Play,
  RefreshCw,
  ScanFace,
  Smartphone,
  Square,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { CameraSourceDto } from "@/types/vigilai";
import { AddCamerasPhonesButtons } from "@/components/AddCamerasPhonesModal";
import { Hero3DScene } from "@/components/Hero3DScene";
import { useCameraStreamRegistry } from "@/lib/camera-stream-registry";
import { Chip, buttonDanger, buttonGhost, buttonPrimary } from "@/components/ui";

interface DemographicsInfo {
  enabled?: boolean;
  gender_label?: string;
  male_prob_pct?: number;
  female_prob_pct?: number;
  gender_confidence_pct?: number;
  category?: string;
  estimated_age?: number | null;
  estimated_age_range?: string;
  age_confidence_pct?: number;
  confidence_pct?: number;
  below_threshold?: boolean;
  label?: string;
}

interface FaceMatch {
  index: number;
  entityId: string;
  name: string;
  status: string;
  matchPct: number;
  similarity: number;
  box: number[];
  demographics?: DemographicsInfo | null;
}

interface StructureFace {
  box: number[];
  name?: string;
  entity_id?: string;
  status?: string;
  match_pct?: number;
  attributes?: {
    enabled?: boolean;
    label?: string;
    estimated_age_range?: string;
    life_stage?: string;
    gender_presentation?: string;
    confidence_pct?: number;
  };
  head_pose?: { direction?: string; yaw?: number; pitch?: number };
  eye_state?: { state?: string; ear?: number; confidence_pct?: number };
  mesh_106?: Array<[number, number]>;
}

interface StructurePerson {
  track_id?: number;
  posture?: string;
  posture_pct?: number;
  confidence_pct?: number;
  box?: number[];
  keypoints?: Array<[number, number, number]>;
}

interface BridgeCamRow {
  cameraId: string;
  name?: string;
  source: string;
  sourceKind?: string;
  health: string;
  fps: number;
  proxyUrl: string;
}

const COCO_SKELETON_EDGES: Array<[number, number]> = [
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16],
];

/**
 * Independent concurrent tile for a local laptop/USB webcam.
 * Supports standard detection, live **Structure View** (skeleton + 106-pt mesh +
 * head pose + eyes + posture + estimated age/gender), and 1-click **7-Shot Event**.
 */
function IndependentLocalCameraTile({
  title,
  deviceId,
  cameraDbId,
  structureView,
  customPrompt = "",
  autoCapture = true,
  autoStart = false,
  isAuthenticated = true,
  onAttendanceMatch,
  onWatchHit,
  onShotCaptured,
  onTelemetryTick,
  onAutoCaptureSaved,
}: {
  title: string;
  deviceId?: string;
  cameraDbId?: number;
  structureView: boolean;
  customPrompt?: string;
  autoCapture?: boolean;
  autoStart?: boolean;
  isAuthenticated?: boolean;
  onAttendanceMatch?: (face: FaceMatch, camTitle: string) => void;
  onWatchHit?: (label: string, matchPct: number, camTitle: string) => void;
  onShotCaptured?: (msg: string) => void;
  onTelemetryTick?: (
    detsCount: number,
    ethicalPct: number | null,
    violPct: number | null,
    err: string | null,
    filterStats?: { rawCount: number; passedCount: number } | null,
  ) => void;
  onAutoCaptureSaved?: (info: { reason: string; photoUrl: string; clipStatus: string; time: string }) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const activeRef = useRef(false);
  const busyRef = useRef(false);
  const lastLogRef = useRef<Map<string, number>>(new Map());
  const structureViewRef = useRef(structureView);
  const customPromptRef = useRef(customPrompt);
  const autoCaptureRef = useRef(autoCapture);
  const onAttendanceMatchRef = useRef(onAttendanceMatch);
  const onWatchHitRef = useRef(onWatchHit);
  const onTelemetryTickRef = useRef(onTelemetryTick);
  const onAutoCaptureSavedRef = useRef(onAutoCaptureSaved);
  const registry = useCameraStreamRegistry();
  const tileKey = deviceId || "default_local_webcam";
  const tileDomId = `local-tile-${tileKey.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  useEffect(() => {
    structureViewRef.current = structureView;
  }, [structureView]);
  useEffect(() => {
    customPromptRef.current = customPrompt;
  }, [customPrompt]);
  useEffect(() => {
    autoCaptureRef.current = autoCapture;
  }, [autoCapture]);
  useEffect(() => {
    onAttendanceMatchRef.current = onAttendanceMatch;
  }, [onAttendanceMatch]);
  useEffect(() => {
    onWatchHitRef.current = onWatchHit;
  }, [onWatchHit]);
  useEffect(() => {
    onTelemetryTickRef.current = onTelemetryTick;
  }, [onTelemetryTick]);
  useEffect(() => {
    onAutoCaptureSavedRef.current = onAutoCaptureSaved;
  }, [onAutoCaptureSaved]);

  const [active, setActive] = useState(false);
  const [testing, setTesting] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [statusMsg, setStatusMsg] = useState("Ready");
  const [error, setError] = useState<string | null>(null);
  const [faces, setFaces] = useState<FaceMatch[]>([]);
  const [detCount, setDetCount] = useState(0);
  const [attrSummary, setAttrSummary] = useState<string>("");
  const [hudBadges, setHudBadges] = useState<Array<{ label: string; pct: number; tone: "emerald" | "amber" | "sky" }>>([]);

  const stop = useCallback(() => {
    activeRef.current = false;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    const c = canvasRef.current;
    if (c) {
      const ctx = c.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    }
    // Flush any in-progress event video immediately as a partial clip before closing camera
    void fetch("/api/universal/recorder/flush-partial", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ camera_key: tileDomId.slice(0, 48), reason: "camera_stopped_by_user" }),
    }).catch(() => undefined);
    registry.stopStream(tileKey);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
    setFaces([]);
    setDetCount(0);
    setAttrSummary("");
    setHudBadges([]);
    setStatusMsg("Stopped");
  }, [registry, tileDomId, tileKey]);

  const captureFrameB64 = (): { dataUrl: string; width: number; height: number } | null => {
    const v = videoRef.current;
    if (!v || v.readyState < 2 || v.videoWidth === 0) return null;
    const cap = document.createElement("canvas");
    const scale = v.videoWidth > 640 ? 640 / v.videoWidth : 1;
    cap.width = Math.max(1, Math.round(v.videoWidth * scale));
    cap.height = Math.max(1, Math.round(v.videoHeight * scale));
    const cctx = cap.getContext("2d");
    if (!cctx) return null;
    cctx.drawImage(v, 0, 0, cap.width, cap.height);
    return { dataUrl: cap.toDataURL("image/jpeg", 0.72), width: cap.width, height: cap.height };
  };

  const drawLabelTag = (
    ctx: CanvasRenderingContext2D,
    text: string,
    bx: number,
    by: number,
    bgColor: string,
    fgColor: string,
    canvasW: number,
    canvasH: number,
    lineHeight = 18,
  ) => {
    const tw = ctx.measureText(text).width + 10;
    const lx = Math.max(2, Math.min(canvasW - tw - 2, bx));
    let ly = by - lineHeight - 2;
    if (ly < 2) ly = Math.min(canvasH - lineHeight - 2, Math.max(2, by + 4));
    ctx.fillStyle = bgColor;
    ctx.fillRect(lx, ly, tw, lineHeight);
    ctx.fillStyle = fgColor;
    ctx.fillText(text, lx + 5, ly + lineHeight - 5);
  };

  const runDetection = useCallback(async () => {
    if (!activeRef.current || document.visibilityState === "hidden" || busyRef.current) return;
    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c || v.readyState < 2 || v.videoWidth === 0) return;

    busyRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const snap = captureFrameB64();
      if (!snap) return;

      // Never clear the overlay canvas before fetch completes — keep previous boxes visible with zero flicker.
      if (structureViewRef.current) {
        const res = await fetch("/api/universal/analyze/structure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            image_base64: snap.dataUrl,
            camera_key: cameraDbId ? `cam_${cameraDbId}` : "local_webcam",
            include_mesh: true,
            include_pose: true,
          }),
          signal: controller.signal,
        });
        if (!res.ok || !activeRef.current) return;
        const data = (await res.json()) as {
          faces?: StructureFace[];
          bodies?: StructurePerson[];
          frame_size?: { width?: number; height?: number };
        };
        const scaleX = v.videoWidth / (data.frame_size?.width || snap.width);
        const scaleY = v.videoHeight / (data.frame_size?.height || snap.height);
        if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
          c.width = v.videoWidth;
          c.height = v.videoHeight;
        }
        const ctx = c.getContext("2d");
        if (!ctx) return;
        ctx.clearRect(0, 0, c.width, c.height);

        const sFaces = data.faces ?? [];
        const sPersons = data.bodies ?? [];
        setDetCount(sPersons.length);
        setHudBadges([
          ...sFaces.slice(0, 3).map((sf) => ({
            label: sf.status === "Identified" ? sf.name || "Match" : "Unknown",
            pct: Math.round(sf.match_pct ?? 0),
            tone: (sf.status === "Identified" ? "emerald" : "amber") as "emerald" | "amber" | "sky",
          })),
          ...sPersons.slice(0, 2).map((sp) => ({
            label: sp.posture || "Person",
            pct: Math.round(sp.posture_pct ?? sp.confidence_pct ?? 0),
            tone: "sky" as const,
          })),
        ]);
        setAttrSummary(
          sFaces[0]
            ? `${sFaces[0].attributes?.enabled === false ? "Age/gender OFF" : sFaces[0].attributes?.label || "Not sure"} · ${sFaces[0].head_pose?.direction || "center"} · Eyes ${sFaces[0].eye_state?.state || "?"}`
            : sPersons[0]
            ? `Posture: ${sPersons[0].posture || "?"}`
            : "",
        );

        // Draw skeleton + posture
        for (const p of sPersons) {
          const kps = p.keypoints ?? [];
          ctx.strokeStyle = "#38bdf8";
          ctx.lineWidth = 2;
          for (const [a, b] of COCO_SKELETON_EDGES) {
            const ka = kps[a];
            const kb = kps[b];
            if (ka && kb && ka[2] > 0.3 && kb[2] > 0.3) {
              ctx.beginPath();
              ctx.moveTo(ka[0] * scaleX, ka[1] * scaleY);
              ctx.lineTo(kb[0] * scaleX, kb[1] * scaleY);
              ctx.stroke();
            }
          }
          for (const kp of kps) {
            if (kp[2] > 0.3) {
              ctx.fillStyle = "#0ea5e9";
              ctx.beginPath();
              ctx.arc(kp[0] * scaleX, kp[1] * scaleY, 3, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          if (p.box && p.box.length === 4) {
            const [x1, y1, x2, y2] = p.box;
            ctx.strokeStyle = "rgba(56,189,248,0.85)";
            ctx.lineWidth = 2;
            ctx.strokeRect(x1 * scaleX, y1 * scaleY, (x2 - x1) * scaleX, (y2 - y1) * scaleY);
            const tag = `ID #${p.track_id ?? 0} · ${p.posture ?? "?"} (${p.posture_pct ?? 0}%)`;
            ctx.font = "bold 11px Inter, sans-serif";
            drawLabelTag(ctx, tag, x1 * scaleX, y2 * scaleY, "rgba(14,165,233,0.92)", "#ffffff", c.width, c.height, 18);
          }
        }

        // Draw 106-pt face mesh + attributes + consent-aware name
        for (const f of sFaces) {
          const [x1, y1, x2, y2] = f.box;
          const ok = f.status === "Identified";
          ctx.strokeStyle = ok ? "#10b981" : "#f59e0b";
          ctx.lineWidth = 2.5;
          ctx.strokeRect(x1 * scaleX, y1 * scaleY, (x2 - x1) * scaleX, (y2 - y1) * scaleY);
          if (f.mesh_106) {
            ctx.fillStyle = "rgba(16,185,129,0.75)";
            for (const [mx, my] of f.mesh_106) {
              ctx.fillRect(mx * scaleX - 1, my * scaleY - 1, 2, 2);
            }
          }
          const line1 = ok ? `${f.name} (${f.entity_id}) ${f.match_pct}%` : "Unknown (no match/consent)";
          const line2 = `${f.attributes?.enabled === false ? "Age/gender OFF" : f.attributes?.label || "Not sure"} · ${f.head_pose?.direction || "front"}`;
          ctx.font = "bold 11px Inter, sans-serif";
          const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 10;
          const lx = Math.max(2, Math.min(c.width - w - 2, x1 * scaleX));
          const ly = y1 * scaleY - 34 >= 2 ? y1 * scaleY - 34 : Math.min(c.height - 34, Math.max(2, y2 * scaleY + 4));
          ctx.fillStyle = ok ? "rgba(16,185,129,0.92)" : "rgba(245,158,11,0.92)";
          ctx.fillRect(lx, ly, w, 32);
          ctx.fillStyle = "#0b1120";
          ctx.fillText(line1, lx + 5, ly + 13);
          ctx.fillText(line2, lx + 5, ly + 27);
        }
        return;
      }

      // Standard fast detection mode (plus optional custom open-vocab search prompt)
      const extraClasses = customPromptRef.current
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/vision/detect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          frame: snap.dataUrl,
          cameraId: cameraDbId ?? null,
          cameraName: title,
          cameraKey: tileDomId.slice(0, 48),
          autoCapture: autoCaptureRef.current,
          confidenceThreshold: 0.3,
          ...(extraClasses.length > 0 ? { extraClasses } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const msg = res.status === 401 ? "Session expired — please sign in" : `HTTP ${res.status}`;
        if (res.status === 401) setStatusMsg("SIGN IN");
        onTelemetryTickRef.current?.(0, null, null, msg, null);
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        frameSize?: { width: number; height: number };
        filterStats?: { rawCount: number; passedCount: number; droppedCount: number; droppedByLayer: Record<string, number> };
        detections?: Array<{ label: string; confidence: number; box: number[]; matchedName?: string | null; entityId?: string | null; matchPct?: number | null }>;
        faces?: FaceMatch[];
        watchHits?: Array<{ targetId: string; label: string; matchPct: number; box: number[] }>;
        compliance?: { ethical_compliance_pct?: number; violation_pct?: number } | null;
        autoCapture?: {
          triggered?: boolean;
          reason?: string;
          photo_url?: string;
          clip_status?: string;
          created_at?: string;
        } | null;
      };
      if (!activeRef.current) return;

      const dets = data.detections ?? [];
      const fList = data.faces ?? [];
      const wHits = data.watchHits ?? [];
      const scaleX = v.videoWidth / (data.frameSize?.width || snap.width);
      const scaleY = v.videoHeight / (data.frameSize?.height || snap.height);

      onTelemetryTickRef.current?.(
        dets.length + fList.length,
        typeof data.compliance?.ethical_compliance_pct === "number" ? data.compliance.ethical_compliance_pct : null,
        typeof data.compliance?.violation_pct === "number" ? data.compliance.violation_pct : null,
        data.ok === false ? data.message || "AI backend offline" : null,
        data.filterStats ? { rawCount: data.filterStats.rawCount, passedCount: data.filterStats.passedCount } : null,
      );
      if (data.autoCapture?.triggered && onAutoCaptureSavedRef.current) {
        onAutoCaptureSavedRef.current({
          reason: data.autoCapture.reason || "Event captured",
          photoUrl: data.autoCapture.photo_url || "",
          clipStatus: data.autoCapture.clip_status || "recording_in_progress",
          time: new Date().toLocaleTimeString(),
        });
      }
      if (wHits.length > 0 && onWatchHitRef.current) {
        const top = wHits[0]!;
        onWatchHitRef.current(top.label, top.matchPct, title);
      }
      setDetCount(dets.length);
      setFaces(fList);
      setHudBadges([
        ...fList.slice(0, 3).map((ff) => {
          const dCat = ff.demographics?.enabled && ff.demographics?.category ? ` · ${ff.demographics.category}` : "";
          return {
            label: `${ff.status === "Identified" ? ff.name : "Unknown"}${dCat}`,
            pct: Math.round(ff.matchPct ?? 0),
            tone: (ff.status === "Identified" ? "emerald" : "amber") as "emerald" | "amber" | "sky",
          };
        }),
        ...dets.slice(0, 3).map((dd) => ({
          label: dd.matchedName || dd.label,
          pct: Math.round(dd.matchPct ?? dd.confidence * 100),
          tone: (dd.matchedName ? "emerald" : "sky") as "emerald" | "amber" | "sky",
        })),
      ]);

      if (c.width !== v.videoWidth || c.height !== v.videoHeight) {
        c.width = v.videoWidth;
        c.height = v.videoHeight;
      }
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, c.width, c.height);

      for (const d of dets) {
        const [x1, y1, x2, y2] = d.box;
        ctx.strokeStyle = d.matchedName ? "#10b981" : "#0ea5e9";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x1 * scaleX, y1 * scaleY, (x2 - x1) * scaleX, (y2 - y1) * scaleY);
        const lbl = d.matchedName ? `${d.matchedName} (${d.entityId}) ${d.matchPct}%` : `${d.label} ${Math.round(d.confidence * 100)}%`;
        ctx.font = "bold 12px Inter, sans-serif";
        drawLabelTag(ctx, lbl, x1 * scaleX, y1 * scaleY, d.matchedName ? "#10b981" : "#0ea5e9", "#0b1120", c.width, c.height, 18);
      }
      for (const f of fList) {
        const [x1, y1, x2, y2] = f.box;
        const ok = f.status === "Identified";
        ctx.strokeStyle = ok ? "#10b981" : "#f59e0b";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(x1 * scaleX, y1 * scaleY, (x2 - x1) * scaleX, (y2 - y1) * scaleY);
        const demoTxt = f.demographics?.enabled && f.demographics?.label ? ` · ${f.demographics.label}` : "";
        const tag = (ok ? `${f.name} (${f.entityId}) ${f.matchPct}%` : `Unknown ${f.matchPct}%`) + demoTxt;
        ctx.font = "bold 12px Inter, sans-serif";
        drawLabelTag(ctx, tag, x1 * scaleX, y1 * scaleY, ok ? "#10b981" : "#f59e0b", "#0b1120", c.width, c.height, 18);

        if (ok && onAttendanceMatchRef.current) {
          const now = Date.now();
          const prev = lastLogRef.current.get(f.entityId) ?? 0;
          if (now - prev >= 60_000) {
            lastLogRef.current.set(f.entityId, now);
            onAttendanceMatchRef.current(f, title);
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== "AbortError") {
        onTelemetryTickRef.current?.(0, null, null, err instanceof Error ? err.message : "Frame detection error", null);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      busyRef.current = false;
    }
  }, [cameraDbId, tileDomId, title]);

  const scheduleNextLoop = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const tick = () => {
      if (!activeRef.current) return;
      timerRef.current = setTimeout(async () => {
        await runDetection();
        tick();
      }, 250);
    };
    tick();
  }, [runDetection]);

  const start = useCallback(async () => {
    setError(null);
    setStatusMsg("Starting…");
    try {
      const constraint: MediaTrackConstraints = deviceId
        ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 360 } }
        : { width: { ideal: 640 }, height: { ideal: 360 } };
      const stream = await navigator.mediaDevices.getUserMedia({ video: constraint, audio: false });
      streamRef.current = stream;
      registry.setStream(tileKey, stream);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      activeRef.current = true;
      setActive(true);
      setStatusMsg("LIVE");
      scheduleNextLoop();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Permission denied or camera busy.");
      setStatusMsg("ERROR");
    }
  }, [deviceId, registry, scheduleNextLoop, tileKey]);

  const capture7Shots = async () => {
    const snap = captureFrameB64();
    if (!snap) {
      setError("Start the camera before capturing a 7-shot event.");
      return;
    }
    setCapturing(true);
    try {
      const topFace = faces[0];
      const isKnown = topFace?.status === "Identified";
      const evType = isKnown ? "normal" : "unknown_person";
      const res = await fetch("/api/universal/events/capture-7", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          image_base64: snap.dataUrl,
          event_type: evType,
          camera_name: title,
          location: "Live View",
          person_name: isKnown ? topFace.name : "Unknown",
          person_id: isKnown ? topFace.entityId : "UNKNOWN",
          confidence: topFace?.similarity ?? 0,
          face_box: topFace?.box ?? null,
        }),
      });
      if (!res.ok) {
        setError("7-shot capture failed (ensure Vision Bridge is online).");
        return;
      }
      const d = (await res.json()) as { event_uid?: string; event_id?: string; original_sha256?: string; shots?: Record<string, string> };
      const uid = d.event_uid || d.event_id;
      if (uid) {
        await fetch("/api/event-captures", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventUid: uid,
            eventType: evType,
            cameraName: title,
            location: "Live View",
            personName: isKnown ? topFace.name : "Unknown",
            personId: isKnown ? topFace.entityId : "UNKNOWN",
            confidence: topFace?.similarity ?? 0,
            originalSha256: d.original_sha256 || "",
            shotsJson: d.shots ?? {},
          }),
        }).catch(() => undefined);
      }
      onShotCaptured?.(`Saved 7-shot event (${uid || "ok"}) with SHA-256 hash — view in Recordings → 7-Shot Events.`);
    } finally {
      setCapturing(false);
    }
  };

  const testConn = async () => {
    setTesting(true);
    setError(null);
    try {
      const probe = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId } } : true,
        audio: false,
      });
      const s = probe.getVideoTracks()[0]?.getSettings?.();
      const resTxt = s?.width && s?.height ? `${s.width}x${s.height}` : "OK";
      probe.getTracks().forEach((t) => t.stop());
      setStatusMsg(`OK (${resTxt})`);
      if (cameraDbId) {
        await fetch(`/api/cameras/${cameraDbId}/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ clientProbeOk: true, resolution: resTxt }),
        }).catch(() => undefined);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Camera unavailable.";
      setError(msg);
      setStatusMsg("ERROR");
    } finally {
      setTesting(false);
    }
  };

  // Re-attach existing live MediaStream from global registry on remount (tab switch).
  // NEVER stop the stream on unmount — only the explicit Stop button stops it!
  useEffect(() => {
    const existing = registry.getStream(tileKey);
    const t = existing
      ? setTimeout(() => {
          streamRef.current = existing;
          if (videoRef.current) {
            videoRef.current.srcObject = existing;
            void videoRef.current.play().catch(() => undefined);
          }
          activeRef.current = true;
          setActive(true);
          setStatusMsg("LIVE");
          scheduleNextLoop();
        }, 0)
      : autoStart && isAuthenticated
      ? setTimeout(() => void start(), 0)
      : null;
    return () => {
      activeRef.current = false;
      if (t) clearTimeout(t);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div id={tileDomId} className="overflow-hidden rounded-2xl border border-token bg-slate-950 flex flex-col shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-[11px] text-slate-200">
        <div className="flex items-center gap-1.5 min-w-0">
          <Camera className="h-3.5 w-3.5 shrink-0 text-sky-400" />
          <span className="truncate font-bold">{title}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {structureView && <Chip tone="cyan">Structure</Chip>}
          <Chip tone={active ? "emerald" : error ? "red" : "amber"}>{statusMsg}</Chip>
        </div>
      </div>

      <div className="relative aspect-video bg-black flex items-center justify-center">
        <video ref={videoRef} muted playsInline autoPlay className={`h-full w-full object-contain ${active ? "block" : "hidden"}`} />
        <canvas ref={canvasRef} className={`pointer-events-none absolute inset-0 h-full w-full object-contain ${active ? "block" : "hidden"}`} />
        {active && (
          <div className="pointer-events-none absolute top-2 left-2 right-2 flex flex-wrap items-center gap-1.5">
            <span className="rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white shadow">
              LIVE · {detCount} obj · {faces.length} face{faces.length === 1 ? "" : "s"}
            </span>
            {hudBadges.slice(0, 4).map((b, i) => (
              <span
                key={`${b.label}-${i}`}
                className={`rounded-md px-2 py-0.5 text-[10px] font-bold text-white shadow backdrop-blur ${
                  b.tone === "emerald"
                    ? "bg-emerald-500/85"
                    : b.tone === "amber"
                    ? "bg-amber-500/85"
                    : "bg-sky-600/85"
                }`}
              >
                {b.label}: {b.pct}%
              </span>
            ))}
          </div>
        )}
        {!active && (
          <div className="p-4 text-center space-y-2 text-slate-300">
            <Camera className="mx-auto h-7 w-7 text-slate-500" />
            <p className="text-[11px] text-slate-400">Local Webcam (runs concurrently alongside phones & CCTV)</p>
            {error && <p className="text-[10.5px] text-red-400">{error}</p>}
          </div>
        )}
      </div>

      {attrSummary && (
        <div className="px-3 py-1 bg-slate-900/90 border-t border-white/10 text-[10px] text-sky-300 font-mono truncate">
          {attrSummary}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 px-3 py-2 text-[10.5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          {!active ? (
            <button type="button" onClick={() => void start()} className={buttonPrimary}>
              <Play className="h-3 w-3" /> Start
            </button>
          ) : (
            <button type="button" onClick={stop} className={buttonGhost}>
              <Square className="h-3 w-3 text-red-400" /> Stop
            </button>
          )}
          {active && (
            <button type="button" disabled={capturing} onClick={() => void capture7Shots()} className={buttonGhost}>
              {capturing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Camera className="h-3 w-3 text-emerald-400" />}
              7-Shot Event
            </button>
          )}
          <button type="button" disabled={testing} onClick={() => void testConn()} className={buttonGhost}>
            {testing ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3 text-sky-400" />}
            Test
          </button>
          <button
            type="button"
            onClick={() => {
              const el = document.getElementById(tileDomId);
              if (el && el.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
            }}
            className={buttonGhost}
          >
            Full
          </button>
        </div>
        <span className="font-mono text-slate-400">
          {detCount} obj · {faces.length} face{faces.length === 1 ? "" : "s"}
        </span>
      </div>
    </div>
  );
}

export function SimultaneousCameraWall({
  cameras,
  canManage = false,
  isAuthenticated = true,
  showHero3D = false,
  onRefresh,
}: {
  cameras: CameraSourceDto[];
  canManage?: boolean;
  isAuthenticated?: boolean;
  showHero3D?: boolean;
  onRefresh: () => void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [bridgeCams, setBridgeCams] = useState<BridgeCamRow[]>([]);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [structureView, setStructureView] = useState(false);
  const [gridLayout, setGridLayout] = useState<"auto" | "1x1" | "2x2" | "3x3">("auto");
  const [speedPreset, setSpeedPreset] = useState<"fast" | "custom">("fast");
  const [customPrompt, setCustomPrompt] = useState("");
  const [watchAlert, setWatchAlert] = useState<string | null>(null);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [connectingKey, setConnectingKey] = useState<string | null>(null);
  const [testMsgs, setTestMsgs] = useState<Record<number, { ok: boolean; msg: string }>>({});
  const [streamNonces, setStreamNonces] = useState<Record<string, number>>({});
  const [attendanceBanner, setAttendanceBanner] = useState<string | null>(null);
  const [autoCapture, setAutoCapture] = useState(true);
  const [pausedBridgeIds, setPausedBridgeIds] = useState<Set<string>>(new Set());
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [framesPerSec, setFramesPerSec] = useState(0);
  const [detsPerSec, setDetsPerSec] = useState(0);
  const [filterReadout, setFilterReadout] = useState<{ raw: number; passed: number } | null>(null);
  const [ethicalPct, setEthicalPct] = useState<number>(100);
  const [violationPct, setViolationPct] = useState<number>(0);
  const [lastCapture, setLastCapture] = useState<{ reason: string; photoUrl: string; clipStatus: string; time: string } | null>(null);
  const autoConnectedIdsRef = useRef<Set<number>>(new Set());
  const retryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const telemetryWindowRef = useRef<Array<{ ts: number; dets: number }>>([]);

  const handleTelemetryTick = useCallback(
    (
      dCount: number,
      eth: number | null,
      viol: number | null,
      err: string | null,
      fStats?: { rawCount: number; passedCount: number } | null,
    ) => {
      const now = Date.now();
      telemetryWindowRef.current.push({ ts: now, dets: dCount });
      telemetryWindowRef.current = telemetryWindowRef.current.filter((e) => now - e.ts <= 5000);
      const span = 5;
      setFramesPerSec(Number((telemetryWindowRef.current.length / span).toFixed(1)));
      const totalD = telemetryWindowRef.current.reduce((s, e) => s + e.dets, 0);
      setDetsPerSec(Number((totalD / span).toFixed(1)));
      if (fStats) setFilterReadout({ raw: fStats.rawCount, passed: fStats.passedCount });
      if (eth !== null) setEthicalPct(eth);
      if (viol !== null) setViolationPct(viol);
      if (err) setBridgeError(err);
      else setBridgeError(null);
    },
    [],
  );

  const bumpStreamNonce = useCallback((cameraId: string) => {
    setStreamNonces((prev) => ({ ...prev, [cameraId]: (prev[cameraId] ?? 0) + 1 }));
  }, []);

  const scheduleStreamRetry = useCallback(
    (cameraId: string) => {
      if (retryTimersRef.current.has(cameraId)) return;
      const timer = setTimeout(() => {
        retryTimersRef.current.delete(cameraId);
        bumpStreamNonce(cameraId);
      }, 2000);
      retryTimersRef.current.set(cameraId, timer);
    },
    [bumpStreamNonce],
  );

  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const togglePauseBridge = async (cameraId: string, paused: boolean) => {
    const ep = paused ? "/api/universal/cameras/resume" : "/api/universal/cameras/pause";
    await fetch(ep, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ camera_id: cameraId }),
    }).catch(() => undefined);
    setPausedBridgeIds((prev) => {
      const next = new Set(prev);
      if (paused) {
        next.delete(cameraId);
        bumpStreamNonce(cameraId);
      } else {
        next.add(cameraId);
      }
      return next;
    });
  };

  const renameDbCamera = async (cam: CameraSourceDto) => {
    const next = window.prompt("Rename camera:", cam.name)?.trim();
    if (!next || next === cam.name) return;
    await fetch(`/api/cameras/${cam.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: next }),
    });
    onRefresh();
  };

  const openFullscreenEl = (id: string) => {
    const el = document.getElementById(id);
    if (el && el.requestFullscreen) void el.requestFullscreen().catch(() => undefined);
  };

  const loadBridge = useCallback(async () => {
    try {
      const res = await fetch("/api/cameras/bridge", {
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.ok) {
        const d = (await res.json()) as { reachable?: boolean; error?: string; cameras?: BridgeCamRow[] };
        setBridgeOnline(Boolean(d.reachable));
        setBridgeError(d.reachable ? null : d.error || "Python Vision Bridge offline (port 8001)");
        setBridgeCams(d.cameras ?? []);
      } else {
        setBridgeOnline(false);
        setBridgeError(res.status === 401 ? "Session expired — please sign in" : `Bridge proxy HTTP ${res.status}`);
      }
    } catch (err) {
      setBridgeOnline(false);
      setBridgeError(err instanceof Error ? err.message : "Network error reaching bridge");
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadBridge();
      if (navigator.mediaDevices?.enumerateDevices) {
        void navigator.mediaDevices.enumerateDevices().then((list) => {
          setDevices(list.filter((d) => d.kind === "videoinput"));
        });
      }
    }, 0);
    const poll = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        void loadBridge();
      }
    }, 3000);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
    };
  }, [loadBridge]);

  // Autopilot: auto-connect saved RTSP/IP/ONVIF cameras once when bridge is online
  useEffect(() => {
    if (!bridgeOnline || !canManage) return;
    const savedIp = cameras.filter((c) => ["rtsp", "onvif", "mjpeg", "hls", "rtmp"].includes(c.type));
    for (const cam of savedIp) {
      const cid = `cam_${cam.id}`;
      if (autoConnectedIdsRef.current.has(cam.id)) continue;
      if (bridgeCams.some((b) => b.cameraId === cid)) {
        autoConnectedIdsRef.current.add(cam.id);
        continue;
      }
      autoConnectedIdsRef.current.add(cam.id);
      const source = cam.endpointUrl.startsWith("usb://") ? cam.endpointUrl.slice(6) : cam.endpointUrl;
      void fetch("/api/cameras/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", cameraId: cid, source, name: cam.name }),
      }).catch(() => undefined);
    }
  }, [bridgeCams, bridgeOnline, cameras, canManage]);

  const handleAttendanceMatch = useCallback((face: FaceMatch, camTitle: string) => {
    setAttendanceBanner(`Recognized ${face.name} (${face.entityId}) — ${face.matchPct}% on ${camTitle}`);
    void fetch("/api/attendance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        studentCode: face.entityId,
        studentName: face.name,
        cameraName: camTitle,
        confidence: face.similarity,
        source: "insightface_live",
      }),
    }).catch(() => undefined);
  }, []);

  const refreshDevices = useCallback(() => {
    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices.enumerateDevices().then((list) => {
        setDevices(list.filter((d) => d.kind === "videoinput"));
      });
    }
  }, []);

  const connectOneCamera = async (cam: CameraSourceDto) => {
    const cid = `cam_${cam.id}`;
    setConnectingKey(cid);
    try {
      const source = cam.endpointUrl.startsWith("usb://") ? cam.endpointUrl.slice(6) : cam.endpointUrl;
      const res = await fetch("/api/cameras/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", cameraId: cid, source, name: cam.name }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setTestMsgs((prev) => ({
          ...prev,
          [cam.id]: { ok: false, msg: data.error || `Connect failed (HTTP ${res.status}).` },
        }));
      } else {
        setTestMsgs((prev) => ({
          ...prev,
          [cam.id]: { ok: true, msg: `Connected "${cam.name}" to Vision Bridge.` },
        }));
        await loadBridge();
      }
      onRefresh();
    } finally {
      setConnectingKey(null);
    }
  };

  const disconnectOneBridge = async (cameraId: string, label: string) => {
    setConnectingKey(cameraId);
    try {
      const res = await fetch("/api/cameras/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stop", cameraId }),
      });
      if (res.ok) {
        setAttendanceBanner(`Disconnected ${label}. Other cameras continue running.`);
        await loadBridge();
        onRefresh();
      }
    } finally {
      setConnectingKey(null);
    }
  };

  const testDbCamera = async (cam: CameraSourceDto) => {
    setTestingId(cam.id);
    try {
      const res = await fetch(`/api/cameras/${cam.id}/test`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; diagnostics?: { message: string } };
      setTestMsgs((prev) => ({
        ...prev,
        [cam.id]: { ok: Boolean(data.ok), msg: data.diagnostics?.message || "Test finished." },
      }));
      onRefresh();
    } finally {
      setTestingId(null);
    }
  };

  const ipCameras = cameras.filter((c) => ["rtsp", "onvif", "mjpeg", "hls", "rtmp", "webrtc"].includes(c.type));
  const mobileDbCameras = cameras.filter((c) => c.type === "mobile");
  const laptopDbCam = cameras.find((c) => c.type === "laptop");

  return (
    <div className="space-y-4">
      {/* Real-Time Autopilot Diagnostic Strip */}
      <div className="rounded-xl border border-token surface-elevated px-3.5 py-2 flex flex-wrap items-center justify-between gap-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <Chip tone={bridgeOnline && !bridgeError ? "emerald" : "red"}>
            {bridgeOnline && !bridgeError ? "Backend: Connected" : `Backend: Error (auto-retry 3s)`}
          </Chip>
          {bridgeError && <span className="text-red-500 font-medium max-w-80 truncate" title={bridgeError}>{bridgeError}</span>}
          <span className="font-mono text-secondary-token">Frames/s: <strong className="text-primary-token">{framesPerSec}</strong></span>
          <span className="font-mono text-secondary-token">Detections/s: <strong className="text-primary-token">{detsPerSec}</strong></span>
          {filterReadout && (
            <span className="font-mono text-secondary-token">
              Filter: <strong className="text-primary-token">Raw {filterReadout.raw} → Shown {filterReadout.passed}</strong>
            </span>
          )}
          <Chip tone={ethicalPct >= 80 ? "emerald" : "amber"}>Ethical: {ethicalPct}%</Chip>
          <Chip tone={violationPct > 20 ? "red" : "neutral"}>Violation: {violationPct}%</Chip>
        </div>
        <div className="flex items-center gap-2 min-w-0">
          {lastCapture ? (
            <>
              {lastCapture.photoUrl && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={lastCapture.photoUrl} alt="Last auto-capture" className="h-6 w-6 rounded object-cover border border-token shrink-0" />
              )}
              <span className="truncate text-[10.5px] text-secondary-token">
                Last Capture: <strong className="text-primary-token">{lastCapture.time}</strong> · {lastCapture.clipStatus.replace(/_/g, " ")}
              </span>
            </>
          ) : (
            <span className="text-[10.5px] text-muted-token">Last Capture: waiting for live trigger…</span>
          )}
        </div>
      </div>

      {/* Compact Airy Glass Hero Strip (3D Orb OFF by default for fast CPU) */}
      <div className="rounded-2xl border border-token glass-surface px-4 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {showHero3D && <Hero3DScene className="h-14 w-14 shrink-0" />}
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold tracking-tight text-primary-token">
              Vigil Sentinel Pro — Multi-Camera Vision Wall
            </h2>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <Chip tone={bridgeOnline ? "emerald" : "amber"}>
                {bridgeOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                {bridgeOnline ? `Bridge Online · ${bridgeCams.length} active` : "Bridge Offline (local webcams active)"}
              </Chip>
              {attendanceBanner && (
                <Chip tone="emerald">
                  <ScanFace className="h-3 w-3" /> {attendanceBanner}
                </Chip>
              )}
              {watchAlert && (
                <Chip tone="red">{watchAlert}</Chip>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-token p-0.5 text-[10.5px] font-semibold">
            <button
              type="button"
              onClick={() => setSpeedPreset("fast")}
              className={`rounded-md px-2 py-1 ${speedPreset === "fast" ? "bg-cyan-600 text-white" : "text-secondary-token"}`}
            >
              Fast Live
            </button>
            <button
              type="button"
              onClick={() => setSpeedPreset("custom")}
              className={`rounded-md px-2 py-1 ${speedPreset === "custom" ? "bg-cyan-600 text-white" : "text-secondary-token"}`}
            >
              Custom Search
            </button>
          </div>
          {speedPreset === "custom" && (
            <input
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="e.g. helmet, vest, phone"
              className="rounded-lg border border-token bg-surface-solid px-2.5 py-1.5 text-xs text-primary-token w-44"
            />
          )}
          <AddCamerasPhonesButtons canManage={canManage} onAdded={() => { void loadBridge(); onRefresh(); }} />
          <button
            type="button"
            onClick={() => setAutoCapture((v) => !v)}
            className={autoCapture ? buttonPrimary : buttonGhost}
            title="Auto-save HD photo + short clip on detected person or unknown face"
          >
            <Camera className="h-3.5 w-3.5" />
            Auto-Capture: {autoCapture ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={() => setStructureView((v) => !v)}
            className={structureView ? buttonPrimary : buttonGhost}
          >
            <Activity className="h-3.5 w-3.5" />
            Structure View: {structureView ? "ON" : "OFF"}
          </button>
          <Link href="/recognition-test" className={buttonGhost}>
            <ScanFace className="h-3.5 w-3.5 text-emerald-500" /> Recognition Test
          </Link>
          <div className="inline-flex rounded-lg border border-token p-0.5 text-[10.5px] font-semibold">
            {(["auto", "1x1", "2x2", "3x3"] as const).map((ly) => (
              <button
                key={ly}
                type="button"
                onClick={() => setGridLayout(ly)}
                className={`rounded-md px-2 py-1 uppercase ${gridLayout === ly ? "bg-cyan-600 text-white" : "text-secondary-token"}`}
              >
                {ly}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              refreshDevices();
              void loadBridge();
            }}
            title="Refresh cameras & local USB devices"
            className={buttonGhost}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        className={`grid gap-4 ${
          gridLayout === "1x1"
            ? "grid-cols-1"
            : gridLayout === "2x2"
            ? "grid-cols-1 md:grid-cols-2"
            : gridLayout === "3x3"
            ? "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
            : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3"
        }`}
      >
        {devices.length > 0 ? (
          devices.map((dev, idx) => (
            <IndependentLocalCameraTile
              key={dev.deviceId || `local-${idx}`}
              title={dev.label || `Laptop / USB Camera #${idx + 1}`}
              deviceId={dev.deviceId || undefined}
              cameraDbId={idx === 0 ? laptopDbCam?.id : undefined}
              structureView={structureView}
              customPrompt={speedPreset === "custom" ? customPrompt : ""}
              autoCapture={autoCapture}
              autoStart={idx === 0 && isAuthenticated}
              isAuthenticated={isAuthenticated}
              onAttendanceMatch={handleAttendanceMatch}
              onWatchHit={(label, pct, cam) => setWatchAlert(`TARGET FOUND ON ${cam}: ${label} (${pct}%)`)}
              onShotCaptured={(msg) => setAttendanceBanner(msg)}
              onTelemetryTick={handleTelemetryTick}
              onAutoCaptureSaved={(info) => setLastCapture(info)}
            />
          ))
        ) : (
          <IndependentLocalCameraTile
            title={laptopDbCam?.name || "Laptop Webcam"}
            cameraDbId={laptopDbCam?.id}
            structureView={structureView}
            customPrompt={speedPreset === "custom" ? customPrompt : ""}
            autoCapture={autoCapture}
            autoStart={isAuthenticated}
            isAuthenticated={isAuthenticated}
            onAttendanceMatch={handleAttendanceMatch}
            onWatchHit={(label, pct, cam) => setWatchAlert(`TARGET FOUND ON ${cam}: ${label} (${pct}%)`)}
            onShotCaptured={(msg) => setAttendanceBanner(msg)}
            onTelemetryTick={handleTelemetryTick}
            onAutoCaptureSaved={(info) => setLastCapture(info)}
          />
        )}

        {bridgeCams.map((bc) => {
          const isPhone = bc.sourceKind === "phone_web" || bc.cameraId.startsWith("phone");
          const isPaused = pausedBridgeIds.has(bc.cameraId);
          return (
            <div key={bc.cameraId} id={`tile-${bc.cameraId}`} className="overflow-hidden rounded-2xl border border-token bg-slate-950 flex flex-col shadow-lg">
              <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-[11px] text-slate-200">
                <div className="flex items-center gap-1.5 min-w-0">
                  {isPhone ? <Smartphone className="h-3.5 w-3.5 shrink-0 text-emerald-400" /> : <Camera className="h-3.5 w-3.5 shrink-0 text-sky-400" />}
                  <span className="truncate font-bold">{bc.name || bc.cameraId}</span>
                </div>
                <Chip tone={isPaused ? "amber" : bc.health === "ONLINE" ? "emerald" : bc.health === "RECONNECTING" ? "amber" : "red"}>
                  {isPaused ? "PAUSED" : bc.health} · {bc.fps} FPS
                </Chip>
              </div>
              <div className="relative aspect-video bg-black flex items-center justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/cameras/stream/${encodeURIComponent(bc.cameraId)}?s=${streamNonces[bc.cameraId] ?? 0}`}
                  alt={bc.name || bc.cameraId}
                  onError={() => {
                    if (!isPaused) scheduleStreamRetry(bc.cameraId);
                  }}
                  className="h-full w-full object-contain"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 px-3 py-2 text-[10px] text-slate-400 font-mono">
                <span className="truncate">{bc.cameraId}</span>
                <div className="flex flex-wrap gap-1">
                  <button type="button" onClick={() => bumpStreamNonce(bc.cameraId)} className={buttonGhost} title="Reconnect stream">
                    <RefreshCw className="h-3 w-3" />
                  </button>
                  <button type="button" onClick={() => openFullscreenEl(`tile-${bc.cameraId}`)} className={buttonGhost}>Full</button>
                  {canManage && (
                    <>
                      <button type="button" onClick={() => void togglePauseBridge(bc.cameraId, isPaused)} className={buttonGhost}>
                        {isPaused ? "Resume" : "Pause"}
                      </button>
                      <button
                        type="button"
                        disabled={connectingKey === bc.cameraId}
                        onClick={() => void disconnectOneBridge(bc.cameraId, bc.name || bc.cameraId)}
                        className={buttonDanger}
                      >
                        {connectingKey === bc.cameraId ? <Loader2 className="h-3 w-3 animate-spin" /> : <Square className="h-3 w-3" />}
                        Stop
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {[...ipCameras, ...mobileDbCameras]
          .filter((cam) => !bridgeCams.some((b) => b.cameraId === `cam_${cam.id}` || cam.endpointUrl.endsWith(b.cameraId)))
          .map((cam) => {
            const tm = testMsgs[cam.id];
            return (
              <div key={cam.id} className="overflow-hidden rounded-2xl border border-token bg-slate-950 flex flex-col shadow-lg">
                <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2 text-[11px] text-slate-200">
                  <span className="truncate font-bold">{cam.name}</span>
                  <Chip tone={cam.status === "online" ? "emerald" : cam.status === "error" ? "red" : "amber"}>
                    {cam.status.toUpperCase()}
                  </Chip>
                </div>
                <div className="relative aspect-video bg-black flex flex-col items-center justify-center p-4 text-center gap-2">
                  {cam.type === "mobile" ? <Smartphone className="h-6 w-6 text-slate-500" /> : <Camera className="h-6 w-6 text-slate-500" />}
                  <p className="font-mono text-[10px] text-slate-400 break-all max-w-64">{cam.endpointUrl}</p>
                  {tm && (
                    <p className={`text-[10px] max-w-72 ${tm.ok ? "text-emerald-400" : "text-amber-400"}`}>
                      {tm.msg}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/10 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canManage && (
                      <button
                        type="button"
                        disabled={connectingKey === `cam_${cam.id}`}
                        onClick={() => void connectOneCamera(cam)}
                        className={buttonPrimary}
                      >
                        {connectingKey === `cam_${cam.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                        Connect
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={testingId === cam.id}
                      onClick={() => void testDbCamera(cam)}
                      className={buttonGhost}
                    >
                      {testingId === cam.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <CheckCircle2 className="h-3 w-3 text-sky-400" />}
                      Test
                    </button>
                    {canManage && (
                      <button type="button" onClick={() => void renameDbCamera(cam)} className={buttonGhost}>
                        Rename
                      </button>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-slate-400">{cam.latencyMs} ms</span>
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}
