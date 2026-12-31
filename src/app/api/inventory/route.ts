/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { and, desc, eq, gte, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, detectedInventory, inventoryWatchRules } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth, requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";
import { publishRealtimeEvent } from "@/lib/realtime-bus";
import { dispatchMultiChannelAlert } from "@/lib/alert-dispatcher";
import { categorizeDetectionLabel } from "@/lib/vector-store";
import {
  WORLDWIDE_DOMAINS,
  classifyWorldwideAsset,
  computeWorldwideInventoryAnalytics,
  evaluateWatchRules,
  getWindowStartDate,
  type InventoryWindowKey,
  type WorldDomainKey,
} from "@/lib/worldwide-inventory";
import type { LearningCategory } from "@/db/schema";

export const dynamic = "force-dynamic";

const ALLOWED_CATEGORIES = new Set<LearningCategory>(["everyday", "electronics", "ppe", "face", "custom"]);
const ALLOWED_WINDOWS = new Set<InventoryWindowKey>(["1h", "24h", "7d", "30d", "all"]);
const ALLOWED_DOMAINS = new Set<string>(WORLDWIDE_DOMAINS.map((d) => d.key));

const postBodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("log_item"),
    label: z.string().trim().min(1).max(100),
    cameraName: z.string().trim().min(1).max(140).default("Manual Scanner Audit"),
    confidence: z.number().min(0.05).max(1).default(0.95),
    quantity: z.number().int().min(1).max(25).default(1),
    source: z.string().trim().min(1).max(32).default("manual_audit"),
  }),
  z.object({
    action: z.literal("upsert_rule"),
    id: z.number().int().positive().optional(),
    labelPattern: z.string().trim().min(1).max(120),
    worldDomain: z.string().trim().max(48).default("all"),
    ruleMode: z.enum(["min_stock", "max_allowed", "restricted_ban"]).default("restricted_ban"),
    thresholdCount: z.number().int().min(0).max(10000).default(1),
    cameraScope: z.string().trim().min(1).max(140).default("ALL"),
    severity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).default("HIGH"),
    active: z.boolean().default(true),
    notes: z.string().trim().max(500).default(""),
  }),
  z.object({
    action: z.literal("delete_rule"),
    id: z.number().int().positive(),
  }),
]);

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const url = new URL(request.url);
    const limit = Math.min(1000, Math.max(10, Number(url.searchParams.get("limit") ?? 250)));
    const rawWindow = (url.searchParams.get("window") ?? "all").toLowerCase() as InventoryWindowKey;
    const windowKey: InventoryWindowKey = ALLOWED_WINDOWS.has(rawWindow) ? rawWindow : "all";
    const categoryParam = url.searchParams.get("category") as LearningCategory | null;
    const domainParam = (url.searchParams.get("domain") ?? "").trim().toLowerCase();
    const cameraParam = (url.searchParams.get("camera") ?? "").trim().toLowerCase();
    const searchParam = (url.searchParams.get("search") ?? "").trim().toLowerCase();
    const minConfParam = Number(url.searchParams.get("minConf") ?? 0);
    const minConf = Number.isFinite(minConfParam) && minConfParam > 0 ? Math.min(1, minConfParam) : 0;

    const conditions: SQL[] = [];
    const windowStart = getWindowStartDate(windowKey);
    if (windowStart) {
      conditions.push(gte(detectedInventory.detectedAt, windowStart));
    }
    if (categoryParam && ALLOWED_CATEGORIES.has(categoryParam)) {
      conditions.push(eq(detectedInventory.category, categoryParam));
    }
    if (minConf > 0) {
      conditions.push(gte(detectedInventory.confidence, minConf));
    }

    const queryRows =
      conditions.length > 0
        ? await db
            .select()
            .from(detectedInventory)
            .where(and(...conditions))
            .orderBy(desc(detectedInventory.detectedAt))
            .limit(Math.max(limit, 1000))
        : await db
            .select()
            .from(detectedInventory)
            .orderBy(desc(detectedInventory.detectedAt))
            .limit(Math.max(limit, 1000));

    const watchRules = await db
      .select()
      .from(inventoryWatchRules)
      .orderBy(desc(inventoryWatchRules.updatedAt), desc(inventoryWatchRules.id));

    const filteredRows = queryRows.filter((row) => {
      if (cameraParam && cameraParam !== "all" && !row.cameraName.toLowerCase().includes(cameraParam)) {
        return false;
      }
      if (domainParam && domainParam !== "all" && ALLOWED_DOMAINS.has(domainParam)) {
        const cls = classifyWorldwideAsset(row.label, row.category);
        if (cls.domainKey !== (domainParam as WorldDomainKey)) return false;
      }
      if (searchParam) {
        const cls = classifyWorldwideAsset(row.label, row.category);
        const hay = `${row.label} ${row.cameraName} ${row.source} ${cls.assetCode} ${cls.domainLabel} ${cls.domainCode}`.toLowerCase();
        if (!hay.includes(searchParam)) return false;
      }
      return true;
    });

    const analyticsRows = filteredRows.map((row) => ({
      id: row.id,
      cameraName: row.cameraName,
      label: row.label,
      category: row.category,
      confidence: row.confidence,
      source: row.source,
      detectedAt: row.detectedAt.toISOString(),
    }));

    const worldwide = computeWorldwideInventoryAnalytics(analyticsRows, watchRules, windowKey);

    // Backward-compatible legacy summary fields preserved identically
    const slicedRows = filteredRows.slice(0, limit);
    const byLabel = new Map<string, { label: string; category: string; count: number; lastSeen: string }>();
    const byCategory: Record<string, number> = {};

    for (const row of filteredRows) {
      byCategory[row.category] = (byCategory[row.category] ?? 0) + 1;
      const prev = byLabel.get(row.label);
      if (prev) {
        prev.count += 1;
      } else {
        byLabel.set(row.label, {
          label: row.label,
          category: row.category,
          count: 1,
          lastSeen: row.detectedAt.toISOString(),
        });
      }
    }

    return NextResponse.json({
      inventory: slicedRows.map((row) => ({
        ...row,
        detectedAt: row.detectedAt.toISOString(),
        worldwide: classifyWorldwideAsset(row.label, row.category),
      })),
      summary: {
        total: filteredRows.length,
        byCategory,
        topItems: Array.from(byLabel.values()).sort((a, b) => b.count - a.count).slice(0, 12),
      },
      worldwide: {
        ...worldwide,
        watchRules: watchRules.map((r) => ({ ...r, updatedAt: r.updatedAt.toISOString() })),
        appliedFilters: {
          window: windowKey,
          category: categoryParam ?? null,
          domain: domainParam || "all",
          camera: cameraParam || "all",
          search: searchParam,
          minConf,
          limit,
        },
      },
    });
  } catch (err) {
    console.error("GET /api/inventory failed:", err);
    return NextResponse.json({ error: "Failed to load inventory detections." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = postBodySchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid inventory request payload." },
        { status: 400 },
      );
    }

    const body = parsed.data;
    const actor = auth.user.email;

    if (body.action === "log_item") {
      const normalizedLabel = body.label.toLowerCase();
      const legacyCategory = categorizeDetectionLabel(normalizedLabel);
      const worldwideClass = classifyWorldwideAsset(normalizedLabel, legacyCategory);

      const values = Array.from({ length: body.quantity }, () => ({
        cameraId: null,
        cameraName: body.cameraName,
        label: normalizedLabel,
        category: legacyCategory,
        confidence: body.confidence,
        boxJson: [],
        matchedVectorId: null,
        source: body.source,
      }));

      const inserted = await db.insert(detectedInventory).values(values).returning();

      const activeRules = await db
        .select()
        .from(inventoryWatchRules)
        .where(eq(inventoryWatchRules.active, true));

      const recentForEval = await db
        .select()
        .from(detectedInventory)
        .orderBy(desc(detectedInventory.detectedAt))
        .limit(500);

      const breachedAlerts = evaluateWatchRules(
        recentForEval.map((r) => ({
          label: r.label,
          cameraName: r.cameraName,
          detectedAt: r.detectedAt.toISOString(),
          category: r.category,
        })),
        activeRules,
      ).filter((alert) =>
        normalizedLabel.includes(alert.labelPattern.trim().toLowerCase()) ||
        alert.labelPattern.trim() === "*" ||
        alert.worldDomain === worldwideClass.domainKey,
      );

      publishRealtimeEvent({
        type: "system",
        severity: breachedAlerts.some((a) => a.severity === "CRITICAL" || a.severity === "HIGH")
          ? "HIGH"
          : "INFO",
        title: `Asset Logged: ${worldwideClass.displayLabel}`,
        message: `${body.quantity}x logged under ${worldwideClass.domainCode} (${worldwideClass.domainLabel}) on ${body.cameraName}.`,
        payload: {
          kind: "inventory_update",
          label: normalizedLabel,
          domain: worldwideClass.domainKey,
          cameraName: body.cameraName,
          quantity: body.quantity,
        },
      });

      for (const alert of breachedAlerts.slice(0, 3)) {
        if (alert.severity === "HIGH" || alert.severity === "CRITICAL") {
          void dispatchMultiChannelAlert({
            key: `inv_rule_${alert.ruleId}_${body.cameraName}`,
            title: `Inventory Watch Breach (${alert.ruleMode})`,
            message: alert.message,
            severity: alert.severity,
            zone: body.cameraName,
            cooldownSec: 20,
          });
        }
      }

      return NextResponse.json({
        ok: true,
        inserted: inserted.map((r) => ({ ...r, detectedAt: r.detectedAt.toISOString() })),
        worldwideClass,
        breachedAlerts,
      });
    }

    if (body.action === "upsert_rule") {
      const domainVal =
        body.worldDomain === "all" || ALLOWED_DOMAINS.has(body.worldDomain) ? body.worldDomain : "all";

      let saved;
      if (body.id) {
        [saved] = await db
          .update(inventoryWatchRules)
          .set({
            labelPattern: body.labelPattern.toLowerCase(),
            worldDomain: domainVal,
            ruleMode: body.ruleMode,
            thresholdCount: body.thresholdCount,
            cameraScope: body.cameraScope,
            severity: body.severity,
            active: body.active,
            notes: body.notes,
            updatedBy: actor,
            updatedAt: new Date(),
          })
          .where(eq(inventoryWatchRules.id, body.id))
          .returning();
        if (!saved) {
          return NextResponse.json({ error: "Watch rule not found." }, { status: 404 });
        }
      } else {
        [saved] = await db
          .insert(inventoryWatchRules)
          .values({
            labelPattern: body.labelPattern.toLowerCase(),
            worldDomain: domainVal,
            ruleMode: body.ruleMode,
            thresholdCount: body.thresholdCount,
            cameraScope: body.cameraScope,
            severity: body.severity,
            active: body.active,
            notes: body.notes,
            updatedBy: actor,
            updatedAt: new Date(),
          })
          .returning();
      }

      await appendTamperProofAudit("inventory_watch_rule_upsert", actor, {
        ruleId: saved?.id,
        labelPattern: body.labelPattern,
        ruleMode: body.ruleMode,
        worldDomain: domainVal,
        active: body.active,
      });

      publishRealtimeEvent({
        type: "system",
        severity: "INFO",
        title: "Inventory Watch Rule Updated",
        message: `${body.ruleMode} rule for "${body.labelPattern}" (${domainVal}) saved by ${actor}.`,
        payload: { kind: "inventory_update", ruleId: saved?.id },
      });

      return NextResponse.json({
        ok: true,
        rule: saved ? { ...saved, updatedAt: saved.updatedAt.toISOString() } : null,
      });
    }

    // delete_rule
    const [deleted] = await db
      .delete(inventoryWatchRules)
      .where(eq(inventoryWatchRules.id, body.id))
      .returning();
    if (!deleted) {
      return NextResponse.json({ error: "Watch rule not found." }, { status: 404 });
    }

    await appendTamperProofAudit("inventory_watch_rule_delete", actor, {
      ruleId: body.id,
      labelPattern: deleted.labelPattern,
    });

    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: "Inventory Watch Rule Deleted",
      message: `Removed rule #${body.id} (${deleted.labelPattern}).`,
      payload: { kind: "inventory_update", deletedRuleId: body.id },
    });

    return NextResponse.json({ ok: true, id: body.id });
  } catch (err) {
    console.error("POST /api/inventory failed:", err);
    return NextResponse.json({ error: "Failed to update worldwide inventory." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin"]);
    if ("response" in auth) return auth.response;

    const url = new URL(request.url);
    const id = Number(url.searchParams.get("id"));
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: "Valid integer inventory id is required." }, { status: 400 });
    }

    const [deleted] = await db
      .delete(detectedInventory)
      .where(eq(detectedInventory.id, id))
      .returning();
    if (!deleted) {
      return NextResponse.json({ error: "Inventory record not found." }, { status: 404 });
    }

    await appendTamperProofAudit("inventory_false_positive_deleted", auth.user.email, {
      id,
      label: deleted.label,
      cameraName: deleted.cameraName,
    });

    publishRealtimeEvent({
      type: "system",
      severity: "INFO",
      title: "Inventory Record Removed",
      message: `Removed #${id} (${deleted.label}) from ${deleted.cameraName}.`,
      payload: { kind: "inventory_update", deletedId: id },
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    console.error("DELETE /api/inventory failed:", err);
    return NextResponse.json({ error: "Failed to delete inventory record." }, { status: 500 });
  }
}
