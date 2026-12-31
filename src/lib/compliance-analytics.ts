/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, gte } from "drizzle-orm";
import { complianceEvents, db, type ComplianceDomain } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { getFlagMap } from "@/lib/feature-flags";

export type ComplianceWindow = "live" | "daily" | "weekly" | "monthly";
export type RiskGrade = "EXCELLENT" | "GOOD" | "WARNING" | "CRITICAL";

export interface RuleBreakdownItem {
  domain: ComplianceDomain;
  ruleCode: string;
  label: string;
  compliantTracks: number;
  violatingTracks: number;
  totalTracks: number;
  compliancePct: number;
  violationPct: number;
}

export interface MissingGearBreakdownItem {
  item: string;
  missingCount: number;
  missingRatePct: number;
}

export interface DomainScoreCard {
  domain: ComplianceDomain;
  label: string;
  flagKey: string;
  enabled: boolean;
  weight: number;
  compliantTracks: number;
  violatingTracks: number;
  totalTracks: number;
  compliancePct: number;
  hazardFreePct: number;
  grade: RiskGrade;
  rules: RuleBreakdownItem[];
}

export interface ComplianceDashboardPayload {
  window: ComplianceWindow;
  generatedAt: string;
  masterSafetyScorePct: number;
  masterRiskGrade: RiskGrade;
  overallHazardFreePct: number;
  totalUniqueSubjects: number;
  totalCompliantSubjects: number;
  totalViolatingSubjects: number;
  domains: DomainScoreCard[];
  missingGearBreakdown: MissingGearBreakdownItem[];
  activeHazards: Array<{
    hazardType: string;
    count: number;
    severity: string;
    cameraName: string;
    lastSeen: string;
  }>;
  trend: Array<{
    bucket: string;
    compliancePct: number;
    compliant: number;
    violating: number;
  }>;
  recentEvents: Array<{
    id: number;
    domain: ComplianceDomain;
    ruleCode: string;
    cameraName: string;
    trackId: string;
    isCompliant: boolean;
    missingItems: string[];
    hazardType: string;
    severity: string;
    confidence: number;
    vlmVerified: boolean;
    vlmSummary: string;
    plateOrEntity: string;
    createdAt: string;
  }>;
}

const DOMAIN_META: Record<
  ComplianceDomain,
  { label: string; flagKey: string; weight: number }
> = {
  ppe: { label: "PPE & Safety Gear", flagKey: "ppe_safety_engine", weight: 30 },
  traffic: { label: "Traffic Rules", flagKey: "traffic_rules_engine", weight: 25 },
  chemical: { label: "Chemical & Hazmat", flagKey: "chemical_hazmat_engine", weight: 20 },
  animal: { label: "Animal & Wildlife Free", flagKey: "animal_detection_engine", weight: 10 },
  hazard: { label: "Fire, Smoke & Site Hazards", flagKey: "fire_smoke_engine", weight: 15 },
};

const RULE_LABELS: Record<string, string> = {
  // PPE & Safety Gear
  hard_hat: "Hard Hat / Safety Helmet",
  high_vis_vest: "High-Visibility Reflective Vest",
  safety_goggles: "Safety Goggles / Eye Protection",
  gloves: "Protective Gloves",
  safety_boots: "Safety Boots / Footwear",
  respirator: "Respirator / Dust Mask",
  fall_harness: "Fall-Protection Safety Harness",
  hearing_protection: "Ear Muff / Hearing Protection",
  // Traffic
  motorcycle_helmet: "Motorcycle Helmet Compliance",
  seatbelt: "Seatbelt Compliance",
  correct_way_flow: "Correct-Way Traffic Flow",
  red_light_obedience: "Red-Light / Stop-Line Obedience",
  speed_limit: "Speed-Limit Adherence",
  lane_discipline: "Lane & No-Parking Discipline",
  no_phone_driving: "No Mobile Phone While Driving",
  // Chemical & Hazmat
  hazmat_ppe: "Hazmat Suit / Splash Gear",
  spill_free: "Spill & Leak-Free Integrity",
  cylinder_storage: "Gas Cylinder & Drum Securing",
  chemical_zone_auth: "Restricted Chemical Zone Auth",
  eyewash_clearance: "Emergency Eyewash & Exit Clear",
  // Animal & Wildlife
  animal_free_zone: "Animal-Free Restricted Zone",
  roadway_animal_clear: "Roadway Animal-Hazard Clear",
  // Hazards
  fire_smoke_free: "Fire & Smoke-Free Zone",
  perimeter_clear: "Perimeter Intrusion-Free",
  machinery_clearance: "Heavy Machinery Clearance",
};

