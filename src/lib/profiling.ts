/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Section 5 + 11 - human profiling, forensic pencil sketch and in-camera OCR
 * translation overlay.
 *
 * Honesty rule (Section 1): anything that needs a trained face model - gender,
 * age, eye colour, hair, face shape, lenses, makeup - is reported as
 * `UNVERIFIED` unless a model is bound. What IS measured here is genuinely
 * measured from pixels: clothing colours, coverage, silhouette proportions,
 * height from a calibrated ground plane, gait from the track trail, and the
 * pencil sketch, which is a real image transform.
 */

export type Verdict = string; // "UNVERIFIED" until a model or operator confirms

export const UNVERIFIED: Verdict = "UNVERIFIED";

export interface OutfitAnalysis {
  topColour: string;
  topHex: string;
  bottomColour: string;
  bottomHex: string;
  footwearColour: string;
  headCovering: string;
  winterAttire: string[];
  reflectiveBands: number;
  coveragePct: number;
}

export interface GaitAnalysis {
  stridePxPerSecond: number;
  cadenceStepsPerMinute: number;
  posture: "UPRIGHT" | "LEANING" | "CROUCHED" | "HORIZONTAL" | Verdict;
  lateralSwayDeg: number;
  abnormal: boolean;
  abnormalReason: string;
  samples: number;
}

export interface HumanProfileResult {
  subjectLabel: string;
  gender: Verdict;
  ageGroup: Verdict;
  ageRange: string;
  role: string;
  heightCm: number;
  heightFtIn: string;
  outfit: OutfitAnalysis;
  eyeColor: Verdict;
  hairStyle: Verdict;
  faceShape: Verdict;
  glasses: Verdict;
  faceMask: Verdict;
  makeupCue: Verdict;
  lensCue: Verdict;
  gait: GaitAnalysis;
  unverified: string[];
  confidence: Record<string, number>;
  needsModel: string[];
}

/* ------------------------------------------------------------------ colour */

const COLOUR_NAMES: { name: string; test: (h: number, s: number, v: number) => boolean }[] = [
  { name: "black", test: (_h, _s, v) => v < 0.16 },
  { name: "white", test: (_h, s, v) => s < 0.14 && v > 0.82 },
  { name: "grey", test: (_h, s, v) => s < 0.16 && v >= 0.16 && v <= 0.82 },
  { name: "red", test: (h, s, v) => s > 0.45 && v > 0.3 && (h <= 12 || h >= 345) },
  { name: "orange", test: (h, s, v) => s > 0.5 && v > 0.45 && h > 12 && h <= 32 },
  { name: "amber", test: (h, s, v) => s > 0.45 && v > 0.5 && h > 32 && h <= 48 },
  { name: "yellow", test: (h, s, v) => s > 0.35 && v > 0.55 && h > 48 && h <= 66 },
  { name: "lime", test: (h, s, v) => s > 0.3 && v > 0.55 && h > 66 && h <= 92 },
  { name: "green", test: (h, s, v) => s > 0.25 && v > 0.25 && h > 92 && h <= 155 },
  { name: "teal", test: (h, s, v) => s > 0.25 && v > 0.3 && h > 155 && h <= 190 },
  { name: "cyan", test: (h, s, v) => s > 0.25 && v > 0.4 && h > 190 && h <= 205 },
  { name: "blue", test: (h, s, v) => s > 0.25 && v > 0.2 && h > 205 && h <= 250 },
  { name: "violet", test: (h, s, v) => s > 0.25 && v > 0.2 && h > 250 && h <= 290 },
  { name: "magenta", test: (h, s, v) => s > 0.3 && v > 0.25 && h > 290 && h <= 325 },
  { name: "pink", test: (h, s, v) => s > 0.18 && v > 0.6 && h > 325 && h <= 345 },
  { name: "brown", test: (h, s, v) => s > 0.25 && v > 0.16 && v <= 0.5 && h > 12 && h <= 45 },
  { name: "skin", test: (h, s, v) => s > 0.18 && s < 0.6 && v > 0.35 && h > 8 && h <= 32 },
];

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  let hue = 0;
  if (delta > 0) {
    if (max === rn) hue = 60 * (((gn - bn) / delta) % 6);
    else if (max === gn) hue = 60 * ((bn - rn) / delta + 2);
    else hue = 60 * ((rn - gn) / delta + 4);
  }
  if (hue < 0) hue += 360;
  return [hue, max === 0 ? 0 : delta / max, max];
}

