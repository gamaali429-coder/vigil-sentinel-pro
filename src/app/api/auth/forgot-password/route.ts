/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { z } from "zod";
import { ensureSeeded } from "@/db/seed";
import { writeAudit } from "@/lib/auth";
import { requestPasswordReset, validatePassword } from "@/lib/password-reset";

export const dynamic = "force-dynamic";

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

/**
 * Step 1 of a reset: request a link.
 *
 * The answer is intentionally identical for known and unknown addresses so the
 * endpoint cannot be used to discover which accounts exist.
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded().catch(() => undefined);

    const parsed = schema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return Response.json({ error: "Enter a valid email address." }, { status: 400 });
    }

    const ip =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip") ??
      "local";

    const origin =
      process.env.PUBLIC_BASE_URL ??
      new URL(request.url).origin;

    const result = await requestPasswordReset(parsed.data.email, origin, ip);

    await writeAudit(
      parsed.data.email,
      "auth.password.reset_requested",
      ip,
      result.channel ? `Delivered via ${result.channel}.` : "No delivery channel configured.",
      "warning",
    );

    return Response.json(result);
  } catch (error) {
    console.error("POST /api/auth/forgot-password failed:", error);
    return Response.json(
      { error: "The reset service is unavailable right now. Try again shortly." },
      { status: 500 },
    );
  }
}

/** Live strength feedback for the reset form (no state, no side effects). */
export async function PUT(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { password?: string; email?: string };
  const rule = validatePassword(String(body.password ?? ""), String(body.email ?? ""));
  return Response.json(rule);
}
