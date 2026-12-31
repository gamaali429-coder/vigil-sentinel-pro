/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db, featureFlags, organizationHierarchy, sectorConfig } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireRoles } from "@/lib/auth";
import { appendTamperProofAudit } from "@/lib/cyber-shield";
import { ensureFeatureFlags } from "@/lib/feature-flags";

export const dynamic = "force-dynamic";

interface SectorPreset {
  key: string;
  label: string;
  facilities: string[];
  roles: string[];
  default_shift: { start: string; end: string; grace_minutes: number };
  ppe_checklist: string[];
  enabled_flags: string[];
  zone_rules: Array<{
    zone_name: string;
    building_floor: string;
    allowed_roles: string[];
    required_ppe: string[];
    deny_severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  }>;
}

interface TaxonomyDoc {
  version: string;
  hierarchy_levels: string[];
  sectors: Record<string, SectorPreset>;
}

async function loadTaxonomy(): Promise<TaxonomyDoc> {
  const filePath = path.resolve(process.cwd(), "config", "institutions_taxonomy.json");
  const raw = await readFile(/*turbopackIgnore: true*/ filePath, "utf8");
  return JSON.parse(raw) as TaxonomyDoc;
}

async function ensureSectorConfig() {
  let [cfg] = await db.select().from(sectorConfig).where(eq(sectorConfig.id, 1)).limit(1);
  if (!cfg) {
    [cfg] = await db
      .insert(sectorConfig)
      .values({ id: 1, activeSectorKey: "education", organizationName: "Vigil Sentinel Enterprise", branchName: "Main Campus" })
      .onConflictDoNothing()
      .returning();
    if (!cfg) [cfg] = await db.select().from(sectorConfig).where(eq(sectorConfig.id, 1)).limit(1);
  }
  return cfg!;
}

export async function GET() {
  try {
    await ensureSeeded();
    const [taxonomy, config, zones] = await Promise.all([
      loadTaxonomy(),
      ensureSectorConfig(),
      db.select().from(organizationHierarchy).orderBy(desc(organizationHierarchy.id)).limit(100),
    ]);
    return NextResponse.json({ ok: true, taxonomy, config, zones });
  } catch (err) {
    console.error("GET /api/sectors failed:", err);
    return NextResponse.json({ error: "Failed to load 18-sector taxonomy." }, { status: 500 });
  }
}

const ActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("apply_preset"),
    sectorKey: z.string().min(2).max(48),
    organizationName: z.string().min(2).max(160).optional(),
    branchName: z.string().min(2).max(160).optional(),
  }),
  z.object({
    action: z.literal("add_zone"),
    sectorKey: z.string().min(2).max(48),
    organizationName: z.string().max(160).default("Vigil Sentinel Enterprise"),
    branchName: z.string().max(160).default("Main Campus"),
    buildingFloor: z.string().min(1).max(160),
    zoneName: z.string().min(1).max(140),
    allowedRoles: z.array(z.string()).default([]),
    requiredPpe: z.array(z.string()).default([]),
    denySeverity: z.enum(["INFO", "WARNING", "HIGH", "CRITICAL"]).default("HIGH"),
  }),
  z.object({
    action: z.literal("delete_zone"),
    id: z.number().int().positive(),
  }),
  z.object({
    action: z.literal("update_alerts"),
    webhookUrl: z.string().max(500).default(""),
    telegramChatId: z.string().max(80).default(""),
    alertEmail: z.string().max(160).default(""),
  }),
  z.object({
    action: z.literal("evaluate_access"),
    zoneName: z.string().min(1).max(140),
    role: z.string().min(1).max(120),
    detectedPpe: z.array(z.string()).default([]),
  }),
]);