export function dominantColour(data: Uint8ClampedArray, width: number, height: number,
  region: { x0: number; y0: number; x1: number; y1: number }): { name: string; hex: string; share: number } {
  const px = Math.max(0, Math.floor(region.x0 * width));
  const py = Math.max(0, Math.floor(region.y0 * height));
  const pw = Math.max(1, Math.floor((region.x1 - region.x0) * width));
  const ph = Math.max(1, Math.floor((region.y1 - region.y0) * height));
  const counts = new Map<string, { count: number; r: number; g: number; b: number }>();
  let total = 0;

  for (let y = py; y < Math.min(height, py + ph); y += 2) {
    for (let x = px; x < Math.min(width, px + pw); x += 2) {
      const index = (y * width + x) * 4;
      const r = data[index]!;
      const g = data[index + 1]!;
      const b = data[index + 2]!;
      const [h, s, v] = rgbToHsv(r, g, b);
      const match = COLOUR_NAMES.find((entry) => entry.test(h, s, v));
      const name = match?.name ?? "unknown";
      const bucket = counts.get(name) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      counts.set(name, bucket);
      total += 1;
    }
  }

  if (!total) return { name: "unknown", hex: "#000000", share: 0 };
  const best = Array.from(counts.entries()).sort((a, b) => b[1].count - a[1].count)[0]!;
  const average = best[1];
  const hex = `#${[average.r / average.count, average.g / average.count, average.b / average.count]
    .map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
  return { name: best[0], hex, share: Number((average.count / total).toFixed(3)) };
}

function reflectiveBands(data: Uint8ClampedArray, width: number, height: number,
  region: { x0: number; y0: number; x1: number; y1: number }): number {
  const px = Math.max(0, Math.floor(region.x0 * width));
  const py = Math.max(0, Math.floor(region.y0 * height));
  const pw = Math.max(1, Math.floor((region.x1 - region.x0) * width));
  const ph = Math.max(1, Math.floor((region.y1 - region.y0) * height));
  // Count horizontal runs of very bright, low-saturation pixels: hi-vis tape.
  let bands = 0;
  for (let y = py; y < Math.min(height, py + ph); y += 2) {
    let run = 0;
    for (let x = px; x < Math.min(width, px + pw); x += 1) {
      const index = (y * width + x) * 4;
      const [h, s, v] = rgbToHsv(data[index]!, data[index + 1]!, data[index + 2]!);
      void h;
      if (s < 0.2 && v > 0.78) run += 1;
      else {
        if (run >= 6) bands += 1;
        run = 0;
      }
    }
    if (run >= 6) bands += 1;
  }
  return bands;
}

/* ------------------------------------------------------------------ outfit */

export function analyseOutfit(data: Uint8ClampedArray, width: number, height: number,
  box: { x: number; y: number; w: number; h: number }): OutfitAnalysis {
  const region = (x0: number, y0: number, x1: number, y1: number) => ({
    x0: box.x + box.w * x0,
    y0: box.y + box.h * y0,
    x1: box.x + box.w * x1,
    y1: box.y + box.h * y1,
  });

  const head = dominantColour(data, width, height, region(0.22, 0.0, 0.78, 0.16));
  const torso = dominantColour(data, width, height, region(0.14, 0.24, 0.86, 0.55));
  const lower = dominantColour(data, width, height, region(0.2, 0.55, 0.8, 0.86));
  const feet = dominantColour(data, width, height, region(0.22, 0.86, 0.78, 1.0));
  const bands = reflectiveBands(data, width, height, region(0.12, 0.26, 0.88, 0.58));

  const winter: string[] = [];
  if (torso.name === "black" || torso.name === "brown" || torso.name === "grey") winter.push("heavy top");
  if (head.name !== "skin" && head.name !== "unknown") winter.push("head covering");
  const skinShare =
    (dominantColour(data, width, height, region(0.0, 0.3, 0.14, 0.6)).name === "skin" ? 0 : 1) +
    (dominantColour(data, width, height, region(0.86, 0.3, 1.0, 0.6)).name === "skin" ? 0 : 1);
  if (skinShare === 0) winter.push("long sleeves");

  const coverage = Math.round(
    (1 - Math.min(1, (head.share > 0.5 && head.name === "skin" ? 0.08 : 0) + (skinShare === 2 ? 0.12 : 0))) * 100,
  );

  return {
    topColour: torso.name,
    topHex: torso.hex,
    bottomColour: lower.name,
    bottomHex: lower.hex,
    footwearColour: feet.name,
    headCovering: head.name === "skin" ? "none detected" : `${head.name} covering`,
    winterAttire: winter,
    reflectiveBands: bands,
    coveragePct: coverage,
  };
}

/* ------------------------------------------------------------------ height */

/**
 * Height from a calibrated ground plane. Without calibration this returns 0 and
 * reports UNVERIFIED rather than inventing a number.
 */
export function estimateHeight(params: {
  boxHeightPx: number;
  footY: number;
  /** metres per pixel at the subject's foot row (from the homography). */
  meterPerPixelAtFoot?: number;
  /** alternative: a reference object of known height in the same frame. */
  referencePx?: number;
  referenceMetres?: number;
}): { cm: number; ftIn: string; method: string; verified: boolean } {
  const { boxHeightPx, meterPerPixelAtFoot, referencePx, referenceMetres } = params;
  if (boxHeightPx <= 0) {
    return { cm: 0, ftIn: UNVERIFIED, method: "none", verified: false };
  }

  let metres = 0;
  let method = "none";
  if (referencePx && referenceMetres && referencePx > 0) {
    metres = (boxHeightPx / referencePx) * referenceMetres;
    method = "reference object";
  } else if (meterPerPixelAtFoot && meterPerPixelAtFoot > 0) {
    metres = boxHeightPx * meterPerPixelAtFoot;
    method = "homography ground plane";
  }

  if (metres <= 0.3 || metres > 2.6) {
    return { cm: 0, ftIn: UNVERIFIED, method: method === "none" ? "uncalibrated" : "out of range", verified: false };
  }

  const cm = Math.round(metres * 100);
  const feet = Math.floor(cm / 30.48);
  const inches = Math.round((cm - feet * 30.48) / 2.54);
  return { cm, ftIn: `${feet}'${inches}"`, method, verified: true };
}

