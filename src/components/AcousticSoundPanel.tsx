"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Volume2,
} from "lucide-react";
import { classifyAudio, extractFeatures, type AcousticVerdict } from "@/lib/acoustic";
import { Banner, Chip, EmptyState, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary } from "@/components/ui";

interface SoundEventRow {
  id: number;
  category: string;
  label: string;
  verdict: string;
  confidence: number;
  severity: string;
  rmsDb: number;
  peakDb: number;
  spectralCentroid: number;
  createdAt: string;
}

const ALL_SOUND_CLASSES = [
  "Gunshot / Explosion",
  "Glass Break / Shatter",
  "Scream / Human Distress",
  "Fire Alarm / Siren",
  "Gas / Steam Leak Hiss",
  "Machinery Fault / Rumble",
  "Infant Cry",
  "Vehicle Engine / Horn",
  "Dog Bark / Animal",
  "Bird Vocalization",
  "Human Speech",
  "Ambient Safe",
];

function extendedClassify(features: ReturnType<typeof extractFeatures>, base: AcousticVerdict): {
  category: string;
  label: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  confidence: number;
} {
  const crest = features.peakDb - features.rmsDb;
  if (features.peakDb >= -5 && crest >= 15 && features.spectralCentroidHz < 3000) {
    return { category: "gunshot", label: "Impulsive Gunshot / Explosion / Heavy Bang", severity: "CRITICAL", confidence: 0.86 };
  }
  if (features.spectralCentroidHz >= 4500 && features.rmsDb >= -32 && features.zeroCrossingRate >= 0.28) {
    return { category: "gas_hiss", label: "High-Pressure Gas / Steam Leak Hiss", severity: "HIGH", confidence: 0.82 };
  }
  if (features.spectralCentroidHz <= 350 && features.rmsDb >= -20) {
    return { category: "machinery_fault", label: "Heavy Machinery Fault / Vibration Rumble", severity: "MEDIUM", confidence: 0.8 };
  }
  return {
    category: base.category,
    label: base.label,
    severity: base.severity,
    confidence: base.confidence,
  };
}

