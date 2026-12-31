"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  DEFAULT_WORKSPACE_ID,
  WORKSPACE_GROUPS,
  findWorkspace,
} from "@/lib/workspaces";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  CircleDot,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  ShieldQuestion,
  Loader2,
  Lock,
  Radar,
  ScanFace,
  ServerCog,
  ShieldCheck,
  Timer,
  Wifi,
} from "lucide-react";

const MAX_ATTEMPTS = 5;
const LOCK_SECONDS = 30;

const TELEMETRY = [
  { label: "Auth", value: "RBAC", tone: "emerald" },
  { label: "Database", value: "PostgreSQL", tone: "cyan" },
  { label: "Sessions", value: "HttpOnly", tone: "cyan" },
  { label: "Encryption", value: "AES-256", tone: "emerald" },
];

const CAPABILITIES = [
  { icon: Radar, title: "Live multi-feed detection", detail: "People, vehicles, PPE and hazards with tracked IDs" },
  { icon: ScanFace, title: "Number-plate recognition", detail: "Plate reads attached to every enforcement incident" },
  { icon: ShieldCheck, title: "Tamper-evident evidence", detail: "SHA-256 hashed frames held beside each incident" },
  { icon: ServerCog, title: "Role-scoped operations", detail: "Strict server-side access permissions" },
];

function toneClass(tone: string): string {
  if (tone === "emerald") return "text-emerald-300 border-emerald-400/30 bg-emerald-400/10";
  if (tone === "amber") return "text-amber-300 border-amber-400/30 bg-amber-400/10";
  return "text-cyan-300 border-cyan-400/30 bg-cyan-400/10";
}

