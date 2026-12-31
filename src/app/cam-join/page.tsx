"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Camera,
  Flashlight,
  Mic,
  MicOff,
  Radio,
  ShieldCheck,
  Square,
  SwitchCamera,
  Wifi,
} from "lucide-react";

type ResolutionPreset = "360p" | "480p" | "720p" | "1080p";

const RES_MAP: Record<ResolutionPreset, { w: number; h: number }> = {
  "360p": { w: 640, h: 360 },
  "480p": { w: 854, h: 480 },
  "720p": { w: 1280, h: 720 },
  "1080p": { w: 1920, h: 1080 },
};

function CamJoinInner() {
  const params = useSearchParams();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRef = useRef(false);

  const [roomCode, setRoomCode] = useState(params.get("room") ?? "");
  const [joinToken, setJoinToken] = useState(params.get("token") ?? "");
  const [pin, setPin] = useState("");
  const [pinRequired, setPinRequired] = useState(false);
  const [whipBaseUrl, setWhipBaseUrl] = useState("");
  const [roomStatus, setRoomStatus] = useState<"checking" | "valid" | "invalid">("checking");
  const [roomError, setRoomError] = useState<string | null>(null);
  const [activePhones, setActivePhones] = useState(0);
  const [maxPhones, setMaxPhones] = useState(100);

  const [cameraName, setCameraName] = useState("Phone-Cam");
  const [cameraId, setCameraId] = useState("phone_01");
  const [zone, setZone] = useState("Mobile Patrol");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [resolution, setResolution] = useState<ResolutionPreset>("480p");
  const [fps, setFps] = useState(4);
  const [includeMic, setIncludeMic] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [wakeLocked, setWakeLocked] = useState(false);

  const [streaming, setStreaming] = useState(false);
  const [transport, setTransport] = useState<"frame_push" | "webrtc_whip">("frame_push");
  const [sentFrames, setSentFrames] = useState(0);
  const [detections, setDetections] = useState(0);
  const [reconnects, setReconnects] = useState(0);
  const [insecureHttp, setInsecureHttp] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (typeof window !== "undefined") {
        setInsecureHttp(!window.isSecureContext && window.location.hostname !== "localhost" && window.location.hostname !== "127.0.0.1");
        const suffix = Math.floor(10 + Math.random() * 89);
        setCameraName(`Phone-${suffix}`);
        setCameraId(`phone_${suffix}_${Date.now().toString(36).slice(-3)}`);
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const validateRoom = useCallback(async () => {
    if (!roomCode.trim() || !joinToken.trim()) {
      setRoomStatus("invalid");
      setRoomError("Scan the QR Code from Vigil Sentinel Command Center to auto-fill Room Code & Token.");
      return;
    }
    setRoomStatus("checking");
    setRoomError(null);
    try {
      const r = await fetch(
        `/api/cameras/phone-room?validate=1&room=${encodeURIComponent(roomCode.trim())}&token=${encodeURIComponent(joinToken.trim())}`,
      );
      const data = (await r.json()) as {
        valid?: boolean;
        reason?: string;
        labelPrefix?: string;
        defaultZone?: string;
        maxPhones?: number;
        pinRequired?: boolean;
        whipBaseUrl?: string;
        activePhones?: number;
      };
      if (!data.valid) {
        setRoomStatus("invalid");
        setRoomError(data.reason || "Invalid or expired room link.");
        return;
      }
      setRoomStatus("valid");
      setPinRequired(Boolean(data.pinRequired));
      setWhipBaseUrl(data.whipBaseUrl || "");
      setActivePhones(data.activePhones ?? 0);
      setMaxPhones(data.maxPhones ?? 100);
      if (data.defaultZone) setZone(data.defaultZone);
      if (data.labelPrefix) {
        const suffix = Math.floor(10 + Math.random() * 89);
        setCameraName(`${data.labelPrefix}-${suffix}`);
      }
    } catch {
      setRoomStatus("invalid");
      setRoomError("Could not reach Command Center server.");
    }
  }, [joinToken, roomCode]);

  useEffect(() => {
    const t = setTimeout(() => {
      if (roomCode && joinToken) void validateRoom();
      else setRoomStatus("invalid");
    }, 0);
    return () => clearTimeout(t);
  }, [joinToken, roomCode, validateRoom]);

  const stopStream = useCallback(() => {
    activeRef.current = false;
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
      setWakeLocked(false);
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchOn(false);
    setTorchSupported(false);
    setStreaming(false);
  }, []);

  useEffect(() => () => stopStream(), [stopStream]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] });
      setTorchOn(next);
    } catch {
      setError("Torch / flashlight is not supported on this lens or browser.");
    }
  };

  const tryPublishWhip = async (stream: MediaStream, cleanId: string): Promise<boolean> => {
    if (!whipBaseUrl.trim() || typeof RTCPeerConnection === "undefined") return false;
    try {
      const pc = new RTCPeerConnection();
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const endpoint = `${whipBaseUrl.replace(/\/$/, "")}/${encodeURIComponent(cleanId)}/whip`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
        signal: AbortSignal.timeout(4500),
      });
      if (!res.ok) {
        pc.close();
        return false;
      }
      const answerSdp = await res.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
      pcRef.current = pc;
      return true;
    } catch {
      return false;
    }
  };

  const goLive = async () => {
    setError(null);
    if (pinRequired && !pin.trim()) {
      setError("This room requires a security PIN from the Command Center.");
      return;
    }
    const cleanId = cameraId.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "phone_01";
    setCameraId(cleanId);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access blocked. Open this link over HTTPS (or localhost) in Chrome or Safari.");
      return;
    }

    const resSpec = RES_MAP[resolution];
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: resSpec.w }, height: { ideal: resSpec.h } },
        audio: includeMic,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const vTrack = stream.getVideoTracks()[0];
      const caps = vTrack?.getCapabilities?.() as ({ torch?: boolean } | undefined);
      setTorchSupported(Boolean(caps?.torch));

      // WakeLock keeps phone screen awake during long shifts
      if ("wakeLock" in navigator) {
        try {
          wakeLockRef.current = await (navigator as Navigator & { wakeLock: { request: (t: "screen") => Promise<WakeLockSentinel> } }).wakeLock.request("screen");
          setWakeLocked(true);
        } catch {
          setWakeLocked(false);
        }
      }

      const whipOk = await tryPublishWhip(stream, cleanId);
      setTransport(whipOk ? "webrtc_whip" : "frame_push");
      setStreaming(true);
      setSentFrames(0);
      setReconnects(0);
      activeRef.current = true;

      let backoffMs = Math.max(120, Math.round(1000 / Math.max(1, Math.min(10, fps))));
      const baseInterval = backoffMs;

      const pushTick = async () => {
        if (!activeRef.current) return;
        const video = videoRef.current;
        if (video && video.readyState >= 2 && video.videoWidth > 0) {
          const canvas = canvasRef.current ?? document.createElement("canvas");
          canvasRef.current = canvas;
          const maxW = resolution === "360p" ? 640 : resolution === "480p" ? 800 : 960;
          const scale = Math.min(1, maxW / video.videoWidth);
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const b64 = canvas.toDataURL("image/jpeg", 0.68);
            try {
              const r = await fetch("/api/cameras/mobile-push", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  cameraId: cleanId,
                  name: cameraName.trim() || cleanId,
                  zone: zone.trim() || "Mobile Patrol",
                  imageBase64: b64,
                  roomCode: roomCode.trim(),
                  joinToken: joinToken.trim(),
                  pin: pin.trim(),
                  sourceKind: "phone_web",
                }),
              });
              if (r.status === 401) {
                setError("Room token or PIN rejected by Command Center.");
                stopStream();
                return;
              }
              if (r.ok) {
                const data = (await r.json()) as { detections?: number };
                setSentFrames((n) => n + 1);
                setDetections(data.detections ?? 0);
                backoffMs = baseInterval;
              } else {
                setReconnects((n) => n + 1);
                backoffMs = Math.min(5000, backoffMs * 2);
              }
            } catch {
              setReconnects((n) => n + 1);
              backoffMs = Math.min(5000, backoffMs * 2);
            }
          }
        }
        if (activeRef.current) {
          loopTimerRef.current = setTimeout(() => void pushTick(), backoffMs);
        }
      };

      void pushTick();
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} — Mobile browsers require HTTPS or localhost for camera access.`
          : "Could not access phone camera.",
      );
    }
  };

  return (
    <main className="min-h-screen bg-[#060b14] text-slate-100 p-3 sm:p-5 flex flex-col gap-3 max-w-lg mx-auto">
      <header className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-extrabold tracking-tight text-cyan-400">
          <Radio className="w-4 h-4" /> Vigil Zero-App Cam Join
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-bold text-emerald-400">
          <Wifi className="w-3 h-3" /> {activePhones}/{maxPhones}
        </span>
      </header>

      {insecureHttp && (
        <div className="rounded-xl border border-amber-500/45 bg-amber-500/12 p-3 text-[11px] text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          <span>
            <strong>HTTPS Required for Phone Camera:</strong> Chrome & Safari block camera access on plain HTTP LAN IPs.
            Open via HTTPS or run <code className="font-mono text-amber-100">cloudflared tunnel --url http://localhost:3000</code>.
          </span>
        </div>
      )}

      <section className="rounded-2xl border border-slate-700/70 bg-slate-900/75 p-4 space-y-3">
        {roomStatus === "valid" ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Room <strong>{roomCode}</strong> verified · Zero-App instant join ready</span>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950/70 p-3 text-xs">
            {roomError && <p className="text-[11px] text-amber-300">{roomError}</p>}
            <div className="grid grid-cols-2 gap-2">
              <input
                value={roomCode}
                onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                placeholder="Room Code"
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs"
              />
              <input
                value={joinToken}
                onChange={(e) => setJoinToken(e.target.value)}
                placeholder="Join Token"
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => void validateRoom()}
              className="w-full rounded-lg bg-cyan-600 py-1.5 text-xs font-bold text-white"
            >
              Verify Room
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Camera Label</span>
            <input
              value={cameraName}
              onChange={(e) => setCameraName(e.target.value)}
              disabled={streaming}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-semibold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Zone / Sector</span>
            <input
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              disabled={streaming}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs"
            />
          </label>
        </div>

        {pinRequired && (
          <input
            type="password"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            disabled={streaming}
            placeholder="Enter Room Security PIN"
            className="w-full rounded-lg border border-amber-500/45 bg-slate-950 px-3 py-2 text-xs text-white"
          />
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={resolution}
            disabled={streaming}
            onChange={(e) => setResolution(e.target.value as ResolutionPreset)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs"
          >
            <option value="360p">360p (100-Phone)</option>
            <option value="480p">480p (Balanced)</option>
            <option value="720p">720p HD</option>
            <option value="1080p">1080p FHD</option>
          </select>
          <select
            value={fps}
            disabled={streaming}
            onChange={(e) => setFps(Number(e.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs"
          >
            {[2, 3, 4, 6, 8, 10].map((v) => (
              <option key={v} value={v}>
                {v} FPS
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={streaming}
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-semibold"
          >
            <SwitchCamera className="w-4 h-4 text-cyan-400" />
            {facing === "environment" ? "Rear" : "Front"}
          </button>
          <button
            type="button"
            disabled={streaming}
            onClick={() => setIncludeMic((m) => !m)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 font-semibold ${
              includeMic ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-300" : "border-slate-700 bg-slate-950 text-slate-300"
            }`}
          >
            {includeMic ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
            Mic
          </button>
          {streaming && torchSupported && (
            <button
              type="button"
              onClick={() => void toggleTorch()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 font-semibold ${
                torchOn ? "border-amber-400 bg-amber-500/20 text-amber-200" : "border-slate-700 bg-slate-950 text-slate-300"
              }`}
            >
              <Flashlight className="w-4 h-4" /> Torch
            </button>
          )}
        </div>

        {streaming ? (
          <button
            type="button"
            onClick={stopStream}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-red-600 py-3 text-sm font-bold text-white"
          >
            <Square className="w-4 h-4" /> Stop Live Broadcast
          </button>
        ) : (
          <button
            type="button"
            disabled={roomStatus !== "valid"}
            onClick={() => void goLive()}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-600 disabled:opacity-45 py-3 text-sm font-bold text-white"
          >
            <Camera className="w-4 h-4" /> Go Live (Zero-App Broadcast)
          </button>
        )}

        {error && <p className="rounded-lg border border-red-500/40 bg-red-500/12 p-2.5 text-xs text-red-300">{error}</p>}

        <div className="relative aspect-4/3 overflow-hidden rounded-xl border border-slate-700 bg-black">
          <video ref={videoRef} muted playsInline autoPlay className="h-full w-full object-cover" />
          {streaming && (
            <div className="absolute left-2 top-2 right-2 flex flex-wrap gap-1.5 text-[10px] font-mono">
              <span className="rounded bg-emerald-600 px-2 py-0.5 font-bold text-white">LIVE</span>
              <span className="rounded bg-slate-950/85 px-2 py-0.5 text-cyan-300">
                {transport === "webrtc_whip" ? "WebRTC WHIP" : "Frame Push"}
              </span>
              <span className="rounded bg-slate-950/85 px-2 py-0.5">Frames: {sentFrames}</span>
              <span className="rounded bg-slate-950/85 px-2 py-0.5">AI: {detections}</span>
              {reconnects > 0 && <span className="rounded bg-amber-900/90 px-2 py-0.5 text-amber-200">Retry: {reconnects}</span>}
              {wakeLocked && <span className="rounded bg-purple-900/90 px-2 py-0.5 text-purple-200">Screen Awake</span>}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

export default function CamJoinPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#060b14] text-slate-300 flex items-center justify-center text-xs">Loading Zero-App Cam Join...</div>}>
      <CamJoinInner />
    </Suspense>
  );
}
