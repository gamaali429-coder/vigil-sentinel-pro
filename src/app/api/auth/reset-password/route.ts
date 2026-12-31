/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import bcrypt from "bcryptjs";
import { z } from "zod";
import { writeAudit } from "@/lib/auth";
import { consumePasswordReset, inspectResetToken } from "@/lib/password-reset";

export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().min(32).max(200),
  password: z.string().min(10).max(200),
});

/** Read-only check so the page can render "expired/invalid" before typing. */
export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  const target = await inspectResetToken(token);
  if (!target) {
    return Response.json(
      { valid: false, message: "This reset link is invalid, already used, or expired." },
      { status: 410 },
    );
  }
  return Response.json({
    valid: true,
    email: target.email,
    name: target.name,
    role: target.role,
    expiresAt: target.expiresAt.toISOString(),
  });
}

/** Step 2: consume the token, set the password, evict old sessions. */
export async function POST(request: Request) {
  try {
    const parsed = schema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return Response.json(
        { error: "Provide the reset token and a password of at least 10 characters." },
        { status: 400 },
      );
    }

    const result = await consumePasswordReset(
      parsed.data.token,
      parsed.data.password,
      (plain) => bcrypt.hash(plain, 10),
    );

    if (!result.ok) {
      await writeAudit("unknown", "auth.password.reset_failed", "", result.error, "warning");
      return Response.json({ error: result.error }, { status: 400 });
    }

    await writeAudit(
      result.email,
      "auth.password.reset_completed",
      result.email,
      "Password changed via single-use reset link. All sessions revoked.",
    );

    return Response.json({
      ok: true,
      message: "Password updated. Sign in with your new password.",
    });
  } catch (error) {
    console.error("POST /api/auth/reset-password failed:", error);
    return Response.json({ error: "Could not reset the password. Try again." }, { status: 500 });
  }
}