export default function LoginForm() {
  const emailRef = useRef<HTMLInputElement | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [region, setRegion] = useState<string>(DEFAULT_WORKSPACE_ID);
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [pending, setPending] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  /** Set when the password step succeeded but 2FA is enrolled on the account. */
  const [secondFactor, setSecondFactor] = useState<{
    challenge: string;
    email: string;
    methods: { id: string; label: string; hint: string }[];
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [lockUntil, setLockUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [clock, setClock] = useState("--:--:--");

  const selectedRegion = useMemo(() => findWorkspace(region), [region]);

  const lockRemaining = Math.max(0, Math.ceil((lockUntil - now) / 1000));
  const isLocked = lockRemaining > 0;

  useEffect(() => {
    emailRef.current?.focus();
    try {
      const saved = window.localStorage.getItem("ws_region");
      if (saved) {
        const t = setTimeout(() => setRegion(saved), 0);
        return () => clearTimeout(t);
      }
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
      setClock(
        new Date().toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          timeZoneName: "short",
        }),
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const performLogin = useCallback(
    async (loginEmail: string, loginPassword: string, code = "", challenge = "") => {
      if (isLocked || pending) return;
      const cleanEmail = loginEmail.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        setError("Enter a valid operator email address.");
        return;
      }
      if (loginPassword.length < 4) {
        setError("Password must be at least 4 characters.");
        return;
      }

      setPending(true);
      setError(null);

      try {
        const response = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            email: cleanEmail,
            password: loginPassword,
            remember,
            workspace: region,
            totpCode: code,
            challenge,
          }),
        });
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          user?: { name: string; role: string };
          requiresSecondFactor?: boolean;
          challenge?: string;
          methods?: { id: string; label: string; hint: string }[];
        };

        if (payload.requiresSecondFactor && payload.challenge) {
          setSecondFactor({
            challenge: payload.challenge,
            email: cleanEmail,
            methods: payload.methods ?? [],
          });
          setPending(false);
          return;
        }

        if (!response.ok) {
          if (response.status === 423) {
            setError(payload.error || "Account temporarily locked. Try again later.");
            setPending(false);
            return;
          }
          const nextAttempts = attempts + 1;
          setAttempts(nextAttempts);
          if (nextAttempts >= MAX_ATTEMPTS) {
            setLockUntil(Date.now() + LOCK_SECONDS * 1000);
            setError(
              `Too many failed attempts. Sign-in is paused for ${LOCK_SECONDS} seconds — this protects the account from brute force.`,
            );
            setAttempts(0);
          } else {
            setError(
              payload.error
                ? `${payload.error} (${MAX_ATTEMPTS - nextAttempts} attempt${
                    MAX_ATTEMPTS - nextAttempts === 1 ? "" : "s"
                  } remaining)`
                : "Those credentials were not accepted.",
            );
          }
          setPending(false);
          return;
        }

        setSignedIn(true);
        setError(null);
        // Full navigation guarantees the freshly committed session cookie is sent immediately on /.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/");
      } catch {
        setError(
          "Cannot reach the authentication service. The hub may still be starting, or your network is blocking the request.",
        );
        setPending(false);
      }
    },
    [attempts, isLocked, pending, region, remember],
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    await performLogin(email, password, secondFactor ? totpCode.trim() : "", secondFactor?.challenge ?? "");
  }

  const quickSignIn = useCallback(
    async (role: "admin" | "organizer" | "viewer") => {
      if (pending || signedIn) return;
      setPending(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/quick-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ role, workspace: region }),
        });
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setError(payload.error || "Quick demo login failed.");
          setPending(false);
          return;
        }
        setSignedIn(true);
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/");
      } catch {
        setError("Cannot reach the authentication service. Ensure the server is running.");
        setPending(false);
      }
    },
    [pending, region, signedIn],
  );

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.06fr_0.94fr]">
      {/* ---------------------------------------------------------- brand --- */}
      <section className="relative hidden overflow-hidden border-r border-line lg:flex lg:flex-col lg:justify-between">
        <div className="pointer-events-none absolute inset-0">
          <div className="aurora absolute -left-24 top-[-10%] h-[420px] w-[420px] rounded-full bg-brand/25 blur-[110px]" />
          <div className="aurora aurora-slow absolute right-[-8%] top-[18%] h-[380px] w-[380px] rounded-full bg-sky-500/20 blur-[120px]" />
          <div className="aurora absolute bottom-[-14%] left-[22%] h-[360px] w-[360px] rounded-full bg-emerald-500/15 blur-[120px]" />
          <div className="dot-grid absolute inset-0 opacity-70" />
          <div className="scanline-move absolute inset-x-0 top-0 h-24 bg-linear-to-b from-brand/12 to-transparent" />
        </div>

        <div className="relative z-10 flex flex-col gap-8 p-10 xl:p-14">
          <header className="flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-2xl border border-brand/45 bg-brand/12 text-brand shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <ShieldCheck className="h-6 w-6" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[1.02rem] font-bold tracking-tight">World Sentinel AI</p>
              <p className="mono text-[10px] uppercase tracking-[0.2em] text-brand">
                Compliance command center
              </p>
            </div>
          </header>

          <div className="max-w-xl">
            <p className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-[10.5px] font-semibold text-emerald-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 pulse-dot" />
              Hub online · inference healthy
            </p>
            <h1 className="mt-4 text-[2.35rem] font-bold leading-[1.08] tracking-tight xl:text-[2.9rem]">
              Every camera, every rule,
              <span className="block bg-linear-to-r from-brand via-cyan-300 to-sky-400 bg-clip-text text-transparent">
                one auditable record.
              </span>
            </h1>
            <p className="mt-3 max-w-lg text-[13px] leading-relaxed text-muted">
              Sign in to operate live detection, verify PPE, read number plates, triage incidents
              and search the forensic ledger in plain language — all backed by PostgreSQL.
            </p>
          </div>

          <div className="grid max-w-xl grid-cols-2 gap-2 sm:grid-cols-4">
            {TELEMETRY.map((item) => (
              <div key={item.label} className="glass-card px-3 py-2.5">
                <p className={`mono text-[15px] font-bold ${toneClass(item.tone).split(" ")[0]}`}>
                  {item.value}
                </p>
                <p className="mt-0.5 text-[9.5px] uppercase tracking-widest text-faint">
                  {item.label}
                </p>
              </div>
            ))}
          </div>

          <ul className="grid max-w-xl gap-2.5 sm:grid-cols-2">
            {CAPABILITIES.map((capability) => (
              <li key={capability.title} className="flex gap-2.5">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-raised text-brand">
                  <capability.icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[12px] font-semibold">{capability.title}</span>
                  <span className="mt-0.5 block text-[10.5px] leading-relaxed text-faint">
                    {capability.detail}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-t border-line px-10 py-4 text-[10px] text-faint xl:px-14">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3 w-3" aria-hidden="true" /> Sessions encrypted · 7-day expiry
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Wifi className="h-3 w-3" aria-hidden="true" /> {selectedRegion.country}
          </span>
          <span className="mono">{clock}</span>
        </div>
      </section>

      {/* ----------------------------------------------------------- form --- */}
      <section className="relative flex items-center justify-center px-4 py-8 sm:px-8">
        <div className="pointer-events-none absolute inset-0 lg:hidden">
          <div className="aurora absolute -top-16 left-1/2 h-64 w-64 -translate-x-1/2 rounded-full bg-brand/20 blur-[90px]" />
        </div>

        <div className="relative w-full max-w-[430px] rise-in">
          <div className="mb-3 flex items-center justify-between gap-2">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-raised/60 px-2.5 py-1.5 text-[11px] font-semibold text-muted transition-colors hover:border-brand/45 hover:text-ink"
              title="Return to the dashboard without signing in"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to dashboard
            </Link>
            <span className="mono hidden text-[9.5px] text-faint sm:block">
              {selectedRegion.code} workspace
            </span>
          </div>

          <header className="mb-5 flex items-center gap-3 lg:hidden">
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-brand/45 bg-brand/12 text-brand">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[13px] font-bold tracking-tight">World Sentinel AI</p>
              <p className="mono text-[9px] uppercase tracking-[0.18em] text-brand">
                Compliance command center
              </p>
            </div>
          </header>

          <div className="glass-card p-6 sm:p-7">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="mono text-[10px] uppercase tracking-[0.18em] text-faint">
                  Operator authentication
                </p>
                <h2 className="mt-1 text-[1.35rem] font-bold leading-tight tracking-tight">
                  Sign in to your shift
                </h2>
              </div>
              <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-raised text-brand">
                <Fingerprint className="h-4 w-4" aria-hidden="true" />
              </span>
            </div>

            {/* Workspace / region */}
            <div className="mt-4">
              <label
                htmlFor="region"
                className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-faint"
              >
                Operations workspace
              </label>
              <div className="field-shell">
                <Building2 className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                <select
                  id="region"
                  value={region}
                  onChange={(event) => {
                    const next = event.target.value;
                    setRegion(next);
                    try {
                      window.localStorage.setItem("ws_region", next);
                    } catch {
                      /* storage unavailable — selection still applies this session */
                    }
                  }}
                  className="w-full bg-transparent text-[0.83rem] font-medium outline-none"
                >
                  {WORKSPACE_GROUPS.map((group) => (
                    <optgroup key={group.region} label={group.region}>
                      {group.workspaces.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.country}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <span className="mono shrink-0 rounded border border-line px-1.5 py-0.5 text-[9.5px] text-faint">
                  {selectedRegion.code} · {selectedRegion.offset}
                </span>
              </div>
              <p className="mt-1 flex items-center gap-1.5 text-[9.5px] text-faint">
                <Building2 className="h-2.5 w-2.5" aria-hidden="true" />
                {WORKSPACE_GROUPS.reduce((total, group) => total + group.workspaces.length, 0)}{" "}
                national workspaces · your shift is labelled with this region
              </p>
            </div>

            <form onSubmit={submit} className="mt-4 space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="email"
                  className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-faint"
                >
                  Operator email
                </label>
                <div className={`field-shell ${error ? "border-rose-400/45" : ""}`}>
                  <KeyRound className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  <input
                    ref={emailRef}
                    id="email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    spellCheck={false}
                    required
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? "login-error" : undefined}
                    placeholder="you@organisation.com"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-baseline justify-between">
                  <label
                    htmlFor="password"
                    className="text-[10px] font-semibold uppercase tracking-widest text-faint"
                  >
                    Password
                  </label>
                  <a
                    href="/login/forgot"
                    className="text-[9.5px] font-semibold text-brand hover:underline"
                  >
                    Forgot password?
                  </a>
                </div>
                <div className={`field-shell ${error ? "border-rose-400/45" : ""}`}>
                  <Lock className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onKeyUp={(event) => setCapsLock(event.getModifierState?.("CapsLock") ?? false)}
                    aria-invalid={Boolean(error)}
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="shrink-0 rounded p-1 text-faint transition-colors hover:text-ink"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {capsLock && (
                  <p className="mt-1 flex items-center gap-1 text-[10px] text-amber-400">
                    <AlertCircle className="h-3 w-3" aria-hidden="true" /> Caps Lock is on
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-muted">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                    className="h-3.5 w-3.5 accent-(--brand)"
                  />
                  Keep this workstation signed in
                </label>
                <span className="inline-flex items-center gap-1 text-[10px] text-faint">
                  <Timer className="h-3 w-3" aria-hidden="true" />
                  {remember ? "Session 30 days" : "Session 7 days"}
                </span>
              </div>

              {error && (
                <p
                  id="login-error"
                  role="alert"
                  className="shake flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-400/10 px-2.5 py-2 text-[11px] leading-relaxed text-rose-300"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}

              {isLocked && (
                <div className="rounded-lg border border-amber-400/35 bg-amber-400/10 px-2.5 py-2 text-[11px] text-amber-300">
                  <p className="flex items-center gap-1.5 font-semibold">
                    <Timer className="h-3.5 w-3.5" aria-hidden="true" /> Sign-in paused
                  </p>
                  <p className="mt-0.5">
                    Retry in {lockRemaining}s. Repeated failures are written to the audit log.
                  </p>
                </div>
              )}

              <button
                type="submit"
                disabled={pending || isLocked || signedIn}
                className="btn btn-primary w-full py-2.5 text-[0.85rem]"
              >
                {signedIn ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Signed in — opening console…
                  </>
                ) : pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Verifying credentials…
                  </>
                ) : isLocked ? (
                  <>
                    <Timer className="h-4 w-4" aria-hidden="true" />
                    Locked for {lockRemaining}s
                  </>
                ) : (
                  <>
                    {secondFactor ? "Verify and enter" : "Enter command center"}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </form>

            <div className="mt-4 rounded-xl border border-cyan-400/25 bg-cyan-500/8 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-cyan-300">
                  Quick Demo Login (1-Click Presentation Access)
                </p>
                <span className="rounded-full border border-cyan-400/30 bg-cyan-400/10 px-2 py-0.5 text-[9.5px] font-semibold text-cyan-200">
                  No Lockout
                </span>
              </div>
              <p className="mt-1 text-[10px] leading-relaxed text-muted">
                Instantly sign in as a seeded presentation account backed by PostgreSQL sessions:
              </p>
              <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                <button
                  type="button"
                  disabled={pending || signedIn}
                  onClick={() => void quickSignIn("admin")}
                  className="rounded-lg border border-emerald-400/40 bg-emerald-500/12 px-2.5 py-2 text-left transition hover:bg-emerald-500/22 disabled:opacity-50"
                >
                  <p className="text-[11px] font-bold text-emerald-300">Controller</p>
                  <p className="truncate font-mono text-[9.5px] text-faint">admin@vigilai.pro</p>
                </button>
                <button
                  type="button"
                  disabled={pending || signedIn}
                  onClick={() => void quickSignIn("organizer")}
                  className="rounded-lg border border-cyan-400/40 bg-cyan-500/12 px-2.5 py-2 text-left transition hover:bg-cyan-500/22 disabled:opacity-50"
                >
                  <p className="text-[11px] font-bold text-cyan-300">Organizer</p>
                  <p className="truncate font-mono text-[9.5px] text-faint">organizer@vigilai.pro</p>
                </button>
                <button
                  type="button"
                  disabled={pending || signedIn}
                  onClick={() => void quickSignIn("viewer")}
                  className="rounded-lg border border-amber-400/40 bg-amber-500/12 px-2.5 py-2 text-left transition hover:bg-amber-500/22 disabled:opacity-50"
                >
                  <p className="text-[11px] font-bold text-amber-300">Viewer</p>
                  <p className="truncate font-mono text-[9.5px] text-faint">viewer@vigilai.pro</p>
                </button>
              </div>
            </div>

            {secondFactor && (
              <div className="mt-4 rounded-xl border border-brand/35 bg-brand/8 p-3">
                <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-brand">
                  <ShieldQuestion className="h-3.5 w-3.5" aria-hidden="true" />
                  Two-step verification
                </p>
                <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                  Password accepted for <span className="font-mono">{secondFactor.email}</span>. Enter the code
                  from your authenticator app, or a one-time recovery code.
                </p>
                <div className="mt-2 field-shell">
                  <KeyRound className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  <input
                    value={totpCode}
                    onChange={(event) => setTotpCode(event.target.value.replace(/[^0-9A-Za-z-]/g, ""))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={11}
                    placeholder="123456 or XXXXX-XXXXX"
                    aria-label="Two-factor code"
                  />
                </div>
                <ul className="mt-2 space-y-1">
                  {secondFactor.methods.map((method) => (
                    <li key={method.id} className="text-[10px] text-faint">
                      <span className="font-semibold text-muted">{method.label}</span> — {method.hint}
                    </li>
                  ))}
                </ul>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <a href={`/login/forgot?email=${encodeURIComponent(secondFactor.email)}`} className="btn btn-sm">
                    Try another way
                  </a>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSecondFactor(null);
                      setTotpCode("");
                      setError(null);
                    }}
                  >
                    Use a different account
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[10px] text-faint">
              <span className="inline-flex items-center gap-1.5">
                <CircleDot className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                PostgreSQL · encrypted sessions
              </span>
              <Link href="/sentinel/runbook" className="font-semibold text-brand hover:underline">
                Access help
              </Link>
            </div>
          </div>

          <p className="mt-3 text-center text-[10px] leading-relaxed text-faint">
            Protected system. Contact your administrator to request an account. Failed attempts and
            session events are recorded in the audit log.
          </p>
        </div>
      </section>
    </main>
  );
}
