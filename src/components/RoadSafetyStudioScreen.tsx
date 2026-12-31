"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bike,
  Car,
  Compass,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Gauge,
  Loader2,
  MapPin,
  Save,
  ScanLine,
  ShieldAlert,
  Trash2,
  Undo2,
} from "lucide-react";
import type { AnprLogDto, CameraSourceDto, RoadZoneDto } from "@/types/vigilai";
import type { ZonePoint, ZoneType } from "@/db/schema";
import { VEHICLE_SAFETY_RULES, VIOLATION_CATALOG } from "@/lib/safety-config";
import { api } from "@/lib/api";
import { Banner, Chip, EmptyState, Field, Panel, buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

const TOOLS: Record<ZoneType, { label: string; color: string; minPoints: number; hint: string }> = {
  lane_line: { label: "Lane Line", color: "#06b6d4", minPoints: 2, hint: "Click two or more points along the lane divider." },
  stop_line: { label: "Stop Line", color: "#ef4444", minPoints: 2, hint: "Click two points across the intersection stop bar." },
  restricted_zone: {
    label: "Restricted Zone",
    color: "#f59e0b",
    minPoints: 3,
    hint: "Click three or more corners around the footpath or danger perimeter.",
  },
};

export function RoadSafetyStudioScreen({
  cameras,
  activeCamera,
  zones,
  anprLogs,
  isAdmin,
  onSelectCamera,
  onRefresh,
}: {
  cameras: CameraSourceDto[];
  activeCamera: CameraSourceDto | null;
  zones: RoadZoneDto[];
  anprLogs: AnprLogDto[];
  isAdmin: boolean;
  onSelectCamera: (camera: CameraSourceDto) => void;
  onRefresh: () => Promise<void>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const camera = activeCamera ?? cameras[0] ?? null;
  const cameraZones = zones.filter((zone) => camera && zone.cameraId === camera.id);

  const [tool, setTool] = useState<ZoneType>("restricted_zone");
  const [draft, setDraft] = useState<ZonePoint[]>([]);
  const [zoneName, setZoneName] = useState("");
  const [savingZone, setSavingZone] = useState(false);

  const [speedLimit, setSpeedLimit] = useState(camera?.speedLimitKmh ?? 60);
  const [heavyLimit, setHeavyLimit] = useState(camera?.heavyLimitKmh ?? 40);
  const [zoneLimit, setZoneLimit] = useState(camera?.zoneLimitKmh ?? 20);
  const [meterPerPixel, setMeterPerPixel] = useState(camera?.meterPerPixel ?? 0.05);
  const [expectedFlow, setExpectedFlow] = useState(camera?.expectedFlow ?? 1);
  const [savingCalibration, setSavingCalibration] = useState(false);

  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingPlate, setEditingPlate] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Adjust during render (no effect) when the operator switches camera.
  const [syncedCameraId, setSyncedCameraId] = useState<number | null>(null);
  if (camera && camera.id !== syncedCameraId) {
    setSyncedCameraId(camera.id);
    setSpeedLimit(camera.speedLimitKmh);
    setHeavyLimit(camera.heavyLimitKmh);
    setZoneLimit(camera.zoneLimitKmh);
    setMeterPerPixel(camera.meterPerPixel);
    setExpectedFlow(camera.expectedFlow);
  }

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    // Neutral survey surface — no photographic backdrop is composited here.
    const ground = ctx.createLinearGradient(0, 0, 0, H);
    ground.addColorStop(0, "#0f172a");
    ground.addColorStop(1, "#1f2937");
    ctx.fillStyle = ground;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(148,163,184,0.09)";
    ctx.lineWidth = 1;
    for (let gx = 0; gx <= W; gx += 48) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, H);
      ctx.stroke();
    }
    for (let gy = 0; gy <= H; gy += 48) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(W, gy);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(7,11,20,0.2)";
    ctx.fillRect(0, 0, W, H);

    for (const zone of cameraZones) {
      const pts = zone.pointsJson.map((p): [number, number] => [p.x * W, p.y * H]);
      const first = pts[0];
      if (!first || pts.length < 2) continue;

      ctx.save();
      ctx.globalAlpha = zone.enabled ? 1 : 0.32;
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (const point of pts.slice(1)) ctx.lineTo(point[0], point[1]);

      if (zone.zoneType === "restricted_zone" && pts.length >= 3) {
        ctx.closePath();
        ctx.fillStyle = "rgba(245,158,11,0.18)";
        ctx.fill();
        ctx.strokeStyle = zone.color || TOOLS.restricted_zone.color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      } else {
        ctx.strokeStyle = zone.color || (zone.zoneType === "stop_line" ? "#ef4444" : "#06b6d4");
        ctx.lineWidth = zone.zoneType === "stop_line" ? 3.5 : 2.5;
        if (zone.zoneType === "lane_line") ctx.setLineDash([10, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.font = "700 11px ui-monospace, SFMono-Regular, monospace";
      const width = ctx.measureText(zone.name).width;
      const bx = Math.max(4, Math.min(W - width - 16, first[0]));
      ctx.fillStyle = "rgba(9,13,22,0.85)";
      ctx.fillRect(bx, Math.max(4, first[1] - 22), width + 12, 18);
      ctx.fillStyle = zone.color || "#38bdf8";
      ctx.fillText(zone.name, bx + 6, Math.max(17, first[1] - 9));
      ctx.restore();
    }

    if (draft.length > 0) {
      const pts = draft.map((p): [number, number] => [p.x * W, p.y * H]);
      const first = pts[0];
      if (first) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(first[0], first[1]);
        for (const point of pts.slice(1)) ctx.lineTo(point[0], point[1]);
        if (tool === "restricted_zone" && pts.length >= 3) {
          ctx.closePath();
          ctx.fillStyle = "rgba(6,182,212,0.16)";
          ctx.fill();
        }
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = TOOLS[tool].color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.setLineDash([]);
        for (const [px, py] of pts) {
          ctx.beginPath();
          ctx.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.strokeStyle = TOOLS[tool].color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    if (expectedFlow !== 0) {
      ctx.save();
      ctx.fillStyle = "rgba(9,13,22,0.82)";
      ctx.fillRect(W - 196, 14, 182, 34);
      ctx.font = "600 11px ui-monospace, SFMono-Regular, monospace";
      ctx.fillStyle = "#38bdf8";
      ctx.fillText(expectedFlow === 1 ? "FLOW: L → R (wrong-way armed)" : "FLOW: R → L (wrong-way armed)", W - 188, 28);
      const y = 38;
      const from = expectedFlow === 1 ? W - 186 : W - 30;
      const to = expectedFlow === 1 ? W - 30 : W - 186;
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(from, y);
      ctx.lineTo(to, y);
      ctx.stroke();
      ctx.restore();
    }
  }, [cameraZones, draft, expectedFlow, tool]);

  

  useEffect(() => {
    redraw();
  }, [redraw]);

  const onCanvasClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    setDraft((prev) => [...prev, { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)) }]);
  };

  const saveZone = async () => {
    if (!camera || !isAdmin) return;
    const spec = TOOLS[tool];
    if (draft.length < spec.minPoints) {
      setError(`Place at least ${spec.minPoints} points before saving this ${spec.label.toLowerCase()}.`);
      return;
    }
    setSavingZone(true);
    setError(null);
    setNotice(null);
    try {
      await api.createZone({
        cameraId: camera.id,
        name: zoneName.trim() || `${spec.label} #${cameraZones.length + 1}`,
        zoneType: tool,
        pointsJson: draft,
        color: spec.color,
        enabled: true,
      });
      setDraft([]);
      setZoneName("");
      setNotice("Calibrated geometry saved to PostgreSQL and synchronised with Live Command.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save zone.");
    } finally {
      setSavingZone(false);
    }
  };

  const toggleZone = async (zone: RoadZoneDto) => {
    if (!isAdmin) return;
    try {
      await api.updateZone(zone.id, { enabled: !zone.enabled });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle zone.");
    }
  };

  const deleteZone = async (zone: RoadZoneDto) => {
    if (!isAdmin) return;
    try {
      await api.deleteZone(zone.id);
      setNotice(`Deleted ${zone.name}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete zone.");
    }
  };

  const saveCalibration = async () => {
    if (!camera || !isAdmin) return;
    setSavingCalibration(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateCamera(camera.id, { speedLimitKmh: speedLimit, heavyLimitKmh: heavyLimit, zoneLimitKmh: zoneLimit, meterPerPixel, expectedFlow });
      setNotice("Speed limits, metre-per-pixel scale and traffic direction saved for this camera.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save calibration.");
    } finally {
      setSavingCalibration(false);
    }
  };

  const updatePlate = async (log: AnprLogDto, plate?: string) => {
    if (!isAdmin) return;
    try {
      await api.updateAnpr({ id: log.id, plateNumber: plate ?? log.plateNumber, verified: plate ? true : !log.verified });
      setEditingId(null);
      setNotice(plate ? `Plate corrected to ${plate.toUpperCase()} and marked verified.` : "Verification state updated.");
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update ANPR record.");
    }
  };

  const filteredAnpr = anprLogs.filter((log) => {
    const query = search.trim().toLowerCase();
    if (!query) return true;
    return (
      log.plateNumber.toLowerCase().includes(query) ||
      log.violationType.toLowerCase().includes(query) ||
      log.cameraName.toLowerCase().includes(query)
    );
  });

  const detectors = Object.values(VIOLATION_CATALOG).filter(
    (rule) => rule.category === "ROAD_TRAFFIC" || rule.category === "UNETHICAL_MOVEMENT"
  );

  return (
    <div className="space-y-5">
      <Panel
        title="Road-Safety, Speed Calibration & ANPR Studio"
        subtitle="Draw lane lines, stop lines and restricted polygons; calibrate km/h estimation; verify Automatic Number Plate Recognition captures."
        icon={<ScanLine className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <select
            aria-label="Camera to calibrate"
            value={camera?.id ?? ""}
            onChange={(event) => {
              const next = cameras.find((item) => item.id === Number(event.target.value));
              if (next) {
                setDraft([]);
                onSelectCamera(next);
              }
            }}
            className="surface-elevated rounded-lg px-3 py-2 text-xs font-semibold"
          >
            {cameras.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        }
      >
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="surface-elevated rounded-lg p-3">
            <p className="text-[11px] text-secondary-token">Saved geometries</p>
            <p className="tabular-nums-mono text-xl font-bold">{cameraZones.length}</p>
          </div>
          <div className="surface-elevated rounded-lg p-3">
            <p className="text-[11px] text-secondary-token">ANPR plates logged</p>
            <p className="tabular-nums-mono text-xl font-bold text-cyan-500 dark:text-cyan-400">{anprLogs.length}</p>
          </div>
          <div className="surface-elevated rounded-lg p-3">
            <p className="text-[11px] text-secondary-token">Verified plates</p>
            <p className="tabular-nums-mono text-xl font-bold text-emerald-500 dark:text-emerald-400">
              {anprLogs.filter((log) => log.verified).length}
            </p>
          </div>
          <div className="surface-elevated rounded-lg p-3">
            <p className="text-[11px] text-secondary-token">Movement detectors armed</p>
            <p className="tabular-nums-mono text-xl font-bold text-amber-500 dark:text-amber-400">{detectors.length}</p>
          </div>
        </div>
      </Panel>

      {error && <Banner tone="error" onDismiss={() => setError(null)}>{error}</Banner>}
      {notice && <Banner tone="success" onDismiss={() => setNotice(null)}>{notice}</Banner>}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 surface-card rounded-xl overflow-hidden">
          <div className="p-3 border-b border-token flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Drawing tool">
              {(Object.keys(TOOLS) as ZoneType[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={tool === key}
                  onClick={() => {
                    setTool(key);
                    setDraft([]);
                  }}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                    tool === key ? "border-cyan-500 bg-cyan-600 text-white" : "border-token surface-elevated hover:border-cyan-500/40"
                  }`}
                >
                  Draw {TOOLS[key].label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={draft.length === 0}
                onClick={() => setDraft((prev) => prev.slice(0, -1))}
                className={buttonGhost}
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                Undo
              </button>
              <button type="button" disabled={draft.length === 0} onClick={() => setDraft([])} className={buttonGhost}>
                Clear
              </button>
            </div>
          </div>

          <div className="relative aspect-video w-full bg-slate-950">
            <canvas
              ref={canvasRef}
              width={960}
              height={540}
              onClick={onCanvasClick}
              className="block h-full w-full cursor-crosshair object-contain"
            />
          </div>

          <div className="p-3 border-t border-token flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-secondary-token flex items-center gap-2">
              <MapPin className="w-3.5 h-3.5 text-cyan-500 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              {TOOLS[tool].hint} Placed: <strong className="tabular-nums-mono text-primary-token">{draft.length}</strong>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={zoneName}
                placeholder="Geometry name…"
                aria-label="Geometry name"
                onChange={(event) => setZoneName(event.target.value)}
                className={`${inputClass} w-48`}
              />
              <button
                type="button"
                disabled={!isAdmin || savingZone || draft.length < TOOLS[tool].minPoints}
                onClick={() => void saveZone()}
                className={buttonPrimary}
              >
                {savingZone ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                Save Geometry
              </button>
            </div>
          </div>
        </div>

        <div className="xl:col-span-4 space-y-4">
          <Panel
            title="Speed & Traffic Direction Calibration"
            icon={<Gauge className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
          >
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <Field label="Car limit">
                  <input
                    type="number"
                    value={speedLimit}
                    onChange={(event) => setSpeedLimit(Number(event.target.value))}
                    className={`${inputClass} tabular-nums-mono`}
                  />
                </Field>
                <Field label="Heavy limit">
                  <input
                    type="number"
                    value={heavyLimit}
                    onChange={(event) => setHeavyLimit(Number(event.target.value))}
                    className={`${inputClass} tabular-nums-mono`}
                  />
                </Field>
                <Field label="Zone limit">
                  <input
                    type="number"
                    value={zoneLimit}
                    onChange={(event) => setZoneLimit(Number(event.target.value))}
                    className={`${inputClass} tabular-nums-mono`}
                  />
                </Field>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-secondary-token">Scale (metres / pixel)</span>
                  <span className="tabular-nums-mono font-bold text-cyan-500 dark:text-cyan-400">
                    {meterPerPixel.toFixed(3)} m/px
                  </span>
                </div>
                <input
                  type="range"
                  min={0.01}
                  max={0.2}
                  step={0.005}
                  value={meterPerPixel}
                  aria-label="Metres per pixel calibration"
                  onChange={(event) => setMeterPerPixel(Number(event.target.value))}
                  className="w-full accent-cyan-500 mt-1.5"
                />
                <p className="text-[10px] text-muted-token">
                  A standard 4.5 m sedan spanning 90 px gives 4.5 ÷ 90 = 0.050 m/px.
                </p>
              </div>

              <Field label="Expected traffic flow (wrong-way rule)">
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { value: 1, label: "Left → Right" },
                    { value: -1, label: "Right → Left" },
                    { value: 0, label: "Two-way / off" },
                  ].map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={expectedFlow === option.value}
                      onClick={() => setExpectedFlow(option.value)}
                      className={`rounded-lg border py-1.5 text-[11px] font-semibold transition-colors ${
                        expectedFlow === option.value
                          ? "border-cyan-500 bg-cyan-600 text-white"
                          : "border-token surface-elevated"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </Field>

              <button
                type="button"
                disabled={!isAdmin || savingCalibration}
                onClick={() => void saveCalibration()}
                className={`${buttonPrimary} w-full`}
              >
                {savingCalibration ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Save Calibration to Camera
              </button>
            </div>
          </Panel>

          <Panel title={`Saved Geometries (${cameraZones.length})`}>
            {cameraZones.length === 0 ? (
              <EmptyState title="No calibrated geometry for this camera" hint="Draw a lane line, stop line or restricted zone." />
            ) : (
              <ul className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {cameraZones.map((zone) => (
                  <li key={zone.id} className="surface-elevated rounded-lg p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{zone.name}</p>
                      <p className="text-[10px] uppercase text-secondary-token">
                        {zone.zoneType.replace("_", " ")} · {zone.pointsJson.length} pts
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={!isAdmin}
                        aria-label={zone.enabled ? `Disable ${zone.name}` : `Enable ${zone.name}`}
                        onClick={() => void toggleZone(zone)}
                        className="p-1.5 rounded hover:bg-slate-500/15 disabled:opacity-40"
                      >
                        {zone.enabled ? (
                          <Eye className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 text-muted-token" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={!isAdmin}
                        aria-label={`Delete ${zone.name}`}
                        onClick={() => void deleteZone(zone)}
                        className="p-1.5 rounded text-muted-token hover:text-red-500 hover:bg-red-500/12 disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <Panel
        title="Automatic Number Plate Recognition (ANPR) Violator Ledger"
        subtitle="Plates are extracted automatically for overspeeding, red-light jumping, wrong-way driving and reckless swerving, then written into every CSV/PDF report."
        icon={<ScanLine className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />}
        actions={
          <>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search plate, violation, camera…"
              aria-label="Search ANPR ledger"
              className={`${inputClass} w-56`}
            />
            <a href="/api/reports/export?format=anpr_csv" className={buttonPrimary}>
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Export ANPR CSV
            </a>
          </>
        }
      >
        {filteredAnpr.length === 0 ? (
          <EmptyState title="No ANPR captures match this search" hint="Trigger an overspeed or red-light event to populate the ledger." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <caption className="sr-only">ANPR license plate captures</caption>
              <thead className="border-b border-token text-[10px] uppercase text-muted-token">
                <tr>
                  <th scope="col" className="py-2 pr-3">Plate</th>
                  <th scope="col" className="py-2 pr-3">Vehicle</th>
                  <th scope="col" className="py-2 pr-3">Violation</th>
                  <th scope="col" className="py-2 pr-3">Speed / Limit</th>
                  <th scope="col" className="py-2 pr-3">OCR</th>
                  <th scope="col" className="py-2 pr-3">Camera</th>
                  <th scope="col" className="py-2 pr-3">Captured</th>
                  <th scope="col" className="py-2 text-right">Verification</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-500/15">
                {filteredAnpr.map((log) => {
                  const over = log.speedKmh > log.speedLimitKmh;
                  return (
                    <tr key={log.id}>
                      <td className="py-2.5 pr-3">
                        {editingId === log.id ? (
                          <span className="flex items-center gap-1">
                            <input
                              type="text"
                              value={editingPlate}
                              aria-label="Corrected plate number"
                              onChange={(event) => setEditingPlate(event.target.value.toUpperCase())}
                              className={`${inputClass} w-32 font-mono uppercase`}
                            />
                            <button type="button" onClick={() => void updatePlate(log, editingPlate)} className="px-2 py-1 rounded bg-emerald-600 text-white text-[10px] font-bold">
                              Save
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded border border-amber-400/50 bg-slate-900 px-2.5 py-1 font-mono font-bold tracking-wider text-amber-300">
                            {log.plateNumber}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-semibold">{log.vehicleType}</td>
                      <td className="py-2.5 pr-3">
                        <Chip tone="red">{log.violationType.replace(/_/g, " ")}</Chip>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums-mono">
                        <span className={over ? "text-red-500 dark:text-red-400 font-bold" : "font-semibold"}>
                          {log.speedKmh.toFixed(1)}
                        </span>{" "}
                        <span className="text-muted-token">/ {log.speedLimitKmh} km/h</span>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums-mono text-emerald-500 dark:text-emerald-400 font-semibold">
                        {(log.ocrConfidence * 100).toFixed(1)}%
                      </td>
                      <td className="py-2.5 pr-3 text-secondary-token max-w-[170px] truncate">{log.cameraName}</td>
                      <td className="py-2.5 pr-3 tabular-nums-mono text-secondary-token whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={!isAdmin}
                            onClick={() => void updatePlate(log)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold disabled:opacity-45 ${
                              log.verified
                                ? "border-emerald-500/40 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400"
                                : "border-token surface-elevated"
                            }`}
                          >
                            {log.verified ? "Verified" : "Verify"}
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              aria-label={`Correct OCR text for ${log.plateNumber}`}
                              onClick={() => {
                                setEditingId(log.id);
                                setEditingPlate(log.plateNumber);
                              }}
                              className="p-1.5 rounded-lg surface-elevated hover:border-cyan-500/40"
                            >
                              <Edit3 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {VEHICLE_SAFETY_RULES.map((group) => (
          <Panel
            key={group.vehicleType}
            title={group.title}
            icon={
              group.vehicleType === "car" ? (
                <Car className="w-4 h-4 text-cyan-500 dark:text-cyan-400" aria-hidden="true" />
              ) : (
                <Bike className="w-4 h-4 text-amber-500 dark:text-amber-400" aria-hidden="true" />
              )
            }
          >
            <ul className="space-y-2">
              {group.rules.map((rule) => (
                <li key={rule.id} className="surface-elevated rounded-lg p-2.5 text-xs">
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{rule.label}</span>
                    <Chip tone={rule.severity === "CRITICAL" ? "red" : rule.severity === "HIGH" ? "amber" : "cyan"}>
                      {rule.severity}
                    </Chip>
                  </span>
                  <span className="block text-[11px] text-secondary-token mt-1">{rule.enforcement}</span>
                </li>
              ))}
            </ul>
          </Panel>
        ))}
      </div>

      <Panel
        title={`Road Ethics & Unethical Movement Detectors (${detectors.length})`}
        subtitle="Every detector below runs on live tracking data, calibrated speed and drawn geometry."
        icon={<ShieldAlert className="w-4 h-4 text-amber-500 dark:text-amber-400" aria-hidden="true" />}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {detectors.map((rule) => (
            <article key={rule.code} className="surface-elevated rounded-lg p-3 text-xs space-y-1">
              <span className="flex items-start justify-between gap-2">
                <span className="font-bold leading-snug">{rule.title}</span>
                <span className="flex items-center gap-1 shrink-0">
                  {rule.triggersAnpr && <Chip tone="cyan">ANPR</Chip>}
                  <Chip tone={rule.severity === "CRITICAL" ? "red" : rule.severity === "HIGH" ? "amber" : "cyan"}>
                    {rule.severity}
                  </Chip>
                </span>
              </span>
              <span className="block text-[11px] text-secondary-token leading-relaxed">{rule.description}</span>
              <span className="tabular-nums-mono block text-[10px] text-muted-token">
                penalty {rule.penalty} · {rule.code}
              </span>
            </article>
          ))}
        </div>
      </Panel>
    </div>
  );
}
