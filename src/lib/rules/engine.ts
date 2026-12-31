/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Section 4 - Universal multimodal rule engine.
 *
 * Stores thousands to millions of combined text + multi-image regulations and
 * self-configures them into live detection triggers.
 *
 * Embeddings are deterministic TF-IDF vectors over a safety-domain vocabulary,
 * stored as JSON and compared with cosine similarity in-process. That keeps the
 * engine dependency-free and reproducible; for >1M rules swap the storage column
 * for pgvector and reuse the same vectors (see notes at the foot of this file).
 */

export type RulePolarity = "violation" | "ethical" | "neutral";

export interface RuleThresholds {
  dwellSeconds: number;
  minConfidence: number;
  minSubjects: number;
  speedKmh: number;
  occupancyPct: number;
  cooldownSeconds: number;
  alertChannel: "screen" | "sound" | "notification" | "all";
}

export interface ParsedRule {
  violationType: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  polarity: RulePolarity;
  mode: "ALL_ENFORCEMENT" | "ROAD_ENFORCEMENT" | "CONSTRUCTION_PPE" | "OMNI_WORLD_PF";
  zoneHint: string;
  thresholds: RuleThresholds;
  entities: string[];
  notes: string[];
}

export const DEFAULT_THRESHOLDS: RuleThresholds = {
  dwellSeconds: 0,
  minConfidence: 0.45,
  minSubjects: 1,
  speedKmh: 0,
  occupancyPct: 0,
  cooldownSeconds: 30,
  alertChannel: "all",
};

/**
 * Domain vocabulary. Every term maps to the violation code it implies, which is
 * what lets a plain-English regulation become an executable trigger without
 * anyone writing code.
 */
