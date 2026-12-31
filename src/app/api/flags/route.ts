/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, featureFlags } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { asyncVisionQueue } from "@/lib/async-queue";
import { requireCapability, writeAudit } from "@/lib/auth";
import {
  ensureFeatureFlags,
  syncConfigToVisionBridge,
  syncLegacyModuleToggles,
} from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  flagKey: z.string().trim().min(2).max(80),
  enabled: z.boolean(),
});

const batchPatchSchema = z.object({
  updates: z.array(patchSchema).min(1).max(60),
});

/** GET — returns all 37 granular toggles grouped cleanly for the UI and vision bridge. */
export async function GET() {
  try {
    await ensureSeeded();
    await ensureFeatureFlags();
    const rows = await db
      .select()
      .from(featureFlags)
      .orderBy(asc(featureFlags.category), asc(featureFlags.id));

    const map: Record<string, boolean> = {};
    for (const r of rows) map[r.flagKey] = r.enabled;

    return NextResponse.json({ flags: rows, map });
  } catch (err) {
    console.error("GET /api/flags failed:", err);
    return NextResponse.json({ error: "Failed to load feature flags." }, { status: 500 });
  }
}

/** PATCH — Admin only: toggles any function ON/OFF live and hot-syncs Python Vision Bridge. */
export async function PATCH(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("admin.modules.toggle");
    if ("response" in gate) return gate.response;

    await ensureFeatureFlags();
    const raw = await request.json().catch(() => ({}));
    const single = patchSchema.safeParse(raw);
    const batch = batchPatchSchema.safeParse(raw);

    const updates = single.success ? [single.data] : batch.success ? batch.data.updates : null;
    if (!updates) {
      return NextResponse.json({ error: "Provide { flagKey, enabled } or { updates: [...] }." }, { status: 400 });
    }

    for (const item of updates) {
      await db
        .update(featureFlags)
        .set({ enabled: item.enabled, updatedBy: gate.user.name, updatedAt: new Date() })
        .where(eq(featureFlags.flagKey, item.flagKey));
      await syncLegacyModuleToggles(item.flagKey, item.enabled, gate.user.name);
    }

    await writeAudit(
      gate.user.name,
      "flags.toggle",
      updates.map((u) => `${u.flagKey}=${u.enabled ? "ON" : "OFF"}`).join(", ").slice(0, 160),
      `${updates.length} live switchboard flag(s) updated`,
      "info",
    );

    // Non-blocking hot-sync to Python Vision Bridge (zero camera restart)
    asyncVisionQueue.enqueue("yolo_sync", async () => {
      await syncConfigToVisionBridge();
    });

    const rows = await db
      .select()
      .from(featureFlags)
      .orderBy(asc(featureFlags.category), asc(featureFlags.id));
    const map: Record<string, boolean> = {};
    for (const r of rows) map[r.flagKey] = r.enabled;

    return NextResponse.json({ flags: rows, map, bridgeSyncQueued: true });
  } catch (err) {
    console.error("PATCH /api/flags failed:", err);
    return NextResponse.json({ error: "Failed to update feature flags." }, { status: 500 });
  }
}
