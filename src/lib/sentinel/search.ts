/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * World Sentinel AI — offline natural-language forensic search (server side).
 *
 * A deterministic parser extracts time window, severity, speed, plate, camera,
 * violation codes and scene keywords from plain English, then a parameterised
 * SQL query narrows the ledger and Python-side scoring ranks the rows.
 * No network, no LLM required — results are reproducible and explainable.
 */

import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { sentinelIncidents, type SentinelIncident } from "@/db/schema";

export const CONCEPT_MAP: Record<string, string[]> = {
  helmet: ["NO_HARDHAT", "RIDER_NO_HELMET"],
  "hard hat": ["NO_HARDHAT"],
  hardhat: ["NO_HARDHAT"],
  vest: ["NO_SAFETY_VEST"],
  "hi vis": ["NO_SAFETY_VEST"],
  ppe: ["NO_HARDHAT", "NO_SAFETY_VEST", "UNSAFE_HEIGHT_WORK"],
  harness: ["UNSAFE_HEIGHT_WORK"],
  ladder: ["UNSAFE_HEIGHT_WORK"],
  motorcycle: ["OVERLOADING_TRIPLE_RIDING", "RIDER_NO_HELMET", "PHONE_WHILE_RIDING"],
  bike: ["OVERLOADING_TRIPLE_RIDING", "RIDER_NO_HELMET"],
  car: ["OVERSPEEDING", "RED_LIGHT_JUMPED", "WRONG_WAY_DRIVING"],
  truck: ["OVERSPEEDING", "TAILGATING", "MACHINERY_PROXIMITY"],
  vehicle: ["OVERSPEEDING", "RED_LIGHT_JUMPED", "WRONG_WAY_DRIVING"],
  overspeed: ["OVERSPEEDING"],
  speeding: ["OVERSPEEDING"],
  fast: ["OVERSPEEDING"],
  "wrong way": ["WRONG_WAY_DRIVING"],
  "red light": ["RED_LIGHT_JUMPED"],
  signal: ["RED_LIGHT_JUMPED"],
  zigzag: ["RECKLESS_ZIGZAG"],
  "zig zag": ["RECKLESS_ZIGZAG"],
  swerv: ["RECKLESS_ZIGZAG"],
  "u-turn": ["ILLEGAL_UTURN"],
  uturn: ["ILLEGAL_UTURN"],
  revers: ["ILLEGAL_UTURN"],
  tailgat: ["TAILGATING"],
  "brake check": ["BRAKE_CHECKING"],
  footpath: ["VEHICLE_ON_FOOTPATH"],
  park: ["ILLEGAL_LANE_BLOCKING"],
  block: ["ILLEGAL_LANE_BLOCKING"],
  triple: ["OVERLOADING_TRIPLE_RIDING"],
  overload: ["OVERLOADING_TRIPLE_RIDING"],
  jaywalk: ["PEDESTRIAN_NEAR_MISS"],
  phone: ["PHONE_WHILE_RIDING", "PHONE_IN_HAZARD_ZONE"],
  fight: ["FIGHT_OR_ASSAULT"],
  assault: ["FIGHT_OR_ASSAULT"],
  weapon: ["WEAPON_THREAT_DETECTED"],
  gun: ["WEAPON_THREAT_DETECTED"],
  knife: ["WEAPON_THREAT_DETECTED"],
  fire: ["FIRE_HAZARD"],
  smoke: ["SMOKE_HAZARD", "SMOKING_IN_HAZARD_ZONE"],
  smoking: ["SMOKING_IN_HAZARD_ZONE"],
  fall: ["MAN_DOWN_FALL"],
  "man down": ["MAN_DOWN_FALL"],
  snatch: ["SNATCH_AND_FLEE"],
  flee: ["SNATCH_AND_FLEE"],
  sprint: ["SPRINTING_PANIC"],
  litter: ["UNETHICAL_LITTERING"],
  dump: ["UNETHICAL_LITTERING"],
  bag: ["UNATTENDED_SUSPICIOUS_BAG"],
  unattended: ["UNATTENDED_SUSPICIOUS_BAG"],
  animal: ["ANIMAL_ON_ROAD_HAZARD"],
  dog: ["ANIMAL_ON_ROAD_HAZARD"],
  wildlife: ["ANIMAL_ON_ROAD_HAZARD"],
  crowd: ["CROWD_CRUSH_DENSITY"],
  loiter: ["SUSPICIOUS_LOITERING"],
  zone: ["DANGER_ZONE_BREACH", "SUSPICIOUS_LOITERING"],
  spill: ["SLIP_SPILL_HAZARD"],
  machinery: ["MACHINERY_PROXIMITY"],
  hazard: ["FIRE_HAZARD", "SMOKE_HAZARD", "SLIP_SPILL_HAZARD", "MACHINERY_PROXIMITY"],
};