/* -------------------------------------------------------------------- gait */

export function analyseGait(trail: { x: number; y: number; t: number }[],
  boxHeightPx: number): GaitAnalysis {
  if (trail.length < 5) {
    return {
      stridePxPerSecond: 0, cadenceStepsPerMinute: 0, posture: UNVERIFIED,
      lateralSwayDeg: 0, abnormal: false, abnormalReason: "insufficient track history", samples: trail.length,
    };
  }

  let path = 0;
  let sway = 0;
  const verticalDeltas: number[] = [];
  for (let i = 1; i < trail.length; i += 1) {
    const previous = trail[i - 1]!;
    const current = trail[i]!;
    path += Math.hypot(current.x - previous.x, current.y - previous.y);
    const dy = current.y - previous.y;
    verticalDeltas.push(dy);
    sway += Math.abs(dy);
  }
  const duration = Math.max(0.05, (trail[trail.length - 1]!.t - trail[0]!.t) / 1000);
  const speed = path / duration;

  // Step cadence from vertical bob: walking produces a periodic y oscillation.
  let crossings = 0;
  for (let i = 2; i < verticalDeltas.length; i += 1) {
    if (Math.sign(verticalDeltas[i]!) !== Math.sign(verticalDeltas[i - 1]!) &&
        Math.abs(verticalDeltas[i]!) > 0.6) crossings += 1;
  }
  const cadence = Math.round((crossings / Math.max(0.2, duration)) * 30);

  const first = trail[0]!;
  const last = trail[trail.length - 1]!;
  const horizontal = Math.abs(last.x - first.x);
  const vertical = Math.abs(last.y - first.y);
  const lean = horizontal > 1e-6 ? Math.abs(Math.atan2(vertical, horizontal) * (180 / Math.PI)) : 0;

  const aspect = boxHeightPx > 0 ? path / boxHeightPx : 0;
  void aspect;

  let posture: GaitAnalysis["posture"] = "UPRIGHT";
  let abnormal = false;
  let reason = "";
  if (cadence > 0 && cadence < 40 && speed > 12) {
    abnormal = true;
    reason = `slow cadence (${cadence}/min) with high translation - possible limping or shuffling`;
  } else if (sway / Math.max(1, verticalDeltas.length) > 4) {
    abnormal = true;
    reason = "excessive vertical sway - unsteady or uneven gait";
  } else if (lean > 32) {
    posture = "LEANING";
    abnormal = true;
    reason = `trajectory leans ${lean.toFixed(0)}deg from horizontal`;
  }

  return {
    stridePxPerSecond: Number(speed.toFixed(1)),
    cadenceStepsPerMinute: cadence,
    posture,
    lateralSwayDeg: Number(lean.toFixed(1)),
    abnormal,
    abnormalReason: reason,
    samples: trail.length,
  };
}

