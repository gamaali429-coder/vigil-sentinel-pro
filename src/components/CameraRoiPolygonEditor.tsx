"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useEffect, useRef, useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { buttonGhost, buttonPrimary, inputClass } from "@/components/ui";

interface Pt {
  x: number;
  y: number;
}

export function CameraRoiPolygonEditor({
  cameraId,
  onSaved,
}: {
  cameraId: string;
  onSaved?: (count: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [zoneName, setZoneName] = useState("Restricted Zone A");
  const [zoneType, setZoneType] = useState("restricted_zone");
  const [points, setPoints] = useState<Pt[]>([]);
  const [savedZones, setSavedZones] = useState<Array<{ name: string; type: string; points: Pt[] }>>([]);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const g = c.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = "rgba(6, 11, 22, 0.85)";
    g.fillRect(0, 0, c.width, c.height);

    // Subtle calibration grid
    g.strokeStyle = "rgba(56, 189, 248, 0.14)";
    g.lineWidth = 1;
    for (let i = 1; i < 6; i += 1) {
      g.beginPath();
      g.moveTo((c.width * i) / 6, 0);
      g.lineTo((c.width * i) / 6, c.height);
      g.stroke();
      g.beginPath();
      g.moveTo(0, (c.height * i) / 6);
      g.lineTo(c.width, (c.height * i) / 6);
      g.stroke();
    }

    const drawPoly = (pts: Pt[], color: string, label: string) => {
      if (pts.length === 0) return;
      g.beginPath();
      g.moveTo(pts[0]!.x * c.width, pts[0]!.y * c.height);
      for (const p of pts.slice(1)) g.lineTo(p.x * c.width, p.y * c.height);
      if (pts.length >= 3) g.closePath();
      g.fillStyle = `${color}33`;
      g.fill();
      g.strokeStyle = color;
      g.lineWidth = 2;
      g.stroke();
      for (const p of pts) {
        g.beginPath();
        g.arc(p.x * c.width, p.y * c.height, 4, 0, Math.PI * 2);
        g.fillStyle = color;
        g.fill();
      }
      g.fillStyle = color;
      g.font = "bold 11px sans-serif";
      g.fillText(label, pts[0]!.x * c.width + 6, Math.max(14, pts[0]!.y * c.height - 6));
    };

    for (const z of savedZones) drawPoly(z.points, "#10b981", `${z.name} (${z.type})`);
    drawPoly(points, "#06b6d4", `${zoneName} (drawing...)`);
  }, [points, savedZones, zoneName]);

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Number(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)).toFixed(4));
    const y = Number(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)).toFixed(4));
    setPoints((prev) => [...prev, { x, y }]);
  };

  const saveZone = async () => {
    if (points.length < 2) {
      setMsg("Click at least 2 points (tripwire) or 3+ points (polygon).");
      return;
    }
    const next = [...savedZones, { name: zoneName.trim() || "Zone", type: zoneType, points }];
    setSavedZones(next);
    setPoints([]);
    const res = await fetch("/api/universal/roi-zones", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ camera_id: cameraId, zones: next }),
    }).catch(() => null);
    if (res?.ok) {
      setMsg(`Saved & synced ${next.length} ROI zone(s) to Python Vision Bridge (${cameraId}).`);
      onSaved?.(next.length);
    } else {
      setMsg("Zone saved locally (sign in as Admin/Organizer to sync to bridge).");
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-token surface-elevated p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <input value={zoneName} onChange={(e) => setZoneName(e.target.value)} className={`${inputClass} w-44 py-1 text-xs`} placeholder="Zone name" />
        <select value={zoneType} onChange={(e) => setZoneType(e.target.value)} className={`${inputClass} w-44 py-1 text-xs`}>
          <option value="restricted_zone">Restricted Zone</option>
          <option value="no_parking">No-Parking Area</option>
          <option value="speed_calibration">Speed Calibration Line</option>
          <option value="chemical_danger">Chemical Danger Zone</option>
          <option value="attendance_gate">Attendance Gate</option>
        </select>
        <button type="button" onClick={() => void saveZone()} className={buttonPrimary}>
          <Save className="h-3.5 w-3.5" /> Save &amp; Sync Zone
        </button>
        <button type="button" onClick={() => setPoints([])} className={buttonGhost}>
          <Trash2 className="h-3.5 w-3.5" /> Clear Draft
        </button>
      </div>
      <canvas
        ref={canvasRef}
        width={640}
        height={240}
        onClick={handleClick}
        className="w-full h-44 cursor-crosshair rounded-lg border border-cyan-500/35"
      />
      <p className="text-[10.5px] text-secondary-token">
        {msg || "Click on the canvas to place normalized polygon/tripwire vertices (0..1 coords), then click Save & Sync Zone."}
      </p>
    </div>
  );
}