export function AcousticSoundPanel({ enabled = true }: { enabled?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const runningRef = useRef(false);
  const lastPostRef = useRef(0);

  const [listening, setListening] = useState(false);
  const [liveDb, setLiveDb] = useState(-60);
  const [liveCentroid, setLiveCentroid] = useState(0);
  const [liveClass, setLiveClass] = useState<{ category: string; label: string; severity: string; confidence: number }>({
    category: "silence",
    label: "Standby — click Start All-Sound Monitor",
    severity: "LOW",
    confidence: 1,
  });

  const [subTab, setSubTab] = useState<"radar" | "sources" | "voiceprints">("radar");
  const [events, setEvents] = useState<SoundEventRow[]>([]);
  const [omniEvents, setOmniEvents] = useState<Array<{ id: number; domain: string; soundLabel: string; severity: string; confidence: number; decibelPeak: number; transcriptSnippet: string; speakerCode: string; visualFusionConfirmed: boolean; fusionDetail: string; evidenceAudioFile: string; createdAt: string }>>([]);
  const [clapPrompts, setClapPrompts] = useState<string[]>([]);
  const [clapInput, setClapInput] = useState("");
  const [sources, setSources] = useState<Array<{ sourceId: string; name: string; type: string; zoneName: string; linkedCameraId: string; enabled: boolean; status: string }>>([]);
  const [discoveredMics, setDiscoveredMics] = useState<Array<{ index: number; name: string }>>([]);
  const [newSrcId, setNewSrcId] = useState("usb_mic_1");
  const [newSrcName, setNewSrcName] = useState("Lab Array Mic");
  const [newSrcZone, setNewSrcZone] = useState("Main Lab");
  const [voiceprints, setVoiceprints] = useState<Array<{ memberCode: string; fullName: string; department: string; role: string; sampleCount: number }>>([]);
  const [vpCode, setVpCode] = useState("");
  const [vpName, setVpName] = useState("");
  const [customSoundLbl, setCustomSoundLbl] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [summary, setSummary] = useState({ total: 0, hazardousCount: 0, soundSafePct: 100, peakDb: -60, byCategory: {} as Record<string, number> });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [res, sRes, catRes, srcRes, vpRes] = await Promise.all([
        fetch("/api/acoustic", { cache: "no-store" }).catch(() => null),
        fetch("/api/sound-events", { cache: "no-store" }).catch(() => null),
        fetch("/api/universal/sound-categories", { cache: "no-store" }).catch(() => null),
        fetch("/api/audio-sources", { cache: "no-store" }).catch(() => null),
        fetch("/api/voiceprints", { cache: "no-store" }).catch(() => null),
      ]);
      if (res?.ok) {
        const data = (await res.json()) as {
          events: SoundEventRow[];
          summary: { total: number; hazardousCount: number; soundSafePct: number; peakDb: number; byCategory: Record<string, number> };
        };
        setEvents(data.events);
        setSummary(data.summary);
      }
      if (sRes?.ok) {
        const sd = await sRes.json();
        setOmniEvents(sd.events || []);
      }
      if (catRes?.ok) {
        const cd = await catRes.json();
        setClapPrompts(cd.active_clap_prompts || []);
      }
      if (srcRes?.ok) {
        const srd = await srcRes.json();
        setSources(srd.sources || []);
        setDiscoveredMics(srd.discovered || []);
      }
      if (vpRes?.ok) {
        const vd = await vpRes.json();
        setVoiceprints(vd.voiceprints || []);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const fileToB64 = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ""));
      r.onerror = () => reject(new Error("Read error"));
      r.readAsDataURL(file);
    });

  const analyzeUploadedAudio = async (file: File | null) => {
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const b64 = await fileToB64(file);
      const res = await fetch("/api/sound-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioBase64: b64, sourceId: file.name.slice(0, 32), zoneName: newSrcZone }),
      });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || "Audio analysis failed.");
      const evCount = out.analysis?.events?.length ?? 0;
      const fusions = out.analysis?.fusions?.length ?? 0;
      setNotice(`Analyzed "${file.name}" — ${evCount} polyphonic sound event(s), ${fusions} audio-visual fusion verdict(s).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    }
  };

  const addClapPrompt = async () => {
    if (!clapInput.trim()) return;
    const res = await fetch("/api/universal/sound/vocabulary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ add_prompt: clapInput.trim() }),
    });
    if (res.ok) {
      const d = await res.json();
      setClapPrompts(d.active_clap_prompts || []);
      setClapInput("");
      setNotice(`Added "${clapInput.trim()}" to live zero-shot CLAP sound detector.`);
    }
  };

  const saveAudioSource = async () => {
    setError(null);
    const res = await fetch("/api/audio-sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sourceId: newSrcId.trim(), name: newSrcName.trim(), type: "usb_mic", zoneName: newSrcZone.trim(), enabled: true }),
    });
    if (res.ok) {
      setNotice(`Registered audio source "${newSrcName}".`);
      await load();
    } else {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Failed to save source.");
    }
  };

  const enrollVoiceprintFile = async (file: File | null) => {
    if (!file || !vpCode.trim() || !vpName.trim()) {
      setError("Enter Member Code & Name before uploading voice sample.");
      return;
    }
    const b64 = await fileToB64(file);
    const res = await fetch("/api/voiceprints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ memberCode: vpCode.trim(), fullName: vpName.trim(), samplesBase64: [b64] }),
    });
    if (res.ok) {
      setNotice(`Enrolled voiceprint for ${vpName} (${vpCode}).`);
      setVpCode("");
      setVpName("");
      await load();
    }
  };

  const enrollCustomSoundFile = async (file: File | null) => {
    if (!file || !customSoundLbl.trim()) {
      setError("Enter Custom Sound label before uploading sample.");
      return;
    }
    const b64 = await fileToB64(file);
    const res = await fetch("/api/universal/sound/enroll-custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: customSoundLbl.trim(), samples_base64: [b64] }),
    });
    if (res.ok) {
      setNotice(`Enrolled zero-retraining custom sound "${customSoundLbl}".`);
      setCustomSoundLbl("");
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const stopMonitor = useCallback(() => {
    runningRef.current = false;
    setListening(false);
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      void ctxRef.current.close();
      ctxRef.current = null;
    }
  }, []);

  useEffect(() => () => stopMonitor(), [stopMonitor]);

  const startMonitor = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      source.connect(analyser);

      const timeBuf = new Float32Array(analyser.fftSize);
      const freqBuf = new Uint8Array(analyser.frequencyBinCount);
      runningRef.current = true;
      setListening(true);

      const drawAndAnalyze = () => {
        if (!runningRef.current) return;
        analyser.getFloatTimeDomainData(timeBuf);
        analyser.getByteFrequencyData(freqBuf);

        // Render live spectrum visualizer
        const canvas = canvasRef.current;
        if (canvas) {
          const g = canvas.getContext("2d");
          if (g) {
            g.fillStyle = "#060b16";
            g.fillRect(0, 0, canvas.width, canvas.height);
            const bars = 64;
            const step = Math.max(1, Math.floor(freqBuf.length / bars));
            const bw = canvas.width / bars;
            for (let i = 0; i < bars; i += 1) {
              const val = freqBuf[i * step]! / 255;
              const bh = val * (canvas.height - 8);
              g.fillStyle = val > 0.72 ? "#ef4444" : val > 0.45 ? "#f59e0b" : "#06b6d4";
              g.fillRect(i * bw + 1, canvas.height - bh, Math.max(2, bw - 2), bh);
            }
          }
        }

        const features = extractFeatures(timeBuf, ctx.sampleRate);
        const base = classifyAudio(features);
        const ext = extendedClassify(features, base);

        setLiveDb(Number.isFinite(features.rmsDb) ? Math.round(features.rmsDb) : -60);
        setLiveCentroid(Math.round(features.spectralCentroidHz));
        setLiveClass(ext);

        const now = Date.now();
        if (ext.category !== "silence" && ext.category !== "ambient" && now - lastPostRef.current >= 3500) {
          lastPostRef.current = now;
          void fetch("/api/acoustic", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              category: ext.category,
              label: ext.label,
              verdict: base.verdict,
              confidence: ext.confidence,
              severity: ext.severity,
              rmsDb: Number.isFinite(features.rmsDb) ? features.rmsDb : -60,
              peakDb: Number.isFinite(features.peakDb) ? features.peakDb : -60,
              spectralCentroid: features.spectralCentroidHz,
              zeroCrossingRate: features.zeroCrossingRate,
              bandEnergies: features.bandEnergies,
            }),
          })
            .then(() => load())
            .catch(() => undefined);
        }

        setTimeout(() => requestAnimationFrame(drawAndAnalyze), 180);
      };

      requestAnimationFrame(drawAndAnalyze);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Microphone access denied.");
    }
  };

  if (!enabled) {
    return <Banner tone="warning">Universal Sound Detection is toggled OFF in Admin Switchboard.</Banner>;
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricTile
          label="Sound-Safe Compliance %"
          value={`${summary.soundSafePct}%`}
          hint={`${summary.hazardousCount} hazardous / ${summary.total} events`}
          tone={summary.soundSafePct >= 90 ? "emerald" : summary.soundSafePct >= 75 ? "amber" : "red"}
        />
        <MetricTile label="Live Audio Level" value={`${liveDb} dB`} hint={`Centroid: ${liveCentroid} Hz`} tone={liveDb > -16 ? "red" : "cyan"} />
        <MetricTile label="Active Sound Class" value={liveClass.category.toUpperCase()} hint={liveClass.label} tone={liveClass.severity === "CRITICAL" ? "red" : liveClass.severity === "HIGH" ? "amber" : "emerald"} />
        <MetricTile label="Peak Recorded Level" value={`${summary.peakDb} dB`} hint="Across all microphones" />
      </div>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setSubTab("radar")} className={subTab === "radar" ? buttonPrimary : buttonGhost}>
          Acoustic Radar &amp; CLAP ({omniEvents.length})
        </button>
        <button type="button" onClick={() => setSubTab("sources")} className={subTab === "sources" ? buttonPrimary : buttonGhost}>
          Audio Source Manager ({sources.length})
        </button>
        <button type="button" onClick={() => setSubTab("voiceprints")} className={subTab === "voiceprints" ? buttonPrimary : buttonGhost}>
          Voiceprints &amp; Custom Sounds ({voiceprints.length})
        </button>
      </div>

      {subTab === "sources" && (
        <Panel title="Unlimited Audio Source Manager (USB Mics · RTSP Audio · Mobile Mic)" icon={<Mic className="h-4 w-4 text-cyan-500" />}>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 mb-3 text-xs">
            <input value={newSrcId} onChange={(e) => setNewSrcId(e.target.value)} placeholder="Source ID (usb_mic_1)" className="rounded-lg border border-token bg-transparent px-2.5 py-1.5 font-mono" />
            <input value={newSrcName} onChange={(e) => setNewSrcName(e.target.value)} placeholder="Display Name" className="rounded-lg border border-token bg-transparent px-2.5 py-1.5" />
            <input value={newSrcZone} onChange={(e) => setNewSrcZone(e.target.value)} placeholder="Zone / Camera" className="rounded-lg border border-token bg-transparent px-2.5 py-1.5" />
            <button type="button" onClick={() => void saveAudioSource()} className={buttonPrimary}>Add / Update Source</button>
          </div>
          {discoveredMics.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-1.5">
              {discoveredMics.map((m) => <Chip key={m.index} tone="cyan">#{m.index} {m.name}</Chip>)}
            </div>
          )}
          <div className="space-y-1.5 text-xs">
            {sources.map((s) => (
              <div key={s.sourceId} className="surface-elevated flex items-center justify-between rounded-lg border border-token px-3 py-2">
                <span><strong>{s.name}</strong> <span className="font-mono text-[10px] text-cyan-400">({s.sourceId})</span> · {s.zoneName}</span>
                <Chip tone={s.enabled ? "emerald" : "neutral"}>{s.status}</Chip>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {subTab === "voiceprints" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Panel title="Voiceprint Biometrics Enrollment (128-D FAISS)" icon={<ShieldCheck className="h-4 w-4 text-emerald-500" />}>
            <div className="space-y-2 text-xs">
              <input value={vpCode} onChange={(e) => setVpCode(e.target.value)} placeholder="SAP / Member Code (e.g. 79209)" className="w-full rounded-lg border border-token bg-transparent px-2.5 py-1.5" />
              <input value={vpName} onChange={(e) => setVpName(e.target.value)} placeholder="Full Name" className="w-full rounded-lg border border-token bg-transparent px-2.5 py-1.5" />
              <label className={`${buttonPrimary} w-full justify-center cursor-pointer`}>
                Upload Voice Sample (.wav)
                <input type="file" accept="audio/*" className="hidden" onChange={(e) => void enrollVoiceprintFile(e.target.files?.[0] ?? null)} />
              </label>
              <div className="pt-2 space-y-1">
                {voiceprints.map((v) => (
                  <div key={v.memberCode} className="flex justify-between rounded border border-token px-2.5 py-1.5">
                    <span>{v.fullName} ({v.memberCode})</span>
                    <Chip tone="emerald">{v.sampleCount} sample(s)</Chip>
                  </div>
                ))}
              </div>
            </div>
          </Panel>
          <Panel title="Instant Zero-Retraining Custom Sound Enrollment" icon={<Volume2 className="h-4 w-4 text-purple-400" />}>
            <div className="space-y-2 text-xs">
              <input value={customSoundLbl} onChange={(e) => setCustomSoundLbl(e.target.value)} placeholder='e.g. "factory buzzer", "bearing squeal"' className="w-full rounded-lg border border-token bg-transparent px-2.5 py-1.5" />
              <label className={`${buttonPrimary} w-full justify-center cursor-pointer`}>
                Upload Reference Clip (.wav)
                <input type="file" accept="audio/*" className="hidden" onChange={(e) => void enrollCustomSoundFile(e.target.files?.[0] ?? null)} />
              </label>
              <p className="text-[11px] text-secondary-token">Extracts a 64-D spectral/CLAP embedding and indexes it immediately in FAISS/NumPy for live matching.</p>
            </div>
          </Panel>
        </div>
      )}

      {subTab === "radar" && (
      <Panel
        title="All-Types Universal Sound & Acoustic Hazard Detection"
        subtitle="Dual-Branch: Raw polyphonic SED (Branch A) + Neural denoised speech/voiceprints/ASR (Branch B) + ±3s Audio-Visual Fusion."
        icon={<Volume2 className="h-4 w-4 text-cyan-500" />}
        actions={
          <div className="flex flex-wrap gap-2">
            <label className={`${buttonGhost} cursor-pointer`}>
              Analyze Audio File
              <input type="file" accept="audio/*" className="hidden" onChange={(e) => void analyzeUploadedAudio(e.target.files?.[0] ?? null)} />
            </label>
            {listening ? (
              <button type="button" onClick={stopMonitor} className={buttonDanger}>
                <MicOff className="h-3.5 w-3.5" /> Stop Microphone
              </button>
            ) : (
              <button type="button" onClick={() => void startMonitor()} className={buttonPrimary}>
                <Mic className="h-3.5 w-3.5" /> Start All-Sound Monitor
              </button>
            )}
            <button type="button" onClick={() => void load()} className={buttonGhost}>
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        }
      >
        <div className="space-y-3">
          <canvas ref={canvasRef} width={960} height={140} className="w-full h-36 rounded-xl border border-token bg-[#060b16]" />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-token surface-elevated px-3 py-2 text-xs">
            <span className="flex items-center gap-2 font-bold">
              {liveClass.severity === "CRITICAL" || liveClass.severity === "HIGH" ? (
                <AlertTriangle className="h-4 w-4 text-red-500" />
              ) : (
                <ShieldCheck className="h-4 w-4 text-emerald-500" />
              )}
              Live Detection: {liveClass.label}
            </span>
            <Chip tone={liveClass.severity === "CRITICAL" ? "red" : liveClass.severity === "HIGH" ? "amber" : "emerald"}>
              {liveClass.severity} · {Math.round(liveClass.confidence * 100)}%
            </Chip>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ALL_SOUND_CLASSES.map((c) => (
              <Chip key={c} tone="neutral">
                <Activity className="h-2.5 w-2.5 text-cyan-500" /> {c}
              </Chip>
            ))}
          </div>

          <div className="pt-2 border-t border-token space-y-2">
            <div className="flex flex-wrap gap-2 text-xs">
              <input
                value={clapInput}
                onChange={(e) => setClapInput(e.target.value)}
                placeholder='Custom Sound Vocabulary (CLAP): e.g. "propane tank hissing", "forklift beep"'
                className="flex-1 min-w-[240px] rounded-lg border border-token bg-transparent px-2.5 py-1.5"
              />
              <button type="button" onClick={() => void addClapPrompt()} className={buttonPrimary}>
                + Add Sound Prompt
              </button>
            </div>
            {clapPrompts.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {clapPrompts.slice(0, 16).map((p) => (
                  <Chip key={p} tone="cyan">{p}</Chip>
                ))}
              </div>
            )}
          </div>
        </div>
      </Panel>
      )}

      {omniEvents.length > 0 && (
        <Panel title="Omni-Acoustic Events, Audio-Visual Fusion & Playable Evidence Clips" icon={<ShieldCheck className="h-4 w-4 text-emerald-500" />}>
          <div className="space-y-2 max-h-[260px] overflow-y-auto text-xs">
            {omniEvents.map((oe) => (
              <div key={oe.id} className="surface-elevated rounded-lg border border-token p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-bold truncate">
                    {oe.soundLabel} <span className="font-mono text-[10px] text-cyan-400">[{oe.domain}]</span>
                  </p>
                  {oe.visualFusionConfirmed && <p className="text-[10.5px] font-semibold text-red-400">FUSION: {oe.fusionDetail}</p>}
                  {oe.transcriptSnippet && <p className="text-[10.5px] text-secondary-token truncate">&ldquo;{oe.transcriptSnippet}&rdquo; {oe.speakerCode && `(${oe.speakerCode})`}</p>}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Chip tone={oe.severity === "CRITICAL" ? "red" : oe.severity === "HIGH" ? "amber" : "cyan"}>{oe.severity} · {Math.round(oe.decibelPeak)} dB</Chip>
                  {oe.evidenceAudioFile && (
                    <audio controls preload="none" src={`/api/universal/sound/evidence/${encodeURIComponent(oe.evidenceAudioFile)}`} className="h-7 w-40" />
                  )}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      <Panel title="Logged Acoustic & Hazard Sound Events" icon={<Activity className="h-4 w-4 text-amber-500" />}>
        {events.length === 0 ? (
          <EmptyState title="No sound events recorded yet" hint="Click Start All-Sound Monitor to capture and classify live audio." />
        ) : (
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 surface-card border-b border-token text-[10px] uppercase text-muted-token">
                <tr>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Classification</th>
                  <th className="py-2 pr-3">Severity</th>
                  <th className="py-2 pr-3">RMS / Peak</th>
                  <th className="py-2">Centroid</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/15">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 font-mono text-[11px]">{new Date(ev.createdAt).toLocaleTimeString()}</td>
                    <td className="py-2 pr-3 uppercase font-bold text-cyan-500">{ev.category}</td>
                    <td className="py-2 pr-3 font-semibold">{ev.label}</td>
                    <td className="py-2 pr-3">
                      <Chip tone={ev.severity === "CRITICAL" ? "red" : ev.severity === "HIGH" ? "amber" : "emerald"}>
                        {ev.severity}
                      </Chip>
                    </td>
                    <td className="py-2 pr-3 tabular-nums-mono">
                      {Math.round(ev.rmsDb)} / {Math.round(ev.peakDb)} dB
                    </td>
                    <td className="py-2 tabular-nums-mono">{Math.round(ev.spectralCentroid)} Hz</td>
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
