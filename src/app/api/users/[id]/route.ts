/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { hashPassword, requireCapability, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(["admin", "organizer", "viewer"]).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  newPassword: z.string().min(6).max(128).optional(),
});

/** PATCH — Admin only: update user permissions, role, department, or reset password. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.users.permissions");
    if ("response" in gate) return gate.response;

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Invalid user id." }, { status: 400 });
    }

    const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid update payload.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const patch: Record<string, unknown> = {};
    if (parsed.data.name) patch.name = parsed.data.name;
    if (parsed.data.role) patch.role = parsed.data.role;
    if (parsed.data.department) patch.department = parsed.data.department;
    if (parsed.data.newPassword) {
      patch.passwordHash = await hashPassword(parsed.data.newPassword);
      patch.passwordChangedAt = new Date();
    }

    const [updated] = await db
      .update(users)
      .set(patch)
      .where(eq(users.id, id))
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        department: users.department,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      });

    if (!updated) return NextResponse.json({ error: "User not found." }, { status: 404 });

    await writeAudit(
      gate.user.name,
      "users.permissions.update",
      updated.email,
      Object.keys(patch).filter((k) => k !== "passwordHash").join(", "),
      "warning",
    );

    return NextResponse.json({ user: updated });
  } catch (err) {
    console.error("PATCH /api/users/[id] failed:", err);
    return NextResponse.json({ error: "Failed to update user account." }, { status: 500 });
  }
}

/** DELETE — Admin only: remove a user account (prevents self-deletion). */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.users");
    if ("response" in gate) return gate.response;

    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Invalid user id." }, { status: 400 });
    }

    if (gate.user.id === id) {
      return NextResponse.json({ error: "You cannot delete your own active Admin account." }, { status: 400 });
    }

    const [deleted] = await db
      .delete(users)
      .where(eq(users.id, id))
      .returning({ id: users.id, email: users.email, role: users.role });

    if (!deleted) return NextResponse.json({ error: "User not found." }, { status: 404 });

    await writeAudit(
      gate.user.name,
      "users.delete",
      deleted.email,
      `Removed ${deleted.role.toUpperCase()} account`,
      "warning",
    );

    return NextResponse.json({ ok: true, id: deleted.id });
  } catch (err) {
    console.error("DELETE /api/users/[id] failed:", err);
    return NextResponse.json({ error: "Failed to delete user." }, { status: 500 });
  }
}
