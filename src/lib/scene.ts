/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Sections 8, 9, 10 - species dossiers, dining timers, and scene/weather/flora/
 * traffic analysis from real pixel statistics.
 *
 * Everything here is computed from the frame; nothing is invented. Where a
 * trained classifier is required (exact species, plant taxon, vehicle make) the
 * result is returned as UNVERIFIED with the model named.
 */

export const UNVERIFIED = "UNVERIFIED";

/* ---------------------------------------------------------- Section 10: scene */

export type SceneType =
  | "CLASSROOM" | "RESTAURANT" | "HOME" | "HOSPITAL" | "POLICE_MILITARY"
  | "SPORTS_ARENA" | "ART_ARCHITECTURE" | "TRAFFIC_HIGHWAY" | "SEA_MARITIME"
  | "CONSTRUCTION" | "OFFICE" | "OUTDOOR_NATURAL" | "UNKNOWN";

export interface SceneMetrics {
  brightness: number;
  contrast: number;
  saturation: number;
  warmShare: number;
  coolShare: number;
  greenShare: number;
  blueShare: number;
  edgeDensity: number;
  horizontalEdgeBias: number;
  fogIndex: number;
  rainStreakScore: number;
  nightScore: number;
  motionShare: number;
}

export interface SceneReading {
  scene: SceneType;
  confidence: number;
  verdict: "CONFIRMED" | "PROBABLE" | "UNVERIFIED";
  scores: Partial<Record<SceneType, number>>;
  reasons: string[];
  metrics: SceneMetrics;
  occupancyPct: number;
  occupancyState: "EMPTY" | "PARTIALLY_FULL" | "FULL";
}

/** Computes every scene statistic in one pass over a downsampled frame. */
export function sceneMetrics(data: Uint8ClampedArray, width: number, height: number,
  motionRatio = 0): SceneMetrics {
  let brightness = 0;
  let contrastSum = 0;
  let saturation = 0;
  let warm = 0;
  let cool = 0;
  let green = 0;
  let blue = 0;
  let edges = 0;
  let horizontal = 0;
  let vertical = 0;
  let samples = 0;
  const luma: number[] = [];

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * 4;
      const r = data[index]!;
      const g = data[index + 1]!;
      const b = data[index + 2]!;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const value = max / 255;
      const sat = max === 0 ? 0 : (max - min) / max;
      let hue = 0;
      if (max !== min) {
        const delta = max - min;
        if (max === r) hue = 60 * (((g - b) / delta) % 6);
        else if (max === g) hue = 60 * ((b - r) / delta + 2);
        else hue = 60 * ((r - g) / delta + 4);
        if (hue < 0) hue += 360;
      }

      brightness += value;
      saturation += sat;
      luma.push(value);
      if (sat > 0.2 && value > 0.25) {
        if (hue <= 45 || hue >= 330) warm += 1;
        else if (hue > 180 && hue <= 260) cool += 1;
        if (hue > 75 && hue <= 165) green += 1;
        if (hue > 190 && hue <= 250) blue += 1;
      }
      samples += 1;

      if (x + 2 < width && y + 2 < height) {
        const right = data[(y * width + x + 2) * 4]!;
        const down = data[((y + 2) * width + x) * 4]!;
        const gx = Math.abs(r - right);
        const gy = Math.abs(r - down);
        if (gx + gy > 34) edges += 1;
        if (gx > gy + 6) horizontal += 1;
        else if (gy > gx + 6) vertical += 1;
      }
    }
  }

  const mean = brightness / Math.max(1, samples);
  for (const value of luma) contrastSum += (value - mean) ** 2;
  const contrast = Math.sqrt(contrastSum / Math.max(1, luma.length));

  // Rain streaks: many strong VERTICAL edges with low saturation.
  const rainStreakScore = samples > 0
    ? Number(Math.min(1, (vertical / Math.max(1, samples)) * 6 * (1 - saturation / Math.max(1, samples))).toFixed(3))
    : 0;

  return {
    brightness: Number(mean.toFixed(3)),
    contrast: Number(contrast.toFixed(3)),
    saturation: Number((saturation / Math.max(1, samples)).toFixed(3)),
    warmShare: Number((warm / Math.max(1, samples)).toFixed(4)),
    coolShare: Number((cool / Math.max(1, samples)).toFixed(4)),
    greenShare: Number((green / Math.max(1, samples)).toFixed(4)),
    blueShare: Number((blue / Math.max(1, samples)).toFixed(4)),
    edgeDensity: Number((edges / Math.max(1, samples)).toFixed(4)),
    horizontalEdgeBias: Number((horizontal / Math.max(1, edges)).toFixed(3)),
    fogIndex: Number(Math.max(0, Math.min(1, 1 - contrast / 0.22)).toFixed(3)),
    rainStreakScore,
    nightScore: Number(Math.max(0, Math.min(1, (0.28 - mean) / 0.28)).toFixed(3)),
    motionShare: Number(motionRatio.toFixed(4)),
  };
}