export async function POST(req: NextRequest) {
  try {
    await ensureSeeded();
    const auth = await requireRoles(["admin", "organizer"]);
    if ("response" in auth) return auth.response;

    const parsed = ActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid payload." }, { status: 400 });
    }

    const d = parsed.data;
    const taxonomy = await loadTaxonomy();

    if (d.action === "evaluate_access") {
      const rules = await db.select().from(organizationHierarchy).where(eq(organizationHierarchy.active, true));
      const matched = rules.find((r) => r.zoneName.toLowerCase() === d.zoneName.trim().toLowerCase());
      if (!matched) {
        return NextResponse.json({ allowed: true, severity: "INFO", reason: "No restriction rule configured for this zone." });
      }
      const roleAllowed =
        matched.allowedRolesJson.length === 0 ||
        matched.allowedRolesJson.some((r) => r.toLowerCase() === d.role.trim().toLowerCase());
      const missingPpe = matched.requiredPpeJson.filter(
        (reqItem) => !d.detectedPpe.some((got) => got.toLowerCase() === reqItem.toLowerCase()),
      );
      const allowed = roleAllowed && missingPpe.length === 0;
      const reason = !roleAllowed
        ? `Role '${d.role}' is unauthorized in '${matched.zoneName}'.`
        : missingPpe.length > 0
        ? `Missing required PPE in '${matched.zoneName}': ${missingPpe.join(", ")}.`
        : `Authorized in '${matched.zoneName}'.`;
      return NextResponse.json({ allowed, severity: allowed ? "INFO" : matched.denySeverity, missingPpe, reason });
    }

    if (auth.user.role !== "admin") {
      return NextResponse.json({ error: "Admin role required to modify sector presets or zone rules." }, { status: 403 });
    }

    if (d.action === "apply_preset") {
      const preset = taxonomy.sectors[d.sectorKey];
      if (!preset) return NextResponse.json({ error: `Unknown sector key: ${d.sectorKey}` }, { status: 400 });

      await ensureSectorConfig();
      await db
        .update(sectorConfig)
        .set({
          activeSectorKey: preset.key,
          ...(d.organizationName ? { organizationName: d.organizationName } : {}),
          ...(d.branchName ? { branchName: d.branchName } : {}),
          updatedBy: auth.user.name,
          updatedAt: new Date(),
        })
        .where(eq(sectorConfig.id, 1));

      // Seed preset zone rules for this sector if none exist for it yet
      const existing = await db.select().from(organizationHierarchy).where(eq(organizationHierarchy.sectorKey, preset.key));
      if (existing.length === 0) {
        for (const zr of preset.zone_rules) {
          await db.insert(organizationHierarchy).values({
            sectorKey: preset.key,
            organizationName: d.organizationName || "Vigil Sentinel Enterprise",
            branchName: d.branchName || "Main Site",
            buildingFloor: zr.building_floor,
            zoneName: zr.zone_name,
            allowedRolesJson: zr.allowed_roles,
            requiredPpeJson: zr.required_ppe,
            denySeverity: zr.deny_severity,
            active: true,
            updatedBy: auth.user.name,
          });
        }
      }

      // Enable recommended sector domain flags
      await ensureFeatureFlags();
      for (const fk of preset.enabled_flags) {
        await db.update(featureFlags).set({ enabled: true, updatedBy: auth.user.name, updatedAt: new Date() }).where(eq(featureFlags.flagKey, fk));
      }

      await appendTamperProofAudit("SECTOR_PRESET_APPLIED", auth.user.name, { sectorKey: preset.key, label: preset.label });
      const [config, zones] = await Promise.all([
        ensureSectorConfig(),
        db.select().from(organizationHierarchy).orderBy(desc(organizationHierarchy.id)).limit(100),
      ]);
      return NextResponse.json({ ok: true, config, zones, appliedPreset: preset.label });
    }

    if (d.action === "add_zone") {
      const [row] = await db
        .insert(organizationHierarchy)
        .values({
          sectorKey: d.sectorKey,
          organizationName: d.organizationName,
          branchName: d.branchName,
          buildingFloor: d.buildingFloor,
          zoneName: d.zoneName,
          allowedRolesJson: d.allowedRoles,
          requiredPpeJson: d.requiredPpe,
          denySeverity: d.denySeverity,
          active: true,
          updatedBy: auth.user.name,
        })
        .returning();
      await appendTamperProofAudit("ZONE_RULE_ADDED", auth.user.name, { zoneName: d.zoneName, sectorKey: d.sectorKey });
      return NextResponse.json({ ok: true, zone: row }, { status: 201 });
    }

    if (d.action === "delete_zone") {
      await db.delete(organizationHierarchy).where(eq(organizationHierarchy.id, d.id));
      await appendTamperProofAudit("ZONE_RULE_DELETED", auth.user.name, { id: d.id });
      return NextResponse.json({ ok: true, deleted: d.id });
    }

    if (d.action === "update_alerts") {
      await ensureSectorConfig();
      const [cfg] = await db
        .update(sectorConfig)
        .set({
          webhookUrl: d.webhookUrl,
          telegramChatId: d.telegramChatId,
          alertEmail: d.alertEmail,
          updatedBy: auth.user.name,
          updatedAt: new Date(),
        })
        .where(eq(sectorConfig.id, 1))
        .returning();
      await appendTamperProofAudit("ALERT_HOOKS_UPDATED", auth.user.name, { hasWebhook: Boolean(d.webhookUrl), hasTelegram: Boolean(d.telegramChatId) });
      return NextResponse.json({ ok: true, config: cfg });
    }

    return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
  } catch (err) {
    console.error("POST /api/sectors failed:", err);
    return NextResponse.json({ error: "Failed to update sector configuration." }, { status: 500 });
  }
}
