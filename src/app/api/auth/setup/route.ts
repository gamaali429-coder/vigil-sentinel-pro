/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db, users } from "@/db";
import { createSession, hashPassword, writeAudit } from "@/lib/auth";

export const dynamic = "force-dynamic";

const setupSchema = z.object({
  name: z.string().trim().min(2, "Full name is required.").max(120),
  email: z.string().trim().email("Valid email address is required.").max(160),
  password: z
    .string()
    .min(10, "Owner password must be at least 10 characters.")
    .max(128)
    .regex(/[A-Za-z]/, "Password must contain at least one letter.")
    .regex(/\d/, "Password must contain at least one number."),
  department: z.string().trim().max(120).optional().default("Administration"),
});

async function userCount(): Promise<number> {
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(users);
  return Number(row?.count ?? 0);
}

/** GET — reports whether first-run owner setup is required. */
export async function GET() {
  try {
    const count = await userCount();
    return NextResponse.json({ needsSetup: count === 0, userCount: count });
  } catch (err) {
    console.error("GET /api/auth/setup failed:", err);
    return NextResponse.json({ error: "Database unavailable for setup check." }, { status: 500 });
  }
}

/** POST — creates the initial Administration owner ONLY when users table is empty. */
export async function POST(request: Request) {
  try {
    const count = await userCount();
    if (count > 0) {
      return NextResponse.json(
        { error: "Owner setup is already complete. Sign in with an existing account." },
        { status: 403 },
      );
    }

    const parsed = setupSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid setup details.", details: parsed.error.flatten().fieldErrors },
        { status: 400 },
      );
    }

    const email = parsed.data.email.toLowerCase();
    const passwordHash = await hashPassword(parsed.data.password);

    const [created] = await db
      .insert(users)
      .values({
        email,
        name: parsed.data.name,
        role: "admin",
        passwordHash,
        department: parsed.data.department,
        passwordChangedAt: new Date(),
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        department: users.department,
      });

    if (!created) {
      return NextResponse.json({ error: "Could not create owner account." }, { status: 500 });
    }

    const isHttps = (request.headers.get("x-forwarded-proto") || "").includes("https") || request.url.startsWith("https://");
    await createSession(created.id, 7, isHttps);
    await writeAudit(created.name, "setup.owner_created", created.email, "First-run owner account initialized.", "info");

    return NextResponse.json({ ok: true, user: created }, { status: 201 });
  } catch (err) {
    console.error("POST /api/auth/setup failed:", err);
    return NextResponse.json({ error: "Failed to complete owner setup." }, { status: 500 });
  }
}
