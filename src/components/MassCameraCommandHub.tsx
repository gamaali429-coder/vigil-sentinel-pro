"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import {
  Camera,
  CheckCircle2,
  Copy,
  Globe,
  Grid,
  Loader2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Server,
  Smartphone,
  Upload,
  Usb,
  Wifi,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useRealtimeEvents } from "@/lib/use-realtime-events";
import type { CameraSourceDto } from "@/types/vigilai";
import { Chip, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

export type HubTab =
  | "computer_webcam"
  | "phone_qr"
  | "webcam_phone"
  | "screen_vms"
  | "ip_cctv"
  | "media"
  | "wall"
  | "phone_link";

type WallGridLayout = "auto" | "2x2" | "3x3" | "4x4" | "5x5" | "6x6" | "10x10";

interface BridgeCamItem {
  cameraId: string;
  name?: string;
  source: string;
  sourceKind?: string;
  health: string;
  fps: number;
  motionScore?: number;
  tier?: string;
  paused?: boolean;
  proxyUrl: string;
  snapshotUrl?: string;
}

interface SchedulerStats {
  active_feeds: number;
  max_feeds: number;
  online_feeds: number;
  paused_feeds: number;
  motion_boosted_feeds: number;
  ai_throughput_fps: number;
  cpu_pct: number;
  ram_pct: number;
  gpu_vram_pct: number;
  guardrail_mode: "NORMAL" | "ECO_THROTTLE" | "EMERGENCY_SHED";
  recommended_tile_fps: number;
  inference_stride: number;
  by_source_kind: Record<string, number>;
}

interface ScreenStreamItem {
  id: string;
  label: string;
  stream: MediaStream;
}

function LocalScreenPreview({
  item,
  onStop,
}: {
  item: ScreenStreamItem;
  onStop: () => void;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) {
      ref.current.srcObject = item.stream;
      void ref.current.play().catch(() => undefined);
    }
  }, [item.stream]);
  return (
    <div className="overflow-hidden rounded-xl border border-slate-700 bg-black">
      <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1.5 text-[11px]">
        <span className="truncate font-semibold text-slate-200">{item.label}</span>
        <button type="button" onClick={onStop} className="text-red-400 hover:underline text-[10px] font-bold">
          Stop
        </button>
      </div>
      <video ref={ref} muted playsInline autoPlay className="aspect-video w-full object-contain bg-slate-950" />
    </div>
  );
}

