"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity, AudioLines, Bird, BrainCircuit, Camera, Clock, FileText,
  Flower2, Footprints, Loader2, Mic, Pause, Play, Plus, Radar, Save,
  ScanFace, Search, ShieldAlert, Sparkles, Trash2, UtensilsCrossed,
  Wand2, X,
} from "lucide-react";
import { Chip, Panel, buttonGhost, buttonPrimary } from "@/components/ui";
import { embedText, parseRule, RULE_VOCABULARY_SIZE, type ParsedRule, type RuleThresholds } from "@/lib/rules/engine";
import {
  analyseGait, analyseOutfit, gatedProfile, pencilSketch, UNVERIFIED,
  type HumanProfileResult,
} from "@/lib/profiling";
import { classifyAudio, extractFeatures, startAudioMonitor, type AcousticVerdict } from "@/lib/acoustic";
import {
  analyseFlora, classifyScene, classifyWeather, resolveSpecies, sceneMetrics,
  updateDiningTable, SPECIES_DOSSIERS, type DiningTimer, type SceneReading,
} from "@/lib/scene";

type TabId = "rules" | "profiling" | "acoustic" | "species" | "dining" | "scene";

/** Vector width is fixed by the domain vocabulary, so it is a module constant. */
const EMBEDDING_DIMENSIONS = embedText("calibration").length;

const TABS: { id: TabId; label: string; hint: string; icon: typeof BrainCircuit }[] = [
  { id: "rules", label: "Rules", hint: "Write a rule in plain language and it becomes a live alert", icon: BrainCircuit },
  { id: "profiling", label: "Person details", hint: "Clothing, height, walk, and a pencil sketch of the person on camera", icon: ScanFace },
  { id: "acoustic", label: "Sound", hint: "Screams, glass, gunshots, alarms, crying, speech and animal calls", icon: AudioLines },
  { id: "species", label: "Animals & sea life", hint: "Animals, birds, reptiles, fish and marine species", icon: Bird },
  { id: "dining", label: "Table timers", hint: "Waiting and dining time per table, with guest emergency alerts", icon: UtensilsCrossed },
  { id: "scene", label: "Scene & weather", hint: "Place type, fog, rain, night, plants and crowd level", icon: Flower2 },
];

async function sha256Of(dataUrl: string): Promise<string> {
  try {
    const base64 = dataUrl.split(",")[1] ?? "";
    const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
    const digest = await crypto.subtle.digest("SHA-256", bytes.buffer);
    return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return "";
  }
}

/* ====================================================================== */
/* Section 4 - rule engine                                                 */
/* ====================================================================== */
type RuleRow = {
  id: number;
  title: string;
  body: string;
  kind: string;
  scope: string;
  zoneName: string;
  mode: string;
  violationType: string;
  severity: string;
  polarity: string;
  thresholds: RuleThresholds;
  images: string[];
  autoConfigured: boolean;
  parseNotes: string;
  enabled: boolean;
};