/* ------------------------------------------------------------ pencil sketch */

/**
 * Forensic pencil sketch in the browser.
 *
 * Mirrors cv2.pencilSketch: invert, blur heavily, then colour-dodge blend so the
 * result is a graphite-style line drawing. Implemented with canvas filters and a
 * manual dodge pass - no external library, works offline.
 */
export function pencilSketch(source: HTMLCanvasElement | HTMLImageElement | HTMLVideoElement,
  outputWidth = 720): string | null {
  const natural = "naturalWidth" in source ? source.naturalWidth : source.width;
  const naturalHeight = "naturalHeight" in source ? source.naturalHeight : source.height;
  if (!natural || !naturalHeight) return null;

  const width = outputWidth;
  const height = Math.round((naturalHeight / natural) * width);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(source, 0, 0, width, height);
  let image: ImageData;
  try {
    image = ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
  const data = image.data;

  // Grayscale, then inverted copy.
  const gray = new Float32Array(width * height);
  const inverted = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const luminance = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
    gray[p] = luminance;
    inverted[p] = 255 - luminance;
  }

  // Gaussian-ish blur of the inverted image (three box passes approximate it).
  const blurRadius = Math.max(6, Math.round(width * 0.028));
  let blurred = boxBlur(inverted, width, height, blurRadius);
  blurred = boxBlur(blurred, width, height, blurRadius);
  blurred = boxBlur(blurred, width, height, Math.max(2, Math.round(blurRadius / 3)));

  // Colour dodge: out = gray * 256 / (256 - blurred), clipped. This is exactly
  // the blend OpenCV uses, so strokes appear where gradients are strong.
  const out = ctx.createImageData(width, height);
  for (let p = 0, i = 0; p < gray.length; p += 1, i += 4) {
    const denominator = 256 - blurred[p]!;
    const value = denominator <= 1 ? 255 : Math.min(255, (gray[p]! * 256) / denominator);
    // Slight contrast lift so the drawing reads as pencil on paper.
    const lifted = Math.min(255, Math.max(0, (value - 128) * 1.18 + 138));
    out.data[i] = lifted;
    out.data[i + 1] = lifted;
    out.data[i + 2] = lifted;
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  return canvas.toDataURL("image/jpeg", 0.86);
}

function boxBlur(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  const temporary = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  const span = radius * 2 + 1;

  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) sum += input[y * width + Math.min(width - 1, Math.max(0, x))]!;
    for (let x = 0; x < width; x += 1) {
      temporary[y * width + x] = sum / span;
      sum -= input[y * width + Math.max(0, x - radius)]!;
      sum += input[y * width + Math.min(width - 1, x + radius + 1)]!;
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) sum += temporary[Math.min(height - 1, Math.max(0, y)) * width + x]!;
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum / span;
      sum -= temporary[Math.max(0, y - radius) * width + x]!;
      sum += temporary[Math.min(height - 1, y + radius + 1) * width + x]!;
    }
  }
  return output;
}

