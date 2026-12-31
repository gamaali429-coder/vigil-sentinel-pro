"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React from "react";
import {
  Camera,
  CheckCircle2,
  Circle,
  ScanFace,
  Settings,
  Users,
  X,
} from "lucide-react";

export function FirstRunGuide({
  bridgeOnline,
  camerasCount,
  rosterCount,
  onNavigate,
  onDismiss,
}: {
  bridgeOnline: boolean;
  camerasCount: number;
  rosterCount: number;
  onNavigate: (tab: string) => void;
  onDismiss: () => void;
}) {
  const steps = [
    {
      id: "bridge",
      done: bridgeOnline,
      title: "1. Check Unified AI Engine",
      detail: bridgeOnline
        ? "Online on port 8001 (YOLO26 + InsightFace CPU/ONNX)."
        : "Run start.bat (or start-https.bat for mobile QR) to launch port 8001.",
      icon: Settings,
      action: () => onNavigate("system"),
      cta: "Open Settings",
    },
    {
      id: "people",
      done: rosterCount > 0,
      title: "2. Add a Person (1 Photo, CSV, or PDF/CV)",
      detail: rosterCount > 0 ? `${rosterCount} person(s) enrolled.` : "Enroll from 1 clear photo, folder, CSV, Excel, or PDF/CV.",
      icon: Users,
      action: () => onNavigate("people"),
      cta: "Add People",
    },
    {
      id: "scan",
      done: false,
      title: "3. Scan Photo / PDF (No Camera Needed)",
      detail: "Test face matching, PPE compliance, and target watchlists on any file.",
      icon: ScanFace,
      action: () => onNavigate("scan"),
      cta: "Open Scan Photo",
    },
    {
      id: "cameras",
      done: camerasCount > 0,
      title: "4. Open Live Camera or Mobile QR",
      detail: camerasCount > 0 ? `${camerasCount} camera(s) configured.` : "Add laptop webcam, phone via HTTPS QR, or RTSP/CCTV.",
      icon: Camera,
      action: () => onNavigate("cameras"),
      cta: "Manage Cameras",
    },
  ];

  return (
    <div className="mb-4 rounded-xl border border-cyan-500/35 bg-cyan-500/5 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-wider text-cyan-500">
            Quick Start Guide (4 Steps)
          </p>
          <p className="mt-0.5 text-xs text-secondary-token">
            Everything runs locally with real pre-trained models — Attendance &amp; PPE mode enabled by default.
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss guide"
          className="rounded-lg border border-token p-1 text-muted-token hover:text-primary-token"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2.5">
        {steps.map((s) => (
          <div key={s.id} className="rounded-lg border border-token surface-card p-3 flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                {s.done ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <Circle className="h-3.5 w-3.5 shrink-0 text-muted-token" />
                )}
                <p className="text-[11px] font-bold leading-snug text-primary-token">{s.title}</p>
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-secondary-token">{s.detail}</p>
            </div>
            <button type="button" onClick={s.action} className="text-left text-[10.5px] font-semibold text-cyan-500 hover:underline">
              {s.cta} →
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