/**
 * Auto scene classification from pixel statistics plus optional detection labels.
 * Manual override always wins - the operator knows the site.
 */
export function classifyScene(metrics: SceneMetrics, labels: string[] = [],
  override?: SceneType): SceneReading {
  if (override) {
    return {
      scene: override, confidence: 1, verdict: "CONFIRMED", scores: { [override]: 1 },
      reasons: ["manual override by operator"], metrics,
      occupancyPct: 0, occupancyState: "EMPTY",
    };
  }

  const labelSet = new Set(labels.map((label) => label.toLowerCase()));
  const scores: Partial<Record<SceneType, number>> = {};
  const reasons: string[] = [];

  const add = (scene: SceneType, amount: number, why: string) => {
    scores[scene] = Number(((scores[scene] ?? 0) + amount).toFixed(3));
    if (amount >= 0.12) reasons.push(`${scene}: ${why}`);
  };

  if (labelSet.has("traffic light") || labelSet.has("car") || labelSet.has("truck") || labelSet.has("bus")) {
    add("TRAFFIC_HIGHWAY", 0.42, `${[...labelSet].filter((l) => ["car", "truck", "bus", "traffic light"].includes(l)).join("/")} detected`);
  }
  if (metrics.horizontalEdgeBias > 0.45) add("TRAFFIC_HIGHWAY", 0.14, `horizontal edge bias ${metrics.horizontalEdgeBias}`);
  if (labelSet.has("motorcycle") || labelSet.has("bicycle")) add("TRAFFIC_HIGHWAY", 0.1, "two-wheelers present");

  if (metrics.greenShare > 0.06) add("OUTDOOR_NATURAL", 0.3, `green share ${(metrics.greenShare * 100).toFixed(1)}%`);
  if (metrics.blueShare > 0.16 && metrics.brightness > 0.4) {
    add("SEA_MARITIME", 0.34, `blue share ${(metrics.blueShare * 100).toFixed(1)}% with high brightness`);
  }
  if (metrics.blueShare > 0.1) add("OUTDOOR_NATURAL", 0.1, "sky/water blue present");

  if (metrics.warmShare > 0.08 && metrics.brightness > 0.3 && metrics.brightness < 0.72 && metrics.edgeDensity < 0.22) {
    add("HOME", 0.22, `warm interior palette ${(metrics.warmShare * 100).toFixed(1)}%`);
    add("RESTAURANT", 0.18, "warm interior palette consistent with dining");
    add("CLASSROOM", 0.12, "warm interior palette");
  }
  if (metrics.edgeDensity > 0.28 && metrics.horizontalEdgeBias > 0.5) {
    add("CLASSROOM", 0.16, `structured horizontal edges (${metrics.edgeDensity}) - desks/boards`);
    add("OFFICE", 0.16, "structured horizontal edges");
    add("ART_ARCHITECTURE", 0.12, "strong geometric structure");
  }
  if (metrics.brightness > 0.72 && metrics.saturation < 0.18) {
    add("HOSPITAL", 0.22, "bright, low-saturation clinical lighting");
    add("OFFICE", 0.14, "bright, low-saturation lighting");
  }
  if (labelSet.has("person")) add("CLASSROOM", 0.06, "people present");
  if (labelSet.has("bottle") || labelSet.has("cup")) {
    add("RESTAURANT", 0.24, "tableware detected (cup/bottle)");
  }
  if (labelSet.has("cone") || labelSet.has("traffic cone") || labelSet.has("excavator") || labelSet.has("forklift")) {
    add("CONSTRUCTION", 0.34, "site equipment detected");
  }
  if (metrics.fogIndex > 0.55) add("OUTDOOR_NATURAL", 0.1, `low contrast (fog index ${metrics.fogIndex})`);
  if (metrics.nightScore > 0.5) {
    add("POLICE_MILITARY", 0.08, `low-light scene (night score ${metrics.nightScore})`);
  }
  if (metrics.motionShare > 0.18) add("SPORTS_ARENA", 0.12, `high motion share ${(metrics.motionShare * 100).toFixed(0)}%`);

  const ranked = Object.entries(scores).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const best = ranked[0];
  if (!best || (best[1] ?? 0) < 0.2) {
    return {
      scene: "UNKNOWN", confidence: Number((best?.[1] ?? 0).toFixed(2)), verdict: "UNVERIFIED",
      scores, reasons: [...reasons, "no scene scored above 0.20"], metrics,
      occupancyPct: 0, occupancyState: "EMPTY",
    };
  }

  const runnerUp = ranked[1]?.[1] ?? 0;
  const confidence = Number(Math.min(0.97, (best[1] ?? 0)).toFixed(2));
  const verdict = confidence >= 0.55 && (best[1] ?? 0) - runnerUp >= 0.12 ? "CONFIRMED" : "PROBABLE";

  return {
    scene: best[0] as SceneType,
    confidence,
    verdict,
    scores,
    reasons: reasons.slice(0, 6),
    metrics,
    occupancyPct: 0,
    occupancyState: "EMPTY",
  };
}

