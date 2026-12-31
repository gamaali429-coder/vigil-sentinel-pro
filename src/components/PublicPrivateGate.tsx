"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import Link from "next/link";
import { Camera, Globe, Lock, LogIn, ScanFace, Shield, ShieldCheck, UserCheck } from "lucide-react";
import { InstallAppButton } from "@/components/InstallAppButton";
import { Chip } from "@/components/ui";

export interface SiteAccessModeDto {
  visibilityMode: "private" | "public";
  publicTitle: string;
  publicTagline: string;
  ownerLockEnabled: boolean;
  ownerPasskeyConfigured: boolean;
  ownerUnlocked: boolean;
}

export function PublicPrivateGate({
  accessMode,
  healthOk,
}: {
  accessMode: SiteAccessModeDto;
  healthOk: boolean;
}) {
  if (accessMode.visibilityMode === "private") {
    return (
      <div className="mx-auto max-w-lg py-12 px-4">
        <div className="rounded-2xl border border-token surface-card p-8 text-center space-y-5 shadow-xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-500/40 bg-amber-500/12">
            <Lock className="h-7 w-7 text-amber-500" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <Chip tone="amber">Private Mode · Restricted Access</Chip>
            <h2 className="pt-1 text-xl font-extrabold tracking-tight text-primary-token">
              {accessMode.publicTitle || "Vigil Sentinel Pro"}
            </h2>
            <p className="text-xs leading-relaxed text-secondary-token">
              This workspace is set to <strong>Private</strong>. Live cameras, attendance records, alerts, and admin controls are hidden until an authorized account signs in.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-cyan-500"
            >
              <LogIn className="h-4 w-4" /> Sign In to Continue
            </Link>
            <InstallAppButton compact />
          </div>
        </div>
      </div>
    );
  }

  // Public Website Mode — polished overview portal without exposing private camera/people data
  return (
    <div className="mx-auto max-w-5xl py-6 space-y-6">
      <div className="rounded-2xl border border-token surface-card p-8 text-center space-y-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Chip tone="emerald">
            <Globe className="h-3 w-3" /> Public Website Mode
          </Chip>
          <Chip tone={healthOk ? "cyan" : "amber"}>
            {healthOk ? "Platform Online" : "Starting Up"}
          </Chip>
        </div>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-cyan-500/40 bg-cyan-500/12">
          <Shield className="h-7 w-7 text-cyan-500" aria-hidden="true" />
        </div>
        <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-primary-token">
          {accessMode.publicTitle || "Vigil Sentinel Pro"}
        </h2>
        <p className="mx-auto max-w-2xl text-sm text-secondary-token">
          {accessMode.publicTagline || "Real-Time AI Vision, Attendance & PPE Safety Platform"}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <InstallAppButton />
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-lg border border-token surface-elevated px-4 py-2 text-xs font-bold text-primary-token hover:border-cyan-500/50"
          >
            <LogIn className="h-4 w-4 text-cyan-500" /> Authorized Sign In
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            icon: Camera,
            title: "Multi-Camera Live AI",
            desc: "Concurrent laptop webcams, mobile phone QR cameras, and RTSP/CCTV streams with real-time bounding boxes.",
          },
          {
            icon: UserCheck,
            title: "Automated Attendance",
            desc: "Real-time Present, Late, and Absent tracking for students, office staff, and workers with PDF/Excel/CSV exports.",
          },
          {
            icon: ShieldCheck,
            title: "PPE & Safety Monitoring",
            desc: "Continuous safety gear and ethics compliance checks with 7-shot evidence bursts and 24/7 rolling video buffers.",
          },
          {
            icon: ScanFace,
            title: "Photo & PDF Verification",
            desc: "Upload single or batch photos and PDFs/CVs for instant identity matching and demographic estimation.",
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.title} className="rounded-xl border border-token surface-card p-4 space-y-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/35 bg-cyan-500/10">
                <Icon className="h-4 w-4 text-cyan-500" aria-hidden="true" />
              </div>
              <h3 className="text-xs font-bold text-primary-token">{card.title}</h3>
              <p className="text-[11px] leading-relaxed text-secondary-token">{card.desc}</p>
            </div>
          );
        })}
      </div>

      <p className="text-center text-[11px] text-muted-token">
        Private camera feeds, enrolled profiles, and admin settings remain protected behind authorized login and optional Owner-Only Full-Access Lock.
      </p>
    </div>
  );
}
