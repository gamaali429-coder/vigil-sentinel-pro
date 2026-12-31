/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, siteAccessControl } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { getCurrentUser, requireRoles, writeAudit } from "@/lib/auth";
import {
  clearOwnerUnlockCookie,
  getSiteAccessControl,
  isOwnerUnlocked,
  requireOwnerFullAccess,
  setOwnerUnlockCookie,
} from "@/lib/owner-access";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  visibilityMode: z.enum(["private", "public"]).optional(),
  publicTitle: z.string().trim().min(2).max(160).optional(),
  publicTagline: z.string().trim().min(2).max(240).optional(),
  ownerLockEnabled: z.boolean().optional(),
});

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("set_passkey"),
    currentPasskey: z.string().max(128).optional(),
    passkey: z.string().min(6, "Owner passkey must be at least 6 characters.").max(128),
    enableLock: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal("unlock"),
    passkey: z.string().min(1).max(128),
  }),
  z.object({
    action: z.literal("lock"),
  }),
]);

function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto") || "";
  if (proto.toLowerCase().includes("https")) return true;
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return false;
  }
}

async function safePayload(userId: number | null, isAdmin: boolean) {
  const cfg = await getSiteAccessControl();
  const unlocked = userId !== null ? await isOwnerUnlocked(userId) : false;
  return {
    visibilityMode: cfg.visibilityMode === "public" ? "public" : "private",
    publicTitle: cfg.publicTitle,
    publicTagline: cfg.publicTagline,
    ownerLockEnabled: Boolean(cfg.ownerLockEnabled),
    ownerPasskeyConfigured: Boolean(cfg.ownerPasskeyHash),
    ownerUnlocked: unlocked,
    isAdmin,
  };
}

/** GET — returns safe site visibility metadata (never exposes passkey hash or secrets). */
export async function GET() {
  try {
    await ensureSeeded();
    const user = await getCurrentUser();
    const isAdmin = user?.role === "admin";
    return NextResponse.json(await safePayload(user?.id ?? null, Boolean(isAdmin)));
  } catch (err) {
    console.error("GET /api/system/access-mode failed:", err);
    return NextResponse.json({ error: "Failed to load site access settings." }, { status: 500 });
  }
}

/** PATCH — Admin: toggles Private/Public mode, public portal metadata, and Owner Lock switch. */
export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin"]);
    if ("response" in gate) return gate.response;

    const ownerCheck = await requireOwnerFullAccess(gate.user);
    if (!ownerCheck.ok) return ownerCheck.response;

    const parsed = patchSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid access mode payload." },
        { status: 400 }
      );
    }

    const current = await getSiteAccessControl();
    if (parsed.data.ownerLockEnabled === true && !current.ownerPasskeyHash) {
      return NextResponse.json(
        { error: "Set your private Owner Passkey first before turning on Owner Full-Access Lock." },
        { status: 400 }
      );
    }

    await db
      .update(siteAccessControl)
      .set({
        visibilityMode: parsed.data.visibilityMode ?? current.visibilityMode,
        publicTitle: parsed.data.publicTitle ?? current.publicTitle,
        publicTagline: parsed.data.publicTagline ?? current.publicTagline,
        ownerLockEnabled: parsed.data.ownerLockEnabled ?? current.ownerLockEnabled,
        updatedBy: gate.user.name,
        updatedAt: new Date(),
      })
      .where(eq(siteAccessControl.id, 1));

    await writeAudit(
      gate.user.name,
      "access_mode.update",
      parsed.data.visibilityMode ?? current.visibilityMode,
      `Updated site access control (visibility=${parsed.data.visibilityMode ?? current.visibilityMode}, ownerLock=${String(parsed.data.ownerLockEnabled ?? current.ownerLockEnabled)})`,
      "warning"
    );

    return NextResponse.json({ ok: true, ...(await safePayload(gate.user.id, true)) });
  } catch (err) {
    console.error("PATCH /api/system/access-mode failed:", err);
    return NextResponse.json({ error: "Failed to update access mode." }, { status: 500 });
  }
}

/** POST — Admin: set/change private Owner Passkey, unlock Full Access, or lock Full Access. */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireRoles(["admin"]);
    if ("response" in gate) return gate.response;

    const parsed = postSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid owner access request." },
        { status: 400 }
      );
    }

    const current = await getSiteAccessControl();
    const data = parsed.data;

    if (data.action === "lock") {
      await clearOwnerUnlockCookie();
      await writeAudit(gate.user.name, "owner_access.lock", "owner", "Owner Full Access locked", "info");
      return NextResponse.json({ ok: true, ...(await safePayload(gate.user.id, true)) });
    }

    if (data.action === "unlock") {
      if (!current.ownerPasskeyHash) {
        return NextResponse.json({ error: "No Owner Passkey has been set yet." }, { status: 400 });
      }
      const match = await bcrypt.compare(data.passkey, current.ownerPasskeyHash);
      if (!match) {
        await writeAudit(gate.user.name, "owner_access.unlock_failed", "owner", "Invalid owner passkey attempt", "warning");
        return NextResponse.json({ error: "Incorrect Owner Passkey." }, { status: 403 });
      }
      await setOwnerUnlockCookie(gate.user.id, 12, isHttpsRequest(request));
      await writeAudit(gate.user.name, "owner_access.unlocked", "owner", "Owner Full Access unlocked for 12h", "info");
      return NextResponse.json({ ok: true, ...(await safePayload(gate.user.id, true)) });
    }

    // action === "set_passkey"
    if (current.ownerPasskeyHash) {
      const curInput = (data.currentPasskey || "").trim();
      if (!curInput) {
        return NextResponse.json(
          { error: "Enter your current Owner Passkey to change it." },
          { status: 400 }
        );
      }
      const curOk = await bcrypt.compare(curInput, current.ownerPasskeyHash);
      if (!curOk) {
        return NextResponse.json({ error: "Current Owner Passkey is incorrect." }, { status: 403 });
      }
    }

    const newHash = await bcrypt.hash(data.passkey, 10);
    await db
      .update(siteAccessControl)
      .set({
        ownerPasskeyHash: newHash,
        ownerLockEnabled: data.enableLock,
        updatedBy: gate.user.name,
        updatedAt: new Date(),
      })
      .where(eq(siteAccessControl.id, 1));

    await setOwnerUnlockCookie(gate.user.id, 12, isHttpsRequest(request));
    await writeAudit(
      gate.user.name,
      "owner_access.passkey_updated",
      "owner",
      `Owner passkey updated (lock=${data.enableLock ? "ON" : "OFF"})`,
      "warning"
    );

    return NextResponse.json({ ok: true, ...(await safePayload(gate.user.id, true)) });
  } catch (err) {
    console.error("POST /api/system/access-mode failed:", err);
    return NextResponse.json({ error: "Failed to process owner access action." }, { status: 500 });
  }
}