/* ------------------------------------------- Section 10: weather and flora */

export interface WeatherReading {
  condition: "CLEAR" | "FOG" | "RAIN" | "DUST_STORM" | "NIGHT" | "OVERCAST" | "GLARE";
  confidence: number;
  visibility: "HIGH" | "MODERATE" | "LOW";
  windCue: "CALM" | "BREEZE" | "STRONG";
  reasons: string[];
}

export function classifyWeather(metrics: SceneMetrics, foliageMotion = 0): WeatherReading {
  const reasons: string[] = [];
  if (metrics.nightScore > 0.55) {
    reasons.push(`night score ${metrics.nightScore}`);
    return { condition: "NIGHT", confidence: Number(metrics.nightScore.toFixed(2)), visibility: "LOW", windCue: "CALM", reasons };
  }
  if (metrics.fogIndex > 0.62) {
    reasons.push(`contrast collapsed to ${metrics.contrast} (fog index ${metrics.fogIndex})`);
    if (metrics.saturation < 0.14 && metrics.warmShare > 0.1) {
      return { condition: "DUST_STORM", confidence: 0.6, visibility: "LOW", windCue: "STRONG", reasons: [...reasons, "low saturation with warm cast"] };
    }
    return { condition: "FOG", confidence: Number(metrics.fogIndex.toFixed(2)), visibility: "LOW", windCue: "CALM", reasons };
  }
  if (metrics.rainStreakScore > 0.35) {
    reasons.push(`vertical streak score ${metrics.rainStreakScore}`);
    return { condition: "RAIN", confidence: Number(Math.min(0.9, metrics.rainStreakScore).toFixed(2)), visibility: "MODERATE", windCue: foliageMotion > 0.2 ? "STRONG" : "BREEZE", reasons };
  }
  if (metrics.brightness > 0.86 && metrics.contrast < 0.16) {
    reasons.push(`blown highlights (brightness ${metrics.brightness})`);
    return { condition: "GLARE", confidence: 0.6, visibility: "MODERATE", windCue: "CALM", reasons };
  }
  if (metrics.saturation < 0.16 && metrics.brightness > 0.5) {
    reasons.push("flat, desaturated sky");
    return { condition: "OVERCAST", confidence: 0.55, visibility: "MODERATE", windCue: "CALM", reasons };
  }
  reasons.push(`contrast ${metrics.contrast}, saturation ${metrics.saturation}`);
  return { condition: "CLEAR", confidence: 0.6, visibility: "HIGH", windCue: foliageMotion > 0.35 ? "BREEZE" : "CALM", reasons };
}

export interface FloraReading {
  greenCoveragePct: number;
  freshness: "FRESH" | "WILTING" | "ARTIFICIAL" | typeof UNVERIFIED;
  dominantFlowerColour: string;
  swayScore: number;
  verdict: "CONFIRMED" | "PROBABLE" | "UNVERIFIED";
  needsModel: string[];
}

