"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import type { CameraSourceKind, CameraType } from "@/db/schema";
import { Banner, Chip, Field, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

type ModalTab = "cameras" | "phones";

interface CameraDraftRow {
  key: string;
  name: string;
  type: CameraType;
  endpointUrl: string;
  location: string;
}

interface PhoneRoomInfo {
  id: number;
  roomCode: string;
  joinToken: string;
  pinRequired: boolean;
  labelPrefix: string;
  defaultZone: string;
  maxPhones: number;
  whipBaseUrl: string;
  expiresAt: string;
  joinPath: string;
}

interface ConnectedPhoneRow {
  id: number;
  name: string;
  endpointUrl: string;
  location: string;
  status: string;
  lastTestedAt: string | null;
}

const PRESET_TEMPLATES: Array<{ label: string; name: string; type: CameraType; url: string; location: string }> = [
  { label: "RTSP CCTV", name: "CCTV Camera", type: "rtsp", url: "rtsp://admin:pass@192.168.1.50:554/stream1", location: "Main Gate" },
  { label: "ONVIF IP", name: "ONVIF Camera", type: "onvif", url: "rtsp://admin:pass@192.168.1.60:554/onvif1", location: "Perimeter" },
  { label: "Android IP Webcam", name: "Phone IP Webcam", type: "mjpeg", url: "http://192.168.1.70:8080/video", location: "Mobile Wi-Fi" },
  { label: "Laptop / USB Cam", name: "USB Webcam", type: "usb", url: "usb://0", location: "Workstation" },
  { label: "HLS Cloud", name: "Cloud HLS Feed", type: "hls", url: "https://example.com/live/stream.m3u8", location: "Remote Site" },
];

const QUICK_PHONE_COUNTS = [1, 3, 5, 10, 25, 50];

function sourceKindOf(type: CameraType): CameraSourceKind {
  if (type === "laptop" || type === "usb") return "webcam";
  if (type === "mobile") return "phone_web";
  if (type === "screen") return "screen";
  if (type === "video") return "media";
  return "ip_cctv";
}

function makeRow(seed?: Partial<CameraDraftRow>): CameraDraftRow {
  return {
    key: `r_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: seed?.name ?? "",
    type: seed?.type ?? "rtsp",
    endpointUrl: seed?.endpointUrl ?? "rtsp://admin:pass@192.168.1.50:554/stream1",
    location: seed?.location ?? "Main Zone",
  };
}

export function AddCamerasPhonesModal({
  open,
  initialTab = "cameras",
  canManage = false,
  onClose,
  onAdded,
}: {
  open: boolean;
  initialTab?: ModalTab;
  canManage?: boolean;
  onClose: () => void;
  onAdded?: () => void;
}) {
  const [tab, setTab] = useState<ModalTab>(initialTab);
  const [rows, setRows] = useState<CameraDraftRow[]>([makeRow({ name: "Camera 1" })]);
  const [showPaste, setShowPaste] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [autoConnect, setAutoConnect] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Phones tab state
  const [maxPhones, setMaxPhones] = useState(10);
  const [labelPrefix, setLabelPrefix] = useState("Phone");
  const [defaultZone, setDefaultZone] = useState("Mobile Patrol");
  const [roomPin, setRoomPin] = useState("");
  const [room, setRoom] = useState<PhoneRoomInfo | null>(null);
  const [connectedPhones, setConnectedPhones] = useState<ConnectedPhoneRow[]>([]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [loadingRoom, setLoadingRoom] = useState(false);
  const [lanIp, setLanIp] = useState<string>("");
  const [useHttpsQr, setUseHttpsQr] = useState(true);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setTab(initialTab);
      setError(null);
      setNotice(null);
    }
  }

  const joinFullUrl = useMemo(() => {
    if (!room) return "";
    if (typeof window === "undefined") return room.joinPath;
    const host = window.location.hostname;
    const isLocal = host === "localhost" || host === "127.0.0.1";
    const port = window.location.port || "3000";
    const targetHost = isLocal && lanIp ? lanIp : host;
    const proto = isLocal ? (useHttpsQr ? "https:" : "http:") : useHttpsQr ? "https:" : window.location.protocol;
    return `${proto}//${targetHost}:${port}${room.joinPath}`;
  }, [lanIp, room, useHttpsQr]);

  const loadPhoneRoom = useCallback(async () => {
    setLoadingRoom(true);
    try {
      const res = await fetch("/api/cameras/phone-room", { cache: "no-store" });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setError("Sign in at /login as Admin or Organizer to manage phone join rooms.");
        }
        return;
      }
      const d = (await res.json()) as {
        network?: { lanIp?: string };
        room?: PhoneRoomInfo | null;
        connectedPhones?: ConnectedPhoneRow[];
      };
      if (d.network?.lanIp) setLanIp(d.network.lanIp);
      if (d.room) {
        setRoom(d.room);
        setMaxPhones(d.room.maxPhones);
        setLabelPrefix(d.room.labelPrefix);
        setDefaultZone(d.room.defaultZone);
      }
      setConnectedPhones(d.connectedPhones ?? []);
    } catch {
      /* ignore */
    } finally {
      setLoadingRoom(false);
    }
  }, []);

  useEffect(() => {
    if (!open || tab !== "phones") return;
    const t = setTimeout(() => void loadPhoneRoom(), 0);
    return () => clearTimeout(t);
  }, [loadPhoneRoom, open, tab]);

  useEffect(() => {
    if (!joinFullUrl) return;
    let alive = true;
    void QRCode.toDataURL(joinFullUrl, {
      width: 220,
      margin: 1,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {
        if (alive) setQrDataUrl("");
      });
    return () => {
      alive = false;
    };
  }, [joinFullUrl]);

  if (!open) return null;

  const parsePastedLines = () => {
    const lines = pasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;
    const parsed: CameraDraftRow[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      const parts = line.split(",").map((p) => p.trim());
      if (parts.length >= 2) {
        const url = parts[1]!;
        const inferredType: CameraType = url.startsWith("rtsp")
          ? "rtsp"
          : url.startsWith("rtmp")
          ? "rtmp"
          : url.startsWith("usb://") || /^[0-9]$/.test(url)
          ? "usb"
          : url.includes(".m3u8")
          ? "hls"
          : "mjpeg";
        parsed.push(makeRow({ name: parts[0] || `Camera ${i + 1}`, type: inferredType, endpointUrl: url, location: parts[2] || "Bulk Import" }));
      } else {
        const url = parts[0]!;
        const inferredType: CameraType = url.startsWith("rtsp") ? "rtsp" : url.startsWith("rtmp") ? "rtmp" : url.includes(".m3u8") ? "hls" : "mjpeg";
        parsed.push(makeRow({ name: `Camera ${rows.length + parsed.length + 1}`, type: inferredType, endpointUrl: url, location: "Bulk Import" }));
      }
    }
    setRows((prev) => [...prev.filter((r) => r.name.trim() || r.endpointUrl.trim()), ...parsed]);
    setPasteText("");
    setShowPaste(false);
    setNotice(`Added ${parsed.length} camera row(s) from paste list. Review and click Save & Add.`);
  };

  const submitCameras = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) {
      setError("Sign in as Admin or Organizer to add cameras.");
      return;
    }
    const clean = rows.filter((r) => r.endpointUrl.trim().length > 0);
    if (clean.length === 0) {
      setError("Add at least one valid camera URL or USB index.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/cameras/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "bulk_connect",
          cameras: clean.map((r, idx) => ({
            name: r.name.trim() || `Camera ${idx + 1}`,
            type: r.type,
            sourceKind: sourceKindOf(r.type),
            endpointUrl: r.endpointUrl.trim(),
            location: r.location.trim() || "Main Zone",
            autoConnect,
          })),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        registeredCount?: number;
        bridgeResult?: { reachable?: boolean; started?: number };
      };
      if (!res.ok) {
        setError(data.error || `Failed to add cameras (HTTP ${res.status}).`);
        return;
      }
      setNotice(
        `Added ${data.registeredCount ?? clean.length} camera(s)` +
          (autoConnect
            ? data.bridgeResult?.reachable
              ? ` and sent connect request (${data.bridgeResult.started ?? 0} started on Vision Bridge).`
              : " (saved to DB; Vision Bridge offline)."
            : " in standby — connect them one by one anytime."),
      );
      setRows([makeRow({ name: "Camera 1" })]);
      onAdded?.();
    } catch {
      setError("Network error while adding cameras.");
    } finally {
      setSaving(false);
    }
  };

  const createOrUpdatePhoneRoom = async () => {
    if (!canManage) {
      setError("Sign in as Admin or Organizer to configure phone rooms.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/cameras/phone-room", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_or_rotate",
          rotate: true,
          maxPhones: Math.max(1, Math.min(200, Number(maxPhones) || 10)),
          labelPrefix: labelPrefix.trim() || "Phone",
          defaultZone: defaultZone.trim() || "Mobile Patrol",
          pin: roomPin.trim(),
        }),
      });
      const d = (await res.json().catch(() => ({}))) as {
        network?: { lanIp?: string };
        room?: PhoneRoomInfo;
        error?: string;
      };
      if (!res.ok || !d.room) {
        setError(d.error || `Could not create phone QR room (HTTP ${res.status}).`);
        return;
      }
      if (d.network?.lanIp) setLanIp(d.network.lanIp);
      setRoom(d.room);
      setNotice(`Multi-phone QR room ${d.room.roomCode} ready for up to ${d.room.maxPhones} phone(s)!`);
      onAdded?.();
    } catch {
      setError("Network error while creating phone join room.");
    } finally {
      setSaving(false);
    }
  };

  const copyJoinUrl = async () => {
    if (!joinFullUrl) return;
    try {
      await navigator.clipboard.writeText(joinFullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl border border-token glass-surface p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-token pb-3">
          <div>
            <h2 className="text-sm font-extrabold text-primary-token">
              Add Multiple Cameras or Phone Streams
            </h2>
            <p className="text-[11px] text-secondary-token">
              Register as many CCTV, IP, USB, or mobile phone cameras as you need — connect all at once or one by one.
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close modal" className={buttonGhost}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1.5 rounded-xl border border-token surface-elevated p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setTab("cameras");
              setError(null);
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              tab === "cameras" ? "bg-sky-600 text-white" : "text-secondary-token hover:text-primary-token"
            }`}
          >
            <Camera className="h-3.5 w-3.5" /> Add Multiple Cameras ({rows.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("phones");
              setError(null);
            }}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 transition ${
              tab === "phones" ? "bg-emerald-600 text-white" : "text-secondary-token hover:text-primary-token"
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" /> Add Phone(s) by QR ({maxPhones})
          </button>
        </div>

        {!canManage && (
          <Banner tone="warning">
            Sign in as <strong>Admin</strong> or <strong>Organizer</strong> at{" "}
            <Link href="/login" className="underline font-bold">
              /login
            </Link>{" "}
            to add or connect cameras.
          </Banner>
        )}
        {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
        {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

        {tab === "cameras" && (
          <form onSubmit={(e) => void submitCameras(e)} className="space-y-3">
            <div className="rounded-xl border border-token surface-elevated p-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-bold text-primary-token mr-1">Quick Wizard:</span>
              <button type="button" onClick={() => setRows((prev) => [...prev, makeRow({ name: `Laptop Webcam ${prev.length + 1}`, type: "laptop", endpointUrl: "browser://default-webcam", location: "Local Desk" })])} className={buttonGhost}>Laptop webcam</button>
              <button type="button" onClick={() => setTab("phones")} className={buttonGhost}>Phone (QR)</button>
              <button type="button" onClick={() => setRows((prev) => [...prev, makeRow({ name: `IP CCTV ${prev.length + 1}`, type: "rtsp", endpointUrl: "rtsp://admin:pass@192.168.1.50:554/stream1", location: "Gate" })])} className={buttonGhost}>IP/CCTV</button>
              <button type="button" onClick={() => setRows((prev) => [...prev, makeRow({ name: `NVR Ch ${prev.length + 1}`, type: "rtsp", endpointUrl: "rtsp://admin:pass@192.168.1.100:554/Streaming/Channels/101", location: "NVR/DVR" })])} className={buttonGhost}>NVR/DVR</button>
              <button type="button" onClick={() => setRows((prev) => [...prev, makeRow({ name: `USB Cam ${prev.length + 1}`, type: "usb", endpointUrl: "usb://0", location: "Workstation" })])} className={buttonGhost}>USB</button>
              <button type="button" onClick={() => setRows((prev) => [...prev, makeRow({ name: `Video File ${prev.length + 1}`, type: "video", endpointUrl: "upload://footage.mp4", location: "Archive" })])} className={buttonGhost}>Video file</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {PRESET_TEMPLATES.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() =>
                      setRows((prev) => [
                        ...prev,
                        makeRow({ name: `${p.name} ${prev.length + 1}`, type: p.type, endpointUrl: p.url, location: p.location }),
                      ])
                    }
                    className="rounded-lg border border-token surface-elevated px-2.5 py-1 text-[10.5px] font-semibold text-secondary-token hover:border-sky-500/50 hover:text-primary-token"
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowPaste((v) => !v)}
                className={buttonGhost}
              >
                {showPaste ? "Hide Paste Box" : "Bulk Paste URLs"}
              </button>
            </div>

            {showPaste && (
              <div className="rounded-xl border border-token surface-elevated p-3 space-y-2">
                <p className="text-[11px] font-semibold text-primary-token">
                  Paste one camera per line (<code>Name,rtsp://...,Location</code> or just URL):
                </p>
                <textarea
                  rows={4}
                  aria-label="Paste camera URLs"
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={"Gate Cam 1,rtsp://admin:pass@192.168.1.50:554/stream1,Main Gate\nParking Cam 2,http://192.168.1.60:8080/video,Parking"}
                  className={`${inputClass} font-mono text-[11px]`}
                />
                <button type="button" onClick={parsePastedLines} className={buttonPrimary}>
                  Add Lines to List
                </button>
              </div>
            )}

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {rows.map((row, idx) => (
                <div key={row.key} className="rounded-xl border border-token surface-elevated p-3 grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                  <div className="md:col-span-3">
                    <Field label={`Camera #${idx + 1} Name`}>
                      <input
                        value={row.name}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, name: e.target.value } : r)))
                        }
                        placeholder={`Camera ${idx + 1}`}
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <div className="md:col-span-2">
                    <Field label="Type">
                      <select
                        value={row.type}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, type: e.target.value as CameraType } : r)))
                        }
                        className={inputClass}
                      >
                        <option value="rtsp">RTSP CCTV</option>
                        <option value="onvif">ONVIF IP</option>
                        <option value="mjpeg">MJPEG / IP Cam</option>
                        <option value="hls">HLS (.m3u8)</option>
                        <option value="rtmp">RTMP</option>
                        <option value="usb">USB Index</option>
                        <option value="laptop">Laptop Cam</option>
                        <option value="mobile">Phone Web</option>
                      </select>
                    </Field>
                  </div>
                  <div className="md:col-span-4">
                    <Field label="Stream URL / USB Index">
                      <input
                        required
                        value={row.endpointUrl}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, endpointUrl: e.target.value } : r)))
                        }
                        placeholder="rtsp://... or http://...:8080/video or 0"
                        className={`${inputClass} font-mono text-[11px]`}
                      />
                    </Field>
                  </div>
                  <div className="md:col-span-2">
                    <Field label="Location">
                      <input
                        value={row.location}
                        onChange={(e) =>
                          setRows((prev) => prev.map((r) => (r.key === row.key ? { ...r, location: e.target.value } : r)))
                        }
                        placeholder="Gate / Lab"
                        className={inputClass}
                      />
                    </Field>
                  </div>
                  <div className="md:col-span-1 flex justify-end">
                    <button
                      type="button"
                      disabled={rows.length === 1}
                      onClick={() => setRows((prev) => prev.filter((r) => r.key !== row.key))}
                      className="rounded-lg p-2 text-muted-token hover:text-red-500 disabled:opacity-30"
                      title="Remove row"
                      aria-label="Remove camera row"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-token">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setRows((prev) => [...prev, makeRow({ name: `Camera ${prev.length + 1}` })])}
                  className={buttonGhost}
                >
                  <Plus className="h-3.5 w-3.5 text-sky-500" /> Add Another Camera
                </button>
                <label className="flex items-center gap-1.5 text-xs text-secondary-token cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoConnect}
                    onChange={(e) => setAutoConnect(e.target.checked)}
                    className="accent-sky-600"
                  />
                  Connect immediately to Vision Bridge
                </label>
              </div>
              <button type="submit" disabled={saving || !canManage} className={buttonPrimary}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Save &amp; Add {rows.length} Camera{rows.length === 1 ? "" : "s"}
              </button>
            </div>
          </form>
        )}

        {tab === "phones" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              <div className="space-y-3 rounded-xl border border-token surface-elevated p-4">
                <p className="text-xs font-bold text-primary-token">How Many Phones Do You Need?</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PHONE_COUNTS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxPhones(n)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold border transition ${
                        maxPhones === n
                          ? "bg-emerald-600 text-white border-emerald-600"
                          : "border-token surface-card text-secondary-token hover:text-primary-token"
                      }`}
                    >
                      {n} {n === 1 ? "Phone" : "Phones"}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Max Phones (1–200)">
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={maxPhones}
                      onChange={(e) => setMaxPhones(Number(e.target.value))}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Label Prefix">
                    <input value={labelPrefix} onChange={(e) => setLabelPrefix(e.target.value)} className={inputClass} />
                  </Field>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Zone / Location">
                    <input value={defaultZone} onChange={(e) => setDefaultZone(e.target.value)} className={inputClass} />
                  </Field>
                  <Field label="Optional PIN">
                    <input value={roomPin} onChange={(e) => setRoomPin(e.target.value)} placeholder="Leave empty for no PIN" className={inputClass} />
                  </Field>
                </div>
                <button
                  type="button"
                  disabled={saving || !canManage}
                  onClick={() => void createOrUpdatePhoneRoom()}
                  className={`${buttonPrimary} w-full`}
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <QrCode className="h-3.5 w-3.5" />}
                  Create / Update Phone Join QR
                </button>
              </div>

              <div className="rounded-xl border border-token surface-elevated p-4 flex flex-col items-center text-center gap-3">
                {loadingRoom ? (
                  <p className="text-xs text-secondary-token py-10 flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading QR room...
                  </p>
                ) : room && qrDataUrl ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qrDataUrl} alt="Phone join QR code" className="w-48 h-48 rounded-xl border border-token bg-white p-2" />
                    <div className="space-y-1 w-full">
                      <p className="text-xs font-bold text-primary-token">
                        Room <span className="font-mono text-sky-600 dark:text-sky-400">{room.roomCode}</span> · up to {room.maxPhones} phone(s)
                      </p>
                      <p className="font-mono text-[10px] break-all text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/25 rounded-lg px-2 py-1">
                        {joinFullUrl}
                      </p>
                      <div className="flex justify-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => setUseHttpsQr(true)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold border ${useHttpsQr ? "bg-emerald-600 text-white border-emerald-600" : "border-token text-secondary-token"}`}
                        >
                          HTTPS (Required for Phone Cam)
                        </button>
                        <button
                          type="button"
                          onClick={() => setUseHttpsQr(false)}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold border ${!useHttpsQr ? "bg-amber-600 text-white border-amber-600" : "border-token text-secondary-token"}`}
                        >
                          HTTP
                        </button>
                      </div>
                      <p className="text-[10px] text-amber-600 dark:text-amber-400">
                        Keep phone &amp; laptop on the same Wi-Fi. For phone camera access run{" "}
                        <code className="font-mono">npm run dev:https</code> (or <code className="font-mono">.\start-https.bat</code>) and tap Advanced → Proceed on the phone warning.
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2 w-full">
                      <button type="button" onClick={() => void copyJoinUrl()} className={buttonGhost}>
                        {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        {copied ? "Copied Link" : "Copy Join Link"}
                      </button>
                      <Link href={room.joinPath} target="_blank" className={buttonGhost}>
                        <ExternalLink className="h-3.5 w-3.5" /> Open Phone Page
                      </Link>
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-secondary-token py-10">
                    Click &ldquo;Create / Update Phone Join QR&rdquo; to generate a scannable link for multiple phones.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-token surface-elevated p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-primary-token">
                  Connected / Registered Phones ({connectedPhones.length})
                </span>
                <button type="button" onClick={() => void loadPhoneRoom()} className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline">
                  <RefreshCw className="h-3 w-3" /> Refresh
                </button>
              </div>
              {connectedPhones.length === 0 ? (
                <p className="text-[11px] text-muted-token">No phones joined yet. Scan the QR code above on 1 or more phones.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {connectedPhones.map((ph) => (
                    <div key={ph.id} className="rounded-lg border border-token surface-card px-2.5 py-2 flex items-center justify-between text-[11px]">
                      <span className="truncate font-semibold">{ph.name} · {ph.location}</span>
                      <Chip tone={ph.status === "online" ? "emerald" : "amber"}>{ph.status}</Chip>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Reusable trigger button pair dropped into EVERY camera section so users can
 * always add multiple cameras or multiple phones right from that screen.
 */
export function AddCamerasPhonesButtons({
  canManage = false,
  onAdded,
}: {
  canManage?: boolean;
  onAdded?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<ModalTab>("cameras");

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setTab("cameras");
          setOpen(true);
        }}
        className={buttonPrimary}
      >
        <Plus className="h-3.5 w-3.5" /> Add Multiple Cameras
      </button>
      <button
        type="button"
        onClick={() => {
          setTab("phones");
          setOpen(true);
        }}
        className={buttonGhost}
      >
        <Smartphone className="h-3.5 w-3.5 text-emerald-500" /> Add Phone(s)
      </button>
      <AddCamerasPhonesModal
        open={open}
        initialTab={tab}
        canManage={canManage}
        onClose={() => setOpen(false)}
        onAdded={onAdded}
      />
    </>
  );
}