const TERM_MAP: Record<string, { code: string; severity: ParsedRule["severity"]; mode?: ParsedRule["mode"] }> = {
  helmet: { code: "NO_HARDHAT", severity: "HIGH", mode: "CONSTRUCTION_PPE" },
  "hard hat": { code: "NO_HARDHAT", severity: "HIGH", mode: "CONSTRUCTION_PPE" },
  vest: { code: "NO_SAFETY_VEST", severity: "MEDIUM", mode: "CONSTRUCTION_PPE" },
  "high visibility": { code: "NO_SAFETY_VEST", severity: "MEDIUM", mode: "CONSTRUCTION_PPE" },
  gloves: { code: "PPE_GLOVES_MISSING", severity: "LOW", mode: "CONSTRUCTION_PPE" },
  goggles: { code: "PPE_EYE_PROTECTION_MISSING", severity: "LOW", mode: "CONSTRUCTION_PPE" },
  harness: { code: "UNSAFE_HEIGHT_WORK", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  ladder: { code: "UNSAFE_HEIGHT_WORK", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  height: { code: "UNSAFE_HEIGHT_WORK", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  boots: { code: "PPE_BOOTS_MISSING", severity: "LOW", mode: "CONSTRUCTION_PPE" },
  mask: { code: "PPE_RESPIRATOR_MISSING", severity: "MEDIUM" },
  respirator: { code: "PPE_RESPIRATOR_MISSING", severity: "MEDIUM" },
  overspeed: { code: "OVERSPEEDING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  speeding: { code: "OVERSPEEDING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  speed: { code: "OVERSPEEDING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  "wrong way": { code: "WRONG_WAY_DRIVING", severity: "CRITICAL", mode: "ROAD_ENFORCEMENT" },
  "red light": { code: "RED_LIGHT_JUMPED", severity: "CRITICAL", mode: "ROAD_ENFORCEMENT" },
  "stop line": { code: "RED_LIGHT_JUMPED", severity: "CRITICAL", mode: "ROAD_ENFORCEMENT" },
  lane: { code: "LANE_VIOLATION", severity: "MEDIUM", mode: "ROAD_ENFORCEMENT" },
  zigzag: { code: "RECKLESS_ZIGZAG", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  swerv: { code: "RECKLESS_ZIGZAG", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  "u-turn": { code: "ILLEGAL_UTURN", severity: "CRITICAL", mode: "ROAD_ENFORCEMENT" },
  tailgat: { code: "TAILGATING", severity: "MEDIUM", mode: "ROAD_ENFORCEMENT" },
  "following distance": { code: "TAILGATING", severity: "MEDIUM", mode: "ROAD_ENFORCEMENT" },
  "brake check": { code: "BRAKE_CHECKING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  footpath: { code: "VEHICLE_ON_FOOTPATH", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  sidewalk: { code: "VEHICLE_ON_FOOTPATH", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  parking: { code: "ILLEGAL_LANE_BLOCKING", severity: "MEDIUM", mode: "ROAD_ENFORCEMENT" },
  "triple riding": { code: "OVERLOADING_TRIPLE_RIDING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  overloading: { code: "OVERLOADING_TRIPLE_RIDING", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  jaywalk: { code: "PEDESTRIAN_NEAR_MISS", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  phone: { code: "PHONE_WHILE_RIDING", severity: "HIGH" },
  mobile: { code: "PHONE_WHILE_RIDING", severity: "HIGH" },
  smoking: { code: "SMOKING_IN_HAZARD_ZONE", severity: "HIGH" },
  cigarette: { code: "SMOKING_IN_HAZARD_ZONE", severity: "HIGH" },
  fight: { code: "FIGHT_OR_ASSAULT", severity: "CRITICAL" },
  assault: { code: "FIGHT_OR_ASSAULT", severity: "CRITICAL" },
  weapon: { code: "WEAPON_THREAT_DETECTED", severity: "CRITICAL" },
  gun: { code: "WEAPON_THREAT_DETECTED", severity: "CRITICAL" },
  knife: { code: "WEAPON_THREAT_DETECTED", severity: "CRITICAL" },
  fire: { code: "FIRE_HAZARD", severity: "CRITICAL" },
  smoke: { code: "SMOKE_HAZARD", severity: "CRITICAL" },
  spill: { code: "SLIP_SPILL_HAZARD", severity: "MEDIUM" },
  litter: { code: "UNETHICAL_LITTERING", severity: "MEDIUM" },
  trash: { code: "UNETHICAL_LITTERING", severity: "MEDIUM" },
  dumping: { code: "UNETHICAL_LITTERING", severity: "MEDIUM" },
  loiter: { code: "SUSPICIOUS_LOITERING", severity: "LOW" },
  trespass: { code: "DANGER_ZONE_BREACH", severity: "HIGH" },
  restricted: { code: "DANGER_ZONE_BREACH", severity: "HIGH" },
  intrusion: { code: "DANGER_ZONE_BREACH", severity: "HIGH" },
  machinery: { code: "MACHINERY_PROXIMITY", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  forklift: { code: "MACHINERY_PROXIMITY", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  excavator: { code: "MACHINERY_PROXIMITY", severity: "CRITICAL", mode: "CONSTRUCTION_PPE" },
  fall: { code: "MAN_DOWN_FALL", severity: "CRITICAL" },
  "man down": { code: "MAN_DOWN_FALL", severity: "CRITICAL" },
  collapse: { code: "MAN_DOWN_FALL", severity: "CRITICAL" },
  crowd: { code: "CROWD_CRUSH_DENSITY", severity: "HIGH" },
  occupancy: { code: "OCCUPANCY_LIMIT_EXCEEDED", severity: "MEDIUM" },
  bag: { code: "UNATTENDED_SUSPICIOUS_BAG", severity: "HIGH" },
  unattended: { code: "UNATTENDED_SUSPICIOUS_BAG", severity: "HIGH" },
  animal: { code: "ANIMAL_ON_ROAD_HAZARD", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  wildlife: { code: "ANIMAL_ON_ROAD_HAZARD", severity: "HIGH", mode: "ROAD_ENFORCEMENT" },
  // hospitality (Section 9)
  waiting: { code: "WAIT_TIME_EXCEEDED", severity: "MEDIUM" },
  queue: { code: "WAIT_TIME_EXCEEDED", severity: "MEDIUM" },
  table: { code: "TABLE_STATE_CHANGE", severity: "LOW" },
  choking: { code: "GUEST_MEDICAL_EMERGENCY", severity: "CRITICAL" },
  distress: { code: "GUEST_MEDICAL_EMERGENCY", severity: "CRITICAL" },
  // acoustic (Section 7)
  scream: { code: "DISTRESS_SOUND_DETECTED", severity: "CRITICAL" },
  shouting: { code: "DISTRESS_SOUND_DETECTED", severity: "HIGH" },
  glass: { code: "GLASS_BREAK_DETECTED", severity: "HIGH" },
  gunshot: { code: "GUNSHOT_DETECTED", severity: "CRITICAL" },
  alarm: { code: "ALARM_SOUND_DETECTED", severity: "HIGH" },
  crying: { code: "CHILD_DISTRESS_DETECTED", severity: "HIGH" },
  // ethics
  theft: { code: "THEFT_BEHAVIOUR", severity: "CRITICAL" },
  snatch: { code: "SNATCH_AND_FLEE", severity: "CRITICAL" },
  sleeping: { code: "UNAUTHORISED_SLEEPING", severity: "LOW" },
  uniform: { code: "UNIFORM_POLICY_BREACH", severity: "LOW" },
};

const NEGATIONS = ["no ", "not ", "never ", "without ", "avoid ", "prohibit", "forbid", "ban ", "must not", "shall not"];
const DURATION_RE = /(\d+(?:\.\d+)?)\s*(second|seconds|sec|minute|minutes|min|hour|hours)/gi;
const SPEED_RE = /(\d{1,3})\s*(?:km\/?h|kmh|kph|mph)/gi;
const PERCENT_RE = /(\d{1,3})\s*%/g;
const ZONE_RE = /(?:in|at|inside|within)\s+(?:the\s+)?([A-Za-z0-9 '\-]{3,40}?)\s+(?:zone|area|gate|bay|lane|floor|room|hall|yard|corridor|table|seat)/gi;
const ETHICAL_WORDS = ["must wear", "required", "compliant", "allowed", "permitted", "ethical", "safe behaviour"];

function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

export function tokenize(text: string): string[] {
  return normalise(text)
    .replace(/[^a-z0-9\s/-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2);
}

/** Deterministic TF-IDF-style vector over the domain vocabulary. */
export function embedText(text: string): number[] {
  const source = normalise(text);
  const tokens = tokenize(source);
  const vocabulary = Object.keys(TERM_MAP);
  const vector = vocabulary.map((term) => {
    const occurrences = term.includes(" ")
      ? source.split(term).length - 1
      : tokens.filter((token) => token === term || token.startsWith(term)).length;
    if (occurrences === 0) return 0;
    // log-scaled TF so a repeated word cannot dominate a multi-topic rule
    return Math.log1p(occurrences) * (term.includes(" ") ? 1.35 : 1.0);
  });
  const magnitude = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
  return magnitude > 0 ? vector.map((value) => Number((value / magnitude).toFixed(5))) : vector;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += (a[i] ?? 0) * (b[i] ?? 0);
    normA += (a[i] ?? 0) ** 2;
    normB += (b[i] ?? 0) ** 2;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Autonomous self-configuration: reads a regulation in plain language (plus any
 * reference images) and produces an executable trigger - code, severity, mode,
 * zone, dwell time, speed limit, occupancy cap and alert channel.
 */
export function parseRule(title: string, body: string, imageCount = 0): ParsedRule {
  const text = normalise(`${title}. ${body}`);
  const notes: string[] = [];

  // Which domain terms appear, and are they negated (a prohibition) or required?
  const matches: { term: string; code: string; severity: ParsedRule["severity"]; mode?: ParsedRule["mode"]; negated: boolean }[] = [];
  for (const [term, mapping] of Object.entries(TERM_MAP)) {
    const index = text.indexOf(term);
    if (index < 0) continue;
    const window = text.slice(Math.max(0, index - 42), index);
    const negated = NEGATIONS.some((word) => window.endsWith(word) || window.includes(word));
    matches.push({ term, ...mapping, negated });
  }

  // A prohibition ("no helmet") is a VIOLATION trigger; a requirement
  // ("must wear a vest") is also a violation trigger when absent. Only explicit
  // praise words ("compliant behaviour") produce an ethical-polarity rule.
  const ethicalSignal = ETHICAL_WORDS.some((phrase) => text.includes(phrase)) && matches.length === 0;
  const polarity: RulePolarity = ethicalSignal ? "ethical" : matches.length ? "violation" : "neutral";

  const primary = matches.sort((a, b) => {
    const rank = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 } as const;
    return rank[b.severity] - rank[a.severity];
  })[0];

  const severity = primary?.severity ?? (ethicalSignal ? "LOW" : "MEDIUM");
  const mode = primary?.mode ?? "ALL_ENFORCEMENT";
  const violationType = primary ? primary.code : ethicalSignal ? "ETHICAL_BEHAVIOUR_OBSERVED" : "CUSTOM_RULE";

  const thresholds: RuleThresholds = { ...DEFAULT_THRESHOLDS };

  for (const match of text.matchAll(DURATION_RE)) {
    const amount = Number(match[1]);
    const unit = match[2]!.toLowerCase();
    const seconds = unit.startsWith("h") ? amount * 3600 : unit.startsWith("m") ? amount * 60 : amount;
    thresholds.dwellSeconds = Math.max(thresholds.dwellSeconds, Math.round(seconds));
    notes.push(`dwell window parsed: ${seconds}s`);
  }
  for (const match of text.matchAll(SPEED_RE)) {
    thresholds.speedKmh = Number(match[1]);
    notes.push(`speed limit parsed: ${match[1]} km/h`);
  }
  for (const match of text.matchAll(PERCENT_RE)) {
    thresholds.occupancyPct = Number(match[1]);
    notes.push(`occupancy cap parsed: ${match[1]}%`);
  }
  if (/critical|immediately|emergency|urgent/.test(text)) {
    thresholds.alertChannel = "all";
    thresholds.cooldownSeconds = 10;
    notes.push("urgent wording -> all channels, 10s cooldown");
  } else if (/notify|alert|inform/.test(text)) {
    thresholds.alertChannel = "notification";
  } else if (/log|record|report/.test(text)) {
    thresholds.alertChannel = "screen";
    thresholds.cooldownSeconds = 120;
    notes.push("logging wording -> screen only, 120s cooldown");
  }
  if (/multiple|group|crowd|two or more/.test(text)) {
    thresholds.minSubjects = 2;
    notes.push("multi-subject rule");
  }

  let zoneHint = "";
  const zoneMatch = ZONE_RE.exec(text);
  if (zoneMatch?.[1]) {
    zoneHint = zoneMatch[1].trim();
    notes.push(`zone hint parsed: ${zoneHint}`);
  }

  if (imageCount > 0) {
    notes.push(`${imageCount} reference image(s) attached for visual matching`);
    thresholds.minConfidence = Math.max(thresholds.minConfidence, 0.5);
  }
  if (matches.length === 0) {
    notes.push("no domain term matched - stored as a custom rule requiring manual mapping");
  }
  if (matches.length > 1) {
    notes.push(`also implies: ${matches.slice(1, 4).map((m) => m.code).join(", ")}`);
  }

  return {
    violationType,
    severity,
    polarity,
    mode,
    zoneHint,
    thresholds,
    entities: matches.map((match) => match.term),
    notes,
  };
}

/**
 * Matches a live detection context against the rule base and returns the rules
 * that fire, ranked by semantic similarity. Used by the detection loop so a rule
 * written in English becomes an alert without code changes.
 */
export interface RuleRow {
  id: number;
  title: string;
  body: string;
  violationType: string;
  severity: string;
  mode: string;
  zoneName: string;
  thresholds: RuleThresholds;
  embedding: number[];
  enabled: boolean;
}

export interface MatchedRule {
  rule: RuleRow;
  score: number;
  reasons: string[];
}

export function matchRules(
  rules: RuleRow[],
  context: {
    labels: string[];
    text?: string;
    zone?: string;
    mode?: string;
    speedKmh?: number;
    occupancyPct?: number;
    dwellSeconds?: number;
    subjectCount?: number;
  },
  limit = 12,
): MatchedRule[] {
  const queryText = [...context.labels, context.text ?? ""].join(" ");
  const queryVector = embedText(queryText);
  const normalisedQuery = normalise(queryText);
  const results: MatchedRule[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (context.mode && rule.mode !== "ALL_ENFORCEMENT" && rule.mode !== context.mode) continue;

    const reasons: string[] = [];
    let score = 0;

    if (rule.embedding.length === queryVector.length) {
      const similarity = cosineSimilarity(queryVector, rule.embedding);
      if (similarity > 0) {
        score += similarity;
        reasons.push(`semantic ${similarity.toFixed(2)}`);
      }
    }

    const ruleText = normalise(`${rule.title} ${rule.body}`);
    for (const label of context.labels) {
      if (label && ruleText.includes(normalise(label))) {
        score += 0.22;
        reasons.push(`label:${label}`);
      }
    }
    for (const term of Object.keys(TERM_MAP)) {
      if (ruleText.includes(term) && normalisedQuery.includes(term)) {
        score += 0.18;
        reasons.push(`term:${term}`);
      }
    }
    if (context.zone && rule.zoneName && normalise(rule.zoneName) === normalise(context.zone)) {
      score += 0.15;
      reasons.push(`zone:${context.zone}`);
    }

    // Threshold gates: a rule with a parsed limit only fires past that limit.
    const thresholds = rule.thresholds;
    if (thresholds.speedKmh > 0) {
      if ((context.speedKmh ?? 0) <= thresholds.speedKmh) continue;
      reasons.push(`speed ${(context.speedKmh ?? 0).toFixed(0)}>${thresholds.speedKmh}`);
    }
    if (thresholds.occupancyPct > 0) {
      if ((context.occupancyPct ?? 0) < thresholds.occupancyPct) continue;
      reasons.push(`occupancy ${(context.occupancyPct ?? 0).toFixed(0)}%>=${thresholds.occupancyPct}%`);
    }
    if (thresholds.dwellSeconds > 0) {
      if ((context.dwellSeconds ?? 0) < thresholds.dwellSeconds) continue;
      reasons.push(`dwell ${(context.dwellSeconds ?? 0).toFixed(0)}s>=${thresholds.dwellSeconds}s`);
    }
    if (thresholds.minSubjects > 1 && (context.subjectCount ?? 1) < thresholds.minSubjects) continue;

    if (score > 0.2) results.push({ rule, score: Number(score.toFixed(3)), reasons: reasons.slice(0, 6) });
  }

  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}

/*
 * Scaling note: at >1M rules move `embedding` into a pgvector column
 * (vector(256)) and replace matchRules' linear scan with
 * `ORDER BY embedding <=> $1 LIMIT k`. The vectors produced here are already
 * unit-normalised, so the migration is a column type change plus an index.
 */
export const RULE_VOCABULARY_SIZE = Object.keys(TERM_MAP).length;