/* ------------------------------------------------- demographics honesty gate */

/**
 * Fields that require a trained face/demographic model. They are NEVER inferred
 * from colour or silhouette, because doing so would fabricate personal
 * attributes - the one thing Section 1 explicitly forbids.
 */
export const MODEL_GATED_FIELDS = [
  "gender", "ageGroup", "ageRange", "eyeColor", "hairStyle",
  "faceShape", "glasses", "faceMask", "makeupCue", "lensCue",
] as const;

export function gatedProfile(partial: {
  subjectLabel?: string;
  role?: string;
  height?: { cm: number; ftIn: string; method: string; verified: boolean };
  outfit?: OutfitAnalysis;
  gait?: GaitAnalysis;
  modelOutputs?: Partial<Record<(typeof MODEL_GATED_FIELDS)[number], { value: string; confidence: number }>>;
}): HumanProfileResult {
  const modelOutputs = partial.modelOutputs ?? {};
  const resolve = (field: (typeof MODEL_GATED_FIELDS)[number]): { value: string; confidence: number } => {
    const supplied = modelOutputs[field];
    return supplied && supplied.confidence >= 0.55
      ? { value: supplied.value, confidence: supplied.confidence }
      : { value: UNVERIFIED, confidence: supplied?.confidence ?? 0 };
  };

  const gender = resolve("gender");
  const ageGroup = resolve("ageGroup");
  const ageRange = resolve("ageRange");
  const eyeColor = resolve("eyeColor");
  const hairStyle = resolve("hairStyle");
  const faceShape = resolve("faceShape");
  const glasses = resolve("glasses");
  const faceMask = resolve("faceMask");
  const makeupCue = resolve("makeupCue");
  const lensCue = resolve("lensCue");

  const unverified = MODEL_GATED_FIELDS.filter((field) => resolve(field).value === UNVERIFIED);
  const height = partial.height ?? { cm: 0, ftIn: UNVERIFIED, method: "uncalibrated", verified: false };

  return {
    subjectLabel: partial.subjectLabel ?? "Unknown subject",
    gender: gender.value,
    ageGroup: ageGroup.value,
    ageRange: ageRange.value === UNVERIFIED ? "" : ageRange.value,
    role: partial.role ?? "visitor",
    heightCm: height.cm,
    heightFtIn: height.ftIn,
    outfit: partial.outfit ?? {
      topColour: UNVERIFIED, topHex: "", bottomColour: UNVERIFIED, bottomHex: "",
      footwearColour: UNVERIFIED, headCovering: UNVERIFIED, winterAttire: [],
      reflectiveBands: 0, coveragePct: 0,
    },
    eyeColor: eyeColor.value,
    hairStyle: hairStyle.value,
    faceShape: faceShape.value,
    glasses: glasses.value,
    faceMask: faceMask.value,
    makeupCue: makeupCue.value,
    lensCue: lensCue.value,
    gait: partial.gait ?? {
      stridePxPerSecond: 0, cadenceStepsPerMinute: 0, posture: UNVERIFIED,
      lateralSwayDeg: 0, abnormal: false, abnormalReason: "", samples: 0,
    },
    unverified,
    confidence: Object.fromEntries(MODEL_GATED_FIELDS.map((field) => [field, resolve(field).confidence])),
    needsModel: unverified.length
      ? ["Bind a face-attribute model (MediaPipe FaceMesh / InsightFace) to resolve: " + unverified.join(", ")]
      : height.verified
        ? []
        : ["Calibrate the ground plane (homography or a reference object) to resolve height."],
  };
}

/* -------------------------------------------------- Section 11: OCR overlay */

export interface OcrOverlay {
  text: string;
  translation: string;
  direction: "ltr" | "rtl";
  language: string;
  confidence: number;
  verdict: "CONFIRMED" | "UNVERIFIED";
}

