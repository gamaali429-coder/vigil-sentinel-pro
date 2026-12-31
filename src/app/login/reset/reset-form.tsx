"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  X,
} from "lucide-react";

type TokenInfo = {
  valid: boolean;
  email?: string;
  name?: string;
  role?: string;
  expiresAt?: string;
  message?: string;
};

const RULES: { id: string; label: string; test: (value: string) => boolean }[] = [
  { id: "len", label: "10+ characters", test: (v) => v.length >= 10 },
  { id: "upper", label: "Uppercase", test: (v) => /[A-Z]/.test(v) },
  { id: "lower", label: "Lowercase", test: (v) => /[a-z]/.test(v) },
  { id: "digit", label: "Number", test: (v) => /[0-9]/.test(v) },
  { id: "symbol", label: "Symbol", test: (v) => /[^A-Za-z0-9]/.test(v) },
];

function strengthOf(password: string, rulesPassed: number): { label: string; tone: string; width: number } {
  if (!password) return { label: "empty", tone: "bg-slate-500", width: 0 };
  if (rulesPassed <= 2) return { label: "weak", tone: "bg-rose-500", width: 33 };
  if (rulesPassed === 3) return { label: "fair", tone: "bg-amber-500", width: 55 };
  if (rulesPassed === 4) return { label: "strong", tone: "bg-lime-500", width: 78 };
  return { label: "excellent", tone: "bg-emerald-500", width: 100 };
}

