"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useRef, useState } from "react";
import { Check, Loader2, Mic, MicOff, Upload, X } from "lucide-react";
import type { ActiveTab } from "@/types/vigilai";
import { enforceEnglishOrRomanUrdu } from "@/lib/voice-script-guard";
import { buttonGhost, buttonPrimary } from "@/components/ui";

interface SpeechRecResult {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
}

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: SpeechRecResult) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

const ROUTE_KEYWORDS: Array<[string[], ActiveTab, string]> = [
  [["attendance", "hazri", "present", "absent", "late"], "attendance", "Attendance"],
  [["people", "person", "student", "enroll", "enrol", "face"], "people", "People"],
  [["camera", "cameras", "cctv", "phone", "webcam"], "cameras", "Cameras"],
  [["alert", "alerts", "incident", "alarm"], "incidents", "Alerts"],
  [["recording", "recordings", "video", "clip", "event"], "recordings", "Recordings"],
  [["rule", "rules", "policy", "helmet", "ppe"], "rules", "Rules"],
  [["setting", "settings", "config"], "system", "Settings"],
  [["model", "models", "object", "catalog", "learning"], "objects", "Model Manager & Catalog"],
  [["live", "home", "wall", "view", "stream"], "vision", "Live View"],
];

function matchCommand(text: string): { tab: ActiveTab; label: string } | null {
  const lower = text.toLowerCase();
  for (const [words, tab, label] of ROUTE_KEYWORDS) {
    if (words.some((w) => lower.includes(w))) return { tab, label };
  }
  return null;
}

/**
 * Voice Command Bar — strictly English or Roman Urdu (Latin letters only).
 * Blocks/converts Devanagari (Hindi) and Urdu script via enforceEnglishOrRomanUrdu().
 * Always shows editable transcript for user confirmation BEFORE executing any command.
 */
export function VoiceCommandBar({ onNavigate }: { onNavigate: (tab: ActiveTab) => void }) {
  const [listening, setListening] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const recRef = useRef<SpeechRecInstance | null>(null);

  const acceptTranscript = (raw: string) => {
    const clean = enforceEnglishOrRomanUrdu(raw);
    if (!clean) {
      setStatusMsg("No speech detected.");
      return;
    }
    setDraft(clean);
    setStatusMsg(null);
  };

  const toggleMic = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecInstance;
      webkitSpeechRecognition?: new () => SpeechRecInstance;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setStatusMsg("Browser mic STT unavailable — upload an audio clip for Whisper.");
      return;
    }
    const rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript || "";
      acceptTranscript(text);
    };
    rec.onerror = (e) => {
      setStatusMsg(`Mic error: ${e.error || "permission denied"}`);
      setListening(false);
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    setStatusMsg(null);
    rec.start();
  };

  const uploadAudio = async (file: File) => {
    setProcessing(true);
    setStatusMsg(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result || ""));
        r.onerror = () => reject(new Error("Could not read audio file."));
        r.readAsDataURL(file);
      });
      const res = await fetch("/api/universal/detect-audio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audio_base64: dataUrl, source_id: "voice_cmd" }),
      });
      if (!res.ok) {
        setStatusMsg(`Whisper audio endpoint unavailable (HTTP ${res.status}).`);
        return;
      }
      const d = (await res.json()) as {
        transcript?: string;
        speech?: { transcript?: string; text?: string };
      };
      const raw = d.transcript || d.speech?.transcript || d.speech?.text || "";
      if (!raw) {
        setStatusMsg("No speech transcript returned (Whisper may be optional/offline).");
        return;
      }
      acceptTranscript(raw);
    } catch {
      setStatusMsg("Audio transcription failed.");
    } finally {
      setProcessing(false);
    }
  };

  const confirmRun = () => {
    if (!draft) return;
    const safe = enforceEnglishOrRomanUrdu(draft);
    const match = matchCommand(safe);
    if (match) {
      onNavigate(match.tab);
      setStatusMsg(`Opened ${match.label} for: "${safe}"`);
    } else {
      setStatusMsg(`Confirmed: "${safe}" (try: "open cameras", "open attendance", "open rules")`);
    }
    setDraft(null);
  };

  return (
    <div className="relative flex items-center gap-1">
      <button
        type="button"
        onClick={toggleMic}
        title="Voice command (English / Roman Urdu only)"
        className={`rounded-lg surface-elevated p-2 ${listening ? "ring-2 ring-rose-500 text-rose-500" : "text-sky-600 dark:text-sky-400"}`}
      >
        {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
      </button>
      <label
        title="Upload audio clip for Whisper (English / Roman Urdu only)"
        className="rounded-lg surface-elevated p-2 cursor-pointer text-secondary-token hover:text-primary-token"
      >
        {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        <input
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void uploadAudio(f);
            e.target.value = "";
          }}
        />
      </label>

      {draft !== null && (
        <div className="absolute right-0 top-11 z-50 w-80 max-w-[90vw] rounded-xl border border-token glass-surface p-3 shadow-2xl space-y-2 text-xs">
          <p className="font-bold text-primary-token">Confirm Voice Command (English / Roman Urdu)</p>
          <input
            type="text"
            aria-label="Voice command transcript"
            value={draft}
            onChange={(e) => setDraft(enforceEnglishOrRomanUrdu(e.target.value))}
            className="w-full rounded-lg border border-token bg-surface-solid px-2.5 py-1.5 text-xs text-primary-token"
          />
          <div className="flex justify-end gap-1.5">
            <button type="button" onClick={() => setDraft(null)} className={buttonGhost}>
              <X className="h-3 w-3" /> Cancel
            </button>
            <button type="button" onClick={confirmRun} className={buttonPrimary}>
              <Check className="h-3 w-3" /> Confirm &amp; Run
            </button>
          </div>
        </div>
      )}

      {statusMsg && draft === null && (
        <div className="absolute right-0 top-11 z-50 w-72 rounded-xl border border-token glass-surface px-3 py-2 shadow-xl text-[11px] flex items-center justify-between gap-2">
          <span className="truncate text-primary-token">{statusMsg}</span>
          <button type="button" aria-label="Dismiss voice status" onClick={() => setStatusMsg(null)} className="text-muted-token hover:text-primary-token">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
    </div>
  );
}
