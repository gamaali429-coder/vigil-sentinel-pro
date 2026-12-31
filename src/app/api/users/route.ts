/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { hashPassword, requireAuth, writeAudit } from "@/lib/auth";
import { can, normaliseRole } from "@/lib/rbac";

export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(6).max(128),
  role: z.enum(["admin", "organizer", "viewer"]),
  department: z.string().trim().min(1).max(120).default("Operations"),
});

/**
 * GET — Internal credential directory.
 *   - Admin: views ALL user accounts and permissions (never exposes password hashes).
 *   - Organizer: views non-admin user accounts only (Admin accounts remain hidden).
 *   - Viewer: denied (403).
 */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const isAdmin = can(auth.user.role, "admin.users");
    const isOrganizer = can(auth.user.role, "users.add");
    if (!isAdmin && !isOrganizer) {
      return NextResponse.json(
        { error: "Only Admins (and Organizers for non-admin accounts) can view users." },
        { status: 403 },
      );
    }

    const baseSelect = {
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      department: users.department,
      lastLoginAt: users.lastLoginAt,
      createdAt: users.createdAt,
    };

    const rows = isAdmin
      ? await db.select(baseSelect).from(users).orderBy(desc(users.createdAt))
      : await db
          .select(baseSelect)
          .from(users)
          .where(ne(users.role, "admin"))
          .orderBy(desc(users.createdAt));

    return NextResponse.json({
      users: rows,
      scope: isAdmin ? "all" : "non_admin",
    });
  } catch (err) {
    console.error("GET /api/users failed:", err);
    return NextResponse.json({ error: "Failed to load user accounts." }, { status: 500 });
  }
}

/**
 * POST — Create user account with bcrypt hashed password.
 *   - Admin: can create Admin, Organizer, or Viewer.
 *   - Organizer: can add Organizer or Viewer ONLY (cannot create Admin accounts).
 *   - Viewer: denied (403).
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const callerRole = normaliseRole(auth.user.role);
    const isAdmin = can(callerRole, "admin.users");
    const canAdd = can(callerRole, "users.add");
    if (!isAdmin && !canAdd) {
      return NextResponse.json({ error: "Permission denied. Cannot create users." }, { status: 403 });
    }

    const parsed = createUserSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid user data.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    if (parsed.data.role === "admin" && !isAdmin) {
      return NextResponse.json(
        { error: "Only an Admin can create another Admin account." },
        { status: 403 },
      );
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, parsed.data.email))
      .limit(1);
    if (existing.length > 0) {
      return NextResponse.json({ error: "An account with this email already exists." }, { status: 409 });
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const [created] = await db
      .insert(users)
      .values({
        email: parsed.data.email,
        name: parsed.data.name,
        role: parsed.data.role,
        department: parsed.data.department,
        passwordHash,
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        department: users.department,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    await writeAudit(
      auth.user.name,
      "users.create",
      created!.email,
      `Created ${created!.role.toUpperCase()} account (${created!.department})`,
      created!.role === "admin" ? "warning" : "info",
    );

    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/users failed:", err);
    return NextResponse.json({ error: "Failed to create user account." }, { status: 500 });
  }
}