const SEVERITY_WORDS: Record<string, string> = {
  critical: "CRITICAL",
  severe: "CRITICAL",
  emergency: "CRITICAL",
  fatal: "CRITICAL",
  high: "HIGH",
  serious: "HIGH",
  medium: "MEDIUM",
  moderate: "MEDIUM",
  low: "LOW",
  minor: "LOW",
};

const STOPWORDS = new Set([
  "the", "a", "an", "of", "in", "on", "at", "for", "with", "and", "or", "to",
  "from", "by", "is", "are", "was", "were", "be", "this", "that", "these",
  "show", "me", "find", "list", "get", "give", "please", "incident", "incidents",
  "event", "events", "record", "records", "camera", "cameras", "cam", "today",
  "yesterday", "last", "past", "week", "month", "hour", "hours", "minute",
  "minutes", "day", "days", "without", "not", "no", "has", "have", "had",
  "over", "above", "under", "below", "faster", "slower", "greater", "less",
  "than", "plate", "plates", "number",
]);

export interface ParsedQuery {
  timeWindow: string | null;
  since: Date | null;
  severities: string[];
  minSpeed: number | null;
  maxSpeed: number | null;
  plate: string | null;
  requirePlate: boolean;
  camera: string | null;
  violationGroups: string[][];
  violationCodes: string[];
  keywords: string[];
  parserMode: string;
}

export interface SearchResult {
  query: string;
  parserMode: string;
  interpretedFilters: {
    time_window: string | null;
    severities: string[];
    min_speed: number | null;
    max_speed: number | null;
    plate: string | null;
    require_plate: boolean;
    camera: string | null;
    violation_codes: string[];
    keywords: string[];
  };
  totalMatches: number;
  scanned: number;
  results: (SentinelIncident & { matchScore: number; shaShort: string })[];
}

function parseTimeWindow(text: string): { label: string | null; since: Date | null } {
  const now = Date.now();
  const day = 86_400_000;
  if (/\btoday\b/.test(text)) {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return { label: "today", since: midnight };
  }
  if (/\byesterday\b/.test(text)) {
    const start = new Date(now - day);
    start.setHours(0, 0, 0, 0);
    return { label: "yesterday", since: start };
  }
  if (/this week|\bweek\b/.test(text)) return { label: "this week", since: new Date(now - 7 * day) };
  if (/this month|\bmonth\b/.test(text)) return { label: "this month", since: new Date(now - 30 * day) };

  const relative = text.match(/(?:last|past)\s+(\d+)\s*(minute|minutes|hour|hours|day|days|week|weeks)/);
  if (relative) {
    const amount = Number(relative[1]);
    const unit = relative[2];
    const factor = unit.startsWith("minute") ? 60_000
      : unit.startsWith("hour") ? 3_600_000
      : unit.startsWith("day") ? day
      : 7 * day;
    const label = `last ${amount} ${amount === 1 ? unit.replace(/s$/, "") : unit}`;
    return { label, since: new Date(now - amount * factor) };
  }
  if (/last 24|24 hours/.test(text)) {
    return { label: "last 24 hours", since: new Date(now - 24 * 3_600_000) };
  }
  return { label: null, since: null };
}

