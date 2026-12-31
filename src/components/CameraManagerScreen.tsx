"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertCircle,
  Camera,
  CheckCircle2,
  FileVideo,
  Globe,
  Loader2,
  Monitor,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  Smartphone,
  Square,
  Trash2,
  Tv,
  Usb,
  Video,
  Wifi,
} from "lucide-react";
import type { ActiveTab, CameraSourceDto } from "@/types/vigilai";
import type { CameraStatus, CameraType, MonitoringMode, PpeScenario } from "@/db/schema";
import { MONITORING_MODES, PPE_SCENARIOS } from "@/lib/safety-config";
import { api } from "@/lib/api";
import { AddCamerasPhonesButtons } from "@/components/AddCamerasPhonesModal";
import { Banner, Chip, EmptyState, Field, MetricTile, Panel, buttonDanger, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";
import { MassCameraCommandHub } from "@/components/MassCameraCommandHub";

const TYPE_META: Record<CameraType, { label: string; icon: typeof Camera; defaultUrl: string; hint: string }> = {
  laptop: {
    label: "Laptop Webcam",
    icon: Camera,
    defaultUrl: "browser://navigator.mediaDevices/default",
    hint: "Built-in webcam via browser getUserMedia",
  },
  usb: {
    label: "USB / UVC / Capture Card",
    icon: Usb,
    defaultUrl: "usb://0",
    hint: "External USB webcam, microscope, HDMI capture card, or index 0-9",
  },
  mobile: {
    label: "Phone Camera (WebRTC / LAN)",
    icon: Smartphone,
    defaultUrl: "https://field-cam.local/mobile-webrtc",
    hint: "Phone browser Front/Back camera (HTTPS/LAN) or IP Webcam app",
  },
  mjpeg: {
    label: "Android/iOS IP Webcam (MJPEG)",
    icon: Video,
    defaultUrl: "http://192.168.1.50:8080/video",
    hint: "IP Webcam (:8080/video), DroidCam (:4747/video), ESP32-CAM (:81/stream)",
  },
  rtsp: {
    label: "RTSP CCTV / NVR",
    icon: Radio,
    defaultUrl: "rtsp://admin:pass@192.168.1.50:554/stream1",
    hint: "Hikvision, Dahua, Axis, Uniview, Reolink, TP-Link Tapo, Ezviz NVR",
  },
  onvif: {
    label: "ONVIF IP Camera",
    icon: Globe,
    defaultUrl: "rtsp://admin:pass@192.168.1.60:554/onvif1",
    hint: "Any worldwide ONVIF Profile S/T security camera (port 554/8899)",
  },
  hls: {
    label: "HLS Cloud / City Stream (.m3u8)",
    icon: Tv,
    defaultUrl: "https://example.com/live/stream.m3u8",
    hint: "Public traffic, highway, weather, or cloud camera .m3u8 feed",
  },
  rtmp: {
    label: "RTMP Drone / Bodycam / OBS",
    icon: Radio,
    defaultUrl: "rtmp://192.168.1.70:1935/live/drone1",
    hint: "DJI drone, body-worn camera, GoPro, or OBS Studio live push",
  },
  webrtc: {
    label: "WebRTC / WHEP Low-Latency",
    icon: Wifi,
    defaultUrl: "http://192.168.1.80:8889/cam1/whep",
    hint: "MediaMTX / go2rtc ultra-low-latency WebRTC endpoint",
  },
  screen: {
    label: "Screen / VMS Window Capture",
    icon: Monitor,
    defaultUrl: "screen://display-media",
    hint: "Capture any desktop VMS, browser tab, YouTube Live, or CCTV app",
  },
  video: {
    label: "Uploaded Video / Image",
    icon: FileVideo,
    defaultUrl: "upload://site-footage.mp4",
    hint: "Offline MP4, WebM, MOV, JPG, PNG frame-by-frame analysis",
  },
};

const QUICK_CAMERA_PRESETS: Array<{ label: string; type: CameraType; endpointUrl: string; name: string; location: string }> = [
  { label: "Android IP Webcam (:8080/video)", type: "mjpeg", endpointUrl: "http://192.168.1.50:8080/video", name: "Phone IP Webcam", location: "Mobile Wi-Fi" },
  { label: "DroidCam Wi-Fi (:4747/video)", type: "mjpeg", endpointUrl: "http://192.168.1.51:4747/video", name: "DroidCam Phone", location: "Mobile Wi-Fi" },
  { label: "Hikvision / Dahua RTSP", type: "rtsp", endpointUrl: "rtsp://admin:password@192.168.1.100:554/Streaming/Channels/101", name: "CCTV RTSP Gate", location: "Main Gate" },
  { label: "ONVIF IP Camera", type: "onvif", endpointUrl: "rtsp://admin:password@192.168.1.101:554/onvif1", name: "ONVIF Perimeter Cam", location: "Perimeter" },
  { label: "ESP32-CAM MJPEG", type: "mjpeg", endpointUrl: "http://192.168.1.120:80/stream", name: "ESP32-CAM Sensor", location: "Workshop" },
  { label: "HLS City / Cloud (.m3u8)", type: "hls", endpointUrl: "https://example.com/live/cam.m3u8", name: "Cloud HLS Feed", location: "Remote Site" },
  { label: "RTMP Drone / Bodycam", type: "rtmp", endpointUrl: "rtmp://192.168.1.70:1935/live/drone", name: "Drone / Bodycam RTMP", location: "Field Ops" },
  { label: "Laptop Webcam", type: "laptop", endpointUrl: "browser://navigator.mediaDevices/default", name: "Laptop Built-in Cam", location: "Command Desk" },
  { label: "USB / UVC Cam", type: "usb", endpointUrl: "usb://0", name: "External USB Cam", location: "Station 1" },
  { label: "Screen / VMS Capture", type: "screen", endpointUrl: "screen://display-media", name: "Desktop VMS Screen", location: "Control Room" },
];

const EMPTY_FORM = {
  name: "",
  type: "rtsp" as CameraType,
  endpointUrl: TYPE_META.rtsp.defaultUrl as string,
  location: "",
  scenario: "construction" as PpeScenario,
  monitoringMode: "ALL" as MonitoringMode,
  resolution: "1280x720",
  speedLimitKmh: 60,
  heavyLimitKmh: 40,
  zoneLimitKmh: 20,
  meterPerPixel: 0.05,
  expectedFlow: 1,
  notes: "",
};

interface Diagnostics {
  ok: boolean;
  message: string;
  latencyMs: number;
  testedAt: string;
}

export function CameraManagerScreen({
  cameras,
  isAdmin,
  canManage = false,
  onRefresh,
  onActivateAndOpen,
}: {
  cameras: CameraSourceDto[];
  isAdmin: boolean;
  canManage?: boolean;
  onRefresh: () => Promise<void>;
  onActivateAndOpen: (camera: CameraSourceDto, tab: ActiveTab) => void;
}) {
  const allowManage = isAdmin || canManage;
  const [form, setForm] = useState(EMPTY_FORM);
  const [showForm, setShowForm] = useState(false);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [connectingId, setConnectingId] = useState<number | null>(null);
  const [liveBridgeIds, setLiveBridgeIds] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Record<number, Diagnostics>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  const loadLiveBridgeIds = async () => {
    try {
      const res = await fetch("/api/cameras/bridge", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { cameras?: Array<{ cameraId: string }> };
        setLiveBridgeIds(new Set((d.cameras ?? []).map((c) => c.cameraId)));
      }
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    const t = setTimeout(() => void loadLiveBridgeIds(), 0);
    return () => clearTimeout(t);
  }, []);

  const toggleBridgeCamera = async (camera: CameraSourceDto, isLive: boolean) => {
    setConnectingId(camera.id);
    setError(null);
    setNotice(null);
    const cid = `cam_${camera.id}`;
    try {
      const source = camera.endpointUrl.startsWith("usb://") ? camera.endpointUrl.slice(6) : camera.endpointUrl;
      const res = await fetch("/api/cameras/bridge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isLive
            ? { action: "stop", cameraId: cid }
            : { action: "start", cameraId: cid, source, name: camera.name },
        ),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || `Failed to ${isLive ? "disconnect" : "connect"} ${camera.name}.`);
        return;
      }
      setNotice(
        isLive
          ? `Disconnected "${camera.name}". Other cameras remain connected.`
          : `Connected "${camera.name}" individually to the Vision Bridge.`,
      );
      await loadLiveBridgeIds();
      await onRefresh();
    } catch {
      setError(`Network error while toggling "${camera.name}".`);
    } finally {
      setConnectingId(null);
    }
  };

  const scanHardware = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setError("This browser cannot list video hardware. Use Chrome, Edge, Firefox or Safari over HTTPS or localhost.");
      return;
    }
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      /*
       * Browsers return EMPTY device labels until camera permission has been
       * granted once - that is why a scan can look like it found nothing.
       * So: ask for a throwaway stream first, list the devices while the
       * permission is live, then release the camera immediately.
       */
      let probe: MediaStream | null = null;
      try {
        probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      } catch (permissionError) {
        const name = (permissionError as { name?: string })?.name ?? "";
        if (name === "NotAllowedError") {
          setError(
            "Camera permission is blocked, so device names stay hidden. Click the camera icon in the address bar, choose Allow, then scan again."
          );
        } else if (name === "NotFoundError") {
          setError("No camera hardware was found on this machine. Connect a USB webcam and scan again.");
        } else if (name === "NotReadableError") {
          setError("Another application is using the camera. Close it, then scan again.");
        }
      }

      const list = await navigator.mediaDevices.enumerateDevices();
      const cameras = list.filter((device) => device.kind === "videoinput");
      setDevices(cameras);

      // Release the probe stream so the light turns off and Live Command can
      // claim the device.
      probe?.getTracks().forEach((track) => track.stop());

      if (cameras.length === 0) {
        setError("No camera hardware detected. Connect a USB webcam or enable the built-in camera, then scan again.");
        return;
      }
      const named = cameras.filter((device) => device.label.trim().length > 0);
      setNotice(
        named.length > 0
          ? `Found ${cameras.length} camera(s): ${named.map((device, index) => device.label || `Camera ${index + 1}`).join(", ")}.`
          : `Found ${cameras.length} camera(s), but this browser is withholding their names. They are still selectable by index in Live Command.`
      );
    } catch {
      setError("Hardware scan failed. Allow camera access and retry.");
    } finally {
      setScanning(false);
    }
  };

  // Deliberately no scan on mount: that would pop a camera permission prompt
  // before the operator asked for one. Scanning is an explicit action.

  const runTest = async (cameraId: number) => {
    setTestingId(cameraId);
    setError(null);
    setNotice(null);
    try {
      const targetCam = cameras.find((c) => c.id === cameraId);
      let extraBody: { clientProbeOk?: boolean; resolution?: string; detail?: string } | undefined;

      // Real browser hardware probe for laptop / USB cameras (never fake ok!)
      if (targetCam && (targetCam.type === "laptop" || targetCam.type === "usb")) {
        if (!navigator.mediaDevices?.getUserMedia) {
          extraBody = { clientProbeOk: false, detail: "Browser does not support getUserMedia (requires HTTPS or localhost)." };
        } else {
          try {
            const probeStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            const track = probeStream.getVideoTracks()[0];
            const s = track?.getSettings?.();
            const resLabel = s?.width && s?.height ? `${s.width}x${s.height}` : "active video";
            probeStream.getTracks().forEach((t) => t.stop());
            extraBody = { clientProbeOk: true, resolution: resLabel };
          } catch (camErr) {
            const msg = camErr instanceof Error ? camErr.message : "Camera permission denied or busy.";
            extraBody = { clientProbeOk: false, detail: `Webcam probe failed: ${msg}` };
          }
        }
      }

      const res = await fetch(`/api/cameras/${cameraId}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(extraBody ?? {}),
      });
      const result = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        diagnostics?: { message: string; latencyMs: number; testedAt?: string };
      };
      if (!res.ok) throw new Error(result.error || `Test failed (HTTP ${res.status}).`);
      setDiagnostics((prev) => ({
        ...prev,
        [cameraId]: {
          ok: Boolean(result.ok),
          message: result.diagnostics?.message ?? "Test completed.",
          latencyMs: result.diagnostics?.latencyMs ?? 0,
          testedAt: result.diagnostics?.testedAt ?? new Date().toISOString(),
        },
      }));
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection test failed.");
    } finally {
      setTestingId(null);
    }
  };

  const createCamera = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!allowManage) {
      setError("Admin or Organizer privileges are required to register camera sources.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.createCamera({
        ...form,
        name: form.name.trim() || `CAM-${String(cameras.length + 1).padStart(2, "0")} ${TYPE_META[form.type].label}`,
        location: form.location.trim() || "Monitored Zone",
      });
      setNotice("Camera source registered. Run a connection test before promoting it to the live feed.");
      setShowForm(false);
      setForm(EMPTY_FORM);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register camera source.");
    } finally {
      setSaving(false);
    }
  };

  const registerHardwareDevice = async (device: MediaDeviceInfo, index: number) => {
    if (!allowManage) {
      setError("Sign in as Admin or Organizer to register local cameras.");
      return;
    }
    setError(null);
    try {
      await api.createCamera({
        name: device.label || `USB Camera #${index + 1}`,
        type: index === 0 ? "laptop" : "usb",
        endpointUrl: `usb://${index}`,
        location: "Local Workstation",
        scenario: "construction",
        monitoringMode: "ALL",
      });
      setNotice(`Registered "${device.label || `USB Camera #${index + 1}`}" into your multi-camera fleet.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not register hardware camera.");
    }
  };

  const applyQuickPreset = (preset: (typeof QUICK_CAMERA_PRESETS)[number]) => {
    setForm((prev) => ({
      ...prev,
      name: preset.name,
      type: preset.type,
      endpointUrl: preset.endpointUrl,
      location: preset.location,
    }));
    setShowForm(true);
    setNotice(`Preset loaded: ${preset.label}. Update the IP/credentials if needed and click Save Camera Source.`);
  };

  const lanOrigin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const removeCamera = async (cameraId: number, name: string) => {
    if (!isAdmin) return;
    setError(null);
    try {
      await api.deleteCamera(cameraId);
      setNotice(`Removed ${name}. Linked zones were cascaded and incidents retained for audit.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    }
  };

  const statusChip = (status: CameraStatus) => {
    if (status === "online")
      return (
        <Chip tone="emerald">
          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
          ONLINE
        </Chip>
      );
    if (status === "error")
      return (
        <Chip tone="red">
          <AlertCircle className="w-3 h-3" aria-hidden="true" />
          ERROR
        </Chip>
      );
    return (
      <Chip>
        <Wifi className="w-3 h-3" aria-hidden="true" />
        STANDBY
      </Chip>
    );
  };

  return (
    <div className="space-y-5">
      <MassCameraCommandHub
        cameras={cameras}
        canManage={allowManage}
        onCamerasChanged={() => void onRefresh()}
      />
      <Panel
        title="Worldwide Multi-Camera Manager"
        subtitle="Connect unlimited webcams, USB/UVC capture cards, Android/iOS phone cameras, RTSP/ONVIF CCTV, MJPEG, HLS (.m3u8), RTMP drones, WebRTC, and desktop screen captures."
        icon={<Camera className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <AddCamerasPhonesButtons
              canManage={allowManage}
              onAdded={() => {
                void loadLiveBridgeIds();
                void onRefresh();
              }}
            />
            <button type="button" onClick={() => void scanHardware()} disabled={scanning} className={buttonGhost}>
              <RefreshCw className="w-3.5 h-3.5 text-cyan-500" aria-hidden="true" />
              Scan Hardware ({devices.length})
            </button>
            <button
              type="button"
              disabled={!allowManage}
              onClick={() => setShowForm((v) => !v)}
              className={buttonGhost}
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Single Camera Form
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <MetricTile label="Configured Sources" value={cameras.length} tone="cyan" />
          <MetricTile
            label="Online / Streaming"
            value={cameras.filter((c) => c.status === "online").length}
            tone="emerald"
          />
          <MetricTile label="Error State" value={cameras.filter((c) => c.status === "error").length} tone="red" />
          <MetricTile
            label="Avg Latency"
            value={`${Math.round(cameras.reduce((sum, c) => sum + c.latencyMs, 0) / Math.max(1, cameras.length))} ms`}
          />
          <MetricTile label="Supported Protocols" value="11 Types" hint="Webcam·Phone·RTSP·ONVIF·HLS" />
        </div>

        {/* 1-Click Worldwide Camera Quick-Add Presets */}
        <div className="mt-4 pt-3 border-t border-token space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold uppercase tracking-wider text-muted-token">1-Click Worldwide Camera Quick-Add Presets</span>
            <span className="text-secondary-token">
              Phone Browser URL: <code className="font-mono text-cyan-500">{lanOrigin}</code> (or use IP Webcam / DroidCam MJPEG on same Wi-Fi)
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_CAMERA_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={!allowManage}
                onClick={() => applyQuickPreset(preset)}
                className="rounded-lg border border-token surface-elevated px-2.5 py-1 text-[11px] font-semibold text-secondary-token hover:border-cyan-500/50 hover:text-primary-token disabled:opacity-50"
              >
                + {preset.label}
              </button>
            ))}
          </div>
        </div>
      </Panel>

      {!allowManage && (
        <Banner tone="warning">
          <Shield className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
          Viewer role: inspect feeds and run tests freely — registering or editing camera sources requires Admin or Organizer.
        </Banner>
      )}
      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="info" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      {showForm && (
        <form onSubmit={createCamera} className="surface-card rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold">Register Surveillance Source</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Source Type">
              <select
                value={form.type}
                onChange={(event) => {
                  const type = event.target.value as CameraType;
                  setForm((prev) => ({ ...prev, type, endpointUrl: TYPE_META[type].defaultUrl }));
                }}
                className={inputClass}
              >
                {(Object.keys(TYPE_META) as CameraType[]).map((key) => (
                  <option key={key} value={key}>
                    {TYPE_META[key].label}
                  </option>
                ))}
              </select>
              <span className="block text-[10px] text-muted-token mt-1">{TYPE_META[form.type].hint}</span>
            </Field>

            <Field label="Camera Name">
              <input
                type="text"
                value={form.name}
                placeholder="CAM-06 North Crane Gate"
                onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                className={inputClass}
              />
            </Field>

            <Field label="Sector / Location">
              <input
                type="text"
                value={form.location}
                placeholder="Highway Ramp 2 / Bay B"
                onChange={(event) => setForm((prev) => ({ ...prev, location: event.target.value }))}
                className={inputClass}
              />
            </Field>

            <div className="md:col-span-2">
              <Field label="Stream Endpoint / RTSP URI / Device Identifier">
                <input
                  type="text"
                  required
                  value={form.endpointUrl}
                  onChange={(event) => setForm((prev) => ({ ...prev, endpointUrl: event.target.value }))}
                  className={`${inputClass} font-mono`}
                />
              </Field>
            </div>

            <Field label="Monitoring Mode">
              <select
                value={form.monitoringMode}
                onChange={(event) => setForm((prev) => ({ ...prev, monitoringMode: event.target.value as MonitoringMode }))}
                className={inputClass}
              >
                {MONITORING_MODES.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} — {option.hint}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="PPE Scenario Preset">
              <select
                value={form.scenario}
                onChange={(event) => setForm((prev) => ({ ...prev, scenario: event.target.value as PpeScenario }))}
                className={inputClass}
              >
                {(Object.keys(PPE_SCENARIOS) as PpeScenario[]).map((key) => (
                  <option key={key} value={key}>
                    {PPE_SCENARIOS[key].name}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="Speed Limit (km/h)">
              <input
                type="number"
                min={10}
                max={160}
                value={form.speedLimitKmh}
                onChange={(event) => setForm((prev) => ({ ...prev, speedLimitKmh: Number(event.target.value) }))}
                className={`${inputClass} tabular-nums-mono`}
              />
            </Field>

            <Field label="Heavy Vehicle Limit (km/h)">
              <input
                type="number"
                min={10}
                max={120}
                value={form.heavyLimitKmh}
                onChange={(event) => setForm((prev) => ({ ...prev, heavyLimitKmh: Number(event.target.value) }))}
                className={`${inputClass} tabular-nums-mono`}
              />
            </Field>

            <Field label="Restricted Zone Limit (km/h)">
              <input
                type="number"
                min={5}
                max={80}
                value={form.zoneLimitKmh}
                onChange={(event) => setForm((prev) => ({ ...prev, zoneLimitKmh: Number(event.target.value) }))}
                className={`${inputClass} tabular-nums-mono`}
              />
            </Field>

            <Field label="Calibration (metres / pixel)" hint="4.5 m sedan spanning 90 px ≈ 0.050 m/px">
              <input
                type="number"
                step={0.005}
                min={0.005}
                max={0.5}
                value={form.meterPerPixel}
                onChange={(event) => setForm((prev) => ({ ...prev, meterPerPixel: Number(event.target.value) }))}
                className={`${inputClass} tabular-nums-mono`}
              />
            </Field>

            <Field label="Expected Traffic Flow">
              <select
                value={form.expectedFlow}
                onChange={(event) => setForm((prev) => ({ ...prev, expectedFlow: Number(event.target.value) }))}
                className={inputClass}
              >
                <option value={1}>Left → Right</option>
                <option value={-1}>Right → Left</option>
                <option value={0}>Two-way / disabled</option>
              </select>
            </Field>

            <div className="md:col-span-3">
              <Field label="Operational Notes">
                <textarea
                  rows={2}
                  value={form.notes}
                  placeholder="Mounting height, lens, enforcement purpose..."
                  onChange={(event) => setForm((prev) => ({ ...prev, notes: event.target.value }))}
                  className={inputClass}
                />
              </Field>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button type="button" onClick={() => setShowForm(false)} className={buttonGhost}>
              Cancel
            </button>
            <button type="submit" disabled={saving} className={buttonPrimary}>
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              Save Camera Source
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {(Object.keys(TYPE_META) as CameraType[]).map((key) => {
          const meta = TYPE_META[key];
          const Icon = meta.icon;
          return (
            <div key={key} className="surface-card rounded-xl p-3.5 flex items-center gap-3">
              <span className="w-9 h-9 rounded-lg bg-cyan-500/12 border border-cyan-500/25 flex items-center justify-center shrink-0">
                <Icon className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold truncate">{meta.label}</span>
                <span className="tabular-nums-mono block text-[11px] text-secondary-token">
                  {cameras.filter((c) => c.type === key).length} configured
                </span>
              </span>
            </div>
          );
        })}
      </div>

      {cameras.length === 0 ? (
        <EmptyState title="No camera sources registered" hint="Add your first RTSP, USB, mobile or uploaded source." />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {cameras.map((camera) => {
            const meta = TYPE_META[camera.type] ?? TYPE_META.laptop;
            const Icon = meta.icon;
            const diagnostic = diagnostics[camera.id];

            return (
              <article
                key={camera.id}
                className={`surface-card rounded-xl p-4 space-y-3 ${camera.isActive ? "ring-1 ring-cyan-500/55" : ""}`}
              >
                <header className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <span className="w-10 h-10 rounded-lg surface-elevated flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold truncate">{camera.name}</h3>
                        {camera.isActive && <Chip tone="cyan">ACTIVE FEED</Chip>}
                      </div>
                      <p className="text-[11px] text-secondary-token mt-0.5 truncate">{camera.location}</p>
                      <p className="tabular-nums-mono text-[10px] text-muted-token truncate mt-0.5">{camera.endpointUrl}</p>
                    </div>
                  </div>
                  {statusChip(camera.status)}
                </header>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="surface-elevated rounded-lg p-2">
                    <span className="block text-[10px] text-muted-token">Mode</span>
                    <span className="font-semibold">{camera.monitoringMode}</span>
                  </div>
                  <div className="surface-elevated rounded-lg p-2">
                    <span className="block text-[10px] text-muted-token">Speed Limit</span>
                    <span className="tabular-nums-mono font-semibold">{camera.speedLimitKmh} km/h</span>
                  </div>
                  <div className="surface-elevated rounded-lg p-2">
                    <span className="block text-[10px] text-muted-token">Scale</span>
                    <span className="tabular-nums-mono font-semibold">{camera.meterPerPixel} m/px</span>
                  </div>
                  <div className="surface-elevated rounded-lg p-2">
                    <span className="block text-[10px] text-muted-token">Latency · Res</span>
                    <span className="tabular-nums-mono font-semibold">
                      {camera.latencyMs} ms · {camera.resolution}
                    </span>
                  </div>
                </div>

                {(camera.type === "laptop" || camera.type === "usb" || camera.type === "mobile") && (
                  <p className="text-[11px] leading-relaxed rounded-lg border border-cyan-500/30 bg-cyan-500/8 px-2.5 py-2 text-cyan-700 dark:text-cyan-400">
                    Connect Camera opens Live Command and asks the browser for permission. Choose the device,
                    resolution and lens there, then allow the prompt — real frames stream immediately.
                  </p>
                )}

                {camera.notes && <p className="text-[11px] text-secondary-token leading-relaxed">{camera.notes}</p>}

                {(diagnostic || camera.lastError) && (
                  <div
                    className={`rounded-lg border p-2.5 text-[11px] leading-relaxed ${
                      diagnostic
                        ? diagnostic.ok
                          ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-400"
                        : "border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-400"
                    }`}
                  >
                    {diagnostic?.message ?? camera.lastError}
                    {diagnostic && (
                      <span className="tabular-nums-mono block mt-1 opacity-80">
                        probe {diagnostic.latencyMs} ms · {new Date(diagnostic.testedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                )}

                <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-token">
                  <div className="flex flex-wrap items-center gap-2">
                    {allowManage &&
                      camera.type !== "laptop" &&
                      camera.type !== "mobile" &&
                      camera.type !== "screen" &&
                      camera.type !== "video" &&
                      (() => {
                        const isLive = liveBridgeIds.has(`cam_${camera.id}`);
                        return (
                          <button
                            type="button"
                            disabled={connectingId === camera.id}
                            onClick={() => void toggleBridgeCamera(camera, isLive)}
                            className={isLive ? buttonDanger : buttonPrimary}
                          >
                            {connectingId === camera.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            ) : isLive ? (
                              <Square className="w-3.5 h-3.5" aria-hidden="true" />
                            ) : (
                              <Play className="w-3.5 h-3.5" aria-hidden="true" />
                            )}
                            {isLive ? "Disconnect" : "Connect"}
                          </button>
                        );
                      })()}
                    <button
                      type="button"
                      disabled={testingId === camera.id}
                      onClick={() => void runTest(camera.id)}
                      className={buttonGhost}
                    >
                      {testingId === camera.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-500" aria-hidden="true" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
                      )}
                      Test Connection
                    </button>
                    <button type="button" onClick={() => onActivateAndOpen(camera, "vision")} className={buttonGhost}>
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      {camera.type === "laptop" || camera.type === "usb" || camera.type === "mobile" || camera.type === "screen"
                        ? "Open Live Vision"
                        : "Open Live Stream"}
                    </button>
                    <button type="button" onClick={() => onActivateAndOpen(camera, "road")} className={buttonGhost}>
                      Calibrate Zones
                    </button>
                  </div>
                  {isAdmin && cameras.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Delete ${camera.name}`}
                      onClick={() => void removeCamera(camera.id, camera.name)}
                      className="p-1.5 rounded-lg text-muted-token hover:text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {devices.length > 0 && (
        <Panel title="Detected Local Video Hardware" subtitle="Enumerated through navigator.mediaDevices — click to register into your multi-camera wall.">
          <div className="flex flex-wrap gap-2">
            {devices.map((device, index) => (
              <div key={device.deviceId || index} className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs">
                <Camera className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                <span className="font-semibold">{device.label || `Video device #${index + 1}`}</span>
                {allowManage && (
                  <button
                    type="button"
                    onClick={() => void registerHardwareDevice(device, index)}
                    className="rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500"
                  >
                    + Register This Camera
                  </button>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}
