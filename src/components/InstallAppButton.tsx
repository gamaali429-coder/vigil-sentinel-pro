"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useState } from "react";
import { CheckCircle2, Download, X } from "lucide-react";
import { Chip, buttonGhost, buttonPrimary } from "@/components/ui";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function InstallAppButton({ compact = false }: { compact?: boolean }) {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      if (typeof window !== "undefined") {
        const isStandalone =
          window.matchMedia?.("(display-mode: standalone)").matches ||
          Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
        if (isStandalone) setInstalled(true);
      }
    }, 0);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      setShowHelp(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      clearTimeout(t);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) {
    return (
      <Chip tone="emerald">
        <CheckCircle2 className="h-3 w-3" /> App Installed
      </Chip>
    );
  }

  const handleInstall = async () => {
    if (deferred) {
      await deferred.prompt();
      const res = await deferred.userChoice.catch(() => ({ outcome: "dismissed" as const }));
      if (res.outcome === "accepted") {
        setInstalled(true);
        setDeferred(null);
      }
      return;
    }
    setShowHelp((v) => !v);
  };

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={() => void handleInstall()}
        className={compact ? buttonGhost : buttonPrimary}
        title="Install Vigil Sentinel Pro as a Desktop or Mobile App"
      >
        <Download className="h-3.5 w-3.5" />
        Install App
      </button>

      {showHelp && (
        <div className="absolute right-0 mt-2 w-72 rounded-xl border border-token bg-surface-solid p-3 text-xs shadow-2xl z-50 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-primary-token">Install as App</span>
            <button
              type="button"
              onClick={() => setShowHelp(false)}
              aria-label="Close install instructions"
              className="text-muted-token hover:text-primary-token"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-secondary-token">
            <strong>Desktop (Chrome / Edge):</strong> Click the install icon in the address bar, or open menu → Save and share → Install Vigil Sentinel Pro.
          </p>
          <p className="text-[11px] text-secondary-token">
            <strong>iPhone / iPad (Safari):</strong> Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
          </p>
          <p className="text-[11px] text-secondary-token">
            <strong>Android (Chrome):</strong> Tap menu (⋮) → <strong>Install app</strong> / <strong>Add to Home screen</strong>.
          </p>
        </div>
      )}
    </div>
  );
}