export function analyseFlora(data: Uint8ClampedArray, width: number, height: number,
  swayScore = 0): FloraReading {
  let greenPixels = 0;
  let vivid = 0;
  let total = 0;
  const flowerHues: Record<string, number> = { red: 0, yellow: 0, pink: 0, white: 0, purple: 0, orange: 0 };

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const index = (y * width + x) * 4;
      const r = data[index]!;
      const g = data[index + 1]!;
      const b = data[index + 2]!;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const value = max / 255;
      const sat = max === 0 ? 0 : (max - min) / max;
      total += 1;

      let hue = 0;
      if (max !== min) {
        const delta = max - min;
        if (max === r) hue = 60 * (((g - b) / delta) % 6);
        else if (max === g) hue = 60 * ((b - r) / delta + 2);
        else hue = 60 * ((r - g) / delta + 4);
        if (hue < 0) hue += 360;
      }

      if (sat > 0.22 && value > 0.16 && hue > 70 && hue < 170) {
        greenPixels += 1;
        // Wilting foliage desaturates toward yellow-brown.
        if (hue > 70 && hue < 100 && sat < 0.4) vivid += 1;
      }
      if (sat > 0.45 && value > 0.4) {
        if (hue <= 12 || hue >= 345) flowerHues.red! += 1;
        else if (hue <= 45) flowerHues.orange! += 1;
        else if (hue <= 68) flowerHues.yellow! += 1;
        else if (hue <= 200) vivid += 0;
        else if (hue <= 290) flowerHues.purple! += 1;
        else flowerHues.pink! += 1;
      }
      if (sat < 0.12 && value > 0.85) flowerHues.white! += 1;
    }
  }

  const coverage = total ? (greenPixels / total) * 100 : 0;
  const dominant = Object.entries(flowerHues).sort((a, b) => b[1] - a[1])[0];
  const flowerShare = total ? (dominant?.[1] ?? 0) / total : 0;

  let freshness: FloraReading["freshness"] = UNVERIFIED;
  if (coverage > 3) {
    const wiltRatio = greenPixels > 0 ? vivid / greenPixels : 0;
    freshness = wiltRatio > 0.45 ? "WILTING" : "FRESH";
  }

  return {
    greenCoveragePct: Number(coverage.toFixed(2)),
    freshness,
    dominantFlowerColour: flowerShare > 0.005 && dominant ? dominant[0] : "none detected",
    swayScore: Number(swayScore.toFixed(3)),
    verdict: coverage > 3 ? "PROBABLE" : "UNVERIFIED",
    needsModel: ["A plant classifier (SpeciesNet/flora model) is required for taxon-level identification"],
  };
}

/* ------------------------------------------------- Section 10: escalators */

/**
 * Moving-stairs / escalator detection: strong horizontal step edges whose
 * vertical position drifts steadily over time.
 */
export function detectMovingStructure(history: { edgeRows: number[]; t: number }[]): {
  detected: boolean;
  direction: "UP" | "DOWN" | "STATIC";
  confidence: number;
  reasons: string[];
} {
  if (history.length < 6) {
    return { detected: false, direction: "STATIC", confidence: 0, reasons: ["insufficient history"] };
  }
  const centroidOf = (rows: number[]) => {
    let weighted = 0;
    let total = 0;
    rows.forEach((value, index) => { weighted += value * index; total += value; });
    return total > 0 ? weighted / total : -1;
  };
  const centroids = history.map((frame) => centroidOf(frame.edgeRows)).filter((value) => value >= 0);
  if (centroids.length < 5) {
    return { detected: false, direction: "STATIC", confidence: 0, reasons: ["no usable edge rows"] };
  }
  let drift = 0;
  for (let i = 1; i < centroids.length; i += 1) drift += centroids[i]! - centroids[i - 1]!;
  const duration = Math.max(0.1, (history[history.length - 1]!.t - history[0]!.t) / 1000);
  const rate = drift / duration;
  const detected = Math.abs(rate) > 2.5;
  return {
    detected,
    direction: !detected ? "STATIC" : rate > 0 ? "DOWN" : "UP",
    confidence: Number(Math.min(0.95, Math.abs(rate) / 12).toFixed(2)),
    reasons: [`edge centroid drift ${rate.toFixed(1)} rows/s over ${duration.toFixed(1)}s`],
  };
}