export function MassCameraCommandHub({
  cameras = [],
  canManage = false,
  initialTab = "computer_webcam",
  onCamerasChanged,
}: {
  cameras?: CameraSourceDto[];
  canManage?: boolean;
  initialTab?: HubTab;
  onCamerasChanged?: () => void;
}) {
  const [tab, setTab] = useState<HubTab>(initialTab === "webcam_phone" ? "phone_qr" : initialTab);
  const [localWebcamStreams, setLocalWebcamStreams] = useState<ScreenStreamItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Bridge & Scheduler Telemetry
  const [bridgeCams, setBridgeCams] = useState<BridgeCamItem[]>([]);
  const [scheduler, setScheduler] = useState<SchedulerStats | null>(null);
  const [bridgeOnline, setBridgeOnline] = useState(false);

  // Tab 1: Webcam / Phone Zero-App QR
  const [localDevices, setLocalDevices] = useState<MediaDeviceInfo[]>([]);
  const [room, setRoom] = useState<{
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
  } | null>(null);
  const [connectedPhones, setConnectedPhones] = useState<
    Array<{ id: number; name: string; endpointUrl: string; location: string; status: string; lastTestedAt: string | null }>
  >([]);
  const [qrSvg, setQrSvg] = useState("");
  const [roomPin, setRoomPin] = useState("");
  const [whipInput, setWhipInput] = useState("");

  // Tab 2: Screen / VMS Bulk Importer
  const [screenStreams, setScreenStreams] = useState<ScreenStreamItem[]>([]);
  const [vmsHost, setVmsHost] = useState("192.168.1.100");
  const [vmsPort, setVmsPort] = useState(554);
  const [vmsUser, setVmsUser] = useState("admin");
  const [vmsPass, setVmsPass] = useState("");
  const [vmsVendor, setVmsVendor] = useState("hikvision");
  const [vmsStart, setVmsStart] = useState(1);
  const [vmsEnd, setVmsEnd] = useState(16);
  const [vmsLocation, setVmsLocation] = useState("Main NVR");

  // Tab 3: IP / CCTV ONVIF Discovery & Bulk Paste
  const [scanCidr, setScanCidr] = useState("192.168.1.0/24");
  const [discovered, setDiscovered] = useState<
    Array<{ ip: string; vendor: string; protocol: string; port: number; suggested_url: string; sub_stream_url?: string; source_kind: string; discovery: string; selected?: boolean }>
  >([]);
  const [adbDevices, setAdbDevices] = useState<Array<{ serial: string; model: string; state: string }>>([]);
  const [adbAvailable, setAdbAvailable] = useState(false);
  const [sharedUser, setSharedUser] = useState("admin");
  const [sharedPass, setSharedPass] = useState("");
  const [bulkUrlsText, setBulkUrlsText] = useState(
    "Gate Cam 1,rtsp://admin:pass@192.168.1.50:554/stream1,Main Gate\nParking Cam 2,rtsp://admin:pass@192.168.1.51:554/stream1,Parking",
  );

  // Tab 4: Bulk Media Virtual Cameras
  const [mediaFiles, setMediaFiles] = useState<File[]>([]);
  const [mediaLocation, setMediaLocation] = useState("Virtual Media Wall");

  // Tab 5: 100-Cam Master Command Wall
  const [wallGrid, setWallGrid] = useState<WallGridLayout>("4x4");
  const [wallPageSize, setWallPageSize] = useState<number>(16);
  const [wallPage, setWallPage] = useState<number>(0);
  const [wallFilter, setWallFilter] = useState<string>("all");
  const [tick, setTick] = useState<number>(0);
  const [spotlightCam, setSpotlightCam] = useState<CameraSourceDto | null>(null);

  // Tab 6: Phone Link Bulk (Optional Native Apps / USB ADB)
  const [phoneAppPreset, setPhoneAppPreset] = useState<"ip_webcam" | "droidcam" | "larix">("ip_webcam");
  const [phoneIpsText, setPhoneIpsText] = useState("192.168.1.60\n192.168.1.61");
  const [lanIp, setLanIp] = useState("");

  const joinFullUrl = useMemo(() => {
    if (!room) return "";
    if (typeof window === "undefined") return room.joinPath;
    const host = window.location.hostname;
    const isLocal = host === "localhost" || host === "127.0.0.1";
    if (isLocal && lanIp) {
      const port = window.location.port || "3000";
      return `${window.location.protocol}//${lanIp}:${port}${room.joinPath}`;
    }
    return `${window.location.origin}${room.joinPath}`;
  }, [lanIp, room]);

  const refreshBridge = useCallback(async () => {
    try {
      const res = await api.bridgeCameras();
      setBridgeOnline(res.reachable);
      setBridgeCams(res.cameras ?? []);
      if (res.scheduler) setScheduler(res.scheduler);
    } catch {
      setBridgeOnline(false);
    }
  }, []);

  const refreshRoom = useCallback(async () => {
    try {
      const res = await api.phoneRoom();
      if (res.network?.lanIp) setLanIp(res.network.lanIp);
      if (res.room) {
        setRoom(res.room);
        setWhipInput(res.room.whipBaseUrl || "");
      }
      setConnectedPhones(res.connectedPhones ?? []);
    } catch {
      /* unauthenticated or unavailable */
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void refreshBridge();
      void refreshRoom();
    }, 0);
    return () => clearTimeout(t);
  }, [refreshBridge, refreshRoom]);

  // Listen for CommandPalette & quick events
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: HubTab }>).detail;
      if (detail?.tab) setTab(detail.tab);
    };
    window.addEventListener("vigil:open-mass-camera-hub", handler);
    return () => window.removeEventListener("vigil:open-mass-camera-hub", handler);
  }, []);

  // Generate crisp offline SVG QR code whenever join URL changes
  useEffect(() => {
    if (!joinFullUrl) return;
    let alive = true;
    void QRCode.toString(joinFullUrl, {
      type: "svg",
      margin: 1,
      width: 192,
      color: { dark: "#06b6d4", light: "#090f1d" },
    })
      .then((svg) => {
        if (alive) setQrSvg(svg);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [joinFullUrl]);

  // Single adaptive ticker for sub-stream wall tiles (prevents 6-conn MJPEG freeze!)
  useEffect(() => {
    if (tab !== "wall") return;
    const fps = Math.max(1, Math.min(4, scheduler?.recommended_tile_fps ?? 2));
    const ms = Math.round(1000 / fps);
    const id = setInterval(() => setTick((t) => t + 1), ms);
    return () => clearInterval(id);
  }, [scheduler?.recommended_tile_fps, tab]);

  // SSE real-time updates
  useRealtimeEvents(
    useCallback(
      (ev) => {
        if (ev.payload?.kind === "camera_fleet_update") {
          void refreshBridge();
          void refreshRoom();
          onCamerasChanged?.();
        }
      },
      [onCamerasChanged, refreshBridge, refreshRoom],
    ),
    true,
  );

  // Cleanup screen capture & local webcam streams on unmount
  useEffect(() => {
    return () => {
      screenStreams.forEach((s) => s.stream.getTracks().forEach((tr) => tr.stop()));
      localWebcamStreams.forEach((s) => s.stream.getTracks().forEach((tr) => tr.stop()));
    };
  }, [localWebcamStreams, screenStreams]);

  const runAction = async (label: string, fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed.`);
    } finally {
      setBusy(false);
    }
  };

  const scanAndConnectAllLocalWebcams = () =>
    runAction("Scan local webcams", async () => {
      if (!navigator.mediaDevices?.enumerateDevices) {
        throw new Error("Browser does not support mediaDevices enumeration.");
      }
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        probe.getTracks().forEach((t) => t.stop());
      } catch {
        /* continue enumeration even if denied */
      }
      const list = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      setLocalDevices(list);
      if (list.length === 0) {
        setNotice("No local USB/built-in webcams detected.");
        return;
      }
      // Open concurrent live browser previews for each local webcam (up to 4)
      const opened: ScreenStreamItem[] = [];
      for (let i = 0; i < Math.min(4, list.length); i += 1) {
        const dev = list[i]!;
        if (localWebcamStreams.some((s) => s.id === `wc_${dev.deviceId}`)) continue;
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: dev.deviceId ? { deviceId: { exact: dev.deviceId }, width: { ideal: 640 }, height: { ideal: 360 } } : true,
            audio: false,
          });
          opened.push({ id: `wc_${dev.deviceId || i}`, label: dev.label || `Computer Webcam #${i + 1}`, stream });
        } catch {
          /* device busy or permission skipped */
        }
      }
      if (opened.length > 0) {
        setLocalWebcamStreams((prev) => [...prev, ...opened]);
      }
      const payload = list.map((d, i) => ({
        name: d.label || `Local Webcam #${i + 1}`,
        type: i === 0 ? "laptop" : "usb",
        sourceKind: "webcam",
        endpointUrl: `usb://${i}`,
        location: "Local Command Desk",
        autoConnect: true,
      }));
      const res = await api.bulkConnectCameras(payload);
      setNotice(`Connected ${res.registeredCount} local webcam(s) simultaneously (${opened.length} live preview(s) active).`);
      onCamerasChanged?.();
      await refreshBridge();
    });

  const rotatePhoneRoom = () =>
    runAction("Rotate phone room", async () => {
      const res = await api.createPhoneRoom({
        rotate: true,
        pin: roomPin.trim(),
        maxPhones: 100,
        whipBaseUrl: whipInput.trim(),
      });
      setRoom(res.room);
      setNotice(`New Zero-App Join Room ${res.room.roomCode} ready (up to ${res.room.maxPhones} phones).`);
    });

  const addScreenCapture = async () => {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const id = `scr_${Date.now().toString(36)}`;
      setScreenStreams((prev) => [...prev, { id, label: `Screen/VMS #${prev.length + 1}`, stream }]);
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setScreenStreams((prev) => prev.filter((x) => x.id !== id));
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Screen capture cancelled.");
    }
  };

  const handleVmsImport = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction("VMS import", async () => {
      const res = await api.vmsImportCameras({
        host: vmsHost.trim(),
        port: Number(vmsPort) || 554,
        username: vmsUser.trim(),
        password: vmsPass,
        vendor: vmsVendor,
        startChannel: Number(vmsStart) || 1,
        endChannel: Number(vmsEnd) || 16,
        locationPrefix: vmsLocation.trim() || "VMS NVR",
        autoConnect: true,
      });
      setNotice(`Imported ${res.importedCount} ${vmsVendor.toUpperCase()} channel(s) — bridge started: ${res.bridgeResult?.started ?? 0}.`);
      onCamerasChanged?.();
      await refreshBridge();
    });
  };

  const handleOnvifDiscover = () =>
    runAction("ONVIF Discovery", async () => {
      const res = await api.discoverOnvif({ cidr: scanCidr.trim(), multicast: true, includeAdb: true });
      setDiscovered((res.cameras ?? []).map((c) => ({ ...c, selected: true })));
      setAdbAvailable(Boolean(res.adb?.adb_available));
      setAdbDevices(res.adb?.devices ?? []);
      setNotice(`Found ${res.count} LAN camera(s) and ${res.adb?.devices?.length ?? 0} USB ADB phone(s).`);
    });

  const connectSelectedDiscovered = () =>
    runAction("Connect discovered cameras", async () => {
      const chosen = discovered.filter((d) => d.selected);
      if (chosen.length === 0) throw new Error("Select at least one discovered camera.");
      const authPart = sharedUser ? `${encodeURIComponent(sharedUser)}:${encodeURIComponent(sharedPass)}@` : "";
      const payload = chosen.map((c) => {
        const url = c.suggested_url.startsWith("rtsp://") && authPart && !c.suggested_url.includes("@")
          ? c.suggested_url.replace("rtsp://", `rtsp://${authPart}`)
          : c.suggested_url;
        return {
          name: `${c.vendor} (${c.ip})`,
          type: c.protocol === "onvif" ? "onvif" : c.protocol === "mjpeg" ? "mjpeg" : "rtsp",
          sourceKind: c.source_kind || "ip_cctv",
          endpointUrl: url,
          subStreamUrl: c.sub_stream_url || "",
          location: "LAN Auto-Discovered",
          autoConnect: true,
        };
      });
      const res = await api.bulkConnectCameras(payload);
      setNotice(`Connected ${res.registeredCount} discovered camera(s) in parallel.`);
      onCamerasChanged?.();
      await refreshBridge();
    });

  const handleBulkUrlPaste = () =>
    runAction("Bulk URL connect", async () => {
      const lines = bulkUrlsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith("#"));
      const parsed = lines.slice(0, 100).map((line, i) => {
        const parts = line.split(",").map((p) => p.trim());
        const isUrlFirst = /^(rtsp|http|https|rtmp|srt|virtual):\/\//i.test(parts[0] ?? "");
        const name = isUrlFirst ? `Bulk Cam #${i + 1}` : parts[0] || `Bulk Cam #${i + 1}`;
        const url = isUrlFirst ? parts[0]! : parts[1] || "";
        const loc = isUrlFirst ? parts[1] || "Bulk Import" : parts[2] || "Bulk Import";
        return {
          name,
          type: url.startsWith("rtsp://") ? "rtsp" : url.startsWith("rtmp://") ? "rtmp" : url.startsWith("virtual://") ? "video" : "mjpeg",
          sourceKind: url.startsWith("virtual://") ? "media" : "ip_cctv",
          endpointUrl: url,
          location: loc,
          autoConnect: true,
        };
      }).filter((x) => x.endpointUrl.length > 3);
      if (parsed.length === 0) throw new Error("Paste at least one valid stream URL.");
      const res = await api.bulkConnectCameras(parsed);
      setNotice(`Bulk-connected ${res.registeredCount} stream(s) simultaneously (skipped unsafe: ${res.skippedUnsafe}).`);
      onCamerasChanged?.();
      await refreshBridge();
    });

  const handleBulkMediaFileLoad = (e: React.ChangeEvent<HTMLInputElement>) => {
    const textFile = e.target.files?.[0];
    if (!textFile) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? "");
      if (textFile.name.toLowerCase().endsWith(".m3u")) {
        const out: string[] = [];
        let lastTitle = "";
        for (const ln of content.split(/\r?\n/)) {
          const t = ln.trim();
          if (t.startsWith("#EXTINF:")) lastTitle = t.split(",").slice(1).join(",").trim();
          else if (/^(rtsp|http|https|rtmp):\/\//i.test(t)) {
            out.push(`${lastTitle || `M3U Cam ${out.length + 1}`},${t},M3U Playlist`);
            lastTitle = "";
          }
        }
        setBulkUrlsText(out.join("\n"));
      } else {
        setBulkUrlsText(content);
      }
      setNotice(`Loaded ${textFile.name} into Bulk URL box.`);
    };
    reader.readAsText(textFile);
  };

  const handleLaunchMediaBulk = () =>
    runAction("Launch bulk media", async () => {
      if (mediaFiles.length === 0) throw new Error("Select video/image/zip files first.");
      const fd = new FormData();
      fd.append("location", mediaLocation.trim() || "Virtual Media Wall");
      mediaFiles.slice(0, 100).forEach((f) => fd.append("files", f));
      const r = await fetch("/api/cameras/media-bulk", { method: "POST", body: fd });
      const d = (await r.json()) as { count?: number; error?: string };
      if (!r.ok) throw new Error(d.error || "Bulk media launch failed.");
      setMediaFiles([]);
      setNotice(`Launched ${d.count ?? 0} virtual media camera stream(s) simultaneously.`);
      onCamerasChanged?.();
      await refreshBridge();
    });

  const handlePhoneLinkBulk = () =>
    runAction("Bulk Phone Link connect", async () => {
      const ips = phoneIpsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 100);
      if (ips.length === 0) throw new Error("Enter at least one phone IP or stream URL.");
      const payload = ips.map((raw, i) => {
        const hasProto = /^[a-z]+:\/\//i.test(raw);
        const url = hasProto
          ? raw
          : phoneAppPreset === "ip_webcam"
            ? `http://${raw}:8080/video`
            : phoneAppPreset === "droidcam"
              ? `http://${raw}:4747/video`
              : `rtsp://${raw}:8554/live`;
        return {
          name: `${phoneAppPreset.toUpperCase()} Phone #${i + 1}`,
          type: url.startsWith("rtsp://") ? "rtsp" : "mjpeg",
          sourceKind: "phone_link",
          endpointUrl: url,
          location: "Phone Link Rack",
          autoConnect: true,
        };
      });
      const res = await api.bulkConnectCameras(payload);
      setNotice(`Connected ${res.registeredCount} Phone Link stream(s) simultaneously.`);
      onCamerasChanged?.();
      await refreshBridge();
    });

  // Wall filtering & pagination
  const bridgeMap = useMemo(() => {
    const m = new Map<string, BridgeCamItem>();
    for (const c of bridgeCams) m.set(c.cameraId, c);
    return m;
  }, [bridgeCams]);

  const filteredWallCams = useMemo(() => {
    return cameras.filter((cam) => {
      const kind = (cam as CameraSourceDto & { sourceKind?: string }).sourceKind ?? "webcam";
      if (wallFilter === "all") return true;
      if (wallFilter === "online") return bridgeMap.get(`cam_${cam.id}`)?.health === "ONLINE" || cam.status === "online";
      return kind === wallFilter;
    });
  }, [bridgeMap, cameras, wallFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredWallCams.length / wallPageSize));
  const safePage = Math.min(wallPage, pageCount - 1);
  const pageCams = filteredWallCams.slice(safePage * wallPageSize, (safePage + 1) * wallPageSize);

  const gridClass =
    wallGrid === "2x2"
      ? "grid-cols-1 sm:grid-cols-2"
      : wallGrid === "3x3"
        ? "grid-cols-2 md:grid-cols-3"
        : wallGrid === "4x4"
          ? "grid-cols-2 md:grid-cols-3 xl:grid-cols-4"
          : wallGrid === "5x5"
            ? "grid-cols-2 md:grid-cols-4 xl:grid-cols-5"
            : wallGrid === "6x6"
              ? "grid-cols-3 md:grid-cols-4 xl:grid-cols-6"
              : wallGrid === "10x10"
                ? "grid-cols-4 md:grid-cols-6 xl:grid-cols-10"
                : "grid-cols-2 md:grid-cols-4 xl:grid-cols-5";

  const tabs: Array<{ id: HubTab; label: string; icon: typeof Camera }> = [
    { id: "computer_webcam", label: "Computer / Webcams", icon: Camera },
    { id: "phone_qr", label: "Phone (Zero-App QR)", icon: QrCode },
    { id: "screen_vms", label: "Screen / VMS", icon: Monitor },
    { id: "ip_cctv", label: "IP / CCTV", icon: Radio },
    { id: "media", label: "Media", icon: Upload },
    { id: "wall", label: `Multi-Cam Wall (${cameras.length})`, icon: Grid },
    { id: "phone_link", label: "Phone Link", icon: Smartphone },
  ];

  return (
    <section className="surface-card rounded-2xl overflow-visible">
      {/* Scheduler Telemetry Header Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-token bg-slate-950/60 px-4 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-extrabold text-cyan-400">
            <Server className="w-4 h-4" /> 100-Cam Bulk Command Hub
          </span>
          <Chip tone={bridgeOnline ? "emerald" : "red"}>
            {bridgeOnline ? `ACTIVE ${scheduler?.active_feeds ?? bridgeCams.length} / ${scheduler?.max_feeds ?? 100}` : "BRIDGE OFFLINE"}
          </Chip>
          {scheduler && (
            <>
              <Chip tone="cyan">Boosted: {scheduler.motion_boosted_feeds}</Chip>
              <Chip tone="neutral">AI: {scheduler.ai_throughput_fps} FPS</Chip>
              <Chip tone="neutral">CPU {scheduler.cpu_pct}% · RAM {scheduler.ram_pct}%</Chip>
              <Chip
                tone={
                  scheduler.guardrail_mode === "NORMAL"
                    ? "emerald"
                    : scheduler.guardrail_mode === "ECO_THROTTLE"
                      ? "amber"
                      : "red"
                }
              >
                {scheduler.guardrail_mode}
              </Chip>
            </>
          )}
        </div>
        <button type="button" onClick={() => { void refreshBridge(); void refreshRoom(); }} className={buttonGhost}>
          <RefreshCw className={`w-3 h-3 ${busy ? "animate-spin" : ""}`} /> Sync
        </button>
      </div>

      {/* Full-Width Wrapping 7-Source Tab Bar (zero clipping at any width) */}
      <nav
        aria-label="100-Cam Bulk source modes"
        className="flex flex-wrap items-center gap-1.5 w-full overflow-visible border-b border-token bg-black/20 px-3 py-2"
      >
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id || (tab === "webcam_phone" && t.id === "phone_qr");
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                active ? "bg-cyan-600 text-white" : "text-secondary-token hover:bg-white/5 hover:text-primary-token"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="min-w-0 p-4 space-y-3">
        {notice && <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-3 py-2 text-xs text-emerald-300">{notice}</div>}
        {error && <div className="rounded-lg border border-red-500/40 bg-red-500/12 px-3 py-2 text-xs text-red-300">{error}</div>}

        {/* TAB 1: COMPUTER / LOCAL WEBCAMS */}
        {tab === "computer_webcam" && (
          <div className="surface-elevated rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                  <Camera className="w-4 h-4 text-cyan-400" /> Computer / Local Webcams (Simultaneous)
                </h3>
                <p className="mt-0.5 text-[11px] text-secondary-token">
                  Auto-detects your laptop camera plus all connected USB/UVC webcams and opens live previews concurrently without stopping Phone, VMS, or IP feeds.
                </p>
              </div>
              <button type="button" disabled={busy || !canManage} onClick={() => void scanAndConnectAllLocalWebcams()} className={buttonPrimary}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Connect All Local Webcams
              </button>
            </div>
            {localDevices.length > 0 && (
              <ul className="grid gap-1.5 sm:grid-cols-2 text-[11px]">
                {localDevices.map((d, i) => (
                  <li key={d.deviceId || i} className="flex items-center justify-between rounded bg-black/25 px-2.5 py-1.5">
                    <span className="truncate font-semibold">{d.label || `Computer Webcam #${i + 1}`}</span>
                    <Chip tone="emerald">INDEX {i}</Chip>
                  </li>
                ))}
              </ul>
            )}
            {localWebcamStreams.length > 0 && (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {localWebcamStreams.map((s) => (
                  <LocalScreenPreview
                    key={s.id}
                    item={s}
                    onStop={() => {
                      s.stream.getTracks().forEach((tr) => tr.stop());
                      setLocalWebcamStreams((prev) => prev.filter((x) => x.id !== s.id));
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: PHONE (ZERO-APP 100-PHONE QR — KEPT 100% INTACT) */}
        {(tab === "phone_qr" || tab === "webcam_phone") && (
          <div className="surface-elevated rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <QrCode className="w-4 h-4 text-emerald-400" /> Zero-App 100-Phone Mass Join QR
              </h3>
              <Chip tone="emerald">
                {connectedPhones.filter((p) => p.status === "online").length} / {room?.maxPhones ?? 100}
              </Chip>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 items-start">
              <div
                className="shrink-0 overflow-hidden rounded-xl border border-cyan-500/35 bg-[#090f1d] p-2"
                dangerouslySetInnerHTML={{ __html: qrSvg || '<div style="width:168px;height:168px" class="flex items-center justify-center text-[10px] text-slate-400">QR ready...</div>' }}
              />
              <div className="flex-1 min-w-0 space-y-2 text-[11px]">
                <p className="text-secondary-token">
                  Any Android or iPhone scans this QR code in Chrome/Safari — <strong>zero app install</strong>, auto-registers onto the Multi-Cam Wall.
                </p>
                <div className="flex items-center gap-1">
                  <input readOnly value={joinFullUrl} className={`${inputClass} flex-1 font-mono text-[10px] py-1`} />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(joinFullUrl);
                      setNotice("Copied Zero-App Phone Join URL!");
                    }}
                    className={buttonGhost}
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    value={roomPin}
                    onChange={(e) => setRoomPin(e.target.value)}
                    placeholder="Optional PIN"
                    className={`${inputClass} py-1 text-[11px]`}
                  />
                  <input
                    value={whipInput}
                    onChange={(e) => setWhipInput(e.target.value)}
                    placeholder="Optional MediaMTX WHIP URL"
                    className={`${inputClass} py-1 text-[11px] font-mono`}
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" disabled={busy || !canManage} onClick={() => void rotatePhoneRoom()} className={buttonPrimary}>
                    <RefreshCw className="w-3 h-3" /> Rotate QR Token
                  </button>
                  {room && (
                    <Link href={room.joinPath} target="_blank" className={buttonGhost}>
                      <Wifi className="w-3 h-3 text-emerald-400" /> Open /cam-join
                    </Link>
                  )}
                </div>
                <p className="text-[10px] text-amber-400/90">
                  Tip: Phones require HTTPS over LAN (use Cloudflare Tunnel <code className="font-mono">cloudflared tunnel --url http://localhost:3000</code>).
                </p>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: SCREEN / VMS BULK CHANNEL IMPORTER */}
        {tab === "screen_vms" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="surface-elevated rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-cyan-400" /> Multi-Screen & VMS Window Capture
              </h3>
              <button type="button" onClick={() => void addScreenCapture()} className={buttonPrimary}>
                <Monitor className="w-3.5 h-3.5" /> + Capture Screen / VMS Window
              </button>
              <div className="grid gap-2 sm:grid-cols-2">
                {screenStreams.map((s) => (
                  <LocalScreenPreview
                    key={s.id}
                    item={s}
                    onStop={() => {
                      s.stream.getTracks().forEach((tr) => tr.stop());
                      setScreenStreams((prev) => prev.filter((x) => x.id !== s.id));
                    }}
                  />
                ))}
              </div>
            </div>

            <form onSubmit={handleVmsImport} className="surface-elevated rounded-xl p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Server className="w-4 h-4 text-amber-400" /> 1-Click NVR / VMS Bulk Channel Importer (1–100)
              </h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <input value={vmsHost} onChange={(e) => setVmsHost(e.target.value)} placeholder="NVR IP / Host" className={inputClass} required />
                <input type="number" value={vmsPort} onChange={(e) => setVmsPort(Number(e.target.value))} placeholder="Port" className={inputClass} />
                <input value={vmsUser} onChange={(e) => setVmsUser(e.target.value)} placeholder="Username" className={inputClass} />
                <input type="password" value={vmsPass} onChange={(e) => setVmsPass(e.target.value)} placeholder="Password" className={inputClass} />
                <select value={vmsVendor} onChange={(e) => setVmsVendor(e.target.value)} className={inputClass}>
                  <option value="hikvision">Hikvision</option>
                  <option value="dahua">Dahua</option>
                  <option value="uniview">Uniview</option>
                  <option value="reolink">Reolink</option>
                  <option value="axis">Axis</option>
                  <option value="blueiris">Blue Iris</option>
                  <option value="shinobi">Shinobi</option>
                  <option value="frigate">Frigate</option>
                  <option value="generic_rtsp">Generic RTSP</option>
                </select>
                <input value={vmsLocation} onChange={(e) => setVmsLocation(e.target.value)} placeholder="Location Prefix" className={inputClass} />
                <input type="number" min={1} max={256} value={vmsStart} onChange={(e) => setVmsStart(Number(e.target.value))} placeholder="Ch Start" className={inputClass} />
                <input type="number" min={1} max={256} value={vmsEnd} onChange={(e) => setVmsEnd(Number(e.target.value))} placeholder="Ch End (max +100)" className={inputClass} />
              </div>
              <button type="submit" disabled={busy || !canManage} className={buttonPrimary}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Import & Connect All Channels ({Math.max(0, Math.min(100, vmsEnd - vmsStart + 1))})
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: IP / CCTV ONVIF DISCOVERY & BULK PASTE */}
        {tab === "ip_cctv" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="surface-elevated rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-cyan-400" /> 1-Click ONVIF Auto-Discover (Multicast + LAN Scan)
              </h3>
              <div className="flex flex-wrap gap-2">
                <input value={scanCidr} onChange={(e) => setScanCidr(e.target.value)} placeholder="192.168.1.0/24" className={`${inputClass} flex-1 font-mono`} />
                <button type="button" disabled={busy || !canManage} onClick={() => void handleOnvifDiscover()} className={buttonPrimary}>
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radio className="w-3.5 h-3.5" />}
                  Discover LAN
                </button>
              </div>
              {discovered.length > 0 && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input value={sharedUser} onChange={(e) => setSharedUser(e.target.value)} placeholder="Shared Username" className={`${inputClass} py-1 text-[11px]`} />
                    <input type="password" value={sharedPass} onChange={(e) => setSharedPass(e.target.value)} placeholder="Shared Password" className={`${inputClass} py-1 text-[11px]`} />
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1 text-[11px]">
                    {discovered.map((c, idx) => (
                      <label key={c.ip} className="flex items-center justify-between gap-2 rounded bg-black/25 px-2.5 py-1.5 cursor-pointer">
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={Boolean(c.selected)}
                            onChange={() => setDiscovered((prev) => prev.map((x, i) => (i === idx ? { ...x, selected: !x.selected } : x)))}
                            className="accent-cyan-500"
                          />
                          <span className="truncate font-semibold">{c.vendor} ({c.ip}:{c.port})</span>
                        </span>
                        <Chip tone="cyan">{c.protocol}</Chip>
                      </label>
                    ))}
                  </div>
                  <button type="button" disabled={busy} onClick={() => void connectSelectedDiscovered()} className={buttonPrimary}>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Connect All Selected ({discovered.filter((d) => d.selected).length})
                  </button>
                </div>
              )}
            </div>

            <div className="surface-elevated rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider">Bulk Paste 100 URLs / CSV / M3U</h3>
                <label className={`${buttonGhost} cursor-pointer`}>
                  <Upload className="w-3.5 h-3.5" /> Load CSV/M3U
                  <input type="file" accept=".csv,.m3u,.txt" onChange={handleBulkMediaFileLoad} className="hidden" />
                </label>
              </div>
              <textarea
                rows={5}
                value={bulkUrlsText}
                onChange={(e) => setBulkUrlsText(e.target.value)}
                placeholder="Name,rtsp://admin:pass@ip:554/stream1,Zone"
                className={`${inputClass} w-full font-mono text-[11px]`}
              />
              <button type="button" disabled={busy || !canManage} onClick={() => void handleBulkUrlPaste()} className={buttonPrimary}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Connect All Simultaneously
              </button>
            </div>
          </div>
        )}

        {/* TAB 4: BULK MEDIA VIRTUAL CAMERAS */}
        {tab === "media" && (
          <div className="surface-elevated rounded-xl p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
              <Upload className="w-4 h-4 text-purple-400" /> Bulk Virtual Media Cameras (Up to 100 Videos / Images / ZIP)
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="file"
                multiple
                accept="video/*,image/*,.zip"
                onChange={(e) => setMediaFiles(Array.from(e.target.files ?? []).slice(0, 100))}
                className="text-xs text-slate-300"
              />
              <input value={mediaLocation} onChange={(e) => setMediaLocation(e.target.value)} placeholder="Zone label" className={`${inputClass} w-52`} />
              <button type="button" disabled={busy || !canManage || mediaFiles.length === 0} onClick={() => void handleLaunchMediaBulk()} className={buttonPrimary}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Launch All ({mediaFiles.length}) as Live Cameras
              </button>
            </div>
          </div>
        )}

        {/* TAB 5: 100-CAMERA MASTER COMMAND WALL */}
        {tab === "wall" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1">
                {(["auto", "2x2", "3x3", "4x4", "5x5", "6x6", "10x10"] as WallGridLayout[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setWallGrid(g)}
                    className={`rounded-md border px-2 py-1 text-[10px] font-bold uppercase ${
                      wallGrid === g ? "border-cyan-400 bg-cyan-500/20 text-cyan-300" : "border-token text-secondary-token"
                    }`}
                  >
                    {g}
                  </button>
                ))}
                <select
                  value={wallPageSize}
                  onChange={(e) => { setWallPageSize(Number(e.target.value)); setWallPage(0); }}
                  className="ml-1 rounded-md border border-token bg-slate-950 px-2 py-1 text-[10px]"
                >
                  {[16, 25, 36, 100].map((sz) => (
                    <option key={sz} value={sz}>{sz} / page</option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" disabled={busy || !canManage} onClick={() => void runAction("Connect all saved", async () => { await api.connectAllSavedCameras(); await refreshBridge(); setNotice("Started all saved cameras in parallel."); })} className={buttonPrimary}>
                  <Play className="w-3 h-3" /> Connect All Saved
                </button>
                <button type="button" disabled={busy || !canManage} onClick={() => void runAction("Pause all", async () => { await api.wallBatchAction("pause_all"); await refreshBridge(); })} className={buttonGhost}>
                  <Pause className="w-3 h-3" /> Pause All
                </button>
                <button type="button" disabled={busy || !canManage} onClick={() => void runAction("Resume all", async () => { await api.wallBatchAction("resume_all"); await refreshBridge(); })} className={buttonGhost}>
                  <Play className="w-3 h-3" /> Resume All
                </button>
                <button type="button" disabled={busy || !canManage} onClick={() => void runAction("Reconnect offline", async () => { await api.wallBatchAction("reconnect_offline"); await refreshBridge(); })} className={buttonGhost}>
                  <RefreshCw className="w-3 h-3" /> Reconnect Offline
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
              {[
                ["all", "All"],
                ["online", "Online Only"],
                ["phone_web", "Phones"],
                ["ip_cctv", "IP/CCTV"],
                ["vms_nvr", "VMS/NVR"],
                ["webcam", "Webcams"],
                ["media", "Media"],
                ["phone_link", "Phone Link"],
              ].map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => { setWallFilter(k!); setWallPage(0); }}
                  className={`rounded-full border px-2.5 py-0.5 font-bold ${
                    wallFilter === k ? "border-cyan-500 bg-cyan-500/20 text-cyan-300" : "border-token text-muted-token"
                  }`}
                >
                  {lbl}
                </button>
              ))}
              {pageCount > 1 && (
                <span className="ml-auto flex items-center gap-1.5">
                  <button type="button" disabled={safePage <= 0} onClick={() => setWallPage((p) => Math.max(0, p - 1))} className={buttonGhost}>Prev</button>
                  <span className="tabular-nums-mono text-secondary-token">Page {safePage + 1} / {pageCount}</span>
                  <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setWallPage((p) => Math.min(pageCount - 1, p + 1))} className={buttonGhost}>Next</button>
                </span>
              )}
            </div>

            {pageCams.length === 0 ? (
              <div className="rounded-xl border border-dashed border-token p-8 text-center text-xs text-muted-token">
                No cameras match this filter. Connect feeds from any of the other 5 tabs!
              </div>
            ) : (
              <div className={`grid gap-2 ${gridClass}`}>
                {pageCams.map((cam) => {
                  const cid = `cam_${cam.id}`;
                  const info = bridgeMap.get(cid);
                  return (
                    <button
                      key={cam.id}
                      type="button"
                      onClick={() => setSpotlightCam(cam)}
                      className="group overflow-hidden rounded-lg border border-token bg-black text-left hover:border-cyan-500/60"
                    >
                      <div className="flex items-center justify-between gap-1 bg-slate-950/90 px-2 py-1 text-[10px]">
                        <span className="truncate font-semibold text-slate-200">{cam.name}</span>
                        <span className={`shrink-0 h-1.5 w-1.5 rounded-full ${info?.health === "ONLINE" ? "bg-emerald-400" : info?.health === "PAUSED" ? "bg-amber-400" : "bg-slate-600"}`} />
                      </div>
                      <div className="relative aspect-video bg-slate-950 flex items-center justify-center">
                        {info ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/cameras/stream/${encodeURIComponent(cid)}?snapshot=1&sub_stream=1&t=${tick}`}
                            alt={cam.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <span className="text-[9px] font-mono text-slate-500">{cam.type.toUpperCase()}</span>
                        )}
                        <span className="absolute right-1 bottom-1 hidden group-hover:inline-flex items-center rounded bg-black/75 px-1.5 py-0.5 text-[9px] text-cyan-300">
                          <Maximize2 className="w-2.5 h-2.5 mr-0.5" /> HD
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 6: OPTIONAL PHONE LINK BULK (IP Webcam / DroidCam / Larix / USB ADB) */}
        {tab === "phone_link" && (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="surface-elevated rounded-xl p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-amber-400" /> Bulk Phone App Bridge (Optional)
              </h3>
              <select value={phoneAppPreset} onChange={(e) => setPhoneAppPreset(e.target.value as "ip_webcam" | "droidcam" | "larix")} className={inputClass}>
                <option value="ip_webcam">Android IP Webcam (:8080/video)</option>
                <option value="droidcam">DroidCam Wi-Fi (:4747/video)</option>
                <option value="larix">Larix Broadcaster (RTSP :8554/live)</option>
              </select>
              <textarea
                rows={4}
                value={phoneIpsText}
                onChange={(e) => setPhoneIpsText(e.target.value)}
                placeholder="One phone IP or stream URL per line"
                className={`${inputClass} w-full font-mono text-[11px]`}
              />
              <button type="button" disabled={busy || !canManage} onClick={() => void handlePhoneLinkBulk()} className={buttonPrimary}>
                <Play className="w-3.5 h-3.5" /> Connect All App Phones
              </button>
            </div>

            <div className="surface-elevated rounded-xl p-4 space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Usb className="w-4 h-4 text-emerald-400" /> Wired USB Android Rack (ADB / scrcpy)
              </h3>
              <button type="button" disabled={busy || !canManage} onClick={() => void handleOnvifDiscover()} className={buttonGhost}>
                <RefreshCw className="w-3.5 h-3.5" /> Scan USB ADB Phones
              </button>
              <p className="text-[11px] text-secondary-token">
                {adbAvailable
                  ? `ADB detected — ${adbDevices.length} USB Android device(s) online.`
                  : "Optional: install Android Platform Tools (adb) to auto-detect wired phone racks."}
              </p>
              {adbDevices.map((d) => (
                <div key={d.serial} className="flex items-center justify-between rounded bg-black/25 px-2.5 py-1.5 text-[11px]">
                  <span className="font-mono">{d.serial} · {d.model}</span>
                  <Chip tone="emerald">{d.state}</Chip>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Spotlight Fullscreen HD Modal */}
      {spotlightCam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
          <div className="w-full max-w-5xl overflow-hidden rounded-2xl border border-cyan-500/40 bg-[#090f1d]">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2.5">
              <div>
                <p className="text-sm font-bold text-white">{spotlightCam.name}</p>
                <p className="font-mono text-[10px] text-slate-400">{spotlightCam.endpointUrl}</p>
              </div>
              <button type="button" onClick={() => setSpotlightCam(null)} className="rounded p-1 text-slate-300 hover:bg-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="aspect-video bg-black flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/cameras/stream/${encodeURIComponent(`cam_${spotlightCam.id}`)}`}
                alt={spotlightCam.name}
                className="h-full w-full object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
