"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useState } from "react";
import { Camera, Check, Download, Film, HardDrive, Image as ImageIcon, RefreshCw, ShieldCheck, Trash2, X } from "lucide-react";
import type { MediaCaptureDto } from "@/types/vigilai";
import { ChunkedFileUploader } from "@/components/ChunkedFileUploader";
import { Banner, Chip, EmptyState, Field, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface EventCaptureRow {
  id: number;
  eventUid: string;
  eventType: "normal" | "possible_violation" | "unknown_person";
  actionTag?: string;
  cameraName: string;
  location: string;
  personName: string;
  personId: string;
  confidence: number;
  originalSha256: string;
  shotsJson: Record<string, string>;
  reviewStatus: string;
  reviewNotes: string;
  createdAt: string;
}

interface BridgeClipRow {
  file_name?: string;
  file?: string;
  camera_key?: string;
  kind?: string;
  clip_status?: string;
  action_tag?: string;
  duration_sec?: number;
  size_bytes?: number;
  timestamp?: string;
  created_at?: string;
  markers?: Array<{ sec?: number; label?: string; action_tag?: string; reason?: string }>;
}

interface RecordingConfig {
  mode: "continuous" | "motion" | "event_only" | "scheduled";
  fifoMaxGb: number;
  storageBackend: "local" | "s3";
  s3ConfigJson?: Record<string, string>;
}

const SHOT_LABELS: Array<[string, string]> = [
  ["01_full_frame.jpg", "1. Full Frame"],
  ["02_annotated.jpg", "2. Annotated"],
  ["03_person_crop.jpg", "3. Person Crop"],
  ["04_face_crop.jpg", "4. Face Crop"],
  ["05_full_body_crop.jpg", "5. Body Crop"],
  ["06_wide_context.jpg", "6. Wide Context"],
  ["07_followup_frame.jpg", "7. Moment Later"],
];

export function RecordingsScreen({
  captures,
  canManage,
  onRefresh,
}: {
  captures: MediaCaptureDto[];
  canManage: boolean;
  onRefresh: () => void;
}) {
  const [subTab, setSubTab] = useState<"events" | "video">("events");
  const [events, setEvents] = useState<EventCaptureRow[]>([]);
  const [filterType, setFilterType] = useState<string>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [recMode, setRecMode] = useState<RecordingConfig["mode"]>("continuous");
  const [fifoGb, setFifoGb] = useState(20);
  const [storageBackend, setStorageBackend] = useState<"local" | "s3">("local");
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Bucket, setS3Bucket] = useState("");
  const [bridgeClips, setBridgeClips] = useState<BridgeClipRow[]>([]);
  const [bridgeStatus, setBridgeStatus] = useState<Record<string, unknown> | null>(null);

  const loadEvents = useCallback(async () => {
    try {
      const res = await fetch(`/api/event-captures?type=${encodeURIComponent(filterType)}`, { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { captures?: EventCaptureRow[] };
        setEvents(d.captures ?? []);
      }
    } catch {
      /* ignore */
    }
  }, [filterType]);

  const loadRecorder = useCallback(async () => {
    try {
      const [cfgRes, clipRes] = await Promise.all([
        fetch("/api/recordings/config", { cache: "no-store" }),
        fetch("/api/universal/recorder/clips", { cache: "no-store" }).catch(() => null),
      ]);
      if (cfgRes.ok) {
        const d = (await cfgRes.json()) as { configs?: RecordingConfig[]; bridgeStatus?: Record<string, unknown> };
        const cfg = d.configs?.[0];
        if (cfg) {
          setRecMode(cfg.mode);
          setFifoGb(cfg.fifoMaxGb);
          setStorageBackend(cfg.storageBackend);
          setS3Endpoint(cfg.s3ConfigJson?.endpoint || "");
          setS3Bucket(cfg.s3ConfigJson?.bucket || "");
        }
        setBridgeStatus(d.bridgeStatus ?? null);
      }
      if (clipRes && clipRes.ok) {
        const d = (await clipRes.json()) as { clips?: BridgeClipRow[] };
        setBridgeClips(d.clips ?? []);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadEvents();
      void loadRecorder();
    }, 0);
    return () => clearTimeout(t);
  }, [loadEvents, loadRecorder]);

  const saveRecConfig = async () => {
    setError(null);
    const res = await fetch("/api/recordings/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cameraKey: "default",
        mode: recMode,
        fifoMaxGb: Number(fifoGb),
        storageBackend,
        s3ConfigJson: storageBackend === "s3" ? { endpoint: s3Endpoint, bucket: s3Bucket } : {},
      }),
    });
    const d = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; bridgeNote?: string };
    if (!res.ok) {
      setError(d.error || "Could not save recording settings.");
      return;
    }
    setNotice(d.bridgeNote || "Recording mode, FIFO cap and storage backend saved.");
    await loadRecorder();
  };

  const reviewEvent = async (id: number, status: "confirmed" | "dismissed") => {
    const res = await fetch("/api/event-captures", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, reviewStatus: status }),
    });
    if (res.ok) {
      setNotice(`Event marked ${status}.`);
      await loadEvents();
    }
  };

  const deleteEvent = async (ev: EventCaptureRow) => {
    if (!canManage) return;
    const res = await fetch(`/api/event-captures?id=${ev.id}`, { method: "DELETE" });
    if (res.ok) {
      setNotice(`Deleted event ${ev.eventUid} and its 7 captured photos.`);
      await loadEvents();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || "Could not delete event.");
    }
  };

  const clearAllEvents = async () => {
    if (!canManage || !window.confirm("Delete ALL 7-shot event captures from the gallery and disk?")) return;
    const res = await fetch("/api/event-captures?all=1", { method: "DELETE" });
    if (res.ok) {
      setNotice("Cleared all 7-shot event captures.");
      await loadEvents();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || "Could not clear events.");
    }
  };

  const deleteClip = async (fileName: string) => {
    if (!canManage) return;
    const res = await fetch(`/api/universal/recorder/clips/${encodeURIComponent(fileName)}`, { method: "DELETE" });
    if (res.ok) {
      setNotice(`Deleted clip ${fileName}.`);
      await loadRecorder();
    } else {
      setError("Could not delete clip (ensure Vision Bridge is online).");
    }
  };

  const clearAllClips = async () => {
    if (!canManage || !window.confirm("Delete ALL recorded video clips and continuous 24/7 segments?")) return;
    const res = await fetch("/api/universal/recorder/clips", { method: "DELETE" });
    if (res.ok) {
      setNotice("Cleared all video clips and continuous segments.");
      await loadRecorder();
    } else {
      setError("Could not clear video clips (ensure Vision Bridge is online).");
    }
  };

  return (
    <div className="space-y-5">
      <Panel
        title="Recordings & 7-Shot Event Gallery"
        subtitle="Dual-tier video recording (continuous low + 5s pre / 15s post high-quality event clips), FIFO limits, S3/MinIO, and SHA-256 7-shot event gallery."
        icon={<Film className="h-4 w-4 text-sky-500" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg border border-token surface-elevated p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setSubTab("events")}
                className={`rounded-md px-3 py-1 ${subTab === "events" ? "bg-sky-600 text-white" : "text-secondary-token"}`}
              >
                7-Shot Events ({events.length})
              </button>
              <button
                type="button"
                onClick={() => setSubTab("video")}
                className={`rounded-md px-3 py-1 ${subTab === "video" ? "bg-sky-600 text-white" : "text-secondary-token"}`}
              >
                Video & Recorder ({captures.length + bridgeClips.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                onRefresh();
                void loadEvents();
                void loadRecorder();
              }}
              className={buttonGhost}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
        }
      >
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {subTab === "events" && (
          <div className="space-y-4 mt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  ["all", "All Events"],
                  ["normal", "Normal / Compliant"],
                  ["possible_violation", "Possible Violation (Needs Review)"],
                  ["unknown_person", "Unknown Person"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilterType(key)}
                    className={filterType === key ? buttonPrimary : buttonGhost}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {canManage && events.length > 0 && (
                <button type="button" onClick={() => void clearAllEvents()} className={buttonDanger}>
                  <Trash2 className="h-3.5 w-3.5" /> Clear All Events
                </button>
              )}
            </div>

            {events.length === 0 ? (
              <EmptyState
                title="No 7-shot events captured yet"
                hint="Click 'Capture 7-Shot Event' on Live View or wait for a camera rule trigger. Every event saves all 7 frames + SHA-256 original hash."
              />
            ) : (
              <div className="space-y-4">
                {events.map((ev) => (
                  <div key={ev.id} className="rounded-2xl border border-token surface-card p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Camera className="h-4 w-4 text-sky-500" />
                        <span className="font-bold text-primary-token">{ev.cameraName}</span>
                        <Chip tone={ev.eventType === "possible_violation" ? "amber" : ev.eventType === "unknown_person" ? "red" : "emerald"}>
                          {ev.eventType === "possible_violation"
                            ? "Possible violation — needs review"
                            : ev.eventType === "unknown_person"
                            ? "Unknown person"
                            : "Normal / rule-following"}
                        </Chip>
                        {ev.actionTag && (
                          <Chip tone="cyan">{ev.actionTag.replace(/_/g, " ")}</Chip>
                        )}
                        <span className="text-secondary-token">
                          {ev.personName} ({ev.personId}) · {(ev.confidence * 100).toFixed(0)}%
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10.5px] text-muted-token">{new Date(ev.createdAt).toLocaleString()}</span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => void deleteEvent(ev)}
                            title={`Delete ${ev.eventUid}`}
                            className={buttonDanger}
                          >
                            <Trash2 className="h-3 w-3" /> Delete
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                      {SHOT_LABELS.map(([key, label]) => {
                        const raw = ev.shotsJson?.[key];
                        const src = raw
                          ? raw.startsWith("/")
                            ? raw
                            : `/api/universal/events/captures/${encodeURIComponent(ev.eventUid)}/${encodeURIComponent(raw)}`
                          : null;
                        return (
                          <div key={key} className="rounded-lg border border-token overflow-hidden bg-slate-900/80 flex flex-col">
                            <div className="aspect-square flex items-center justify-center overflow-hidden">
                              {src ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={src} alt={label} className="w-full h-full object-cover" loading="lazy" />
                              ) : (
                                <ImageIcon className="h-4 w-4 text-slate-500" />
                              )}
                            </div>
                            <span className="px-1.5 py-1 text-[9.5px] font-medium text-slate-200 truncate bg-slate-950/90">
                              {label}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-token">
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-muted-token">
                        <ShieldCheck className="h-3 w-3 text-emerald-500" />
                        SHA-256: {ev.originalSha256 ? `${ev.originalSha256.slice(0, 20)}...` : "not recorded"}
                      </span>
                      {canManage && ev.eventType === "possible_violation" && ev.reviewStatus === "pending" && (
                        <div className="flex gap-1.5">
                          <button type="button" onClick={() => void reviewEvent(ev.id, "confirmed")} className={buttonPrimary}>
                            <Check className="h-3 w-3" /> Confirm
                          </button>
                          <button type="button" onClick={() => void reviewEvent(ev.id, "dismissed")} className={buttonDanger}>
                            <X className="h-3 w-3" /> Dismiss
                          </button>
                        </div>
                      )}
                      {ev.reviewStatus !== "pending" && <Chip tone="neutral">Review: {ev.reviewStatus}</Chip>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {subTab === "video" && (
          <div className="space-y-4 mt-2">
            {canManage && (
              <div className="rounded-xl border border-token surface-elevated p-4 space-y-3 text-xs">
                <p className="font-bold text-primary-token flex items-center gap-1.5">
                  <HardDrive className="h-4 w-4 text-sky-500" /> Recorder Mode, FIFO Storage & Backend
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <Field label="Recording Mode">
                    <select value={recMode} onChange={(e) => setRecMode(e.target.value as RecordingConfig["mode"])} className={inputClass}>
                      <option value="continuous">Continuous (low-bitrate + HD events)</option>
                      <option value="motion">Motion triggered</option>
                      <option value="event_only">Event only (5s pre / 15s post)</option>
                      <option value="scheduled">Scheduled hours</option>
                    </select>
                  </Field>
                  <Field label="FIFO Storage Cap (GB)">
                    <input type="number" min={0.5} max={5000} step={0.5} value={fifoGb} onChange={(e) => setFifoGb(Number(e.target.value))} className={inputClass} />
                  </Field>
                  <Field label="Storage Backend">
                    <select value={storageBackend} onChange={(e) => setStorageBackend(e.target.value as "local" | "s3")} className={inputClass}>
                      <option value="local">Local Disk</option>
                      <option value="s3">S3 / MinIO (requires endpoint & boto3)</option>
                    </select>
                  </Field>
                </div>
                {storageBackend === "s3" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <Field label="S3 / MinIO Endpoint URL">
                      <input type="text" value={s3Endpoint} onChange={(e) => setS3Endpoint(e.target.value)} placeholder="http://127.0.0.1:9000" className={inputClass} />
                    </Field>
                    <Field label="Bucket Name">
                      <input type="text" value={s3Bucket} onChange={(e) => setS3Bucket(e.target.value)} placeholder="vigil-recordings" className={inputClass} />
                    </Field>
                  </div>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] text-secondary-token">
                    {bridgeStatus?.offline ? "Vision Bridge offline — settings saved to PostgreSQL." : `Storage used: ${String((bridgeStatus as { used_mb?: number } | null)?.used_mb ?? 0)} MB`}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void fetch("/api/universal/system/prune", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({}),
                        }).then(async (r) => {
                          if (r.ok) {
                            setNotice("Storage cleanup completed per FIFO cap.");
                            await loadRecorder();
                          } else {
                            setError("Could not run storage cleanup (ensure Vision Bridge is online).");
                          }
                        });
                      }}
                      className={buttonGhost}
                    >
                      Cleanup Storage Now
                    </button>
                    <button type="button" onClick={() => void saveRecConfig()} className={buttonPrimary}>
                      Save Recorder Settings
                    </button>
                  </div>
                </div>
              </div>
            )}

            {canManage && (
              <ChunkedFileUploader
                target="media"
                title="Upload Video Recordings or Images (up to 2 GB · Resumable)"
                subtitle="Supports MP4, MOV, AVI, MKV, WebM, JPG, PNG, WebP, ZIP."
                accept="video/*,image/*,.zip"
                onComplete={() => onRefresh()}
              />
            )}

            {bridgeClips.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-primary-token">Continuous 24/7 &amp; Event Video Clips ({bridgeClips.length})</p>
                  {canManage && (
                    <button type="button" onClick={() => void clearAllClips()} className={buttonDanger}>
                      <Trash2 className="h-3.5 w-3.5" /> Clear All Clips
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {bridgeClips.map((clip, ci) => {
                    const fname = clip.file_name || clip.file || `clip_${ci}`;
                    const clipTs = clip.timestamp || clip.created_at;
                    return (
                      <div key={fname} className="rounded-xl border border-token surface-card overflow-hidden text-xs">
                        <video src={`/api/universal/recorder/play/${encodeURIComponent(fname)}`} controls className="w-full aspect-video bg-slate-950" />
                        <div className="p-3 space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-primary-token truncate">{fname}</p>
                              <p className="text-[10px] text-muted-token">
                                {clip.camera_key || "camera"} · {clip.duration_sec ?? 0}s{clipTs ? ` · ${new Date(clipTs).toLocaleString()}` : ""}
                              </p>
                            </div>
                            {canManage && (
                              <button type="button" onClick={() => void deleteClip(fname)} className={buttonDanger}>
                                <Trash2 className="h-3 w-3" /> Delete
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {clip.clip_status && (
                              <Chip tone={clip.clip_status === "partial_video_saved" ? "amber" : clip.clip_status === "continuous_segment" ? "cyan" : "emerald"}>
                                {clip.clip_status.replace(/_/g, " ")}
                              </Chip>
                            )}
                            {clip.action_tag && (
                              <Chip tone="neutral">{clip.action_tag.replace(/_/g, " ")}</Chip>
                            )}
                          </div>
                          {clip.markers && clip.markers.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-1">
                              {clip.markers.map((m, i) => (
                                <Chip key={i} tone="amber">
                                  {m.action_tag ? `${m.action_tag.replace(/_/g, " ")}` : `${m.sec ?? 0}s: ${m.label || m.reason || "event"}`}
                                </Chip>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {captures.length === 0 && bridgeClips.length === 0 ? (
              <EmptyState title="No video recordings yet" hint="Upload videos above or trigger event clips from Live View." />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {captures.map((cap) => {
                  const isVideo = cap.kind === "recording" || cap.mimeType.startsWith("video/");
                  return (
                    <div key={cap.id} className="overflow-hidden rounded-xl border border-token surface-card flex flex-col">
                      <div className="aspect-video bg-slate-950 flex items-center justify-center overflow-hidden">
                        {isVideo ? (
                          <video src={cap.dataUrl} controls className="h-full w-full object-contain" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={cap.dataUrl} alt={cap.caption} className="h-full w-full object-contain" loading="lazy" />
                        )}
                      </div>
                      <div className="p-3 space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-bold truncate text-primary-token">
                            {isVideo ? <Film className="h-3.5 w-3.5 text-sky-500" /> : <ImageIcon className="h-3.5 w-3.5 text-emerald-500" />}
                            {cap.caption}
                          </span>
                          <Chip tone={isVideo ? "cyan" : "emerald"}>{cap.kind}</Chip>
                        </div>
                        <p className="text-[10.5px] text-secondary-token">
                          {cap.cameraName} · {cap.sizeKb} KB · {new Date(cap.createdAt).toLocaleString()}
                        </p>
                        <a href={cap.dataUrl} download={cap.caption} className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-sky-600 dark:text-sky-400 hover:underline pt-1">
                          <Download className="h-3 w-3" /> Download
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
