"use client";
/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  Copy,
} from "lucide-react";

type Result = {
  accepted: boolean;
  message: string;
  channel: string | null;
  devLink?: string;
  expiresMinutes: number;
};

const CHANNEL_LABEL: Record<string, string> = {
  telegram: "Sent to the configured Telegram chat",
  whatsapp: "Sent to the configured WhatsApp number",
  console: "Shown here because no delivery channel is configured",
};

export default function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setError("Enter the email address your operator account uses.");
      return;
    }

    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: clean }),
      });
      const payload = (await response.json().catch(() => ({}))) as Result & { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "The reset service is unavailable right now.");
        return;
      }
      setResult(payload);
    } catch {
      setError("Cannot reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  async function copyLink() {
    if (!result?.devLink) return;
    try {
      await navigator.clipboard.writeText(result.devLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <main className="relative grid min-h-screen place-items-center px-4 py-10">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="aurora absolute -left-20 top-[-14%] h-[340px] w-[340px] rounded-full bg-brand/22 blur-[110px]" />
        <div className="aurora aurora-slow absolute bottom-[-12%] right-[-8%] h-[320px] w-[320px] rounded-full bg-sky-500/18 blur-[120px]" />
        <div className="dot-grid absolute inset-0 opacity-50" />
      </div>

      <div className="relative w-full max-w-[430px] rise-in">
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
                Account recovery
              </p>
              <h1 className="mt-1 text-[1.3rem] font-bold leading-tight tracking-tight">
                Forgot your password?
              </h1>
            </div>
            <span className="grid h-10 w-10 place-items-center rounded-xl border border-brand/40 bg-brand/12 text-brand">
              <KeyRound className="h-5 w-5" aria-hidden="true" />
            </span>
          </div>

          <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
            Enter your operator email. We issue a <strong>single-use link valid for 30 minutes</strong>
            , delivered through your organisation&apos;s configured channel. Resetting a password
            signs out every device on that account.
          </p>

          {!result ? (
            <form onSubmit={submit} className="mt-4 space-y-3.5" noValidate>
              <div>
                <label
                  htmlFor="email"
                  className="mb-1 block text-[10px] font-semibold uppercase tracking-widest text-faint"
                >
                  Operator email
                </label>
                <div className={`field-shell ${error ? "border-rose-400/45" : ""}`}>
                  <Mail className="h-4 w-4 shrink-0 text-faint" aria-hidden="true" />
                  <input
                    id="email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    spellCheck={false}
                    required
                    autoFocus
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="you@organisation.com"
                    aria-invalid={Boolean(error)}
                  />
                </div>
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

              <button type="submit" disabled={pending} className="btn btn-primary w-full py-2.5 text-[0.85rem]">
                {pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Sending reset link…
                  </>
                ) : (
                  <>
                    Send reset link
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex items-start gap-2 rounded-lg border border-emerald-400/35 bg-emerald-400/10 px-2.5 py-2.5 text-[11px] leading-relaxed text-emerald-200">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{result.message}</span>
              </div>

              <div className="rounded-lg border border-line bg-raised/50 px-2.5 py-2 text-[10.5px] text-muted">
                <p className="flex items-center gap-1.5">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Expires in {result.expiresMinutes} minutes · single use
                </p>
                {result.channel && (
                  <p className="mt-1 flex items-center gap-1.5">
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    {CHANNEL_LABEL[result.channel] ?? result.channel}
                  </p>
                )}
              </div>

              {result.devLink && (
                <div className="rounded-lg border border-amber-400/35 bg-amber-400/10 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                    No delivery channel configured
                  </p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-amber-200/90">
                    For local testing, open this link directly. Configure Telegram or WhatsApp in
                    the console to deliver reset links automatically in production.
                  </p>
                  <p className="mt-1.5 break-all rounded border border-amber-400/25 bg-black/25 px-2 py-1 font-mono text-[9.5px] text-amber-100">
                    {result.devLink}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <a href={result.devLink} className="btn btn-sm btn-primary">
                      Open reset page
                    </a>
                    <button type="button" onClick={() => void copyLink()} className="btn btn-sm">
                      <Copy className="h-3 w-3" aria-hidden="true" />
                      {copied ? "Copied" : "Copy link"}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setError(null);
                }}
                className="btn btn-sm btn-block"
              >
                Use a different email
              </button>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[10px] text-faint">
            <span>Requests and completions are written to the audit log.</span>
            <Link href="/login" className="font-semibold text-brand hover:underline">
              Sign in
            </Link>
          </div>
        </div>

        <p className="mt-3 text-center text-[10px] leading-relaxed text-faint">
          For privacy, this page never confirms whether an account exists. If no message arrives,
          contact your administrator.
        </p>
      </div>
    </main>
  );
}