export function parseQuery(query: string): ParsedQuery {
  const text = query.toLowerCase();
  const { label, since } = parseTimeWindow(text);

  const severities = Array.from(
    new Set(
      Object.entries(SEVERITY_WORDS)
        .filter(([word]) => new RegExp(`\\b${word}\\b`).test(text))
        .map(([, code]) => code),
    ),
  );

  const above = text.match(/(?:over|above|faster than|greater than|>)\s*(\d{2,3})/);
  const below = text.match(/(?:under|below|slower than|less than|<)\s*(\d{2,3})/);
  const kmh = text.match(/(\d{2,3})\s*(?:km\/h|kmh|kph)/);
  const minSpeed = above ? Number(above[1]) : kmh ? Number(kmh[1]) : null;
  const maxSpeed = below ? Number(below[1]) : null;

  const requirePlate = /with (a )?plate|license plate|number plate|plate number/.test(text);
  const plateMatch = query.toUpperCase().match(/\b([A-Z]{2,3}[- ]?\d{2,4}[- ]?[A-Z]{0,3}[- ]?\d{1,4})\b/);
  const plate = plateMatch ? plateMatch[1].replace(/\s+/g, "-") : null;

  const cameraMatch = text.match(/(?:camera|cam|gate|zone|bay)\s*#?\s*(\w+)/);
  const camera = cameraMatch && !["in", "at", "is", "the"].includes(cameraMatch[1])
    ? cameraMatch[1]
    : null;

  const violationGroups: string[][] = [];
  const violationCodes = new Set<string>();
  for (const [phrase, codes] of Object.entries(CONCEPT_MAP)) {
    if (text.includes(phrase)) {
      violationGroups.push(codes);
      codes.forEach((code) => violationCodes.add(code));
    }
  }

  let stripped = text;
  for (const phrase of Object.keys(CONCEPT_MAP)) stripped = stripped.split(phrase).join(" ");
  const keywords = Array.from(
    new Set(
      stripped
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter(
          (word) =>
            word.length >= 4 &&
            !STOPWORDS.has(word) &&
            !Object.keys(SEVERITY_WORDS).includes(word) &&
            !(word.endsWith("ing") && word.length <= 5),
        ),
    ),
  );

  return {
    timeWindow: label,
    since,
    severities,
    minSpeed,
    maxSpeed,
    plate,
    requirePlate,
    camera,
    violationGroups,
    violationCodes: Array.from(violationCodes),
    keywords,
    parserMode: "offline-semantic",
  };
}

export async function searchIncidents(query: string, limit = 60): Promise<SearchResult> {
  const parsed = parseQuery(query);

  const filters: SQL[] = [];
  if (parsed.since) filters.push(gte(sentinelIncidents.createdAt, parsed.since));
  if (parsed.severities.length) {
    filters.push(
      or(...parsed.severities.map((severity) => eq(sentinelIncidents.severity, severity)))!,
    );
  }
  if (parsed.minSpeed !== null) filters.push(gte(sentinelIncidents.speedKmh, parsed.minSpeed));
  if (parsed.maxSpeed !== null) filters.push(lte(sentinelIncidents.speedKmh, parsed.maxSpeed));
  if (parsed.plate) filters.push(ilike(sentinelIncidents.plateNumber, `%${parsed.plate}%`));
  if (parsed.camera) filters.push(ilike(sentinelIncidents.cameraName, `%${parsed.camera}%`));

  const rows = await db
    .select()
    .from(sentinelIncidents)
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(sentinelIncidents.createdAt))
    .limit(500);

  const haystackOf = (row: SentinelIncident) =>
    `${row.violationType} ${row.severity} ${row.mode} ${row.plateNumber} ${row.cameraName} ${row.sceneTags} ${row.vlmVerdict}`.toLowerCase();

  const scored: { row: SentinelIncident; score: number }[] = [];
  for (const row of rows) {
    const haystack = haystackOf(row);

    if (parsed.violationGroups.length) {
      const allGroupsMatch = parsed.violationGroups.every((group) =>
        group.some((code) => haystack.includes(code.toLowerCase())),
      );
      if (!allGroupsMatch) continue;
    }
    const keywordHits = parsed.keywords.filter((word) => haystack.includes(word)).length;
    if (!parsed.violationGroups.length && parsed.keywords.length && !keywordHits) continue;
    if (parsed.requirePlate && !row.plateNumber) continue;
    if (parsed.plate && !haystack.includes(parsed.plate.toLowerCase())) continue;

    const groupHits = parsed.violationGroups.filter((group) =>
      group.some((code) => haystack.includes(code.toLowerCase())),
    ).length;
    const denominator = Math.max(1, parsed.violationGroups.length * 2 + parsed.keywords.length);
    const score = Math.min(1, 0.35 + (groupHits * 2 + keywordHits) / denominator);
    scored.push({ row, score });
  }

  scored.sort((a, b) => b.score - a.score || b.row.id - a.row.id);

  return {
    query,
    parserMode: parsed.parserMode,
    interpretedFilters: {
      time_window: parsed.timeWindow,
      severities: parsed.severities,
      min_speed: parsed.minSpeed,
      max_speed: parsed.maxSpeed,
      plate: parsed.plate,
      require_plate: parsed.requirePlate,
      camera: parsed.camera,
      violation_codes: parsed.violationCodes,
      keywords: parsed.keywords,
    },
    totalMatches: scored.length,
    scanned: rows.length,
    results: scored.slice(0, limit).map(({ row, score }) => ({
      ...row,
      matchScore: Number(score.toFixed(3)),
      shaShort: row.evidenceSha256.slice(0, 16),
    })),
  };
}

/** Live aggregate for the command-center header pills. */
export async function sentinelStats() {
  const [aggregate] = await db
    .select({
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where ${sentinelIncidents.severity} = 'CRITICAL')::int`,
      high: sql<number>`count(*) filter (where ${sentinelIncidents.severity} = 'HIGH')::int`,
      plates: sql<number>`count(*) filter (where ${sentinelIncidents.plateNumber} <> '')::int`,
      peakSpeed: sql<number>`coalesce(max(${sentinelIncidents.speedKmh}), 0)::real`,
      meanCompliance: sql<number>`coalesce(avg(${sentinelIncidents.compliancePct}), 0)::real`,
      last24: sql<number>`count(*) filter (where ${sentinelIncidents.createdAt} > now() - interval '24 hours')::int`,
    })
    .from(sentinelIncidents);

  return {
    total: Number(aggregate?.total ?? 0),
    critical: Number(aggregate?.critical ?? 0),
    high: Number(aggregate?.high ?? 0),
    plates: Number(aggregate?.plates ?? 0),
    peakSpeed: Number(aggregate?.peakSpeed ?? 0),
    meanCompliance: Number(aggregate?.meanCompliance ?? 0),
    last24: Number(aggregate?.last24 ?? 0),
  };
}