const RTL_LANGUAGES = new Set(["ar", "ur", "fa", "he", "ps", "sd", "yi"]);

export function textDirection(language: string): "ltr" | "rtl" {
  const code = language.toLowerCase().slice(0, 2);
  return RTL_LANGUAGES.has(code) ? "rtl" : "ltr";
}

export const SUPPORTED_LANGUAGES = [
  { code: "en", name: "English", direction: "ltr" },
  { code: "ur", name: "Urdu", direction: "rtl" },
  { code: "ar", name: "Arabic", direction: "rtl" },
  { code: "fa", name: "Persian", direction: "rtl" },
  { code: "he", name: "Hebrew", direction: "rtl" },
  { code: "hi", name: "Hindi", direction: "ltr" },
  { code: "bn", name: "Bengali", direction: "ltr" },
  { code: "zh", name: "Chinese", direction: "ltr" },
  { code: "ja", name: "Japanese", direction: "ltr" },
  { code: "ko", name: "Korean", direction: "ltr" },
  { code: "es", name: "Spanish", direction: "ltr" },
  { code: "fr", name: "French", direction: "ltr" },
  { code: "de", name: "German", direction: "ltr" },
  { code: "ru", name: "Russian", direction: "ltr" },
  { code: "pt", name: "Portuguese", direction: "ltr" },
  { code: "tr", name: "Turkish", direction: "ltr" },
  { code: "id", name: "Indonesian", direction: "ltr" },
  { code: "ta", name: "Tamil", direction: "ltr" },
  { code: "te", name: "Telugu", direction: "ltr" },
  { code: "pa", name: "Punjabi", direction: "ltr" },
];

/**
 * Draws translated text over the video frame, switching to RTL layout for
 * Arabic/Urdu/Persian/Hebrew. Translation itself requires a bound model
 * (MarianMT/NLLB locally or a paid API); without one the overlay shows the
 * recognised text and marks the translation UNVERIFIED.
 */
export function drawTranslationOverlay(ctx: CanvasRenderingContext2D, width: number, height: number,
  overlay: OcrOverlay | null, liveTranslate: boolean): void {
  if (!liveTranslate || !overlay) return;
  const rtl = overlay.direction === "rtl";
  const lines = [overlay.text, overlay.translation || `${UNVERIFIED} translation`].filter(Boolean);
  const boxHeight = lines.length * 18 + 12;
  const boxWidth = Math.min(width - 16, 420);
  const x = rtl ? width - boxWidth - 8 : 8;
  const y = Math.max(8, height - boxHeight - 8);

  ctx.save();
  ctx.fillStyle = "rgba(8,14,22,0.86)";
  ctx.fillRect(x, y, boxWidth, boxHeight);
  ctx.strokeStyle = overlay.verdict === "CONFIRMED" ? "#22d3ee" : "#fbbf24";
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, boxWidth, boxHeight);
  ctx.direction = rtl ? "rtl" : "ltr";
  ctx.textAlign = rtl ? "right" : "left";
  ctx.font = "600 12px ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = "#eaf2f8";
  ctx.fillText(lines[0]!, rtl ? x + boxWidth - 8 : x + 8, y + 18, boxWidth - 16);
  ctx.font = "500 11px ui-sans-serif, system-ui, sans-serif";
  ctx.fillStyle = overlay.verdict === "CONFIRMED" ? "#67e8f9" : "#fcd34d";
  ctx.fillText(lines[1] ?? "", rtl ? x + boxWidth - 8 : x + 8, y + 36, boxWidth - 16);
  ctx.font = "500 9px ui-monospace, monospace";
  ctx.fillStyle = "#8fa3b5";
  ctx.fillText(
    `${overlay.language.toUpperCase()} · ${overlay.direction.toUpperCase()} · conf ${(overlay.confidence * 100).toFixed(0)}% · ${overlay.verdict}`,
    rtl ? x + boxWidth - 8 : x + 8, y + boxHeight - 6, boxWidth - 16,
  );
  ctx.restore();
}