export default function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [info, setInfo] = useState<TokenInfo | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState("");

  const passed = useMemo(() => RULES.filter((rule) => rule.test(password)), [password]);
  const strength = strengthOf(password, passed.length);
  const matches = password.length > 0 && password === confirm;
  const canSubmit = passed.length === RULES.length && matches && !pending && Boolean(info?.valid);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!token) {
        setInfo({ valid: false, message: "This link has no reset token. Request a new link." });
        setChecking(false);
        return;
      }
      try {
        const response = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => ({}))) as TokenInfo;
        if (!cancelled) setInfo(payload);
      } catch {
        if (!cancelled) setInfo({ valid: false, message: "Cannot verify the link right now." });
      } finally {
        if (!cancelled) setChecking(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!info?.expiresAt) return;
    const tick = () => {
      const remaining = Math.max(0, new Date(info.expiresAt!).getTime() - Date.now());
      const minutes = Math.floor(remaining / 60_000);
      const seconds = Math.floor((remaining % 60_000) / 1000);
      setClock(`${minutes}m ${String(seconds).padStart(2, "0")}s`);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [info?.expiresAt]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Could not update the password.");
        return;
      }
      setDone(true);
      setTimeout(() => {
        router.push("/login");
        router.refresh();
      }, 2200);
    } catch {
      setError("Cannot reach the server. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="relative grid min-h-screen place-items-center px-4 py-10">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="aurora absolute -left-16 top-[-12%] h-[340px] w-[340px] rounded-full bg-brand/22 blur-[110px]" />
        <div className="aurora aurora-slow absolute bottom-[-12%] right-[-6%] h-[320px] w-[320px] rounded-full bg-emerald-500/16 blur-[120px]" />
        <div className="dot-grid absolute inset-0 opacity-50" />
      </div>

      <div className="relative w-full max-w-[440px] rise-in">
        <Link
          href="/login"
          className="mb-4 inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to sign in
        </Link>
        <Link
          href="/"
          className="mb-4 ml-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-muted transition-colors hover:text-ink"
          title="Return to the dashboard without signing in"
        >
          Dashboard
        </Link>

        <div className="glass-card p-6 sm:p-7">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="mono text-[10px] uppercase tracking-[0.18em] text-faint">
                Secure reset
              </p>
              <h1 className="mt-1 text-[1.3rem] font-bold leading-tight tracking-tight">
                Choose a new password
              </h1>
            </div>
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-brand/40 bg-brand/12 text-brand">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>

          {checking ? (
            <p className="mt-5 flex items-center gap-2 text-[12px] text-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Verifying your reset link…
            </p>
          ) : done ? (
            <div className="mt-5 space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Password updated. Every session on this account was signed out. Redirecting you to
                  sign in…
                </span>
              </div>
              <Link href="/login" className="btn btn-primary w-full py-2.5 text-[0.85rem]">
                Go to sign in now
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          ) : !info?.valid ? (
            <div className="mt-5 space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-400/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-rose-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {info?.message ??
                    "This reset link is invalid, already used, or expired. Request a new one."}
                </span>
              </div>
              <Link href="/login/forgot" className="btn btn-primary w-full py-2.5 text-[0.85rem]">
                Request a new link
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <>
              <div className="mt-3 rounded-lg border border-line bg-raised/50 px-2.5 py-2 text-[10.5px] text-muted">
                <p className="truncate">
                  Account: <span className="font-mono text-ink">{info.email}</span>
                  {info.role ? <span className="ml-1 uppercase tracking-wide">· {info.role}</span> : null}
                </p>
                <p className="mt-1 flex items-center gap-1.5">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Link expires in <span className="font-mono text-amber-300">{clock}</span>
                </p>
              </div>

              <form onSubmit={submit} className="mt-4 space-y-3.5" noValidate>
                <div>
                  <label
                    htmlFor="password"
                    className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-faint"
                  >
                    New password
                  </label>
                  <div className="field-shell">
                    <Lock className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                    <input
                      id="password"
                      type={show ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      autoFocus
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder="At least 10 characters"
                    />
                    <button
                      type="button"
                      onClick={() => setShow((value) => !value)}
                      className="shrink-0 rounded p-1 text-faint hover:text-ink"
                      aria-label={show ? "Hide password" : "Show password"}
                    >
                      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>

                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${strength.tone}`}
                        style={{ width: `${strength.width}%` }}
                      />
                    </div>
                    <span className="w-16 text-right text-[9.5px] uppercase tracking-wide text-faint">
                      {strength.label}
                    </span>
                  </div>

                  <ul className="mt-2 grid grid-cols-2 gap-1">
                    {RULES.map((rule) => {
                      const ok = rule.test(password);
                      return (
                        <li
                          key={rule.id}
                          className={`flex items-center gap-1 text-[10px] ${
                            ok ? "text-emerald-400" : "text-faint"
                          }`}
                        >
                          {ok ? (
                            <Check className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <X className="h-3 w-3" aria-hidden="true" />
                          )}
                          {rule.label}
                        </li>
                      );
                    })}
                  </ul>
                </div>

                <div>
                  <label
                    htmlFor="confirm"
                    className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-faint"
                  >
                    Confirm password
                  </label>
                  <div className={`field-shell ${confirm && !matches ? "border-rose-400/45" : ""}`}>
                    <Lock className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                    <input
                      id="confirm"
                      type={show ? "text" : "password"}
                      autoComplete="new-password"
                      required
                      value={confirm}
                      onChange={(event) => setConfirm(event.target.value)}
                      placeholder="Repeat the new password"
                    />
                    {confirm && matches && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    )}
                  </div>
                  {confirm && !matches && (
                    <p className="mt-1 text-[10px] text-rose-400">Passwords do not match.</p>
                  )}
                </div>

                {error && (
                  <p
                    role="alert"
                    className="shake flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-400/10 px-2.5 py-2 text-[11px] leading-relaxed text-rose-300"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{error}</span>
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="btn btn-primary w-full py-2.5 text-[0.85rem]"
                >
                  {pending ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Updating password…
                    </>
                  ) : (
                    <>
                      Update password and sign out other devices
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>
            </>
          )}

          <div className="mt-4 border-t border-line pt-3 text-[10px] text-faint">
            <p className="flex items-center gap-1.5">
              <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
              A password change revokes every existing session for this account.
            </p>
          </div>
        </div>
      </div>
    </main>
  );
}