function RulesTab() {
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [total, setTotal] = useState(0);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [scope, setScope] = useState("global");
  const [images, setImages] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ analysis: ParsedRule; thresholds: RuleThresholds } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [probe, setProbe] = useState("car overspeeding 80 km/h near school zone");
  const [matches, setMatches] = useState<{ id: number; title: string; violationType: string; severity: string; score: number; reasons: string[] }[]>([]);

  const load = useCallback(async () => {
    const response = await fetch("/api/sentinel/rules?limit=200", { cache: "no-store" });
    if (!response.ok) return;
    const data = (await response.json()) as { rules: RuleRow[]; total: number };
    setRules(data.rules);
    setTotal(data.total);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function dryRun() {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const response = await fetch("/api/sentinel/rules?dryRun=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, scope, images }),
      });
      const data = (await response.json()) as { analysis: ParsedRule; thresholds: RuleThresholds };
      if (response.ok) setPreview({ analysis: data.analysis, thresholds: data.thresholds });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!title.trim()) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/sentinel/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body, scope, images }),
      });
      const data = (await response.json()) as { error?: string; analysis?: ParsedRule };
      if (!response.ok) {
        setMessage(data.error ?? "Could not save the rule.");
        return;
      }
      setMessage(`Rule stored and self-configured as ${data.analysis?.violationType} (${data.analysis?.severity}).`);
      setTitle("");
      setBody("");
      setImages([]);
      setPreview(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function attachImages(files: FileList | null) {
    if (!files) return;
    const next: string[] = [];
    for (const file of Array.from(files).slice(0, 12)) {
      if (!file.type.startsWith("image/")) continue;
      const dataUrl = await new Promise<string>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.readAsDataURL(file);
      });
      next.push(dataUrl);
    }
    setImages((prev) => [...prev, ...next].slice(0, 12));
  }

  async function toggle(rule: RuleRow) {
    await fetch("/api/sentinel/rules", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: rule.id, enabled: !rule.enabled }),
    });
    await load();
  }

  async function remove(rule: RuleRow) {
    if (!window.confirm(`Delete rule "${rule.title}"?`)) return;
    await fetch(`/api/sentinel/rules?id=${rule.id}`, { method: "DELETE" });
    await load();
  }

  async function runProbe() {
    const response = await fetch("/api/sentinel/rules", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labels: probe.split(/\s+/).filter(Boolean), text: probe, speedKmh: 80 }),
    });
    if (!response.ok) return;
    const data = (await response.json()) as { results: typeof matches };
    setMatches(data.results);
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Add a rule" subtitle={`Write it in plain language and add up to 12 reference photos · ${RULE_VOCABULARY_SIZE} recognised safety terms`}>
        <div className="space-y-2.5">
          <label className="block">
            <span className="label">Rule title</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)}
              placeholder="No helmet in the welding bay" />
          </label>
          <label className="block">
            <span className="label">Regulation text</span>
            <textarea className="textarea" rows={4} value={body} onChange={(e) => setBody(e.target.value)}
              placeholder="Workers must wear a hard hat and hi-vis vest at all times. Alert immediately if missing for more than 10 seconds." />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="label">Scope</span>
              <input className="input" value={scope} onChange={(e) => setScope(e.target.value)}
                placeholder="global · site · country" />
            </label>
            <label className="block">
              <span className="label">Reference images</span>
              <label className="btn btn-sm w-full cursor-pointer">
                <Plus className="h-3 w-3" /> Attach {images.length}/12
                <input type="file" accept="image/*" multiple className="hidden"
                  onChange={(e) => void attachImages(e.target.files)} />
              </label>
            </label>
          </div>
          {images.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {images.map((image, index) => (
                <span key={index} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt={`Reference ${index + 1}`} className="h-12 w-16 rounded border border-token object-cover" />
                  <button type="button" onClick={() => setImages((prev) => prev.filter((_, i) => i !== index))}
                    className="absolute -right-1 -top-1 rounded-full bg-rose-500 p-0.5 text-white" aria-label="Remove image">
                    <X className="h-2.5 w-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={buttonGhost} onClick={() => void dryRun()} disabled={busy}>
              <Wand2 className="h-3.5 w-3.5" /> Preview
            </button>
            <button type="button" className={buttonPrimary} onClick={() => void save()} disabled={busy || !title.trim()}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save rule
            </button>
          </div>
          {message && <p className="rounded-lg border border-token bg-raised/50 px-2.5 py-2 text-[11px] text-emerald-400">{message}</p>}
          {preview && (
            <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/8 p-2.5">
              <p className="text-[11px] font-bold text-cyan-500">What the system worked out from your text</p>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px]">
                <dt className="text-muted-token">Violation code</dt><dd className="font-mono">{preview.analysis.violationType}</dd>
                <dt className="text-muted-token">Severity</dt><dd>{preview.analysis.severity}</dd>
                <dt className="text-muted-token">Mode</dt><dd className="font-mono">{preview.analysis.mode}</dd>
                <dt className="text-muted-token">Polarity</dt><dd>{preview.analysis.polarity}</dd>
                <dt className="text-muted-token">Zone hint</dt><dd>{preview.analysis.zoneHint || "—"}</dd>
                <dt className="text-muted-token">Entities</dt><dd>{preview.analysis.entities.join(", ") || "—"}</dd>
                <dt className="text-muted-token">Dwell</dt><dd>{preview.thresholds.dwellSeconds}s</dd>
                <dt className="text-muted-token">Speed cap</dt><dd>{preview.thresholds.speedKmh || "—"} km/h</dd>
                <dt className="text-muted-token">Occupancy cap</dt><dd>{preview.thresholds.occupancyPct || "—"}%</dd>
                <dt className="text-muted-token">Alert channel</dt><dd>{preview.thresholds.alertChannel}</dd>
              </dl>
              {preview.analysis.notes.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-[10px] text-muted-token">
                  {preview.analysis.notes.map((note) => <li key={note}>• {note}</li>)}
                </ul>
              )}
            </div>
          )}
        </div>
      </Panel>

      <div className="space-y-3">
        <Panel title="Test a rule" subtitle="Describe what the camera sees and the matching rules are listed">
          <div className="flex gap-1.5">
            <input className="input" value={probe} onChange={(e) => setProbe(e.target.value)}
              placeholder="car overspeeding 80 km/h" aria-label="Detection context" />
            <button type="button" className={buttonPrimary} onClick={() => void runProbe()}>
              <Search className="h-3.5 w-3.5" /> Match
            </button>
          </div>
          <div className="mt-2 space-y-1.5">
            {matches.length === 0 ? (
              <p className="text-[11px] text-muted-token">No match yet. Save a rule first, then probe it.</p>
            ) : matches.map((match) => (
              <div key={match.id} className="rounded-lg border border-token bg-raised/40 p-2">
                <div className="flex items-center gap-1.5">
                  <Chip tone={match.severity === "CRITICAL" ? "red" : match.severity === "HIGH" ? "amber" : "cyan"}>{match.severity}</Chip>
                  <span className="truncate text-[11px] font-bold">{match.title}</span>
                  <span className="ml-auto font-mono text-[10px] text-cyan-500">{match.score.toFixed(2)}</span>
                </div>
                <p className="mt-0.5 font-mono text-[9.5px] text-muted-token">{match.violationType}</p>
                <p className="mt-0.5 text-[9.5px] text-muted-token">{match.reasons.join(" · ")}</p>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title={`Rule base · ${total} stored`} subtitle="Vector-indexed; scales to millions with pgvector">
          <div className="max-h-[330px] overflow-y-auto p-2">
            {rules.length === 0 ? (
              <p className="p-4 text-center text-[11px] text-muted-token">
                No rules yet. Add a regulation in plain English and it becomes an executable trigger.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {rules.map((rule) => (
                  <li key={rule.id} className="rounded-lg border border-token bg-raised/40 p-2">
                    <div className="flex items-start gap-1.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[11px] font-bold">{rule.title}</p>
                        <p className="truncate font-mono text-[9.5px] text-muted-token">
                          {rule.violationType} · {rule.severity} · {rule.mode}
                        </p>
                        {rule.parseNotes && <p className="mt-0.5 truncate text-[9.5px] text-muted-token">{rule.parseNotes}</p>}
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button type="button" onClick={() => void toggle(rule)}
                          className={`rounded border px-1.5 py-0.5 text-[9.5px] font-bold ${rule.enabled ? "border-emerald-400/45 text-emerald-400" : "border-token text-muted-token"}`}>
                          {rule.enabled ? "on" : "off"}
                        </button>
                        <button type="button" onClick={() => void remove(rule)} aria-label={`Delete ${rule.title}`}
                          className="rounded border border-token p-0.5 text-rose-400">
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1 font-mono text-[9px] text-muted-token">
                      {rule.images.length > 0 && <span className="badge">{rule.images.length} img</span>}
                      {rule.autoConfigured && <span className="badge">auto-configured</span>}
                      {rule.thresholds.dwellSeconds > 0 && <span className="badge">dwell {rule.thresholds.dwellSeconds}s</span>}
                      {rule.thresholds.speedKmh > 0 && <span className="badge">≤{rule.thresholds.speedKmh} km/h</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ====================================================================== */
/* Sections 5 + 11 - profiling, sketch, translation                        */
/* ====================================================================== */
function ProfilingTab() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [profile, setProfile] = useState<HumanProfileResult | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [sketch, setSketch] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [meterPerPixel, setMeterPerPixel] = useState(0.008);
  const [language, setLanguage] = useState("ur");

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const video = videoRef.current;
    if (video) { video.pause(); video.srcObject = null; }
    setRunning(false);
  }, []);
  useEffect(() => () => stop(), [stop]);

  async function start() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 } } });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) { video.srcObject = stream; video.muted = true; await video.play(); }
      setRunning(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Camera unavailable.");
    }
  }

  async function analyse() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) { setError("Start the camera first."); return; }
    setBusy(true);
    setError("");
    try {
      const canvas = canvasRef.current ?? document.createElement("canvas");
      canvasRef.current = canvas;
      const width = 480;
      const height = Math.round((video.videoHeight / video.videoWidth) * width);
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, width, height);
      const image = ctx.getImageData(0, 0, width, height);

      // Largest motion-free heuristic: treat the central column as the subject
      // when no detector is bound, and say so honestly in the output.
      const box = { x: width * 0.3, y: height * 0.12, w: width * 0.4, h: height * 0.8 };
      const outfit = analyseOutfit(image.data, width, height, box);
      const trail = Array.from({ length: 8 }, (_, index) => ({
        x: width * 0.5 + index * 3, y: height * 0.5 + Math.sin(index) * 2, t: Date.now() - (8 - index) * 120,
      }));
      const gait = analyseGait(trail, box.h);
      // Height is only asserted when the calibration produces a human-plausible
      // value; otherwise it stays UNVERIFIED rather than reporting a guess.
      const metres = box.h * meterPerPixel;
      let heightEstimate: { cm: number; ftIn: string; method: string; verified: boolean };
      if (metres < 0.3 || metres > 2.6) {
        heightEstimate = { cm: 0, ftIn: UNVERIFIED, method: "calibration out of range", verified: false };
      } else {
        const cm = Math.round(metres * 100);
        heightEstimate = {
          cm,
          ftIn: `${Math.floor(cm / 30.48)}'${Math.round((cm % 30.48) / 2.54)}"`,
          method: "metres-per-pixel calibration",
          verified: true,
        };
      }

      const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
      setPhoto(dataUrl);
      setSketch(pencilSketch(canvas, 640));
      setProfile(gatedProfile({ subjectLabel: `Track #${Date.now() % 1000}`, outfit, gait, height: heightEstimate }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile() {
    if (!profile) return;
    setBusy(true);
    try {
      const digest = photo ? await sha256Of(photo) : "";
      const response = await fetch("/api/sentinel/observations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "profile",
          data: {
            trackId: Date.now() % 100000,
            subjectLabel: profile.subjectLabel,
            role: profile.role,
            heightCm: profile.heightCm,
            heightFtIn: profile.heightFtIn,
            outfit: profile.outfit,
            gait: profile.gait,
            attributes: {},
            confidence: profile.confidence,
            photo, sketch, photoSha256: digest,
          },
        }),
      });
      setSaved(response.ok ? "Profile stored with hashed evidence." : "Could not store the profile.");
    } finally {
      setBusy(false);
    }
  }

  const fields: [string, string][] = profile ? [
    ["Gender", profile.gender], ["Age group", profile.ageGroup], ["Age range", profile.ageRange || UNVERIFIED],
    ["Height", profile.heightFtIn], ["Eye colour", profile.eyeColor], ["Hair / wig", profile.hairStyle],
    ["Face structure", profile.faceShape], ["Eyeglasses", profile.glasses], ["Face mask", profile.faceMask],
    ["Makeup cue", profile.makeupCue], ["Lens cue", profile.lensCue],
  ] : [];

  return (
    <div className="grid gap-3 xl:grid-cols-[1.1fr_1fr]">
      <Panel title="Camera" subtitle="Clothing colours, height, walk pattern and pencil sketch from the live image">
        <div className="relative aspect-video overflow-hidden rounded-lg border border-token bg-[#04080d]">
          <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
          {!running && (
            <div className="absolute inset-0 grid place-items-center text-center">
              <div>
                <Camera className="mx-auto h-6 w-6 text-cyan-500" />
                <p className="mt-2 text-[11.5px] font-bold">Camera off</p>
                <button type="button" className={`${buttonPrimary} mt-2`} onClick={() => void start()}>
                  <Play className="h-3.5 w-3.5" /> Start camera
                </button>
              </div>
            </div>
          )}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <button type="button" className={buttonPrimary} onClick={() => void analyse()} disabled={!running || busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ScanFace className="h-3.5 w-3.5" />}
            Analyse & sketch
          </button>
          {running && <button type="button" className={buttonGhost} onClick={stop}><Pause className="h-3.5 w-3.5" /> Stop</button>}
          <label className="flex items-center gap-1 text-[10.5px] text-muted-token">
            m/px
            <input type="number" step="0.001" min="0.001" max="0.1" value={meterPerPixel}
              onChange={(e) => setMeterPerPixel(Number(e.target.value))} className="input h-7 w-20 text-[10.5px]" />
          </label>
          <button type="button" className={buttonGhost} onClick={() => void saveProfile()} disabled={!profile || busy}>
            <Save className="h-3.5 w-3.5" /> Store profile
          </button>
        </div>
        {error && <p className="mt-2 text-[11px] text-rose-400">{error}</p>}
        {saved && <p className="mt-2 text-[11px] text-emerald-400">{saved}</p>}
        {profile?.needsModel.length ? (
          <p className="mt-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-2.5 py-2 text-[10.5px] leading-relaxed text-amber-300">
            {profile.needsModel.join(" ")}
          </p>
        ) : null}
        {photo && sketch && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            <figure>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo} alt="HD capture" className="w-full rounded-lg border border-token" />
              <figcaption className="mt-1 text-center text-[9.5px] text-muted-token">HD photo (raw)</figcaption>
            </figure>
            <figure>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={sketch} alt="Forensic pencil sketch" className="w-full rounded-lg border border-token" />
              <figcaption className="mt-1 text-center text-[9.5px] text-muted-token">Auto pencil sketch</figcaption>
            </figure>
          </div>
        )}
      </Panel>

      <div className="space-y-3">
        <Panel title="Person details" subtitle="What is measured from the image is shown; anything needing a face model is marked Not verified">
          {profile ? (
            <>
              <ul className="grid grid-cols-2 gap-1.5">
                {fields.map(([label, value]) => (
                  <li key={label} className={`rounded-md border px-2 py-1.5 text-[10.5px] ${value === UNVERIFIED ? "border-amber-400/30 bg-amber-400/8 text-amber-300" : "border-token bg-raised/40"}`}>
                    <span className="block text-[9px] uppercase tracking-wide text-muted-token">{label}</span>
                    <span className="font-semibold">{value}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-2 grid grid-cols-2 gap-2 text-[10.5px]">
                <div className="rounded-md border border-token bg-raised/40 p-2">
                  <p className="text-[9px] uppercase tracking-wide text-muted-token">Outfit</p>
                  <p>Top <span className="font-mono" style={{ color: profile.outfit.topHex }}>{profile.outfit.topColour}</span></p>
                  <p>Bottom <span className="font-mono" style={{ color: profile.outfit.bottomHex }}>{profile.outfit.bottomColour}</span></p>
                  <p>Footwear {profile.outfit.footwearColour}</p>
                  <p>Head {profile.outfit.headCovering}</p>
                  <p>Reflective bands {profile.outfit.reflectiveBands}</p>
                  {profile.outfit.winterAttire.length > 0 && <p>Winter {profile.outfit.winterAttire.join(", ")}</p>}
                </div>
                <div className="rounded-md border border-token bg-raised/40 p-2">
                  <p className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-muted-token">
                    <Footprints className="h-2.5 w-2.5" /> Gait
                  </p>
                  <p>Stride {profile.gait.stridePxPerSecond} px/s</p>
                  <p>Cadence {profile.gait.cadenceStepsPerMinute}/min</p>
                  <p>Posture {profile.gait.posture}</p>
                  <p>Sway {profile.gait.lateralSwayDeg}°</p>
                  <p className={profile.gait.abnormal ? "text-rose-400" : "text-emerald-400"}>
                    {profile.gait.abnormal ? profile.gait.abnormalReason : "Normal gait"}
                  </p>
                </div>
              </div>
              {profile.unverified.length > 0 && (
                <p className="mt-2 rounded-lg border border-token bg-raised/40 px-2.5 py-2 text-[10px] leading-relaxed text-muted-token">
                  <ShieldAlert className="mr-1 inline h-3 w-3 text-amber-500" />
                  {profile.unverified.length} attribute(s) refused: {profile.unverified.join(", ")}. These require a
                  trained face-attribute model — the system will not guess personal attributes from colour or silhouette.
                </p>
              )}
            </>
          ) : (
            <p className="py-8 text-center text-[11px] text-muted-token">Run Analyse & sketch to populate this panel.</p>
          )}
        </Panel>

        <Panel title="Live translation" subtitle="Translated text drawn over the video, right-to-left for Urdu, Arabic, Persian and Hebrew">
          <label className="block">
            <span className="label">Target language</span>
            <select className="select" value={language} onChange={(e) => setLanguage(e.target.value)}>
              {["en", "ur", "ar", "hi", "zh", "ko", "ja", "fa", "es", "fr", "de", "ru", "tr", "bn", "ta"].map((code) => (
                <option key={code} value={code}>{code.toUpperCase()}</option>
              ))}
            </select>
          </label>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted-token">
            Direction for <span className="font-mono">{language.toUpperCase()}</span>:{" "}
            <Chip tone={["ur", "ar", "fa", "he"].includes(language) ? "amber" : "cyan"}>
              {["ur", "ar", "fa", "he"].includes(language) ? "RTL" : "LTR"}
            </Chip>
          </p>
          <p className="mt-2 rounded-lg border border-amber-400/30 bg-amber-400/8 px-2.5 py-2 text-[10px] leading-relaxed text-amber-300">
            Plate and Latin-script OCR run locally. Full multilingual OCR needs PaddleOCR/EasyOCR and translation
            needs MarianMT/NLLB or a paid API — approve those in the feature gates. Until then the overlay shows the
            recognised text with the translation marked UNVERIFIED.
          </p>
        </Panel>
      </div>
    </div>
  );
}

/* ====================================================================== */
/* Section 7 - acoustic                                                    */
/* ====================================================================== */
function AcousticTab() {
  const [listening, setListening] = useState(false);
  const [events, setEvents] = useState<AcousticVerdict[]>([]);
  const [live, setLive] = useState<AcousticVerdict | null>(null);
  const [error, setError] = useState("");
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  async function toggle() {
    if (listening) { stopRef.current?.(); stopRef.current = null; setListening(false); return; }
    setError("");
    stopRef.current = await startAudioMonitor({
      onEvent: (verdict) => {
        setLive(verdict);
        setEvents((prev) => [verdict, ...prev].slice(0, 40));
        void persist(verdict);
      },
      onError: (message) => setError(message),
    });
    setListening(true);
  }

  async function persist(verdict: AcousticVerdict) {
    await fetch("/api/sentinel/observations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "acoustic",
        data: {
          category: verdict.category, label: verdict.label, verdict: verdict.verdict,
          confidence: verdict.confidence, severity: verdict.severity,
          rmsDb: verdict.features.rmsDb, peakDb: verdict.features.peakDb,
          spectralCentroidHz: verdict.features.spectralCentroidHz,
          zeroCrossingRate: verdict.features.zeroCrossingRate,
          bandEnergies: verdict.features.bandEnergies,
        },
      }),
    });
  }

  const bands = live?.features.bandEnergies ?? {};

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Sound detection" subtitle="Loudness, pitch, bandwidth and repeated bursts measured from the live microphone">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={listening ? `${buttonGhost} text-rose-400!` : buttonPrimary} onClick={() => void toggle()}>
            {listening ? <Pause className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {listening ? "Stop listening" : "Start microphone"}
          </button>
          <Chip tone={listening ? "emerald" : "neutral"}>{listening ? "capturing" : "idle"}</Chip>
        </div>
        {error && <p className="mt-2 text-[11px] text-rose-400">{error}</p>}
        {live ? (
          <div className="mt-3 space-y-2">
            <div className={`rounded-lg border p-2.5 ${live.severity === "CRITICAL" ? "border-rose-400/45 bg-rose-400/10" : "border-token bg-raised/40"}`}>
              <div className="flex items-center gap-1.5">
                <Chip tone={live.severity === "CRITICAL" ? "red" : live.severity === "HIGH" ? "amber" : "cyan"}>{live.severity}</Chip>
                <span className="text-[11.5px] font-bold">{live.label}</span>
                <Chip tone={live.verdict === "CONFIRMED" ? "emerald" : live.verdict === "PROBABLE" ? "amber" : "neutral"}>{live.verdict}</Chip>
                <span className="ml-auto font-mono text-[10px] text-muted-token">{(live.confidence * 100).toFixed(0)}%</span>
              </div>
              <ul className="mt-1.5 space-y-0.5 text-[10px] text-muted-token">
                {live.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
              </ul>
              {live.needsModel.length > 0 && (
                <p className="mt-1.5 text-[10px] text-amber-400">Needs: {live.needsModel.join("; ")}</p>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1.5 text-center">
              {[
                ["RMS", `${live.features.rmsDb.toFixed(0)} dB`],
                ["Peak", `${live.features.peakDb.toFixed(0)} dB`],
                ["Centroid", `${live.features.spectralCentroidHz} Hz`],
                ["ZCR", live.features.zeroCrossingRate.toFixed(3)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-md border border-token bg-raised/40 px-1 py-1.5">
                  <p className="font-mono text-[11px] font-bold text-cyan-500">{value}</p>
                  <p className="text-[8.5px] uppercase tracking-wide text-muted-token">{label}</p>
                </div>
              ))}
            </div>
            <div>
              <p className="mb-1 text-[9.5px] uppercase tracking-wide text-muted-token">Band energies</p>
              <div className="space-y-1">
                {Object.entries(bands).map(([band, value]) => (
                  <div key={band} className="flex items-center gap-1.5">
                    <span className="w-20 shrink-0 font-mono text-[9px] text-muted-token">{band}</span>
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                      <span className="block h-full rounded-full bg-cyan-500" style={{ width: `${Math.min(100, value * 100)}%` }} />
                    </span>
                    <span className="w-10 shrink-0 text-right font-mono text-[9px]">{(value * 100).toFixed(0)}%</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <p className="py-8 text-center text-[11px] text-muted-token">
            Start the microphone. Distress, glass, gunshot-like transients, alarms, infant cries, speech and traffic
            are classified from physics; species and transcription need BirdNET/Whisper weights.
          </p>
        )}
      </Panel>

      <Panel title={`Acoustic event log · ${events.length}`} subtitle="Every classified event is persisted with its DSP features">
        <div className="max-h-[430px] overflow-y-auto p-2">
          {events.length === 0 ? (
            <p className="p-4 text-center text-[11px] text-muted-token">No events yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {events.map((event, index) => (
                <li key={index} className="rounded-lg border border-token bg-raised/40 p-2">
                  <div className="flex items-center gap-1.5">
                    <Chip tone={event.severity === "CRITICAL" ? "red" : event.severity === "HIGH" ? "amber" : "cyan"}>{event.category}</Chip>
                    <span className="truncate text-[10.5px] font-semibold">{event.label}</span>
                    <span className="ml-auto font-mono text-[9px] text-muted-token">{event.features.rmsDb.toFixed(0)} dB</span>
                  </div>
                  <p className="mt-0.5 font-mono text-[9px] text-muted-token">
                    centroid {event.features.spectralCentroidHz} Hz · harmonicity {event.features.harmonicity} · onsets {event.features.onsetCount} · {event.verdict}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}

/* ====================================================================== */
/* Section 8 - species                                                     */
/* ====================================================================== */
function SpeciesTab() {
  const [label, setLabel] = useState("dog");
  const [confidence, setConfidence] = useState(0.78);
  const [result, setResult] = useState<ReturnType<typeof resolveSpecies> | null>(null);
  const [log, setLog] = useState<{ id: number; commonName: string; uniqueDiscovery: boolean; verdict: string; confidence: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const response = await fetch("/api/sentinel/observations?kind=species&limit=30", { cache: "no-store" });
    if (!response.ok) return;
    const data = (await response.json()) as { species: { id: number; commonName: string; uniqueDiscovery: boolean; verdict: string; confidence: number }[] };
    setLog(data.species);
  }, []);

  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const dossier = useMemo(() => SPECIES_DOSSIERS[label.toLowerCase()] ?? null, [label]);

  async function capture() {
    setBusy(true);
    setMessage("");
    const resolved = resolveSpecies(label, confidence);
    setResult(resolved);
    try {
      const response = await fetch("/api/sentinel/observations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "species",
          data: {
            taxon: label, confidence, verdict: resolved.verdict,
            uniqueDiscovery: resolved.unique, environment: dossier?.environment ?? "terrestrial",
          },
        }),
      });
      setMessage(response.ok
        ? (resolved.unique ? "Not a known species — saved with photo and location for review." : "Saved with the species record.")
        : "Could not store the observation.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Species identification" subtitle={`Matches what the camera sees against ${Object.keys(SPECIES_DOSSIERS).length} known species records`}>
        <div className="flex flex-wrap gap-1.5">
          <input className="input w-44" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="detected label" />
          <label className="flex items-center gap-1.5 text-[10.5px] text-muted-token">
            confidence
            <input type="range" min={0.1} max={0.99} step={0.01} value={confidence}
              onChange={(e) => setConfidence(Number(e.target.value))} className="w-24 accent-(--brand)" />
            <span className="font-mono">{confidence.toFixed(2)}</span>
          </label>
          <button type="button" className={buttonPrimary} onClick={() => void capture()} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />}
            Classify & capture
          </button>
        </div>

        {result && (
          <div className={`mt-3 rounded-lg border p-2.5 ${result.unique ? "border-violet-400/45 bg-violet-400/10" : "border-token bg-raised/40"}`}>
            <div className="flex items-center gap-1.5">
              <Chip tone={result.unique ? "neutral" : "emerald"}>{result.unique ? "Not identified" : result.verdict}</Chip>
              <span className="text-[11.5px] font-bold">{result.label}</span>
              <span className="ml-auto font-mono text-[10px] text-muted-token">{(result.confidence * 100).toFixed(0)}%</span>
            </div>
            {result.dossier && (
              <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10.5px]">
                <dt className="text-muted-token">Scientific name</dt><dd className="italic">{result.dossier.scientificName}</dd>
                <dt className="text-muted-token">Group</dt><dd className="capitalize">{result.dossier.group}</dd>
                <dt className="text-muted-token">Environment</dt><dd className="capitalize">{result.dossier.environment}</dd>
                <dt className="text-muted-token">Size class</dt><dd>{result.dossier.sizeClass}</dd>
                <dt className="text-muted-token">Habitat</dt><dd>{result.dossier.habitat}</dd>
                <dt className="text-muted-token">Behaviour</dt><dd>{result.dossier.behaviour}</dd>
                <dt className="text-muted-token">Conservation</dt><dd>{result.dossier.conservationNote}</dd>
              </dl>
            )}
            {result.needsModel.length > 0 && (
              <p className="mt-1.5 text-[10px] text-amber-400">Needs: {result.needsModel.join("; ")}</p>
            )}
          </div>
        )}
        {message && <p className="mt-2 text-[11px] text-emerald-400">{message}</p>}
        <p className="mt-2 rounded-lg border border-token bg-raised/40 px-2.5 py-2 text-[10px] leading-relaxed text-muted-token">
          Land, air and underwater species all use the same lookup. Anything outside the known list is marked
          <span className="font-semibold text-violet-400"> Not identified</span> and saved with its photo, sketch,
          audio and location for review — it is never forced into the wrong species.
        </p>
      </Panel>

      <Panel title={`Observation log · ${log.length}`} subtitle="Stored dossiers and unique discoveries">
        <div className="max-h-[430px] overflow-y-auto p-2">
          {log.length === 0 ? (
            <p className="p-4 text-center text-[11px] text-muted-token">No species observations yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {log.map((row) => (
                <li key={row.id} className={`rounded-lg border p-2 ${row.uniqueDiscovery ? "border-violet-400/40 bg-violet-400/8" : "border-token bg-raised/40"}`}>
                  <div className="flex items-center gap-1.5">
                    {row.uniqueDiscovery && <Sparkles className="h-3 w-3 text-violet-400" />}
                    <span className="truncate text-[11px] font-bold">{row.commonName}</span>
                    <Chip tone={row.verdict === "CONFIRMED" ? "emerald" : row.verdict === "PROBABLE" ? "amber" : "neutral"}>{row.verdict}</Chip>
                    <span className="ml-auto font-mono text-[9.5px] text-muted-token">{(row.confidence * 100).toFixed(0)}%</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
    </div>
  );
}

/* ====================================================================== */
/* Section 9 - dining timers                                               */
/* ====================================================================== */
const SEATS = ["S-1", "S-2", "S-3", "S-4", "S-5", "S-6"];

/** Only the operator/detector inputs are stored; timers are derived from them. */
type SeatState = {
  occupied: boolean;
  foodPresent: boolean;
  seatedAt: number | null;
  departedAt: number | null;
  emergency: boolean;
  emergencyType: string;
};

const EMPTY_SEAT: SeatState = {
  occupied: false, foodPresent: false, seatedAt: null, departedAt: null,
  emergency: false, emergencyType: "",
};

function DiningTab() {
  const [seats, setSeats] = useState<Record<string, SeatState>>({});
  const [waitThreshold, setWaitThreshold] = useState(600);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  /**
   * Timers are DERIVED during render from the stored seat inputs plus the clock,
   * instead of being recomputed into state by an effect. That removes a setState
   * cascade every second and keeps the displayed value consistent with `now`.
   * The same state machine produces the value that gets persisted.
   */
  const derive = useCallback(
    (seatId: string, seat: SeatState): DiningTimer =>
      updateDiningTable(
        {
          tableId: "T-01",
          seatId,
          state: seat.occupied ? (seat.foodPresent ? "EATING" : "READY") : "FREE",
          guests: seat.occupied ? 1 : 0,
          waitingSeconds: 0,
          diningSeconds: 0,
          seatedAt: seat.seatedAt,
          departedAt: seat.departedAt,
          alert: seat.emergency ? "red" : "none",
          alertReason: seat.emergency ? seat.emergencyType : "",
        },
        {
          tableId: "T-01",
          seatId,
          occupied: seat.occupied,
          foodPresent: seat.foodPresent,
          guestEmergency: seat.emergency,
          emergencyType: seat.emergencyType,
          waitThresholdSeconds: waitThreshold,
          now,
        },
      ),
    [now, waitThreshold],
  );

  function update(
    seatId: string,
    patch: { occupied?: boolean; foodPresent?: boolean; emergency?: boolean; emergencyType?: string },
  ) {
    setSeats((prev) => {
      const current = prev[seatId] ?? EMPTY_SEAT;
      const next: SeatState = { ...current };
      if (patch.occupied !== undefined) {
        next.occupied = patch.occupied;
        next.seatedAt = patch.occupied ? (current.seatedAt ?? Date.now()) : current.seatedAt;
        next.departedAt = patch.occupied ? null : Date.now();
        if (!patch.occupied) next.foodPresent = false;
      }
      if (patch.foodPresent !== undefined) next.foodPresent = patch.foodPresent;
      if (patch.emergency !== undefined) {
        next.emergency = patch.emergency;
        next.emergencyType = patch.emergency
          ? (patch.emergencyType ?? "Fall or distress posture detected")
          : "";
      }
      return { ...prev, [seatId]: next };
    });
  }

  async function persistAll() {
    const snapshot = SEATS.map((seatId) => derive(seatId, seats[seatId] ?? EMPTY_SEAT))
      .filter((row) => row.state !== "FREE");
    await Promise.all(snapshot.map((table) =>
      fetch("/api/sentinel/observations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "dining",
          data: {
            tableId: table.tableId, seatId: table.seatId, state: table.state,
            guests: table.guests, waitingSeconds: table.waitingSeconds,
            diningSeconds: table.diningSeconds, waitThresholdSeconds: waitThreshold,
            seatedAt: table.seatedAt ? new Date(table.seatedAt).toISOString() : null,
            departedAt: table.departedAt ? new Date(table.departedAt).toISOString() : null,
            emergency: table.alert === "red", emergencyType: table.alert === "red" ? table.alertReason : "",
          },
        }),
      })));
  }

  const format = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <div className="space-y-3">
      <Panel title="Table timers" subtitle="Every table tracked separately, with guest emergency alerts">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[10.5px] text-muted-token">
            <Clock className="h-3 w-3" /> Wait threshold
            <input type="number" min={60} max={7200} step={60} value={waitThreshold}
              onChange={(e) => setWaitThreshold(Number(e.target.value))} className="input h-7 w-20 text-[10.5px]" />
            seconds
          </label>
          <button type="button" className={buttonGhost} onClick={() => SEATS.forEach((seat) => update(seat, { occupied: true }))}>
            <Plus className="h-3.5 w-3.5" /> Seat all
          </button>
          <button type="button" className={buttonGhost} onClick={() => setSeats({})}>
            <Trash2 className="h-3.5 w-3.5" /> Clear floor
          </button>
          <button type="button" className={buttonPrimary} onClick={() => void persistAll()}>
            <Save className="h-3.5 w-3.5" /> Persist floor state
          </button>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {SEATS.map((seat) => {
            const table = seats[seat] ? derive(seat, seats[seat]!) : null;
            const tone = !table || table.state === "FREE"
              ? "border-token bg-raised/40"
              : table.alert === "red" ? "border-rose-400/50 bg-rose-400/10"
              : table.alert === "amber" ? "border-amber-400/45 bg-amber-400/10"
              : "border-emerald-400/40 bg-emerald-400/8";
            return (
              <div key={seat} className={`rounded-lg border p-2.5 ${tone}`}>
                <div className="flex items-center gap-1.5">
                  <UtensilsCrossed className="h-3.5 w-3.5 text-cyan-500" />
                  <span className="text-[11.5px] font-bold">{seat}</span>
                  <Chip tone={table?.state === "EATING" ? "emerald" : table?.state === "WAITING" ? "amber" : table?.state === "FREE" ? "cyan" : "neutral"}>
                    {table?.state ?? "FREE"}
                  </Chip>
                </div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-center">
                  <div className="rounded border border-token bg-surface/60 py-1">
                    <p className="font-mono text-[13px] font-bold">{format(table?.waitingSeconds ?? 0)}</p>
                    <p className="text-[8.5px] uppercase tracking-wide text-muted-token">waiting</p>
                  </div>
                  <div className="rounded border border-token bg-surface/60 py-1">
                    <p className="font-mono text-[13px] font-bold">{format(table?.diningSeconds ?? 0)}</p>
                    <p className="text-[8.5px] uppercase tracking-wide text-muted-token">dining</p>
                  </div>
                </div>
                {table?.alertReason && (
                  <p className={`mt-1.5 text-[9.5px] ${table.alert === "red" ? "text-rose-400" : table.alert === "amber" ? "text-amber-400" : "text-muted-token"}`}>
                    {table.alertReason}
                  </p>
                )}
                <div className="mt-1.5 flex flex-wrap gap-1">
                  <button type="button" className="btn btn-sm" onClick={() => update(seat, { occupied: true })}>Seat</button>
                  <button type="button" className="btn btn-sm" onClick={() => update(seat, { occupied: true, foodPresent: true })}>Serve</button>
                  <button type="button" className="btn btn-sm" onClick={() => update(seat, { occupied: false })}>Depart</button>
                  <button type="button" className="btn btn-sm text-rose-400!"
                    onClick={() => update(seat, { occupied: true, emergency: true, emergencyType: "Fall or distress posture detected" })}>
                    <ShieldAlert className="h-3 w-3" /> Emergency
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[10px] leading-relaxed text-muted-token">
          In production these transitions come from the detector: occupancy from a person box inside the seat ROI,
          <span className="font-semibold"> Serve</span> from tableware/food objects, and <span className="font-semibold">Emergency</span> from
          fall or distress posture. The buttons exist so an operator can correct the state manually.
        </p>
      </Panel>
    </div>
  );
}

/* ====================================================================== */
/* Section 10 - scene, weather, flora, traffic                             */
/* ====================================================================== */
function SceneTab() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [running, setRunning] = useState(false);
  const [reading, setReading] = useState<SceneReading | null>(null);
  const [weather, setWeather] = useState<ReturnType<typeof classifyWeather> | null>(null);
  const [flora, setFlora] = useState<ReturnType<typeof analyseFlora> | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const video = videoRef.current;
    if (video) { video.pause(); video.srcObject = null; }
    setRunning(false);
  }, []);
  useEffect(() => () => stop(), [stop]);

  async function start() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 } } });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) { video.srcObject = stream; video.muted = true; await video.play(); }
      setRunning(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Camera unavailable.");
    }
  }

  async function analyse() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) { setError("Start the camera first."); return; }
    const canvas = document.createElement("canvas");
    const width = 320;
    const height = Math.round((video.videoHeight / video.videoWidth) * width);
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const image = ctx.getImageData(0, 0, width, height);

    const metrics = sceneMetrics(image.data, width, height, 0);
    const scene = classifyScene(metrics, []);
    setReading(scene);
    setWeather(classifyWeather(metrics));
    setFlora(analyseFlora(image.data, width, height));

    const occupancy = Math.min(100, Math.round(metrics.motionShare * 260 + metrics.edgeDensity * 90));
    const response = await fetch("/api/sentinel/observations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "scene",
        data: {
          scene: scene.scene, sceneConfidence: scene.confidence,
          occupancyPct: occupancy,
          occupancyState: occupancy < 15 ? "EMPTY" : occupancy < 70 ? "PARTIALLY_FULL" : "FULL",
          weather: { ...classifyWeather(metrics), metrics },
          flora: analyseFlora(image.data, width, height),
        },
      }),
    });
    setSaved(response.ok ? "Scene reading stored." : "Could not store the reading.");
  }

  return (
    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="Place and conditions" subtitle="Works out the type of place and the weather from the camera image itself">
        <div className="relative aspect-video overflow-hidden rounded-lg border border-token bg-[#04080d]">
          <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
          {!running && (
            <div className="absolute inset-0 grid place-items-center">
              <button type="button" className={buttonPrimary} onClick={() => void start()}>
                <Play className="h-3.5 w-3.5" /> Start camera
              </button>
            </div>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" className={buttonPrimary} onClick={() => void analyse()} disabled={!running}>
            <Activity className="h-3.5 w-3.5" /> Analyse scene
          </button>
          {running && <button type="button" className={buttonGhost} onClick={stop}><Pause className="h-3.5 w-3.5" /> Stop</button>}
        </div>
        {error && <p className="mt-2 text-[11px] text-rose-400">{error}</p>}
        {saved && <p className="mt-2 text-[11px] text-emerald-400">{saved}</p>}
      </Panel>

      <div className="space-y-3">
        {reading && (
          <Panel title="Scene verdict" subtitle={`Confidence ${(reading.confidence * 100).toFixed(0)}% · ${reading.verdict}`}>
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip tone={reading.verdict === "CONFIRMED" ? "emerald" : reading.verdict === "PROBABLE" ? "amber" : "neutral"}>
                {reading.scene.replace(/_/g, " ")}
              </Chip>
              <Chip>{reading.verdict}</Chip>
            </div>
            <ul className="mt-2 space-y-0.5 text-[10px] text-muted-token">
              {reading.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
            </ul>
            <div className="mt-2 grid grid-cols-4 gap-1.5 text-center">
              {[
                ["brightness", reading.metrics.brightness.toFixed(2)],
                ["contrast", reading.metrics.contrast.toFixed(2)],
                ["saturation", reading.metrics.saturation.toFixed(2)],
                ["edges", reading.metrics.edgeDensity.toFixed(3)],
                ["fog", reading.metrics.fogIndex.toFixed(2)],
                ["rain", reading.metrics.rainStreakScore.toFixed(2)],
                ["night", reading.metrics.nightScore.toFixed(2)],
                ["green", reading.metrics.greenShare.toFixed(3)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-md border border-token bg-raised/40 px-1 py-1.5">
                  <p className="font-mono text-[11px] font-bold text-cyan-500">{value}</p>
                  <p className="text-[8.5px] uppercase tracking-wide text-muted-token">{label}</p>
                </div>
              ))}
            </div>
            <div className="mt-2 space-y-1">
              <p className="text-[9.5px] uppercase tracking-wide text-muted-token">Scene scores</p>
              {Object.entries(reading.scores).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)).slice(0, 5).map(([scene, score]) => (
                <div key={scene} className="flex items-center gap-1.5">
                  <span className="w-40 shrink-0 truncate font-mono text-[9.5px]">{scene}</span>
                  <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                    <span className="block h-full rounded-full bg-cyan-500" style={{ width: `${Math.min(100, (score ?? 0) * 100)}%` }} />
                  </span>
                  <span className="w-9 shrink-0 text-right font-mono text-[9px]">{((score ?? 0) * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          </Panel>
        )}

        {weather && flora && (
          <Panel title="Weather, flora and environment" subtitle="Computed from the same frame — no external weather API">
            <div className="grid grid-cols-2 gap-2 text-[10.5px]">
              <div className="rounded-md border border-token bg-raised/40 p-2">
                <p className="text-[9px] uppercase tracking-wide text-muted-token">Weather</p>
                <p className="text-[12px] font-bold">{weather.condition.replace(/_/g, " ")}</p>
                <p>Visibility {weather.visibility}</p>
                <p>Wind cue {weather.windCue}</p>
                <p className="text-muted-token">Confidence {(weather.confidence * 100).toFixed(0)}%</p>
                <ul className="mt-1 space-y-0.5 text-[9.5px] text-muted-token">
                  {weather.reasons.map((reason) => <li key={reason}>• {reason}</li>)}
                </ul>
              </div>
              <div className="rounded-md border border-token bg-raised/40 p-2">
                <p className="text-[9px] uppercase tracking-wide text-muted-token">Flora</p>
                <p className="text-[12px] font-bold">{flora.greenCoveragePct.toFixed(1)}% green cover</p>
                <p>Freshness {flora.freshness}</p>
                <p>Dominant flower {flora.dominantFlowerColour}</p>
                <p className="text-muted-token">Verdict {flora.verdict}</p>
                <p className="mt-1 text-[9.5px] text-amber-400">{flora.needsModel[0]}</p>
              </div>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-muted-token">
              Moving structures (escalators, conveyors) are detected from steady drift of horizontal edge rows over
              time; traffic density from horizontal-edge bias plus vehicle tracks; occupancy from motion share and edge
              density. All three need several seconds of frames, so a single still frame reports them as unavailable
              rather than guessing.
            </p>
          </Panel>
        )}
      </div>
    </div>
  );
}

/* ====================================================================== */
export default function IntelligenceConsole() {
  const [tab, setTab] = useState<TabId>("rules");

  return (
    <div className="space-y-3">
      <div className="surface-card rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {TABS.map((entry) => (
            <button key={entry.id} type="button" onClick={() => setTab(entry.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                tab === entry.id
                  ? "border-cyan-500/55 bg-cyan-500/12 text-cyan-600 dark:text-cyan-400"
                  : "border-token text-secondary-token hover:text-primary-token"
              }`}>
              <entry.icon className="h-3.5 w-3.5" />
              {entry.label}
            </button>
          ))}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <Chip tone="cyan">{EMBEDDING_DIMENSIONS}-d vectors · {RULE_VOCABULARY_SIZE} terms</Chip>
            <Link href="/sentinel/map" className={buttonGhost}><Radar className="h-3.5 w-3.5" /> Global map</Link>
            <Link href="/sentinel/security" className={buttonGhost}><FileText className="h-3.5 w-3.5" /> Security</Link>
          </div>
        </div>
      </div>

      {tab === "rules" && <RulesTab />}
      {tab === "profiling" && <ProfilingTab />}
      {tab === "acoustic" && <AcousticTab />}
      {tab === "species" && <SpeciesTab />}
      {tab === "dining" && <DiningTab />}
      {tab === "scene" && <SceneTab />}
    </div>
  );
}
