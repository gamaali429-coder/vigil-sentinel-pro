/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, users } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { createSession, SESSION_COOKIE, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { findWorkspace } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

const quickLoginSchema = z.object({
  role: z.enum(["admin", "organizer", "viewer"]),
  workspace: z.string().max(32).optional().default(""),
});

const DEFAULT_EMAIL_BY_ROLE: Record<"admin" | "organizer" | "viewer", string> = {
  admin: "admin@vigilai.pro",
  organizer: "organizer@vigilai.pro",
  viewer: "viewer@vigilai.pro",
};

/**
 * 1-Click Quick Demo Login for live presentations.
 * Set DISABLE_QUICK_DEMO_LOGIN=true in .env to disable in hardened deployments.
 */
export async function POST(request: Request) {
  try {
    if (process.env.DISABLE_QUICK_DEMO_LOGIN === "true") {
      return NextResponse.json(
        { error: "Quick Demo Login is disabled by administrator configuration." },
        { status: 403 },
      );
    }

    await ensureSeeded();
    const rawBody = await request.json().catch(() => null);
    const parsed = quickLoginSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Select a valid demo role." }, { status: 400 });
    }

    const { role, workspace: wsId } = parsed.data;
    const preferredEmail = DEFAULT_EMAIL_BY_ROLE[role];

    let [account] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        department: users.department,
      })
      .from(users)
      .where(eq(users.email, preferredEmail))
      .limit(1);

    if (!account) {
      [account] = await db
        .select({
          id: users.id,
          email: users.email,
          name: users.name,
          role: users.role,
          department: users.department,
        })
        .from(users)
        .where(eq(users.role, role))
        .limit(1);
    }

    if (!account) {
      return NextResponse.json(
        { error: `No account found for role "${role}". Please run setup or sign in manually.` },
        { status: 404 },
      );
    }

    // Clear any prior lockout so live presentations never get blocked
    await db
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, account.id));

    const isHttps =
      request.url.startsWith("https://") ||
      (request.headers.get("x-forwarded-proto") ?? "").split(",")[0]?.trim() === "https";
    const token = await createSession(account.id, 7, isHttps);

    await writeAudit(
      account.name,
      "auth.quick_login",
      account.email,
      `1-click Quick Demo Login as ${role}.`,
      "info",
    );

    const workspace = findWorkspace(wsId);
    const response = NextResponse.json({
      authenticated: true,
      user: account,
      layer: can(account.role, "admin.security")
        ? "Administration"
        : can(account.role, "control.camera.start")
          ? "Only Control"
          : "Only View",
      workspace: { id: workspace.id, country: workspace.country, offset: workspace.offset },
    });

    response.cookies.set(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: isHttps,
      path: "/",
      expires: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    return response;
  } catch (err) {
    console.error("POST /api/auth/quick-login failed:", err);
    return NextResponse.json({ error: "Quick demo login failed." }, { status: 500 });
  }
}