/* --------------------------------------------------- Section 9: dining timers */

export type TableState = "FREE" | "READY" | "WAITING" | "EATING" | "IDLE" | "CLEARING";

export interface DiningTimer {
  tableId: string;
  seatId: string;
  state: TableState;
  guests: number;
  waitingSeconds: number;
  diningSeconds: number;
  seatedAt: number | null;
  departedAt: number | null;
  alert: "none" | "amber" | "red";
  alertReason: string;
}

/**
 * Per-seat state machine driven by real detections.
 *
 *   FREE     no occupant in the seat ROI
 *   READY    occupant seated, no food object yet -> waiting timer runs
 *   WAITING  waiting past the threshold -> amber alert
 *   EATING   food/drink object present at the table -> dining timer runs
 *   IDLE     occupied but no activity for a long period
 *   CLEARING occupants left, table needs reset
 */
export function updateDiningTable(previous: DiningTimer | null, input: {
  tableId: string;
  seatId: string;
  occupied: boolean;
  foodPresent: boolean;
  guestEmergency: boolean;
  emergencyType?: string;
  waitThresholdSeconds: number;
  idleThresholdSeconds?: number;
  now?: number;
}): DiningTimer {
  const now = input.now ?? Date.now();
  const base: DiningTimer = previous ?? {
    tableId: input.tableId, seatId: input.seatId, state: "FREE", guests: 0,
    waitingSeconds: 0, diningSeconds: 0, seatedAt: null, departedAt: null,
    alert: "none", alertReason: "",
  };

  const idleThreshold = input.idleThresholdSeconds ?? 1800;
  const next: DiningTimer = { ...base, tableId: input.tableId, seatId: input.seatId };

  if (input.guestEmergency) {
    next.alert = "red";
    next.alertReason = `Guest emergency: ${input.emergencyType ?? "fall or distress posture"}`;
    return next;
  }

  if (!input.occupied) {
    if (base.state !== "FREE" && base.seatedAt) {
      next.state = "CLEARING";
      next.departedAt = now;
      next.alertReason = "Guests departed - table needs clearing";
      next.alert = "none";
      next.guests = 0;
      return next;
    }
    next.state = "FREE";
    next.guests = 0;
    next.seatedAt = null;
    next.waitingSeconds = 0;
    next.diningSeconds = 0;
    next.alert = "none";
    next.alertReason = "";
    return next;
  }

  next.guests = Math.max(1, base.guests || 1);
  if (!base.seatedAt) {
    next.seatedAt = now;
    next.state = "READY";
    next.waitingSeconds = 0;
    next.diningSeconds = 0;
    next.alertReason = "Guest seated - waiting timer started";
    return next;
  }

  const elapsed = Math.max(0, Math.round((now - base.seatedAt) / 1000));
  if (input.foodPresent) {
    next.state = "EATING";
    next.waitingSeconds = base.waitingSeconds;
    next.diningSeconds = elapsed - base.waitingSeconds;
    next.alert = "none";
    next.alertReason = `Dining for ${next.diningSeconds}s`;
    if (next.diningSeconds > idleThreshold) {
      next.state = "IDLE";
      next.alert = "amber";
      next.alertReason = `Table idle for ${Math.round(next.diningSeconds / 60)} min - check on guests`;
    }
    return next;
  }

  next.state = elapsed > input.waitThresholdSeconds ? "WAITING" : "READY";
  next.waitingSeconds = elapsed;
  next.diningSeconds = 0;
  if (next.state === "WAITING") {
    next.alert = "amber";
    next.alertReason = `Waiting ${Math.round(elapsed / 60)} min ${elapsed % 60}s - exceeds ${Math.round(input.waitThresholdSeconds / 60)} min threshold`;
  } else {
    next.alert = "none";
    next.alertReason = `Waiting ${elapsed}s`;
  }
  return next;
}

/* --------------------------------------------------- Section 8: species data */

export interface SpeciesDossier {
  taxon: string;
  commonName: string;
  scientificName: string;
  group: "mammal" | "bird" | "reptile" | "amphibian" | "insect" | "marine" | "plant" | "unknown";
  environment: "terrestrial" | "aerial" | "aquatic" | "underwater";
  sizeClass: "SMALL" | "MEDIUM" | "LARGE";
  habitat: string;
  behaviour: string;
  conservationNote: string;
}

