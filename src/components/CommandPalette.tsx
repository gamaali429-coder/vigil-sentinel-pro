"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import React, { useEffect, useState } from "react";
import { Database, Download, Search, ShieldCheck, X } from "lucide-react";
import type { ActiveTab } from "@/types/vigilai";

interface CommandItem {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}

export function CommandPalette({
  onNavigate,
  onNotify,
}: {
  onNavigate: (tab: ActiveTab) => void;
  onNotify: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!open) return null;

  const items: CommandItem[] = [
    { id: "vision", label: "Jump to Live Vision & Safety %", hint: "Multi-Cam · YOLO26 · ROI Painter", run: () => onNavigate("vision") },
    {
      id: "worldwide_inventory",
      label: "Open Worldwide Detected Inventory Studio",
      hint: "10 Domains · Watch Rules · Exports",
      run: () => {
        onNavigate("vision");
        setTimeout(() => window.dispatchEvent(new CustomEvent("vigil:open-worldwide-inventory")), 120);
      },
    },
    {
      id: "mass_phone_qr",
      label: "Open 100-Phone Zero-App QR & Bulk Camera Hub",
      hint: "QR Join · All Webcams · VMS · ONVIF",
      run: () => {
        onNavigate("cameras");
        setTimeout(
          () => window.dispatchEvent(new CustomEvent("vigil:open-mass-camera-hub", { detail: { tab: "webcam_phone" } })),
          140,
        );
      },
    },
    {
      id: "mass_wall",
      label: "Open 100-Camera Multi-Cam Wall",
      hint: "2x2 to 10x10 · Sub-Streams · Bulk Actions",
      run: () => {
        onNavigate("cameras");
        setTimeout(
          () => window.dispatchEvent(new CustomEvent("vigil:open-mass-camera-hub", { detail: { tab: "wall" } })),
          140,
        );
      },
    },
    { id: "universal", label: "Jump to Universal Identity & 4K Hub", hint: "80+ Files · Gallery · Re-ID", run: () => onNavigate("universal") },
    { id: "sound", label: "Jump to Omni-Acoustic Sound Radar", hint: "8 Domains · CLAP · Voiceprints", run: () => onNavigate("sound") },
    { id: "compliance", label: "Jump to Compliance Analytics %", hint: "Traffic · PPE · Chem · Animal", run: () => onNavigate("compliance") },
    { id: "attendance", label: "Jump to Pro Attendance", hint: "Come/Out · Roster · Scorecards", run: () => onNavigate("attendance") },
    { id: "gemini", label: "Jump to Hybrid RAG AI Analyst", hint: "Citations · Tools · 7 Free Providers", run: () => onNavigate("gemini") },
    { id: "nextgen", label: "Jump to 10x Predict · Factory · Cyber", hint: "Homography · Auto-Annotate · WAF", run: () => onNavigate("nextgen") },
    { id: "admin", label: "Jump to Admin Switchboard & Sectors", hint: "63 Toggles · 18 Sectors · Zones", run: () => onNavigate("admin") },
    {
      id: "pdf",
      label: "Download Executive Audit Report (PDF)",
      hint: "SHA-256 chain hash verified",
      run: () => window.open("/api/reports/executive?format=pdf", "_blank"),
    },
    {
      id: "xlsx",
      label: "Download Executive Audit Workbook (XLSX)",
      hint: "Multi-sheet Excel",
      run: () => window.open("/api/reports/executive?format=xlsx", "_blank"),
    },
    {
      id: "backup",
      label: "Trigger SQLite Hot Backup Now",
      hint: "Zero-downtime .backup() snapshot",
      run: () => {
        void fetch("/api/universal/system/backup", { method: "POST" })
          .then((r) => r.json())
          .then((d) => onNotify(d.ok ? `Hot backup created: ${d.backup_file}` : `Backup failed: ${d.error}`))
          .catch(() => onNotify("Backup request failed."));
      },
    },
    {
      id: "cyber_test",
      label: "Run Cyber Shield Simulate Attack Self-Test",
      hint: "WAF · Prompt Firewall · Magic-Bytes · Hash Chain",
      run: () => {
        void fetch("/api/cyber-shield", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "self_test" }),
        })
          .then((r) => r.json())
          .then((d) => onNotify(d.ok ? "Cyber Self-Test PASSED (6/6 checks)." : "Cyber Self-Test reported warnings."))
          .catch(() => onNotify("Cyber Self-Test failed."));
      },
    },
  ];

  const q = query.trim().toLowerCase();
  const filtered = q ? items.filter((i) => i.label.toLowerCase().includes(q) || i.hint.toLowerCase().includes(q)) : items;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 backdrop-blur-sm p-4 pt-20">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-cyan-500/40 bg-[#0b1120] shadow-2xl">
        <div className="flex items-center gap-2 border-b border-slate-700/70 px-3 py-2.5">
          <Search className="h-4 w-4 text-cyan-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command, tab, backup, or report... (Esc to close)"
            className="flex-1 bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-400"
          />
          <button type="button" onClick={() => setOpen(false)} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto p-1.5">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                item.run();
                setOpen(false);
                setQuery("");
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs hover:bg-cyan-500/15"
            >
              <span className="flex items-center gap-2 font-semibold text-slate-100">
                {item.id === "pdf" || item.id === "xlsx" ? (
                  <Download className="h-3.5 w-3.5 text-emerald-400" />
                ) : item.id === "backup" ? (
                  <Database className="h-3.5 w-3.5 text-amber-400" />
                ) : item.id === "cyber_test" ? (
                  <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
                ) : (
                  <Search className="h-3.5 w-3.5 text-slate-400" />
                )}
                {item.label}
              </span>
              <span className="text-[10px] text-slate-400 truncate max-w-[160px]">{item.hint}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