export function gradeForScore(pct: number): RiskGrade {
  if (pct >= 95) return "EXCELLENT";
  if (pct >= 85) return "GOOD";
  if (pct >= 70) return "WARNING";
  return "CRITICAL";
}

function cutoffForWindow(window: ComplianceWindow): { since: Date; totalMinutes: number } {
  const now = Date.now();
  if (window === "live") return { since: new Date(now - 60 * 60_000), totalMinutes: 60 };
  if (window === "daily") return { since: new Date(now - 24 * 60 * 60_000), totalMinutes: 24 * 60 };
  if (window === "weekly") return { since: new Date(now - 7 * 24 * 60 * 60_000), totalMinutes: 7 * 24 * 60 };
  return { since: new Date(now - 30 * 24 * 60 * 60_000), totalMinutes: 30 * 24 * 60 };
}

export function formatRuleLabel(code: string): string {
  return RULE_LABELS[code] ?? code.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Computes real track-deduplicated compliance % and hazard-free % across all
 * 5 domains (PPE, Traffic, Chemical, Animal, Site Hazards).
 *
 * Track deduplication rule:
 *   Unique key = (cameraName, domain, ruleCode, dateKey, trackId).
 *   If a subject violated that rule during that track, the track counts as 1
 *   violating subject (never inflated across 500 identical frames).
 */
export async function computeComplianceAnalytics(
  window: ComplianceWindow = "daily",
): Promise<ComplianceDashboardPayload> {
  await ensureSeeded();
  const [flags, rawEvents] = await Promise.all([
    getFlagMap(),
    db
      .select()
      .from(complianceEvents)
      .where(gte(complianceEvents.createdAt, cutoffForWindow(window).since))
      .orderBy(desc(complianceEvents.createdAt))
      .limit(3000),
  ]);

  const { totalMinutes } = cutoffForWindow(window);

  // Deduplicate tracks per (camera, domain, ruleCode, dateKey, trackId)
  const deduped = new Map<string, (typeof rawEvents)[number]>();
  for (const ev of rawEvents) {
    const key = `${ev.cameraName}|${ev.domain}|${ev.ruleCode}|${ev.dateKey}|${ev.trackId}`;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, ev);
    } else if (prev.isCompliant && !ev.isCompliant) {
      // Violation on a tracked subject overrides prior compliant frame
      deduped.set(key, ev);
    }
  }

  const uniqueRows = Array.from(deduped.values());

  // Track active violation minutes per domain for Zone Hazard-Free %
  const domainHazardMinutes = new Map<ComplianceDomain, Set<string>>();
  const allHazardMinutes = new Set<string>();
  const missingItemCounts = new Map<string, number>();
  let totalEvaluatedPpeOrHazardSubjects = 0;

  const hazardMap = new Map<
    string,
    { hazardType: string; count: number; severity: string; cameraName: string; lastSeen: string }
  >();

  for (const ev of uniqueRows) {
    if (ev.domain === "ppe" || ev.domain === "chemical" || ev.domain === "hazard") {
      totalEvaluatedPpeOrHazardSubjects += 1;
    }

    if (!ev.isCompliant) {
      const minuteBucket = ev.createdAt.toISOString().slice(0, 16);
      allHazardMinutes.add(minuteBucket);
      const set = domainHazardMinutes.get(ev.domain) ?? new Set<string>();
      set.add(minuteBucket);
      domainHazardMinutes.set(ev.domain, set);

      for (const item of ev.missingItemsJson ?? []) {
        const clean = item.trim().toLowerCase();
        if (clean) missingItemCounts.set(clean, (missingItemCounts.get(clean) ?? 0) + 1);
      }

      const hType = ev.hazardType || (ev.missingItemsJson?.[0] ? `missing_${ev.missingItemsJson[0]}` : ev.ruleCode);
      const existingHazard = hazardMap.get(hType);
      if (existingHazard) {
        existingHazard.count += 1;
      } else {
        hazardMap.set(hType, {
          hazardType: hType,
          count: 1,
          severity: ev.severity,
          cameraName: ev.cameraName,
          lastSeen: ev.createdAt.toISOString(),
        });
      }
    }
  }

  // Build domain & per-rule cards
  const domains: DomainScoreCard[] = (Object.keys(DOMAIN_META) as ComplianceDomain[]).map((domain) => {
    const meta = DOMAIN_META[domain];
    const enabled = flags[meta.flagKey] !== false;
    const domainRows = uniqueRows.filter((r) => r.domain === domain);

    const ruleMap = new Map<string, { compliant: number; violating: number }>();
    let compliantTracks = 0;
    let violatingTracks = 0;

    for (const row of domainRows) {
      if (row.isCompliant) compliantTracks += 1;
      else violatingTracks += 1;
      const bucket = ruleMap.get(row.ruleCode) ?? { compliant: 0, violating: 0 };
      if (row.isCompliant) bucket.compliant += 1;
      else bucket.violating += 1;
      ruleMap.set(row.ruleCode, bucket);
    }

    const totalTracks = compliantTracks + violatingTracks;
    const compliancePct =
      totalTracks === 0 ? 100 : Number(((compliantTracks / totalTracks) * 100).toFixed(1));

    const hazardMins = domainHazardMinutes.get(domain)?.size ?? 0;
    const clearMins = Math.max(0, totalMinutes - hazardMins);
    const hazardFreePct = Number(((clearMins / Math.max(1, totalMinutes)) * 100).toFixed(1));

    const rules: RuleBreakdownItem[] = Array.from(ruleMap.entries())
      .map(([ruleCode, counts]) => {
        const tot = counts.compliant + counts.violating;
        const pct = tot === 0 ? 100 : Number(((counts.compliant / tot) * 100).toFixed(1));
        return {
          domain,
          ruleCode,
          label: formatRuleLabel(ruleCode),
          compliantTracks: counts.compliant,
          violatingTracks: counts.violating,
          totalTracks: tot,
          compliancePct: pct,
          violationPct: Number((100 - pct).toFixed(1)),
        };
      })
      .sort((a, b) => a.compliancePct - b.compliancePct);

    return {
      domain,
      label: meta.label,
      flagKey: meta.flagKey,
      enabled,
      weight: meta.weight,
      compliantTracks,
      violatingTracks,
      totalTracks,
      compliancePct,
      hazardFreePct,
      grade: gradeForScore(compliancePct),
      rules,
    };
  });

  // Master Site Safety Score % = weighted average across enabled domains
  let weightedSum = 0;
  let weightTotal = 0;
  for (const d of domains) {
    if (!d.enabled) continue;
    weightedSum += d.weight * d.compliancePct;
    weightTotal += d.weight;
  }
  const masterSafetyScorePct =
    weightTotal === 0 ? 100 : Number((weightedSum / weightTotal).toFixed(1));

  const overallHazardFreePct = Number(
    ((Math.max(0, totalMinutes - allHazardMinutes.size) / Math.max(1, totalMinutes)) * 100).toFixed(1),
  );

  const totalCompliantSubjects = uniqueRows.filter((r) => r.isCompliant).length;
  const totalViolatingSubjects = uniqueRows.length - totalCompliantSubjects;

  const missingGearBreakdown: MissingGearBreakdownItem[] = Array.from(missingItemCounts.entries())
    .map(([item, missingCount]) => ({
      item: formatRuleLabel(item),
      missingCount,
      missingRatePct:
        totalEvaluatedPpeOrHazardSubjects === 0
          ? 0
          : Number(((missingCount / totalEvaluatedPpeOrHazardSubjects) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.missingCount - a.missingCount);

  // Trend series grouped by hour (live/daily) or day (weekly/monthly)
  const trendMap = new Map<string, { compliant: number; violating: number }>();
  for (const row of uniqueRows) {
    const bucket = window === "live" || window === "daily" ? row.hourKey.slice(11, 13) + ":00" : row.dateKey;
    const entry = trendMap.get(bucket) ?? { compliant: 0, violating: 0 };
    if (row.isCompliant) entry.compliant += 1;
    else entry.violating += 1;
    trendMap.set(bucket, entry);
  }
  const trend = Array.from(trendMap.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([bucket, counts]) => {
      const tot = counts.compliant + counts.violating;
      return {
        bucket,
        compliant: counts.compliant,
        violating: counts.violating,
        compliancePct: tot === 0 ? 100 : Number(((counts.compliant / tot) * 100).toFixed(1)),
      };
    });

  return {
    window,
    generatedAt: new Date().toISOString(),
    masterSafetyScorePct,
    masterRiskGrade: gradeForScore(masterSafetyScorePct),
    overallHazardFreePct,
    totalUniqueSubjects: uniqueRows.length,
    totalCompliantSubjects,
    totalViolatingSubjects,
    domains,
    missingGearBreakdown,
    activeHazards: Array.from(hazardMap.values()).sort((a, b) => b.count - a.count).slice(0, 12),
    trend,
    recentEvents: rawEvents.slice(0, 40).map((e) => ({
      id: e.id,
      domain: e.domain,
      ruleCode: e.ruleCode,
      cameraName: e.cameraName,
      trackId: e.trackId,
      isCompliant: e.isCompliant,
      missingItems: e.missingItemsJson ?? [],
      hazardType: e.hazardType,
      severity: e.severity,
      confidence: e.confidence,
      vlmVerified: e.vlmVerified,
      vlmSummary: e.vlmSummary,
      plateOrEntity: e.plateOrEntity,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}
