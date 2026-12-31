/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import crypto from "crypto";
import { cookies } from "next/headers";
import { eq } from "drizzle-orm";
import { db, siteAccessControl } from "@/db";
import type { AuthUserDto } from "@/types/vigilai";

export const OWNER_UNLOCK_COOKIE = "vigilai_owner_unlock";

function signingSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.AUTH_SECRET ||
    process.env.VISION_SERVICE_SECRET ||
    "vigil-owner-fallback"
  );
}

function signToken(userId: number, expiresMs: number): string {
  const payload = `${userId}.${expiresMs}`;
  const sig = crypto.createHmac("sha256", signingSecret()).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifyToken(token: string, expectedUserId: number): boolean {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [uidStr, expStr, sig] = parts;
  if (!uidStr || !expStr || !sig) return false;
  const uid = Number(uidStr);
  const exp = Number(expStr);
  if (!Number.isInteger(uid) || uid !== expectedUserId) return false;
  if (!Number.isFinite(exp) || Date.now() > exp) return false;

  const expectedSig = crypto
    .createHmac("sha256", signingSecret())
    .update(`${uidStr}.${expStr}`)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expectedSig, "hex"));
  } catch {
    return false;
  }
}

export async function setOwnerUnlockCookie(userId: number, hours = 12, isHttps?: boolean): Promise<void> {
  const expiresMs = Date.now() + hours * 60 * 60 * 1000;
  const jar = await cookies();
  jar.set(OWNER_UNLOCK_COOKIE, signToken(userId, expiresMs), {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps === true,
    path: "/",
    expires: new Date(expiresMs),
  });
}

export async function clearOwnerUnlockCookie(): Promise<void> {
  const jar = await cookies();
  jar.delete(OWNER_UNLOCK_COOKIE);
}

export async function isOwnerUnlocked(userId: number): Promise<boolean> {
  const jar = await cookies();
  const tok = jar.get(OWNER_UNLOCK_COOKIE)?.value;
  if (!tok) return false;
  return verifyToken(tok, userId);
}

export async function getSiteAccessControl() {
  const [existing] = await db
    .select()
    .from(siteAccessControl)
    .where(eq(siteAccessControl.id, 1))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(siteAccessControl)
    .values({
      id: 1,
      visibilityMode: "private",
      publicTitle: "Vigil Sentinel Pro",
      publicTagline: "Real-Time AI Vision, Attendance & PPE Safety Platform",
      ownerPasskeyHash: "",
      ownerLockEnabled: false,
      updatedBy: "System",
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;

  const [fallback] = await db
    .select()
    .from(siteAccessControl)
    .where(eq(siteAccessControl.id, 1))
    .limit(1);
  return fallback!;
}

/**
 * When the Owner-Only Full-Access Lock is enabled, requires a valid HTTP-only
 * owner unlock cookie created by verifying the Owner's private passkey.
 */
export async function requireOwnerFullAccess(
  user: AuthUserDto
): Promise<{ ok: true } | { ok: false; response: Response }> {
  const cfg = await getSiteAccessControl();
  if (!cfg.ownerLockEnabled || !cfg.ownerPasskeyHash) {
    return { ok: true };
  }
  const unlocked = await isOwnerUnlocked(user.id);
  if (!unlocked) {
    return {
      ok: false,
      response: Response.json(
        {
          error: "Owner Full Access is locked. Unlock with your private Owner Passkey first.",
          ownerLockRequired: true,
        },
        { status: 403 }
      ),
    };
  }
  return { ok: true };
}
