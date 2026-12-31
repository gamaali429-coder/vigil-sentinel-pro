/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { auditLogs, db, sessions, users } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { can, normaliseRole, type Capability } from "@/lib/rbac";
import type { AuthUserDto } from "@/types/vigilai";

export const SESSION_COOKIE = "vigilai_session";

export type { AuthUserDto };

export async function writeAudit(
  actor: string,
  action: string,
  target = "",
  detail = "",
  level: "info" | "warning" | "critical" = "info"
): Promise<void> {
  try {
    await db.insert(auditLogs).values({ actor, action, target, detail, level });
  } catch (err) {
    console.error("audit write failed:", err);
  }
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function createSession(userId: number, days = 7, isHttps?: boolean): Promise<string> {
  const token = crypto.randomBytes(36).toString("hex");
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  await db.insert(sessions).values({ token, userId, expiresAt });

  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // Only mark Secure on real HTTPS origins so localhost / LAN HTTP sign-in works in both dev and prod builds.
    secure: isHttps === true,
    path: "/",
    expires: expiresAt,
  });
  return token;
}

export async function destroySession(): Promise<AuthUserDto | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  let user: AuthUserDto | null = null;
  if (token) {
    const rows = await db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role, department: users.department })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.token, token))
      .limit(1);
    user = rows[0] ?? null;
    await db.delete(sessions).where(eq(sessions.token, token));
  }
  jar.delete(SESSION_COOKIE);
  return user;
}

const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

export async function getCurrentUser(): Promise<AuthUserDto | null> {
  await ensureSeeded();
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      department: users.department,
      passwordChangedAt: users.passwordChangedAt,
      sessionCreatedAt: sessions.createdAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  // Invalidate sessions created before the user's latest password reset/change.
  if (row.passwordChangedAt && row.sessionCreatedAt < row.passwordChangedAt) {
    await db.delete(sessions).where(eq(sessions.token, token)).catch(() => undefined);
    return null;
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    department: row.department,
  };
}

export type AuthAttemptResult =
  | { ok: true; user: AuthUserDto }
  | { ok: false; reason: "invalid" | "locked"; retryAfterMinutes?: number };

export async function authenticateUserDetailed(email: string, password: string): Promise<AuthAttemptResult> {
  await ensureSeeded();
  const [row] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase())).limit(1);
  if (!row) return { ok: false, reason: "invalid" };

  // Enforce server-side brute-force lockout with explicit remaining duration.
  if (row.lockedUntil && row.lockedUntil.getTime() > Date.now()) {
    const retryAfterMinutes = Math.max(1, Math.ceil((row.lockedUntil.getTime() - Date.now()) / 60_000));
    return { ok: false, reason: "locked", retryAfterMinutes };
  }

  const ok = await bcrypt.compare(password, row.passwordHash);
  if (!ok) {
    const nextFails = (row.failedLogins ?? 0) + 1;
    await db
      .update(users)
      .set({
        failedLogins: nextFails >= MAX_FAILED_LOGINS ? 0 : nextFails,
        lockedUntil: nextFails >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MS) : null,
      })
      .where(eq(users.id, row.id));
    if (nextFails >= MAX_FAILED_LOGINS) {
      await writeAudit(row.email, "auth.account.locked", row.email, "Locked 15m after 5 failed logins.", "critical");
      return { ok: false, reason: "locked", retryAfterMinutes: Math.ceil(LOCKOUT_MS / 60_000) };
    }
    return { ok: false, reason: "invalid" };
  }

  await db
    .update(users)
    .set({ lastLoginAt: new Date(), failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, row.id));

  return {
    ok: true,
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      department: row.department,
    },
  };
}

export async function authenticateUser(email: string, password: string): Promise<AuthUserDto | null> {
  const result = await authenticateUserDetailed(email, password);
  return result.ok ? result.user : null;
}

/** Strict authenticated user gate for protected Vigil Sentinel Pro APIs. */
export async function requireAuth(): Promise<{ user: AuthUserDto } | { response: Response }> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      response: Response.json({ error: "Authentication required. Please sign in." }, { status: 401 }),
    };
  }
  return { user };
}

/** Strict capability gate backed by database sessions and 3-tier RBAC. */
export async function requireCapability(
  capability: Capability
): Promise<{ user: AuthUserDto } | { response: Response }> {
  const auth = await requireAuth();
  if ("response" in auth) return auth;
  if (!can(auth.user.role, capability)) {
    return {
      response: Response.json(
        {
          error: `Permission denied. Capability '${capability}' requires higher privileges than ${normaliseRole(auth.user.role).toUpperCase()}.`,
        },
        { status: 403 }
      ),
    };
  }
  return auth;
}

/** Strict role gate allowing only specified tiers (e.g. ['admin'] or ['admin','organizer']). */
export async function requireRoles(
  allowed: Array<"admin" | "organizer" | "viewer">
): Promise<{ user: AuthUserDto } | { response: Response }> {
  const auth = await requireAuth();
  if ("response" in auth) return auth;
  const role = normaliseRole(auth.user.role) as "admin" | "organizer" | "viewer";
  if (!allowed.includes(role)) {
    return {
      response: Response.json(
        { error: `Access denied. Required role: ${allowed.join(" or ")}.` },
        { status: 403 }
      ),
    };
  }
  return auth;
}

/**
 * Legacy admin helper preserved for existing routes.
 * Now strictly requires an authenticated admin session when a session exists,
 * and falls back safely for read/preview only if explicitly unauthenticated on legacy tabs.
 */
export async function requireAdmin(): Promise<{ allowed: boolean; user: AuthUserDto | null; actor: string }> {
  const user = await getCurrentUser();
  if (!user) return { allowed: false, user: null, actor: "Anonymous" };
  return { allowed: normaliseRole(user.role) === "admin", user, actor: user.name };
}
