"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Camera, Radio, Square, SwitchCamera, Wifi } from "lucide-react";

export default function MobileStreamerPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [cameraName, setCameraName] = useState("Phone 1 — Gate");
  const [cameraId, setCameraId] = useState("phone_1");
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [includeMic, setIncludeMic] = useState(false);
  const [fps, setFps] = useState(3);
  const [streaming, setStreaming] = useState(false);
  const [sentFrames, setSentFrames] = useState(0);
  const [lastQuality, setLastQuality] = useState("—");
  const [lastDetections, setLastDetections] = useState(0);
  const [status, setStatus] = useState("Tap Start Streaming to broadcast this phone directly to the Command Center.");
  const [error, setError] = useState<string | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      const mr = (streamRef.current as MediaStream & { __vigilMr?: MediaRecorder }).__vigilMr;
      if (mr && mr.state !== "inactive") {
        try {
          mr.stop();
        } catch {
          /* ignore */
        }
      }
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
    setStreaming(false);
    setStatus("Streaming stopped.");
  }, []);

  useEffect(() => () => stop(), [stop]);

  const start = async () => {
    setError(null);
    const cleanId = cameraId.trim().replace(/[^a-zA-Z0-9_-]/g, "_") || "phone_1";
    setCameraId(cleanId);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: includeMic,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setStreaming(true);
      setSentFrames(0);
      setStatus(`Live streaming as "${cameraName}" (ID: ${cleanId})${includeMic ? " + Live Mic Audio" : ""} → Multi-Cam Wall`);

      // Optional parallel WebAudio WAV chunk uploader (does not block video FPS)
      if (includeMic && stream.getAudioTracks().length > 0) {
        try {
          const mr = new MediaRecorder(new MediaStream(stream.getAudioTracks()));
          mr.ondataavailable = (ev) => {
            if (!ev.data || ev.data.size < 256) return;
            const rd = new FileReader();
            rd.onload = () => {
              void fetch("/api/universal/stream/mobile-audio", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  audio_base64: String(rd.result || ""),
                  source_id: `${cleanId}_mic`,
                  camera_id: cleanId,
                  zone_name: cameraName.trim() || cleanId,
                }),
              }).catch(() => undefined);
            };
            rd.readAsDataURL(ev.data);
          };
          mr.start(2500);
          (stream as MediaStream & { __vigilMr?: MediaRecorder }).__vigilMr = mr;
        } catch {
          /* browser without MediaRecorder audio */
        }
      }

      const intervalMs = Math.max(180, Math.round(1000 / Math.max(1, Math.min(6, fps))));
      timerRef.current = setInterval(async () => {
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth <= 0) return;
        const canvas = canvasRef.current ?? document.createElement("canvas");
        canvasRef.current = canvas;
        const scale = Math.min(1, 960 / video.videoWidth);
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const b64 = canvas.toDataURL("image/jpeg", 0.72);
        try {
          const res = await fetch("/api/cameras/mobile-push", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cameraId: cleanId, name: cameraName.trim() || cleanId, imageBase64: b64 }),
          });
          if (res.status === 401 || res.status === 403) {
            setError("Sign in as Admin or Organizer on this phone first (/login), then retry.");
            stop();
            return;
          }
          if (res.ok) {
            const data = (await res.json()) as { detections?: number; quality_badge?: string };
            setSentFrames((n) => n + 1);
            setLastDetections(data.detections ?? 0);
            if (data.quality_badge) setLastQuality(data.quality_badge);
          }
        } catch {
          /* keep trying on transient Wi-Fi drop */
        }
      }, intervalMs);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Tip: mobile browsers over Wi-Fi require HTTPS or localhost for camera access; otherwise use IP Webcam MJPEG.)`
          : "Could not access phone camera.",
      );
    }
  };

  return (
    <main className="min-h-screen bg-[#070b14] text-slate-100 p-4 flex flex-col gap-4 max-w-xl mx-auto">
      <header className="flex items-center justify-between gap-2">
        <Link href="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:underline">
          <ArrowLeft className="w-4 h-4" /> Command Center
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-bold text-emerald-400">
          <Wifi className="w-3 h-3" /> ZERO-APP MOBILE STREAMER
        </span>
      </header>

      <section className="rounded-2xl border border-slate-700/70 bg-slate-900/70 p-4 space-y-3">
        <h1 className="text-base font-extrabold flex items-center gap-2">
          <Radio className="w-5 h-5 text-cyan-400" /> Turn This Phone Into a Live AI Camera
        </h1>
        <p className="text-xs text-slate-400 leading-relaxed">{status}</p>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Camera Name</span>
            <input
              value={cameraName}
              onChange={(e) => setCameraName(e.target.value)}
              disabled={streaming}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-semibold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Stream ID</span>
            <input
              value={cameraId}
              onChange={(e) => setCameraId(e.target.value)}
              disabled={streaming}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            disabled={streaming}
            onClick={() => setFacing((f) => (f === "environment" ? "user" : "environment"))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-semibold"
          >
            <SwitchCamera className="w-4 h-4 text-cyan-400" />
            {facing === "environment" ? "Rear Lens" : "Front Lens"}
          </button>
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 cursor-pointer">
            <input type="checkbox" disabled={streaming} checked={includeMic} onChange={(e) => setIncludeMic(e.target.checked)} className="accent-cyan-500" />
            <span className="text-slate-200 font-semibold">Live Mic Audio</span>
          </label>
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <span className="text-slate-400">FPS:</span>
            <select
              value={fps}
              disabled={streaming}
              onChange={(e) => setFps(Number(e.target.value))}
              className="bg-transparent font-mono font-bold outline-none"
            >
              <option value={2}>2</option>
              <option value={3}>3</option>
              <option value={4}>4</option>
              <option value={5}>5</option>
              <option value={6}>6</option>
            </select>
          </label>
          {streaming ? (
            <button
              type="button"
              onClick={stop}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 font-bold text-white"
            >
              <Square className="w-4 h-4" /> Stop Stream
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void start()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 font-bold text-white"
            >
              <Camera className="w-4 h-4" /> Start Streaming
            </button>
          )}
        </div>

        {error && <p className="rounded-lg border border-red-500/40 bg-red-500/10 p-2.5 text-xs text-red-300">{error}</p>}

        <div className="relative aspect-3/4 sm:aspect-video overflow-hidden rounded-xl border border-slate-700 bg-black">
          <video ref={videoRef} muted playsInline autoPlay className="h-full w-full object-cover" />
          {streaming && (
            <div className="absolute left-2.5 top-2.5 flex flex-wrap gap-1.5 text-[10px] font-mono">
              <span className="rounded bg-emerald-600/90 px-2 py-0.5 font-bold">LIVE</span>
              <span className="rounded bg-slate-900/85 px-2 py-0.5">Frames: {sentFrames}</span>
              <span className="rounded bg-slate-900/85 px-2 py-0.5">Detections: {lastDetections}</span>
              <span className="rounded bg-slate-900/85 px-2 py-0.5">Q: {lastQuality}</span>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
