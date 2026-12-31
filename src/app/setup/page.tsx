"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Lock, UserPlus, ArrowRight, CheckCircle2 } from "lucide-react";

export default function SetupPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [department, setDepartment] = useState("Administration");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/setup", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: { needsSetup?: boolean }) => {
        setNeedsSetup(Boolean(d.needsSetup));
        setChecking(false);
      })
      .catch(() => {
        setError("Unable to reach setup API. Ensure PostgreSQL is running.");
        setChecking(false);
      });
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, department }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || `Setup failed (HTTP ${res.status})`);
        setBusy(false);
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Network error while creating owner account.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-canvas-token">
      <div className="w-full max-w-md glass-surface rounded-3xl p-8 border border-(--border) shadow-xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-11 h-11 rounded-2xl bg-(--accent)/12 border border-(--accent)/25 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6 text-(--accent)" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-primary-token">Vigil Sentinel Pro</h1>
            <p className="text-xs text-muted-token">First-Run Owner Setup</p>
          </div>
        </div>

        {checking ? (
          <p className="text-sm text-muted-token">Checking installation status...</p>
        ) : !needsSetup ? (
          <div className="space-y-4">
            <div className="flex items-start gap-3 p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 text-sm text-primary-token">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">Owner setup is already complete</p>
                <p className="text-xs text-muted-token mt-1">
                  An Administration account already exists. Roles (Administration, Control, View) are assigned only by an admin after sign-in.
                </p>
              </div>
            </div>
            <button
              onClick={() => router.replace("/login")}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-(--accent) text-white py-2.5 text-sm font-medium hover:opacity-90 transition cursor-pointer"
            >
              Go to Sign In <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4">
            <p className="text-xs text-muted-token leading-relaxed">
              Create the initial owner account with Administration privileges. No default password is pre-installed, and public sign-up stays disabled.
            </p>

            {error && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-(--ink-soft) mb-1">Full Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your full name"
                className="w-full rounded-xl bg-surface-solid border border-(--border) px-3 py-2 text-sm text-primary-token focus:outline-none focus:ring-2 focus:ring-(--accent)/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-(--ink-soft) mb-1">Owner Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="owner@organization.local"
                className="w-full rounded-xl bg-surface-solid border border-(--border) px-3 py-2 text-sm text-primary-token focus:outline-none focus:ring-2 focus:ring-(--accent)/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-(--ink-soft) mb-1">Department</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-xl bg-surface-solid border border-(--border) px-3 py-2 text-sm text-primary-token focus:outline-none focus:ring-2 focus:ring-(--accent)/40"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-(--ink-soft) mb-1">Password (min 10 chars, letter + number)</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-muted-token absolute left-3 top-2.5" />
                <input
                  type="password"
                  required
                  minLength={10}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create a strong password"
                  className="w-full rounded-xl bg-surface-solid border border-(--border) pl-9 pr-3 py-2 text-sm text-primary-token focus:outline-none focus:ring-2 focus:ring-(--accent)/40"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-(--ink-soft) mb-1">Confirm Password</label>
              <input
                type="password"
                required
                minLength={10}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder="Repeat password"
                className="w-full rounded-xl bg-surface-solid border border-(--border) px-3 py-2 text-sm text-primary-token focus:outline-none focus:ring-2 focus:ring-(--accent)/40"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-(--accent) text-white py-2.5 text-sm font-medium hover:opacity-90 disabled:opacity-60 transition cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              {busy ? "Creating Owner..." : "Create Owner Account"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