/** Reference dossier for common taxa; anything outside it is UNIQUE/UNKNOWN. */
export const SPECIES_DOSSIERS: Record<string, SpeciesDossier> = {
  dog: { taxon: "dog", commonName: "Domestic dog", scientificName: "Canis lupus familiaris", group: "mammal", environment: "terrestrial", sizeClass: "MEDIUM", habitat: "Domestic, urban and rural worldwide", behaviour: "Pack or solitary; barking, chasing, guarding", conservationNote: "Domesticated" },
  cat: { taxon: "cat", commonName: "Domestic cat", scientificName: "Felis catus", group: "mammal", environment: "terrestrial", sizeClass: "SMALL", habitat: "Domestic and feral, worldwide", behaviour: "Solitary hunter; stalking and pouncing", conservationNote: "Domesticated" },
  cow: { taxon: "cow", commonName: "Cattle", scientificName: "Bos taurus", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Pasture and feedlots", behaviour: "Herd grazing; road-crossing risk", conservationNote: "Livestock" },
  horse: { taxon: "horse", commonName: "Horse", scientificName: "Equus ferus caballus", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Pasture, roads, equestrian sites", behaviour: "Herd; flight response to traffic", conservationNote: "Domesticated" },
  sheep: { taxon: "sheep", commonName: "Sheep", scientificName: "Ovis aries", group: "mammal", environment: "terrestrial", sizeClass: "MEDIUM", habitat: "Grazing land", behaviour: "Flocking; stray onto carriageways", conservationNote: "Livestock" },
  elephant: { taxon: "elephant", commonName: "Elephant", scientificName: "Elephas maximus / Loxodonta", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Forest, savanna, agricultural edges", behaviour: "Herd movement; crop raiding, road crossings", conservationNote: "Endangered / Vulnerable" },
  bear: { taxon: "bear", commonName: "Bear", scientificName: "Ursus spp.", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Forest and montane regions", behaviour: "Solitary; foraging, human-conflict risk", conservationNote: "Vulnerable" },
  deer: { taxon: "deer", commonName: "Deer", scientificName: "Cervidae", group: "mammal", environment: "terrestrial", sizeClass: "MEDIUM", habitat: "Woodland edges, highways", behaviour: "Crepuscular; major vehicle-collision risk", conservationNote: "Varies by species" },
  bird: { taxon: "bird", commonName: "Bird (unspecified)", scientificName: "Aves", group: "bird", environment: "aerial", sizeClass: "SMALL", habitat: "All habitats", behaviour: "Flight, perching, foraging", conservationNote: "Species-level ID needs BirdNET" },
  zebra: { taxon: "zebra", commonName: "Zebra", scientificName: "Equus quagga", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Savanna grassland", behaviour: "Herd grazing, migration", conservationNote: "Near threatened" },
  giraffe: { taxon: "giraffe", commonName: "Giraffe", scientificName: "Giraffa camelopardalis", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Savanna woodland", behaviour: "Browser; loose herds", conservationNote: "Vulnerable" },
  lion: { taxon: "lion", commonName: "Lion", scientificName: "Panthera leo", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Savanna, grassland", behaviour: "Pride hunting: stalk, chase, pounce, suffocate prey", conservationNote: "Vulnerable" },
  tiger: { taxon: "tiger", commonName: "Tiger", scientificName: "Panthera tigris", group: "mammal", environment: "terrestrial", sizeClass: "LARGE", habitat: "Tropical forest, mangrove", behaviour: "Ambush predator: stalk, pounce, bite neck", conservationNote: "Endangered" },
  monkey: { taxon: "monkey", commonName: "Monkey", scientificName: "Primates", group: "mammal", environment: "terrestrial", sizeClass: "SMALL", habitat: "Forest, urban edges", behaviour: "Troop foraging; snatching behaviour in towns", conservationNote: "Varies" },
  snake: { taxon: "snake", commonName: "Snake", scientificName: "Serpentes", group: "reptile", environment: "terrestrial", sizeClass: "SMALL", habitat: "Grass, rock, water edges", behaviour: "Ambush or active hunting; basking", conservationNote: "Varies; many venomous" },
  fish: { taxon: "fish", commonName: "Fish (unspecified)", scientificName: "Actinopterygii", group: "marine", environment: "underwater", sizeClass: "SMALL", habitat: "Fresh and marine water", behaviour: "Schooling", conservationNote: "Species ID needs a marine model" },
  shark: { taxon: "shark", commonName: "Shark", scientificName: "Selachimorpha", group: "marine", environment: "underwater", sizeClass: "LARGE", habitat: "Coastal and open ocean", behaviour: "Patrol, ambush; swimmer-risk assessment", conservationNote: "Many species threatened" },
  dolphin: { taxon: "dolphin", commonName: "Dolphin", scientificName: "Delphinidae", group: "marine", environment: "underwater", sizeClass: "MEDIUM", habitat: "Coastal and pelagic", behaviour: "Pod travel, bow-riding, cooperative hunting", conservationNote: "Protected in most waters" },
  whale: { taxon: "whale", commonName: "Whale", scientificName: "Cetacea", group: "marine", environment: "underwater", sizeClass: "LARGE", habitat: "Open ocean", behaviour: "Breaching, migration; vessel-strike risk", conservationNote: "Protected" },
  turtle: { taxon: "turtle", commonName: "Sea turtle", scientificName: "Chelonioidea", group: "marine", environment: "underwater", sizeClass: "MEDIUM", habitat: "Reef, seagrass, open water", behaviour: "Grazing, nesting migration", conservationNote: "Endangered" },
  jellyfish: { taxon: "jellyfish", commonName: "Jellyfish", scientificName: "Medusozoa", group: "marine", environment: "underwater", sizeClass: "SMALL", habitat: "Pelagic", behaviour: "Drift, bloom formation", conservationNote: "Bloom indicator species" },
  coral: { taxon: "coral", commonName: "Coral", scientificName: "Anthozoa", group: "marine", environment: "underwater", sizeClass: "SMALL", habitat: "Reef", behaviour: "Sessile; bleaching indicator", conservationNote: "Reef health indicator" },
  crab: { taxon: "crab", commonName: "Crustacean", scientificName: "Crustacea", group: "marine", environment: "underwater", sizeClass: "SMALL", habitat: "Reef, sediment, shore", behaviour: "Scavenging, burrowing", conservationNote: "Varies" },
  butterfly: { taxon: "butterfly", commonName: "Butterfly", scientificName: "Lepidoptera", group: "insect", environment: "aerial", sizeClass: "SMALL", habitat: "Meadow, garden", behaviour: "Nectaring, migratory flights", conservationNote: "Pollinator indicator" },
  tree: { taxon: "tree", commonName: "Tree", scientificName: "Magnoliopsida", group: "plant", environment: "terrestrial", sizeClass: "LARGE", habitat: "Forest, urban", behaviour: "Sway in wind; falling-branch risk", conservationNote: "Varies" },
};

export interface SpeciesResult {
  dossier: SpeciesDossier | null;
  unique: boolean;
  verdict: "CONFIRMED" | "PROBABLE" | "UNVERIFIED";
  confidence: number;
  label: string;
  needsModel: string[];
}

/**
 * Routes a detector label to a dossier. Anything not in the reference set is
 * flagged UNIQUE/UNKNOWN so it is auto-captured with photo, sketch, audio and
 * coordinates for later expert review - never silently labelled.
 */
export function resolveSpecies(label: string, confidence: number): SpeciesResult {
  const key = label.trim().toLowerCase();
  const dossier = SPECIES_DOSSIERS[key] ?? null;
  const needsModel: string[] = [];

  if (dossier) {
    if (dossier.group === "bird" && key === "bird") {
      needsModel.push("BirdNET for species-level identification from song or plumage");
    }
    if (dossier.group === "marine") {
      needsModel.push("A marine classifier for species-level identification underwater");
    }
    return {
      dossier,
      unique: false,
      verdict: confidence >= 0.62 ? "PROBABLE" : "UNVERIFIED",
      confidence,
      label: dossier.commonName,
      needsModel,
    };
  }

  return {
    dossier: null,
    unique: true,
    verdict: "UNVERIFIED",
    confidence,
    label: `Not identified (${label || "no label"})`,
    needsModel: ["MegaDetector + SpeciesNet routing, or expert review of the captured evidence"],
  };
}
