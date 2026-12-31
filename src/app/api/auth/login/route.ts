/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { authenticateUserDetailed, createSession, SESSION_COOKIE, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { consumeBackupCode, verifyTotp } from "@/lib/totp";
import { findWorkspace } from "@/lib/workspaces";

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(4),
  /** Extends the session cookie to 30 days on trusted workstations. */
  remember: z.boolean().optional().default(false),
  /** Declared operations workspace (country hub) for this shift. */
  workspace: z.string().max(32).optional().default(""),
  /** Second factor: a 6-digit TOTP code, or a one-time recovery code. */
  totpCode: z.string().max(16).optional().default(""),
  /** Signed proof returned by step one when 2FA is required. */
  challenge: z.string().max(200).optional().default(""),
});

const CHALLENGE_TTL_SECONDS = 300;

function challengeSecret(): string {
  const configured = process.env.WORLD_SENTINEL_SECRET?.trim() || process.env.DATABASE_URL?.trim();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") {
    throw new Error("WORLD_SENTINEL_SECRET must be set in production.");
  }
  return "dev-only-challenge-secret";
}

/**
 * Short-lived signed proof that the password step already succeeded, so the
 * second factor can complete sign-in without creating a session early.
 */
function signChallenge(userId: number): string {
  const expires = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SECONDS;
  const body = `${userId}.${expires}`;
  const signature = createHmac("sha256", challengeSecret()).update(body).digest("hex");
  return `${body}.${signature}`;
}

function readChallenge(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [userId, expires, signature] = parts as [string, string, string];
  const expected = createHmac("sha256", challengeSecret()).update(`${userId}.${expires}`).digest("hex");
  if (signature.length !== expected.length) return null;
  const provided = Buffer.from(signature);
  const target = Buffer.from(expected);
  let different = 0;
  for (let index = 0; index < provided.length; index += 1) {
    different |= provided[index]! ^ target[index]!;
  }
  if (different !== 0) return null;
  if (Number(expires) * 1000 < Date.now()) return null;
  return Number(userId);
}

export async function POST(request: Request) {
  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody) {
      return NextResponse.json({ error: "Invalid JSON login payload." }, { status: 400 });
    }
    const parsed = schema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter a valid email address and password." }, { status: 400 });
    }

    const authResult = await authenticateUserDetailed(parsed.data.email, parsed.data.password);
    if (!authResult.ok) {
      if (authResult.reason === "locked") {
        return NextResponse.json(
          {
            error: `Account temporarily locked after 5 failed attempts. Try again in ${authResult.retryAfterMinutes ?? 15} minute(s), or use Forgot password.`,
          },
          { status: 423 }
        );
      }
      await writeAudit(
        parsed.data.email,
        "auth.login.failed",
        "login page",
        "Invalid credentials submitted.",
        "warning"
      );
      return NextResponse.json(
        {
          error:
            "Email or password is incorrect. Check the address, or ask your administrator to reset the account.",
        },
        { status: 401 }
      );
    }
    const user = authResult.user;

    const [account] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    const secondFactorRequired = Boolean(account?.totpEnabled);
    const suppliedCode = parsed.data.totpCode.trim();

    if (secondFactorRequired && !suppliedCode) {
      await writeAudit(user.name, "auth.2fa.challenged", user.email,
        "Password accepted; second factor requested.");
      const remainingCodes = Array.isArray(account?.backupCodes)
        ? (account?.backupCodes as string[]).length
        : 0;
      return NextResponse.json({
        authenticated: false,
        requiresSecondFactor: true,
        challenge: signChallenge(user.id),
        email: user.email,
        methods: [
          { id: "totp", label: "Authenticator app", hint: "6-digit code from Google Authenticator or Authy" },
          ...(remainingCodes > 0
            ? [{ id: "backup", label: "Recovery code", hint: `One of your ${remainingCodes} single-use codes` }]
            : []),
          { id: "recovery", label: "Try another way", hint: "Email code, reset link or trusted admin approval" },
        ],
      });
    }

    if (secondFactorRequired && suppliedCode) {
      const challengeUser = parsed.data.challenge ? readChallenge(parsed.data.challenge) : user.id;
      if (challengeUser !== user.id) {
        await writeAudit(user.name, "auth.2fa.challenge_rejected", user.email,
          "Challenge missing, tampered or expired.", "warning");
        return NextResponse.json({ error: "Your sign-in attempt expired. Start again." }, { status: 401 });
      }

      const looksLikeTotp = /^\d{6}$/.test(suppliedCode);
      let accepted = false;
      if (looksLikeTotp) {
        accepted = verifyTotp(account!.totpSecret, suppliedCode);
      } else {
        const stored = Array.isArray(account?.backupCodes) ? (account?.backupCodes as string[]) : [];
        const result = consumeBackupCode(stored, suppliedCode);
        accepted = result.ok;
        if (accepted) {
          await db.update(users).set({ backupCodes: result.remaining }).where(eq(users.id, user.id));
        }
      }

      if (!accepted) {
        await writeAudit(user.name, "auth.2fa.failed", user.email, "Second factor rejected.", "warning");
        return NextResponse.json(
          { error: "That code was not accepted. Check the code, or choose Try another way." },
          { status: 401 },
        );
      }
      await writeAudit(user.name, "auth.2fa.passed", user.email,
        looksLikeTotp ? "Authenticator code accepted." : "Recovery code consumed.");
    }

    const isHttps =
      request.url.startsWith("https://") ||
      (request.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
    const sessionDays = parsed.data.remember ? 30 : 7;
    const token = await createSession(user.id, sessionDays, isHttps);

    const workspace = findWorkspace(parsed.data.workspace);
    const response = NextResponse.json({
      user,
      authenticated: true,
      layer: can(user.role, "admin.security")
        ? "Administration"
        : can(user.role, "control.camera.start")
          ? "Only Control"
          : "Only View",
      workspace: { id: workspace.id, country: workspace.country, offset: workspace.offset },
    });
    // Explicitly attach session cookie on the response so browsers always commit it immediately.
    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 24 * sessionDays,
    });
    // Remember the shift's workspace; readable by the UI, not security sensitive.
    response.cookies.set("vigilai_workspace", workspace.id, {
      httpOnly: false,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });

    await writeAudit(
      user.name,
      "auth.login.success",
      user.email,
      `Signed in with ${user.role.toUpperCase()} role · workspace ${workspace.country} (${workspace.offset}).`
    );

    return response;
  } catch (err) {
    console.error("POST /api/auth/login failed:", err);
    return NextResponse.json({ error: "Authentication service unavailable." }, { status: 500 });
  }
}
