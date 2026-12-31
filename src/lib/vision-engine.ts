/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { ZonePoint } from "@/db/schema";
import type {
  IncidentCategory,
  MonitoringMode,
  PpeScenario,
  Severity,
} from "@/lib/safety-config";
import { VIOLATION_CATALOG } from "@/lib/safety-config";

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export interface CalibratedZone {
  id: number;
  name: string;
  zoneType: "lane_line" | "stop_line" | "restricted_zone";
  pointsJson: ZonePoint[];
  color: string;
  enabled: boolean;
}

export interface PersonPpeState {
  hardHat: boolean;
  highVisVest: boolean;
  helmetConfidence: number;
  vestConfidence: number;
  /**
   * False when the person is too small or too blurred for a trustworthy pixel
   * verdict. Callers must then SKIP the gear check rather than report
   * "missing" — that was a major source of false PPE alerts.
   */
  analyzable: boolean;
}

export interface DetectedObject {
  id: number;
  label: string;
  confidence: number;
  box: Box;
  center: Point;
  speedKmh: number;
  accelMps2: number;
  trail: Point[];
  ppe?: PersonPpeState;
  licensePlate?: string;
  plateConfidence?: number;
  /** Pixel rect of the plate actually read from the frame (for overlay + crop). */
  plateRegion?: Box;
  violations: ActiveViolation[];
}

export interface ActiveViolation {
  violationType: string;
  title: string;
  category: IncidentCategory;
  severity: Severity;
  trackId: number;
  message: string;
  speedKmh?: number;
  speedLimitKmh?: number;
  licensePlate?: string;
  plateConfidence?: number;
  vehicleType?: "car" | "motorcycle" | "truck" | "bus";
  box: Box;
}

export interface FrameTelemetry {
  fps: number;
  latencyMs: number;
  overallPct: number;
  ppePct: number;
  roadSpeedPct: number;
  movementEthicsPct: number;
  hazardSafetyPct: number;
  counts: {
    people: number;
    cars: number;
    motorcycles: number;
    bicycles: number;
    trucks: number;
    bags: number;
    animals: number;
    total: number;
  };
  uniquePeople: number;
  uniqueVehicles: number;
  peakSpeedKmh: number;
  redLightActive: boolean;
  detections: DetectedObject[];
  violations: ActiveViolation[];
  ppeSummary: {
    hardHatDetected: boolean;
    vestDetected: boolean;
    workersDetected: number;
    compliantWorkers: number;
  };
}

export interface TrackerOptions {
  mode: MonitoringMode;
  scenario: PpeScenario;
  confidenceThreshold: number;
  speedLimitKmh: number;
  heavyLimitKmh: number;
  zoneLimitKmh: number;
  meterPerPixel: number;
  expectedFlow: number;
  manualRedLight: boolean;
  poseEnabled: boolean;
  anprEnabled: boolean;
  zones: CalibratedZone[];
}

export interface RawDetectionInput {
  class: string;
  score: number;
  box: Box;
  forcedId?: number;
  forcedSpeedKmh?: number;
  forcedPpe?: { hardHat: boolean; highVisVest: boolean };
  forcedPlate?: string;
}

type Point = [number, number];
type Box = [number, number, number, number];

/* ------------------------------------------------------------------ */
/* Browser AI model loader (TensorFlow.js WebGL COCO-SSD)              */
/* ------------------------------------------------------------------ */

export interface CocoDetection {
  bbox: [number, number, number, number];
  class: string;
  score: number;
}

export interface CocoModel {
  detect: (
    img: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    maxNumBoxes?: number,
    minScore?: number
  ) => Promise<CocoDetection[]>;
}

let cachedModel: CocoModel | null = null;
let loadPromise: Promise<CocoModel> | null = null;
let lastModelError: string | null = null;

/** Human-readable reason the detector could not start, or null when healthy. */
export function getDetectorLoadError(): string | null {
  return lastModelError;
}

export function isDetectorReady(): boolean {
  return cachedModel !== null;
}

/**
 * Loads the browser detector with backend fallback (WebGL → CPU).
 * Camera frames never depend on this succeeding: on failure the caller keeps
 * rendering live video and simply omits bounding boxes until a retry works.
 */
export async function loadBrowserAiModel(): Promise<CocoModel> {
  if (cachedModel) return cachedModel;
  if (!loadPromise) {
    lastModelError = null;
    loadPromise = (async () => {
      try {
        const tf = await import("@tensorflow/tfjs");
        try {
          await tf.ready();
        } catch {
          /* readiness is advisory */
        }

        let backendReady = false;
        try {
          backendReady = await tf.setBackend("webgl");
        } catch {
          backendReady = false;
        }
        if (!backendReady) {
          try {
            backendReady = await tf.setBackend("cpu");
          } catch {
            backendReady = false;
          }
        }
        if (!backendReady) {
          throw new Error("No TensorFlow.js backend (WebGL or CPU) is available on this device.");
        }

        const cocoSsd = await import("@tensorflow-models/coco-ssd");
        const model = (await cocoSsd.load({ base: "lite_mobilenet_v2" })) as unknown as CocoModel;
        cachedModel = model;
        return model;
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        lastModelError = `Detector weights could not be loaded (${raw}). Live camera frames still render — bounding boxes resume after a successful retry. Check that this device can reach storage.googleapis.com.`;
        throw new Error(lastModelError);
      }
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

/* ------------------------------------------------------------------ */
/* Geometry + pixel computer-vision helpers                            */
/* ------------------------------------------------------------------ */

const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

const center = (b: Box): Point => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];

const area = (b: Box): number => Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));

function iou(a: Box, b: Box): number {
  const inter =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return inter <= 0 ? 0 : inter / (area(a) + area(b) - inter);
}

function containment(inner: Box, outer: Box): number {
  const inter =
    Math.max(0, Math.min(inner[2], outer[2]) - Math.max(inner[0], outer[0])) *
    Math.max(0, Math.min(inner[3], outer[3]) - Math.max(inner[1], outer[1]));
  return inter / area(inner);
}

function expand(b: Box, padX = 0.14, padY = 0.16): Box {
  const w = b[2] - b[0];
  const h = b[3] - b[1];
  return [b[0] - w * padX, b[1] - h * padY, b[2] + w * padX, b[3] + h * padY];
}

export function pointInPolygon(pt: Point, polygon: Point[]): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-6) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function segmentsCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const ccw = (a: Point, b: Point, c: Point) =>
    (c[1] - a[1]) * (b[0] - a[0]) > (b[1] - a[1]) * (c[0] - a[0]);
  return ccw(p1, q1, q2) !== ccw(p2, q1, q2) && ccw(p1, p2, q1) !== ccw(p1, p2, q2);
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

function readRegion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number
): Uint8ClampedArray | null {
  if (w < 4 || h < 4) return null;
  try {
    return ctx.getImageData(Math.max(0, Math.floor(x)), Math.max(0, Math.floor(y)), Math.floor(w), Math.floor(h)).data;
  } catch {
    return null;
  }
}

/** Real pixel HSV analysis for hard hats (crown) and hi-vis vests (torso). */
export function analyzePersonPpePixels(
  ctx: CanvasRenderingContext2D,
  box: Box,
  frameW: number,
  frameH: number
): PersonPpeState {
  const x1 = Math.max(0, box[0]);
  const y1 = Math.max(0, box[1]);
  const x2 = Math.min(frameW, box[2]);
  const y2 = Math.min(frameH, box[3]);
  const bw = x2 - x1;
  const bh = y2 - y1;
  if (bw < 22 || bh < 44) {
    return {
      hardHat: false,
      highVisVest: false,
      helmetConfidence: 0,
      vestConfidence: 0,
      analyzable: false,
    };
  }

  const head = readRegion(ctx, x1 + bw * 0.22, y1, bw * 0.56, bh * 0.17);
  const torso = readRegion(ctx, x1 + bw * 0.16, y1 + bh * 0.24, bw * 0.68, bh * 0.34);

  let hatHits = 0;
  let hatTotal = 0;
  if (head) {
    for (let i = 0; i < head.length; i += 8) {
      const [h, s, v] = rgbToHsv(head[i], head[i + 1], head[i + 2]);
      hatTotal++;
      const safetyYellowOrange = h >= 14 && h <= 68 && s >= 0.45 && v >= 0.52;
      const safetyBlue = h >= 195 && h <= 235 && s >= 0.5 && v >= 0.48;
      const cleanWhiteCrown = s <= 0.12 && v >= 0.86;
      if (safetyYellowOrange || safetyBlue || cleanWhiteCrown) hatHits++;
    }
  }

  let vestHits = 0;
  let vestTotal = 0;
  if (torso) {
    for (let i = 0; i < torso.length; i += 8) {
      const [h, s, v] = rgbToHsv(torso[i], torso[i + 1], torso[i + 2]);
      vestTotal++;
      const hiVisLime = h >= 46 && h <= 98 && s >= 0.46 && v >= 0.55;
      const hiVisOrange = h >= 6 && h <= 36 && s >= 0.55 && v >= 0.55;
      if (hiVisLime || hiVisOrange) vestHits++;
    }
  }

  const hatRatio = hatTotal > 0 ? hatHits / hatTotal : 0;
  const vestRatio = vestTotal > 0 ? vestHits / vestTotal : 0;

  return {
    hardHat: hatRatio >= 0.22,
    highVisVest: vestRatio >= 0.18,
    helmetConfidence: Number(Math.min(0.96, 0.5 + hatRatio * 1.4).toFixed(2)),
    vestConfidence: Number(Math.min(0.96, 0.5 + vestRatio * 1.6).toFixed(2)),
    analyzable: true,
  };
}

/** HSV red-lamp analysis on detected traffic light ROI (upper half). */
export function analyzeTrafficLightRed(
  ctx: CanvasRenderingContext2D,
  box: Box,
  frameW: number,
  frameH: number
): boolean {
  const x1 = Math.max(0, box[0]);
  const y1 = Math.max(0, box[1]);
  const w = Math.min(frameW - x1, box[2] - box[0]);
  const h = Math.min(frameH - y1, (box[3] - box[1]) * 0.5);
  const data = readRegion(ctx, x1, y1, w, h);
  if (!data) return false;

  let hits = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [hue, s, v] = rgbToHsv(data[i], data[i + 1], data[i + 2]);
    total++;
    if ((hue <= 14 || hue >= 344) && s >= 0.52 && v >= 0.5) hits++;
  }
  return total > 0 && hits / total > 0.14;
}

/* ------------------------------------------------------------------ */
/* ANPR — real pixel-based plate localisation + glyph-template OCR      */
/*                                                                       */
/* Nothing here invents a plate. The plate rectangle is found from image */
/* edges inside the vehicle's bumper band, segmented into characters and */
/* matched against rendered glyph templates. If the read is not          */
/* confident the result is null and the operator must confirm manually.  */
/* ------------------------------------------------------------------ */

/** Plate alphabet: digits + letters that stay legible on real plates. */
const PLATE_CHARS = "0123456789ABCDEFGHJKLMNPRSTUVWXY";
const TPL_W = 28;
const TPL_H = 48;
const MIN_PLATE_CONFIDENCE = 0.72;

let glyphTemplates: Map<string, Uint8Array> | null = null;
export interface PlateRead {
  plate: string;
  confidence: number;
  /** Pixel rect of the plate in the analysed frame. */
  region: Box;
}

interface CachedRead {
  plate: string | null;
  confidence: number;
  region: Box | null;
  at: number;
}

const plateCache = new Map<number, CachedRead>();

export function clearPlateCache(): void {
  plateCache.clear();
}

/** Crops ink to a tight box and resamples it to the shared template size. */
function normalizeGlyph(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array | null {
  if (w < 4 || h < 6) return null;

  let sum = 0;
  for (let i = 0; i < w * h; i++) sum += rgba[i * 4];
  const mean = sum / (w * h);
  const darkText = mean >= 127;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const value = rgba[(y * w + x) * 4];
      const isText = darkText ? value < 120 : value > 135;
      if (isText) {
        mask[y * w + x] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0 || maxY < 0) return null;

  const cropW = maxX - minX + 1;
  const cropH = maxY - minY + 1;
  if (cropW < 4 || cropH < 6) return null;

  const out = new Uint8Array(TPL_W * TPL_H);
  for (let ty = 0; ty < TPL_H; ty++) {
    const sy = minY + Math.min(cropH - 1, Math.floor((ty * cropH) / TPL_H));
    for (let tx = 0; tx < TPL_W; tx++) {
      const sx = minX + Math.min(cropW - 1, Math.floor((tx * cropW) / TPL_W));
      out[ty * TPL_W + tx] = mask[sy * w + sx];
    }
  }
  return out;
}

function getGlyphTemplates(): Map<string, Uint8Array> {
  if (glyphTemplates) return glyphTemplates;
  const map = new Map<string, Uint8Array>();
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 140;
    canvas.height = 180;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx) {
      for (const ch of PLATE_CHARS) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, 140, 180);
        ctx.fillStyle = "#000000";
        ctx.font = "bold 130px 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ch, 70, 96);
        const image = ctx.getImageData(0, 0, 140, 180);
        const tpl = normalizeGlyph(image.data, 140, 180);
        if (tpl) map.set(ch, tpl);
      }
    }
  } catch {
    /* canvas unavailable — OCR will report unreadable rather than invent */
  }
  glyphTemplates = map;
  return map;
}

/**
 * Locates the plate rectangle inside a vehicle: horizontal edge energy is
 * scanned over the bumper band for the window with the strongest text-like
 * gradient density, then rows are trimmed to the character band.
 */
/** Returns the strongest plate-like windows inside a vehicle, best first. */
function detectPlateRegions(
  ctx: CanvasRenderingContext2D,
  vehicleBox: Box,
  frameW: number,
  frameH: number,
  maxResults = 3
): Box[] {
  const [vx1, vy1, vx2, vy2] = vehicleBox;
  const vw = vx2 - vx1;
  const vh = vy2 - vy1;
  if (vw < 48 || vh < 36) return [];

  const bx1 = Math.max(0, Math.floor(vx1 - vw * 0.1));
  const bx2 = Math.min(frameW, Math.ceil(vx2 + vw * 0.1));
  const by1 = Math.max(0, Math.floor(vy1 + vh * 0.4));
  const by2 = Math.min(frameH, Math.ceil(vy1 + vh * 0.96));
  const bw = bx2 - bx1;
  const bh = by2 - by1;
  if (bw < 40 || bh < 18) return [];

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(bx1, by1, bw, bh).data;
  } catch {
    return [];
  }

  const colEnergy = new Float64Array(bw);
  for (let y = 0; y < bh; y++) {
    for (let x = 1; x < bw; x++) {
      const i = (y * bw + x) * 4;
      const j = i - 4;
      colEnergy[x] +=
        Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
    }
  }

  const minW = Math.max(24, Math.round(bh * 1.5));
  const maxW = Math.min(bw, Math.round(bh * 7));
  const windows: Array<{ score: number; x0: number; x1: number }> = [];
  for (let w = minW; w <= maxW; w += Math.max(2, Math.round(w * 0.06))) {
    let run = 0;
    for (let x = 0; x < bw; x++) {
      run += colEnergy[x];
      if (x >= w) run -= colEnergy[x - w];
      if (x >= w - 1) windows.push({ score: run / w, x0: x - w + 1, x1: x });
    }
  }
  windows.sort((a, b) => b.score - a.score);

  // Keep the best non-overlapping candidates so OCR gets several chances.
  const chosen: Array<{ x0: number; x1: number }> = [];
  for (const candidate of windows) {
    if (candidate.score <= 0 || candidate.x1 - candidate.x0 < 18) break;
    const overlaps = chosen.some(
      (kept) => candidate.x0 <= kept.x1 && kept.x0 <= candidate.x1
    );
    if (overlaps) continue;
    chosen.push({ x0: candidate.x0, x1: candidate.x1 });
    if (chosen.length >= maxResults) break;
  }
  if (chosen.length === 0) return [];

  const results: Box[] = [];
  for (const candidate of chosen) {
    const rowEnergy = new Float64Array(bh);
    let maxRow = 0;
    for (let y = 0; y < bh; y++) {
      let acc = 0;
      for (let x = candidate.x0 + 1; x <= candidate.x1; x++) {
        const i = (y * bw + x) * 4;
        const j = i - 4;
        acc +=
          Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
      }
      rowEnergy[y] = acc;
      if (acc > maxRow) maxRow = acc;
    }
    if (maxRow <= 0) continue;

    const threshold = maxRow * 0.22;
    let peak = 0;
    for (let y = 0; y < bh; y++) if (rowEnergy[y] === maxRow) peak = y;
    let top = peak;
    let bottom = peak;
    while (top > 0 && rowEnergy[top - 1] > threshold) top--;
    while (bottom < bh - 1 && rowEnergy[bottom + 1] > threshold) bottom++;

    const regionH = bottom - top + 1;
    const regionW = candidate.x1 - candidate.x0 + 1;
    const aspect = regionW / Math.max(1, regionH);
    if (regionH < 12 || aspect < 1.6 || aspect > 7.5) continue;

    results.push([bx1 + candidate.x0, by1 + top, bx1 + candidate.x1 + 1, by1 + bottom + 1]);
  }
  return results;
}

/** Splits the plate band into glyphs and matches each against the templates. */
type PlatePolarity = "auto" | "dark" | "light";

function ocrPlateStrip(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  polarity: PlatePolarity = "auto",
  gapTolerance = 2
): { plate: string; confidence: number } | null {
  if (w < 60 || h < 14) return null;

  let sum = 0;
  for (let i = 0; i < w * h; i++) sum += rgba[i * 4];
  const mean = sum / (w * h);
  // Real plates are either dark-on-light (EU/US) or light-on-dark (night/IR).
  const darkText = polarity === "auto" ? mean >= 127 : polarity === "dark";

  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const value = rgba[i * 4];
    ink[i] = (darkText ? value < 120 : value > 135) ? 1 : 0;
  }

  const colCount = new Int32Array(w);
  for (let x = 0; x < w; x++) {
    let c = 0;
    for (let y = 0; y < h; y++) c += ink[y * w + x];
    colCount[x] = c;
  }

  const segments: Array<{ x0: number; x1: number }> = [];
  let x = 0;
  while (x < w) {
    if (colCount[x] === 0) {
      x++;
      continue;
    }
    const x0 = x;
    let x1 = x;
    let gap = 0;
    let cursor = x + 1;
    while (cursor < w) {
      if (colCount[cursor] > 0) {
        x1 = cursor;
        gap = 0;
      } else {
        gap++;
        if (gap > gapTolerance) break;
      }
      cursor++;
    }
    segments.push({ x0, x1 });
    x = cursor;
  }

  const candidates = segments.filter((s) => {
    const width = s.x1 - s.x0 + 1;
    return width >= Math.max(5, w * 0.03) && width <= w * 0.42;
  });
  if (candidates.length < 4 || candidates.length > 12) return null;

  const templates = getGlyphTemplates();
  if (templates.size === 0) return null;

  let plate = "";
  let scoreSum = 0;
  for (const segment of candidates) {
    const glyphW = segment.x1 - segment.x0 + 1;
    let top = -1;
    let bottom = -1;
    for (let y = 0; y < h; y++) {
      let count = 0;
      for (let px = segment.x0; px <= segment.x1; px++) count += ink[y * w + px];
      if (count > 0) {
        if (top < 0) top = y;
        bottom = y;
      }
    }
    if (top < 0) return null;
    const glyphH = bottom - top + 1;
    if (glyphH < h * 0.35 || glyphH > h * 1.05) return null;

    const crop = new Uint8ClampedArray(glyphW * glyphH * 4);
    for (let y = 0; y < glyphH; y++) {
      for (let px = 0; px < glyphW; px++) {
        const on = ink[(top + y) * w + segment.x0 + px];
        const value = on ? 0 : 255;
        const idx = (y * glyphW + px) * 4;
        crop[idx] = value;
        crop[idx + 1] = value;
        crop[idx + 2] = value;
        crop[idx + 3] = 255;
      }
    }

    const glyph = normalizeGlyph(crop, glyphW, glyphH);
    if (!glyph) return null;

    let bestChar = "";
    let bestSimilarity = -1;
    for (const [char, template] of templates) {
      let same = 0;
      for (let i = 0; i < TPL_W * TPL_H; i++) if (glyph[i] === template[i]) same++;
      const similarity = same / (TPL_W * TPL_H);
      if (similarity > bestSimilarity) {
        bestSimilarity = similarity;
        bestChar = char;
      }
    }
    if (bestSimilarity < 0.6 || bestChar === "") return null;
    plate += bestChar;
    scoreSum += bestSimilarity;
  }

  if (plate.length < 4) return null;
  return { plate, confidence: Number((scoreSum / candidates.length).toFixed(3)) };
}

/**
 * Reads a plate from real pixels. Returns null when nothing legible is
 * found — the UI then offers manual confirmation instead of a fabricated ID.
 */
export function readPlateFromFrame(
  ctx: CanvasRenderingContext2D,
  vehicleBox: Box,
  frameW: number,
  frameH: number,
  trackId: number
): PlateRead | null {
  const now = Date.now();
  const cached = plateCache.get(trackId);
  // A confirmed read is trusted for 6 s; a miss is retried every 1.2 s so a
  // plate that comes into focus later is still caught.
  const ttl = cached?.plate ? 6000 : 1200;
  if (cached && now - cached.at < ttl) {
    return cached.plate && cached.region
      ? { plate: cached.plate, confidence: cached.confidence, region: cached.region }
      : null;
  }

  let best: PlateRead | null = null;
  try {
    for (const region of detectPlateRegions(ctx, vehicleBox, frameW, frameH, 3)) {
      const x1 = Math.max(0, Math.round(region[0]));
      const y1 = Math.max(0, Math.round(region[1]));
      const w = Math.min(frameW - x1, Math.round(region[2] - region[0]));
      const h = Math.min(frameH - y1, Math.round(region[3] - region[1]));
      if (w < 60 || h < 14) continue;

      let image: ImageData;
      try {
        image = ctx.getImageData(x1, y1, w, h);
      } catch {
        continue;
      }

      // Try both polarities and two segmentation tolerances; keep the best.
      for (const polarity of ["auto", "dark", "light"] as PlatePolarity[]) {
        for (const gap of [2, 3]) {
          const read = ocrPlateStrip(image.data, w, h, polarity, gap);
          if (!read) continue;
          // Longer reads tolerate a lower match score than short ones.
          const floor = read.plate.length >= 6 ? 0.66 : read.plate.length >= 5 ? 0.7 : MIN_PLATE_CONFIDENCE;
          if (read.confidence < floor) continue;
          if (!best || read.confidence > best.confidence) {
            best = { plate: read.plate, confidence: read.confidence, region };
          }
        }
        if (best && best.confidence >= 0.86) break;
      }
      if (best && best.confidence >= 0.86) break;
    }
  } catch {
    best = null;
  }

  plateCache.set(trackId, {
    plate: best?.plate ?? null,
    confidence: best?.confidence ?? 0,
    region: best?.region ?? null,
    at: now,
  });
  return best;
}

/** Enhanced bumper-region plate crop saved as evidence for ANPR violations. */
export function captureAnprPlateCrop(source: HTMLCanvasElement, vehicleBox: Box): string | null {
  try {
    const bw = vehicleBox[2] - vehicleBox[0];
    const bh = vehicleBox[3] - vehicleBox[1];
    const px = Math.max(0, Math.floor(vehicleBox[0] + bw * 0.18));
    const py = Math.max(0, Math.floor(vehicleBox[1] + bh * 0.58));
    const pw = Math.max(24, Math.min(source.width - px, Math.floor(bw * 0.64)));
    const ph = Math.max(16, Math.min(source.height - py, Math.floor(bh * 0.34)));

    const off = document.createElement("canvas");
    off.width = 260;
    off.height = 90;
    const ctx = off.getContext("2d");
    if (!ctx) return null;
    ctx.filter = "contrast(1.3) saturate(0.9)";
    ctx.drawImage(source, px, py, pw, ph, 0, 0, off.width, off.height);
    return off.toDataURL("image/jpeg", 0.82);
  } catch {
    return null;
  }
}

/** Downsampled thumbnail used for the persisted evidence library. */
export function captureFrameThumbnail(
  source: HTMLCanvasElement,
  maxWidth = 420,
  quality = 0.62
): { dataUrl: string; sizeKb: number } | null {
  try {
    const scale = Math.min(1, maxWidth / Math.max(1, source.width));
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(source.width * scale));
    off.height = Math.max(1, Math.round(source.height * scale));
    const ctx = off.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, off.width, off.height);
    const dataUrl = off.toDataURL("image/jpeg", quality);
    const sizeKb = Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));
    return { dataUrl, sizeKb };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Fire / smoke detector — COCO-SSD has no fire class, so this is a    */
/* dedicated HSV + luminance analysis over the whole frame.            */
/* ------------------------------------------------------------------ */

export interface FireRead {
  detected: boolean;
  flameRatio: number;
  smokeRatio: number;
  box: Box | null;
}

/**
 * Samples the frame on a coarse grid (cheap enough for every few frames) and
 * looks for a clustered flame signature: red-to-amber hue, high saturation and
 * high brightness. Smoke is flagged as a large low-saturation bright mass.
 */
export function detectFireOrSmoke(
  ctx: CanvasRenderingContext2D,
  frameW: number,
  frameH: number
): FireRead {
  const none: FireRead = { detected: false, flameRatio: 0, smokeRatio: 0, box: null };
  const step = 8;
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, frameW, frameH).data;
  } catch {
    return none;
  }

  let flame = 0;
  let smoke = 0;
  let total = 0;
  let minX = frameW;
  let minY = frameH;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < frameH; y += step) {
    for (let x = 0; x < frameW; x += step) {
      const i = (y * frameW + x) * 4;
      const [h, sat, v] = rgbToHsv(data[i]!, data[i + 1]!, data[i + 2]!);
      total++;

      // Flame: red→amber, strongly saturated AND very bright. The high
      // saturation+brightness floor is what keeps skin tones, warm wood and
      // sodium street lighting from being mistaken for fire.
      const isFlame = (h <= 42 || h >= 348) && sat >= 0.55 && v >= 0.68;
      // Smoke: large bright/grey low-saturation mass.
      const isSmoke = sat <= 0.14 && v >= 0.62 && v <= 0.93;

      if (isFlame) {
        flame++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      } else if (isSmoke) {
        smoke++;
      }
    }
  }

  if (total === 0) return none;
  const flameRatio = flame / total;
  const smokeRatio = smoke / total;
  // A whole-frame warm cast (sunlight, sodium lighting) must not trigger this,
  // so the flame mass has to be both significant and spatially concentrated.
  const concentrated = maxX > minX && maxY > minY;
  const detected = (flameRatio >= 0.015 && concentrated) || (flameRatio >= 0.06);

  return {
    detected,
    flameRatio: Number(flameRatio.toFixed(4)),
    smokeRatio: Number(smokeRatio.toFixed(4)),
    box: detected && concentrated ? [minX, minY, maxX, maxY] : null,
  };
}

/* ------------------------------------------------------------------ */
/* Alert audio + browser notifications                                 */
/* ------------------------------------------------------------------ */

let lastBeepMs = 0;

export function playCriticalAlertSound(): void {
  const now = Date.now();
  if (now - lastBeepMs < 2200 || typeof window === "undefined") return;
  lastBeepMs = now;
  try {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1180, ctx.currentTime);
    osc.frequency.setValueAtTime(860, ctx.currentTime + 0.11);
    gain.gain.setValueAtTime(0.07, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.26);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.27);
    void ctx.close();
  } catch {
    /* autoplay policy — ignore until user gesture */
  }
}

export function pushBrowserNotification(title: string, body: string): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    new Notification(title, { body });
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* Kinematic multi-object tracker + safety / ethics rule engine        */
/* ------------------------------------------------------------------ */

interface TrackState {
  id: number;
  label: string;
  history: Array<{ t: number; center: Point; box: Box }>;
  speedKmh: number;
  accelMps2: number;
  prevSpeed?: { t: number; mps: number };
  lastSeen: number;
  stationarySince?: number;
  zoneDwellSince?: number;
  fallSince?: number;
  contactAt?: number;
}

const MOTOR_VEHICLES = new Set(["car", "motorcycle", "truck", "bus"]);
const HEAVY_VEHICLES = new Set(["truck", "bus"]);
const TWO_WHEELERS = new Set(["motorcycle", "bicycle"]);
const LITTER_CLASSES = new Set(["bottle", "cup"]);
const BAG_CLASSES = new Set(["backpack", "handbag", "suitcase"]);
const ANIMAL_CLASSES = new Set(["dog", "cat", "bird", "horse", "cow", "sheep"]);

function rule(code: string, fallbackSeverity: Severity, fallbackCategory: IncidentCategory) {
  const meta = VIOLATION_CATALOG[code];
  return {
    title: meta?.title ?? code.replace(/_/g, " "),
    category: (meta?.category ?? fallbackCategory) as IncidentCategory,
    severity: (meta?.severity ?? fallbackSeverity) as Severity,
    penalty: meta?.penalty ?? 10,
  };
}

export class VigilAiKinematicEngine {
  private nextId = 101;
  private tracks = new Map<number, TrackState>();
  private litterOwners = new Map<number, { ownerId: number; seenAt: number }>();
  private uniquePeople = new Set<number>();
  private uniqueVehicles = new Set<number>();
  private peakSpeedKmh = 0;

  /** Latched PPE decisions per track: a state flips only after 3 contrary frames. */
  private ppeLatch = new Map<
    number,
    { hat: boolean; vest: boolean; hatStreak: number; vestStreak: number }
  >();

  /**
   * Per-(rule, subject) event latch. An event is emitted on the FIRST frame it
   * is observed — nothing is delayed, so transient acts are never missed — and
   * duplicates are suppressed until the condition has been absent for
   * REARM_FRAMES and MIN_REEMIT_MS has elapsed. This replaces the previous
   * "wait N consecutive frames" gate, which silently dropped fast events.
   */
  private latch = new Map<string, { gap: number; lastEmitAt: number }>();
  /** Throttles the whole-frame fire scan so it costs ~1/8 of a frame budget. */
  private fireScanAt = 0;
  private lastFire: FireRead = { detected: false, flameRatio: 0, smokeRatio: 0, box: null };
  private static readonly REARM_FRAMES = 10;
  private static readonly MIN_REEMIT_MS = 5000;
  private frameIndex = 0;

  private rolling = {
    overall: [] as number[],
    ppe: [] as number[],
    road: [] as number[],
    behaviour: [] as number[],
    hazard: [] as number[],
  };

  reset(): void {
    this.nextId = 101;
    this.frameIndex = 0;
    this.latch.clear();
    this.ppeLatch.clear();
    clearPlateCache();
    this.tracks.clear();
    this.litterOwners.clear();
    this.uniquePeople.clear();
    this.uniqueVehicles.clear();
    this.peakSpeedKmh = 0;
    this.rolling.overall = [];
    this.rolling.ppe = [];
    this.rolling.road = [];
    this.rolling.behaviour = [];
    this.rolling.hazard = [];
  }

  private smooth(bucket: number[], value: number): number {
    bucket.push(value);
    if (bucket.length > 36) bucket.shift();
    return Number((bucket.reduce((a, b) => a + b, 0) / bucket.length).toFixed(1));
  }

  private resolveTrack(
    label: string,
    box: Box,
    now: number,
    claimed: Set<number>,
    frameDiagonal: number,
    forcedId?: number
  ): TrackState {
    if (forcedId !== undefined) {
      const existing = this.tracks.get(forcedId);
      if (existing) {
        claimed.add(forcedId);
        return existing;
      }
      const created: TrackState = { id: forcedId, label, history: [], speedKmh: 0, accelMps2: 0, lastSeen: now };
      this.tracks.set(forcedId, created);
      claimed.add(forcedId);
      return created;
    }

    const c = center(box);
    // Distance tolerance scales with the object itself and the frame, so a
    // distant car and a close pedestrian both associate reliably at ~11 fps.
    const bw = Math.max(8, box[2] - box[0]);
    const bh = Math.max(8, box[3] - box[1]);
    const reach = Math.max(bw, bh) * 1.35 + frameDiagonal * 0.035;

    let bestId: number | null = null;
    let bestScore = 0;
    for (const [id, st] of this.tracks) {
      if (claimed.has(id) || st.label !== label || st.history.length === 0) continue;
      const last = st.history[st.history.length - 1];
      if (!last) continue;
      const overlap = iou(box, last.box);
      const gap = dist(c, last.center);
      if (gap > reach && overlap < 0.05) continue;
      const score = overlap * 0.7 + Math.max(0, 1 - gap / reach) * 0.3;
      if (score > 0.12 && score > bestScore) {
        bestScore = score;
        bestId = id;
      }
    }

    if (bestId !== null) {
      const st = this.tracks.get(bestId);
      if (st) {
        claimed.add(bestId);
        return st;
      }
    }

    const id = this.nextId++;
    const created: TrackState = { id, label, history: [], speedKmh: 0, accelMps2: 0, lastSeen: now };
    this.tracks.set(id, created);
    claimed.add(id);
    return created;
  }

  private updateKinematics(
    st: TrackState,
    now: number,
    box: Box,
    meterPerPixel: number,
    overrideSpeed?: number
  ): void {
    st.lastSeen = now;
    // Exponential smoothing damps detector box jitter, which otherwise makes
    // both the drawn overlay and the derived speed flicker frame to frame.
    const previous = st.history[st.history.length - 1];
    let smoothed = box;
    if (previous) {
      const k = 0.55;
      smoothed = previous.box.map(
        (edge, index) => edge * k + box[index]! * (1 - k)
      ) as Box;
    }
    st.history.push({ t: now, center: center(smoothed), box: smoothed });
    if (st.history.length > 30) st.history.shift();

    if (overrideSpeed !== undefined) {
      st.speedKmh = Number(overrideSpeed.toFixed(1));
      return;
    }
    if (st.history.length < 3) return;

    const prev = st.history[Math.max(0, st.history.length - 5)];
    const curr = st.history[st.history.length - 1];
    if (!prev || !curr) return;

    const dt = Math.max(0.03, (curr.t - prev.t) / 1000);
    const px = dist(prev.center, curr.center);
    const raw = px < 2.8 ? 0 : Math.min(165, ((px * meterPerPixel) / dt) * 3.6);
    st.speedKmh = Number((0.68 * st.speedKmh + 0.32 * raw).toFixed(1));

    const mps = st.speedKmh / 3.6;
    if (st.prevSpeed) {
      const adt = (now - st.prevSpeed.t) / 1000;
      if (adt >= 0.16) {
        st.accelMps2 = Number(((mps - st.prevSpeed.mps) / adt).toFixed(2));
        st.prevSpeed = { t: now, mps };
      }
    } else {
      st.prevSpeed = { t: now, mps };
    }
  }

  private zigZag(st: TrackState): boolean {
    if (st.speedKmh < 15 || st.history.length < 12) return false;
    const pts = st.history.slice(-16).map((h) => h.center);
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (!first || !last) return false;
    const straight = dist(first, last);
    if (straight < 36) return false;

    let path = 0;
    const signs: number[] = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (!a || !b) continue;
      path += dist(a, b);
      const dy = b[1] - a[1];
      if (dy > 3.2) signs.push(1);
      else if (dy < -3.2) signs.push(-1);
    }
    let flips = 0;
    for (let i = 0; i < signs.length - 1; i++) {
      if (signs[i] !== signs[i + 1]) flips++;
    }
    return path / Math.max(1, straight) > 1.18 && flips >= 2;
  }

  private illegalUTurn(st: TrackState): boolean {
    if (st.speedKmh < 8 || st.history.length < 12) return false;
    const pts = st.history.slice(-16).map((h) => h.center);
    const a0 = pts[0];
    const a1 = pts[3];
    const b0 = pts[pts.length - 4];
    const b1 = pts[pts.length - 1];
    if (!a0 || !a1 || !b0 || !b1) return false;

    const v1: Point = [a1[0] - a0[0], a1[1] - a0[1]];
    const v2: Point = [b1[0] - b0[0], b1[1] - b0[1]];
    const m1 = Math.hypot(v1[0], v1[1]);
    const m2 = Math.hypot(v2[0], v2[1]);
    if (m1 < 16 || m2 < 16) return false;
    return (v1[0] * v2[0] + v1[1] * v2[1]) / (m1 * m2) < -0.7;
  }

  private push(
    list: ActiveViolation[],
    det: DetectedObject | null,
    code: string,
    trackId: number,
    message: string,
    box: Box,
    extra: Partial<ActiveViolation> = {}
  ): ActiveViolation {
    const meta = rule(code, "WARNING", "ROAD_TRAFFIC");
    const v: ActiveViolation = {
      violationType: code,
      title: meta.title,
      category: meta.category,
      severity: meta.severity,
      trackId,
      message,
      box,
      ...extra,
    };
    list.push(v);
    if (det) det.violations.push(v);
    return v;
  }

  /**
   * Emits every newly-observed rule breach immediately (zero confirmation
   * delay) while suppressing repeats of the same ongoing condition. A subject
   * that stops and re-offends is reported again — so each distinct unethical
   * act produces exactly one alert.
   */
  private applyEventLatch(
    list: ActiveViolation[],
    tracked: DetectedObject[],
    now: number
  ): ActiveViolation[] {
    const emitted: ActiveViolation[] = [];
    const present = new Set<string>();

    for (const violation of list) {
      const key = `${violation.violationType}#${violation.trackId}`;
      present.add(key);

      const entry = this.latch.get(key) ?? {
        gap: VigilAiKinematicEngine.REARM_FRAMES,
        lastEmitAt: 0,
      };

      const armed =
        entry.gap >= VigilAiKinematicEngine.REARM_FRAMES &&
        now - entry.lastEmitAt >= VigilAiKinematicEngine.MIN_REEMIT_MS;

      entry.gap = 0;
      if (armed) {
        entry.lastEmitAt = now;
        emitted.push(violation);
      }
      this.latch.set(key, entry);
    }

    for (const [key, entry] of this.latch) {
      if (present.has(key)) continue;
      entry.gap += 1;
      // Forget long-gone subjects so memory stays bounded on long sessions.
      if (entry.gap > VigilAiKinematicEngine.REARM_FRAMES * 60) this.latch.delete(key);
    }

    if (emitted.length === list.length) return emitted;
    const allowed = new Set(emitted);
    for (const det of tracked) {
      det.violations = det.violations.filter((v) => allowed.has(v));
    }
    return emitted;
  }

  evaluateFrame(
    raw: RawDetectionInput[],
    frameW: number,
    frameH: number,
    fps: number,
    latencyMs: number,
    opts: TrackerOptions,
    sourceCtx?: CanvasRenderingContext2D
  ): FrameTelemetry {
    const now = Date.now();
    const claimed = new Set<number>();
    const frameDiagonal = Math.hypot(frameW, frameH);
    this.frameIndex += 1;

    for (const [id, st] of this.tracks) {
      if (now - st.lastSeen > 3500) this.tracks.delete(id);
    }

    // Associate strongest detections first so confident boxes keep their track
    // IDs and weaker duplicates cannot steal them.
    const ordered = [...raw].sort((a, b) => b.score - a.score);

    const active = opts.zones.filter((z) => z.enabled);
    const toPixels = (z: CalibratedZone): Point[] =>
      z.pointsJson.map((p): Point => [p.x * frameW, p.y * frameH]);
    const restricted = active
      .filter((z) => z.zoneType === "restricted_zone" && z.pointsJson.length >= 3)
      .map(toPixels);
    const stopLines = active.filter((z) => z.zoneType === "stop_line" && z.pointsJson.length >= 2).map(toPixels);
    const laneLines = active.filter((z) => z.zoneType === "lane_line" && z.pointsJson.length >= 2).map(toPixels);

    let autoRed = false;
    if (sourceCtx) {
      autoRed = raw.some(
        (d) => d.class.toLowerCase() === "traffic light" && analyzeTrafficLightRed(sourceCtx, d.box, frameW, frameH)
      );
    }
    const redLightActive = opts.manualRedLight || autoRed;

    const tracked: DetectedObject[] = [];
    for (const item of ordered) {
      if (item.score < opts.confidenceThreshold) continue;
      const label = item.class.toLowerCase();
      const st = this.resolveTrack(label, item.box, now, claimed, frameDiagonal, item.forcedId);
      this.updateKinematics(st, now, item.box, opts.meterPerPixel, item.forcedSpeedKmh);

      if (label === "person") this.uniquePeople.add(st.id);
      if (MOTOR_VEHICLES.has(label)) {
        this.uniqueVehicles.add(st.id);
        if (st.speedKmh > this.peakSpeedKmh) this.peakSpeedKmh = st.speedKmh;
      }

      let ppe: PersonPpeState | undefined;
      if (label === "person") {
        const measured: PersonPpeState = item.forcedPpe
          ? {
              hardHat: item.forcedPpe.hardHat,
              highVisVest: item.forcedPpe.highVisVest,
              helmetConfidence: 0.93,
              vestConfidence: 0.91,
              analyzable: true,
            }
          : sourceCtx
          ? analyzePersonPpePixels(sourceCtx, item.box, frameW, frameH)
          : { hardHat: false, highVisVest: false, helmetConfidence: 0, vestConfidence: 0, analyzable: false };

        if (item.forcedPpe) {
          ppe = measured;
        } else {
          // Hysteresis: keep the previous decision until three consecutive
          // frames disagree, so the on-box badge and the PPE gauge stay steady.
          const latch = this.ppeLatch.get(st.id) ?? {
            hat: measured.hardHat,
            vest: measured.highVisVest,
            hatStreak: 0,
            vestStreak: 0,
          };
          if (!measured.analyzable) {
            // Too small/blurry to judge: keep the previous verdict, report as
            // unanalyzable so the rule engine skips the gear check this frame.
            this.ppeLatch.set(st.id, latch);
            ppe = {
              hardHat: latch.hat,
              highVisVest: latch.vest,
              helmetConfidence: 0,
              vestConfidence: 0,
              analyzable: false,
            };
          } else {
          latch.hatStreak = measured.hardHat === latch.hat ? 0 : latch.hatStreak + 1;
          latch.vestStreak = measured.highVisVest === latch.vest ? 0 : latch.vestStreak + 1;
          if (latch.hatStreak >= 3) {
            latch.hat = measured.hardHat;
            latch.hatStreak = 0;
          }
          if (latch.vestStreak >= 3) {
            latch.vest = measured.highVisVest;
            latch.vestStreak = 0;
          }
          this.ppeLatch.set(st.id, latch);
          ppe = {
            hardHat: latch.hat,
            highVisVest: latch.vest,
            helmetConfidence: measured.helmetConfidence,
            vestConfidence: measured.vestConfidence,
            analyzable: true,
          };
          }
        }
      }

      tracked.push({
        id: st.id,
        label,
        confidence: Number(item.score.toFixed(2)),
        box: item.box,
        center: center(item.box),
        speedKmh: st.speedKmh,
        accelMps2: st.accelMps2,
        trail: st.history.slice(-18).map((h) => h.center),
        ppe,
        licensePlate: item.forcedPlate,
        violations: [],
      });
    }

    const people = tracked.filter((d) => d.label === "person");
    const vehicles = tracked.filter((d) => MOTOR_VEHICLES.has(d.label));
    const twoWheelers = tracked.filter((d) => TWO_WHEELERS.has(d.label));
    const phones = tracked.filter((d) => d.label === "cell phone");
    const litter = tracked.filter((d) => LITTER_CLASSES.has(d.label));

    const violations: ActiveViolation[] = [];
    let ppeTotal = 0;
    let ppePassed = 0;
    let roadTotal = 0;
    let roadOk = 0;
    let behaviourPenalty = 0; // recomputed from confirmed violations below
    let hazardPenalty = 0;

    /* A. Inter-person fight / aggressive kinetic contact */
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const p1 = people[i];
        const p2 = people[j];
        if (!p1 || !p2) continue;
        const st1 = this.tracks.get(p1.id);
        const st2 = this.tracks.get(p2.id);
        const avgW = (p1.box[2] - p1.box[0] + (p2.box[2] - p2.box[0])) / 2;
        const gap = dist(p1.center, p2.center);
        if (gap < avgW * 1.15) {
          if (st1) st1.contactAt = now;
          if (st2) st2.contactAt = now;
        }
        const kinetic = p1.speedKmh > 9.5 || p2.speedKmh > 9.5 || Math.abs(p1.accelMps2) > 4.2;
        if (iou(p1.box, p2.box) > 0.16 && kinetic) {
          const v = this.push(
            violations,
            p1,
            "FIGHT_OR_AGGRESSIVE_ACT",
            p1.id,
            `Fight / assault kinetic spike (#${p1.id} & #${p2.id})`,
            p1.box,
            { speedKmh: Math.max(p1.speedKmh, p2.speedKmh) }
          );
          behaviourPenalty += v.severity === "CRITICAL" ? 35 : 18;
        }
      }
    }

    /* B. Per-person PPE, zone, fall, sprint, rider rules */
    let workersDetected = 0;
    let compliantWorkers = 0;
    let anyHat = false;
    let anyVest = false;

    for (const p of people) {
      const st = this.tracks.get(p.id);
      const pExp = expand(p.box, 0.12, 0.18);
      const foot: Point = [(p.box[0] + p.box[2]) / 2, p.box[3]];
      const inRestricted = restricted.some((poly) => pointInPolygon(foot, poly));
      const isRider = twoWheelers.some((tw) => iou(pExp, tw.box) > 0.08);
      const hasPhone = phones.some((ph) => containment(ph.box, pExp) > 0.25);
      const hat = p.ppe?.hardHat ?? false;
      const vest = p.ppe?.highVisVest ?? false;
      if (hat) anyHat = true;
      if (vest) anyVest = true;

      const ppeAnalyzable = p.ppe?.analyzable ?? false;
      if ((opts.mode === "ALL" || opts.mode === "CONSTRUCTION_PPE") && !isRider && ppeAnalyzable) {
        workersDetected++;
        ppeTotal += 2;
        let workerOk = true;
        if (hat) ppePassed++;
        else {
          workerOk = false;
          this.push(violations, p, "NO_HARDHAT", p.id, `Worker #${p.id} missing hard hat`, p.box);
        }
        if (vest) ppePassed++;
        else {
          workerOk = false;
          this.push(violations, p, "NO_SAFETY_VEST", p.id, `Worker #${p.id} missing hi-vis vest`, p.box);
        }
        if (workerOk) compliantWorkers++;
      }

      if (inRestricted) {
        if (opts.mode === "ALL" || opts.mode === "CONSTRUCTION_PPE") {
          const v = this.push(
            violations,
            p,
            "DANGER_ZONE_INTRUSION",
            p.id,
            `Danger zone intrusion (#${p.id})`,
            p.box
          );
          hazardPenalty += v.severity === "HIGH" ? 22 : 12;
        }
        if (st) {
          if (!st.zoneDwellSince) st.zoneDwellSince = now;
          else if (now - st.zoneDwellSince > 15_000) {
            const v = this.push(
              violations,
              p,
              "SUSPICIOUS_LOITERING",
              p.id,
              `Loitering > 15 s in restricted zone (#${p.id})`,
              p.box
            );
            behaviourPenalty += v.severity === "INFO" ? 6 : 10;
          }
        }
      } else if (st) {
        st.zoneDwellSince = undefined;
      }

      const bw = p.box[2] - p.box[0];
      const bh = Math.max(1, p.box[3] - p.box[1]);
      if (opts.poseEnabled && !isRider && bw / bh > 1.38) {
        if (st) {
          if (!st.fallSince) st.fallSince = now;
          else if (now - st.fallSince > 2000) {
            const v = this.push(
              violations,
              p,
              "MAN_DOWN_FALL",
              p.id,
              `MAN DOWN / fall alert (#${p.id})`,
              p.box
            );
            hazardPenalty += v.severity === "CRITICAL" ? 35 : 20;
          }
        }
      } else if (st) {
        st.fallSince = undefined;
      }

      if (!isRider && p.speedKmh > 14) {
        const recentContact = st?.contactAt ? now - st.contactAt < 3500 : false;
        const v = this.push(
          violations,
          p,
          recentContact ? "SNATCHING_FLEE_MOVEMENT" : "SPRINTING_PANIC_MOVEMENT",
          p.id,
          recentContact
            ? `Snatch-and-flee sprint ${p.speedKmh.toFixed(0)} km/h`
            : `High-speed running ${p.speedKmh.toFixed(0)} km/h`,
          p.box,
          { speedKmh: p.speedKmh }
        );
        behaviourPenalty += v.severity === "CRITICAL" ? 30 : 12;
      }

      if (isRider && (opts.mode === "ALL" || opts.mode === "ROAD_ETHICS")) {
        roadTotal++;
        let riderOk = true;
        if (!hat && ppeAnalyzable) {
          riderOk = false;
          // A rider's plate belongs to the machine, not the person: read it off
          // the two-wheeler this rider is mounted on.
          const riderTw = twoWheelers.find((tw) => iou(pExp, tw.box) > 0.08);
          let riderPlate: { plate: string; confidence: number; region?: Box } | null = null;
          if (opts.anprEnabled && riderTw) {
            riderPlate = riderTw.licensePlate
              ? {
                  plate: riderTw.licensePlate,
                  confidence: riderTw.plateConfidence ?? 0.9,
                  region: riderTw.plateRegion,
                }
              : sourceCtx
              ? readPlateFromFrame(sourceCtx, riderTw.box, frameW, frameH, riderTw.id)
              : null;
            if (riderPlate) {
              riderTw.licensePlate = riderPlate.plate;
              riderTw.plateConfidence = riderPlate.confidence;
              riderTw.plateRegion = riderPlate.region;
            }
          }
          this.push(violations, p, "NO_RIDING_HELMET", p.id, `Helmetless rider #${p.id}`, p.box, {
            licensePlate: riderPlate?.plate,
            plateConfidence: riderPlate?.confidence,
            vehicleType: "motorcycle",
            speedKmh: p.speedKmh,
          });
        }
        if (hasPhone) {
          riderOk = false;
          const v = this.push(
            violations,
            p,
            "PHONE_WHILE_RIDING",
            p.id,
            `Phone distraction while riding (#${p.id})`,
            p.box
          );
          behaviourPenalty += v.severity === "HIGH" ? 18 : 10;
        }
        if (riderOk) roadOk++;
      }
    }

    /* C. Littering / illegal dumping */
    for (const lit of litter) {
      let owner: number | null = null;
      for (const actor of [...people, ...vehicles]) {
        const aw = actor.box[2] - actor.box[0];
        if (dist(lit.center, actor.center) < Math.max(aw * 0.9, 55)) {
          owner = actor.id;
          break;
        }
      }
      if (owner !== null) {
        this.litterOwners.set(lit.id, { ownerId: owner, seenAt: now });
        continue;
      }
      const prevOwner = this.litterOwners.get(lit.id);
      if (prevOwner && now - prevOwner.seenAt > 800 && now - prevOwner.seenAt < 5000 && lit.center[1] > frameH * 0.45) {
        const v = this.push(
          violations,
          lit,
          "LITTERING_OR_DUMPING",
          prevOwner.ownerId,
          `Unethical littering (${lit.label})`,
          lit.box
        );
        behaviourPenalty += v.severity === "WARNING" ? 12 : 6;
        this.litterOwners.delete(lit.id);
      }
    }

    /* D. Road ethics, calibrated speed, ANPR, signals, lane discipline */
    if (opts.mode === "ALL" || opts.mode === "ROAD_ETHICS") {
      for (const tw of twoWheelers) {
        const twExp = expand(tw.box, 0.25, 0.45);
        const riders = people.filter((p) => iou(p.box, twExp) > 0.08).length;
        if (riders > 2) {
          const plate =
            tw.licensePlate ??
            (opts.anprEnabled && sourceCtx
              ? readPlateFromFrame(sourceCtx, tw.box, frameW, frameH, tw.id)?.plate
              : undefined);
          if (plate) {
            tw.licensePlate = plate;
            if (!tw.plateConfidence) tw.plateConfidence = 0.9;
          }
          const v = this.push(
            violations,
            tw,
            "OVERLOADING_TRIPLE_RIDING",
            tw.id,
            `Overloading — ${riders} riders`,
            tw.box,
            { licensePlate: plate, plateConfidence: tw.plateConfidence, vehicleType: "motorcycle" }
          );
          behaviourPenalty += v.severity === "HIGH" ? 20 : 10;
        }
      }

      for (const veh of vehicles) {
        roadTotal++;
        let compliant = true;
        const st = this.tracks.get(veh.id);
        const foot: Point = [(veh.box[0] + veh.box[2]) / 2, veh.box[3]];
        const inZone = restricted.some((poly) => pointInPolygon(foot, poly));
        const limit = inZone
          ? opts.zoneLimitKmh
          : HEAVY_VEHICLES.has(veh.label)
          ? opts.heavyLimitKmh
          : opts.speedLimitKmh;
        const vehicleType = (veh.label === "motorcycle" || veh.label === "truck" || veh.label === "bus"
          ? veh.label
          : "car") as "car" | "motorcycle" | "truck" | "bus";

        // Real ANPR: reuse a known plate, otherwise read it from the frame.
        // If nothing legible is found the plate stays empty (manual entry).
        let plate: PlateRead | { plate: string; confidence: number; region?: Box } | undefined;
        if (veh.licensePlate) {
          plate = {
            plate: veh.licensePlate,
            confidence: veh.plateConfidence ?? 0.94,
            region: veh.plateRegion,
          };
        } else if (opts.anprEnabled && sourceCtx) {
          plate = readPlateFromFrame(sourceCtx, veh.box, frameW, frameH, veh.id) ?? undefined;
        }

        const armPlate = () => {
          if (!plate) return;
          veh.licensePlate = plate.plate;
          veh.plateConfidence = plate.confidence;
          veh.plateRegion = plate.region;
        };

        if (veh.speedKmh > limit) {
          compliant = false;
          armPlate();
          const overBy = veh.speedKmh - limit;
          this.push(
            violations,
            veh,
            "OVERSPEEDING",
            veh.id,
            `Overspeed ${veh.speedKmh.toFixed(0)} km/h (limit ${limit})${plate ? ` [${plate.plate}]` : ""}`,
            veh.box,
            {
              severity: overBy >= 18 ? "CRITICAL" : "HIGH",
              speedKmh: veh.speedKmh,
              speedLimitKmh: limit,
              licensePlate: plate?.plate,
              plateConfidence: plate?.confidence,
              vehicleType,
            }
          );
        }

        if (inZone) {
          compliant = false;
          armPlate();
          this.push(
            violations,
            veh,
            "VEHICLE_ON_FOOTPATH",
            veh.id,
            `Vehicle in restricted / pedestrian zone (#${veh.id})`,
            veh.box,
            {
              speedKmh: veh.speedKmh,
              speedLimitKmh: limit,
              licensePlate: plate?.plate,
              plateConfidence: plate?.confidence,
              vehicleType,
            }
          );
        }

        if (st && this.zigZag(st)) {
          compliant = false;
          armPlate();
          const v = this.push(
            violations,
            veh,
            "RECKLESS_ZIGZAG_SWERVING",
            veh.id,
            `Reckless zig-zag swerving (#${veh.id})`,
            veh.box,
            {
              speedKmh: veh.speedKmh,
              speedLimitKmh: limit,
              licensePlate: plate?.plate,
              plateConfidence: plate?.confidence,
              vehicleType,
            }
          );
          behaviourPenalty += v.severity === "HIGH" ? 20 : 12;
        }

        if (st && this.illegalUTurn(st)) {
          compliant = false;
          armPlate();
          const v = this.push(
            violations,
            veh,
            "ILLEGAL_UTURN_REVERSING",
            veh.id,
            `Illegal U-turn / reversing (#${veh.id})`,
            veh.box,
            {
              speedKmh: veh.speedKmh,
              speedLimitKmh: limit,
              licensePlate: plate?.plate,
              plateConfidence: plate?.confidence,
              vehicleType,
            }
          );
          behaviourPenalty += v.severity === "CRITICAL" ? 30 : 18;
        }

        if (veh.accelMps2 > 6.5 && veh.speedKmh > 25) {
          compliant = false;
          this.push(
            violations,
            veh,
            "AGGRESSIVE_ACCELERATION",
            veh.id,
            `Aggressive surge +${veh.accelMps2.toFixed(1)} m/s²`,
            veh.box,
            { speedKmh: veh.speedKmh }
          );
        } else if (veh.accelMps2 < -7.5 && veh.speedKmh > 10) {
          const closeFollower = vehicles.some(
            (o) => o.id !== veh.id && dist(veh.center, o.center) < frameW * 0.16
          );
          if (closeFollower) {
            compliant = false;
            armPlate();
            this.push(
              violations,
              veh,
              "BRAKE_CHECKING_HAZARD",
              veh.id,
              `Road-rage brake-checking (#${veh.id})`,
              veh.box,
              {
                speedKmh: veh.speedKmh,
                licensePlate: plate?.plate,
                plateConfidence: plate?.confidence,
                vehicleType,
              }
            );
          }
        }

        if (st && st.history.length >= 5) {
          const first = st.history[0];
          const last = st.history[st.history.length - 1];
          const prev = st.history[st.history.length - 2];
          if (first && last && prev) {
            const dx = last.center[0] - first.center[0];
            if (opts.expectedFlow !== 0 && Math.abs(dx) > frameW * 0.045) {
              const wrongWay =
                (opts.expectedFlow === 1 && dx < 0) || (opts.expectedFlow === -1 && dx > 0);
              if (wrongWay) {
                compliant = false;
                armPlate();
                this.push(
                  violations,
                  veh,
                  "WRONG_WAY_DRIVING",
                  veh.id,
                  `WRONG-WAY DRIVING${plate ? ` [${plate.plate}]` : ""}`,
                  veh.box,
                  {
                    speedKmh: veh.speedKmh,
                    speedLimitKmh: limit,
                    licensePlate: plate?.plate,
                    plateConfidence: plate?.confidence,
                    vehicleType,
                  }
                );
              }
            }

            if (redLightActive && veh.speedKmh > 6) {
              const crossed = stopLines.some((line) =>
                line.some((_, k) => {
                  const a = line[k];
                  const b = line[k + 1];
                  return a && b ? segmentsCross(prev.center, last.center, a, b) : false;
                })
              );
              if (crossed) {
                compliant = false;
                armPlate();
                this.push(
                  violations,
                  veh,
                  "RED_LIGHT_JUMPING",
                  veh.id,
                  `RED-LIGHT JUMPED${plate ? ` [${plate.plate}]` : ""}`,
                  veh.box,
                  {
                    speedKmh: veh.speedKmh,
                    speedLimitKmh: limit,
                    licensePlate: plate?.plate,
                    plateConfidence: plate?.confidence,
                    vehicleType,
                  }
                );
              }
            }

            if (veh.speedKmh > 12) {
              const crossedLane = laneLines.some((line) =>
                line.some((_, k) => {
                  const a = line[k];
                  const b = line[k + 1];
                  return a && b ? segmentsCross(prev.center, last.center, a, b) : false;
                })
              );
              if (crossedLane) {
                compliant = false;
                this.push(
                  violations,
                  veh,
                  "LANE_VIOLATION",
                  veh.id,
                  `Solid lane line crossing (#${veh.id})`,
                  veh.box,
                  { speedKmh: veh.speedKmh }
                );
              }
            }
          }
        }

        const inActiveRoad = veh.center[1] > frameH * 0.25 && veh.center[1] < frameH * 0.88;
        if (st && veh.speedKmh < 1.5 && !redLightActive && inActiveRoad) {
          if (!st.stationarySince) st.stationarySince = now;
          else if (now - st.stationarySince > 8000) {
            compliant = false;
            this.push(
              violations,
              veh,
              "ILLEGAL_STOPPING_BLOCKING",
              veh.id,
              `Blocking active lane (#${veh.id})`,
              veh.box,
              { speedKmh: veh.speedKmh }
            );
          }
        } else if (st) {
          st.stationarySince = undefined;
        }

        if (veh.speedKmh > 12) {
          for (const p of people) {
            const isRider = twoWheelers.some((tw) => iou(p.box, tw.box) > 0.08);
            if (!isRider && dist(veh.center, p.center) < frameW * 0.11) {
              compliant = false;
              this.push(
                violations,
                p,
                "JAYWALKING_COLLISION_RISK",
                p.id,
                `Pedestrian near-miss vs vehicle #${veh.id}`,
                p.box,
                { speedKmh: veh.speedKmh }
              );
            }
          }
        }

        if (compliant) roadOk++;
      }

      for (let i = 0; i < vehicles.length; i++) {
        for (let j = i + 1; j < vehicles.length; j++) {
          const v1 = vehicles[i];
          const v2 = vehicles[j];
          if (!v1 || !v2) continue;
          if (Math.max(v1.speedKmh, v2.speedKmh) < 12) continue;
          const avgW = (v1.box[2] - v1.box[0] + (v2.box[2] - v2.box[0])) / 2;
          if (dist(v1.center, v2.center) < avgW * 1.15 && Math.abs(v1.center[1] - v2.center[1]) < avgW * 0.45) {
            this.push(
              violations,
              v1,
              "TAILGATING_UNSAFE_GAP",
              v1.id,
              `Tailgating gap violation (#${v1.id} → #${v2.id})`,
              v1.box,
              { speedKmh: v1.speedKmh }
            );
          }
        }
      }
    }

    /* E0. Fire / smoke — a real pixel hazard detector (COCO has no fire class) */
    if (sourceCtx && now - this.fireScanAt > 650) {
      this.fireScanAt = now;
      this.lastFire = detectFireOrSmoke(sourceCtx, frameW, frameH);
    }
    if (this.lastFire.detected) {
      const box = this.lastFire.box ?? ([0, 0, frameW, frameH] as Box);
      const v = this.push(
        violations,
        null,
        "FIRE_OR_SMOKE_DETECTED",
        -1,
        `FIRE / SMOKE signature (${(this.lastFire.flameRatio * 100).toFixed(1)}% flame pixels)`,
        box
      );
      hazardPenalty += v.severity === "CRITICAL" ? 35 : 20;
    }

    /* E. Event latch — emit every new breach immediately, suppress repeats */
    const stableViolations = this.applyEventLatch(violations, tracked, now);

    /* F. Compliance percentages — derived from CONFIRMED violations only, so
          the gauges do not twitch on single-frame detector noise. */
    const penaltyFor = (code: string): number => VIOLATION_CATALOG[code]?.penalty ?? 10;
    const capped = (codes: string[]): number => {
      let sum = 0;
      const counted = new Set<string>();
      for (const violation of stableViolations) {
        if (!codes.includes(violation.category)) continue;
        const once = `${violation.violationType}#${violation.trackId}`;
        if (counted.has(once)) continue; // one penalty per rule per subject
        counted.add(once);
        sum += penaltyFor(violation.violationType);
      }
      return Math.min(100, sum);
    };
    behaviourPenalty = capped(["UNETHICAL_MOVEMENT"]);
    hazardPenalty = capped(["SITE_HAZARD"]);

    const ppeRaw = ppeTotal > 0 ? (ppePassed / ppeTotal) * 100 : 100;
    const roadRaw = roadTotal > 0 ? (roadOk / roadTotal) * 100 : 100;
    const behaviourRaw = Math.max(0, 100 - behaviourPenalty);
    const hazardRaw = Math.max(0, 100 - hazardPenalty);

    const instantOverall =
      opts.mode === "CONSTRUCTION_PPE"
        ? 0.5 * ppeRaw + 0.25 * hazardRaw + 0.25 * behaviourRaw
        : opts.mode === "ROAD_ETHICS"
        ? 0.55 * roadRaw + 0.3 * behaviourRaw + 0.15 * hazardRaw
        : 0.3 * ppeRaw + 0.3 * roadRaw + 0.25 * behaviourRaw + 0.15 * hazardRaw;

    return {
      fps: Number(fps.toFixed(1)),
      latencyMs: Math.round(latencyMs),
      overallPct: this.smooth(this.rolling.overall, instantOverall),
      ppePct: this.smooth(this.rolling.ppe, ppeRaw),
      roadSpeedPct: this.smooth(this.rolling.road, roadRaw),
      movementEthicsPct: this.smooth(this.rolling.behaviour, behaviourRaw),
      hazardSafetyPct: this.smooth(this.rolling.hazard, hazardRaw),
      counts: {
        people: people.length,
        cars: tracked.filter((d) => d.label === "car").length,
        motorcycles: tracked.filter((d) => d.label === "motorcycle").length,
        bicycles: tracked.filter((d) => d.label === "bicycle").length,
        trucks: tracked.filter((d) => d.label === "truck" || d.label === "bus").length,
        bags: tracked.filter((d) => BAG_CLASSES.has(d.label)).length,
        animals: tracked.filter((d) => ANIMAL_CLASSES.has(d.label)).length,
        total: tracked.length,
      },
      uniquePeople: this.uniquePeople.size,
      uniqueVehicles: this.uniqueVehicles.size,
      peakSpeedKmh: Number(this.peakSpeedKmh.toFixed(1)),
      redLightActive,
      detections: tracked,
      violations: stableViolations,
      ppeSummary: {
        hardHatDetected: anyHat,
        vestDetected: anyVest,
        workersDetected,
        compliantWorkers,
      },
    };
  }
}

/* ------------------------------------------------------------------ */
/* Clean overlay renderer — nothing floats over the live video         */
/* ------------------------------------------------------------------ */

export function renderVisionOverlays(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: FrameTelemetry,
  zones: CalibratedZone[],
  showTrails: boolean
): void {
  const mono = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";

  for (const z of zones) {
    if (!z.enabled || z.pointsJson.length < 2) continue;
    const pts = z.pointsJson.map((p): Point => [p.x * w, p.y * h]);
    const first = pts[0];
    if (!first) continue;

    ctx.save();
    if (z.zoneType === "restricted_zone" && pts.length >= 3) {
      const breached = t.violations.some(
        (v) => v.violationType === "DANGER_ZONE_INTRUSION" || v.violationType === "VEHICLE_ON_FOOTPATH"
      );
      const stroke = breached ? "#ef4444" : z.color || "#f59e0b";
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.closePath();
      ctx.fillStyle = breached ? "rgba(239,68,68,0.22)" : "rgba(245,158,11,0.15)";
      ctx.fill();
      ctx.setLineDash([8, 4]);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = mono;
      ctx.fillStyle = stroke;
      ctx.fillText(
        `${z.name.toUpperCase()}${breached ? " [BREACH]" : ""}`,
        first[0] + 6,
        Math.max(18, first[1] - 8)
      );
    } else if (z.zoneType === "stop_line") {
      const stroke = t.redLightActive ? "#ef4444" : "#10b981";
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      const label = t.redLightActive ? "STOP LINE • SIGNAL RED" : "STOP LINE • SIGNAL GREEN";
      const tw = ctx.measureText(label).width;
      const bx = Math.max(4, Math.min(w - tw - 20, first[0] - tw / 2 - 6));
      ctx.fillStyle = "rgba(9,13,22,0.85)";
      ctx.fillRect(bx, Math.max(4, first[1] - 26), tw + 12, 18);
      ctx.fillStyle = stroke;
      ctx.fillText(label, bx + 6, Math.max(17, first[1] - 13));
    } else {
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (const p of pts.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = z.color || "#06b6d4";
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  if (showTrails) {
    ctx.save();
    for (const d of t.detections) {
      if (d.trail.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(d.trail[0][0], d.trail[0][1]);
      for (const p of d.trail.slice(1)) ctx.lineTo(p[0], p[1]);
      ctx.strokeStyle = d.violations.length > 0 ? "rgba(239,68,68,0.85)" : "rgba(56,189,248,0.7)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const d of t.detections) {
    const [x1, y1, x2, y2] = d.box;
    const bw = x2 - x1;
    const bh = y2 - y1;
    const critical = d.violations.some((v) => v.severity === "CRITICAL");
    const flagged = d.violations.length > 0;
    const color = critical
      ? "#ef4444"
      : flagged
      ? "#f59e0b"
      : d.label === "person"
      ? "#10b981"
      : "#38bdf8";

    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = critical ? 2.8 : 2;
    ctx.strokeRect(x1, y1, bw, bh);

    const c = Math.min(14, bw * 0.22, bh * 0.22);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + c); ctx.lineTo(x1, y1); ctx.lineTo(x1 + c, y1);
    ctx.moveTo(x2 - c, y1); ctx.lineTo(x2, y1); ctx.lineTo(x2, y1 + c);
    ctx.moveTo(x1, y2 - c); ctx.lineTo(x1, y2); ctx.lineTo(x1 + c, y2);
    ctx.moveTo(x2 - c, y2); ctx.lineTo(x2, y2); ctx.lineTo(x2, y2 - c);
    ctx.stroke();

    const parts = [`${d.label.toUpperCase()} #${d.id}`, `${Math.round(d.confidence * 100)}%`];
    if (MOTOR_VEHICLES.has(d.label) && d.speedKmh > 0.5) parts.push(`${d.speedKmh.toFixed(0)} km/h`);
    if (d.licensePlate) parts.push(`ANPR:${d.licensePlate}`);
    const label = parts.join(" • ");

    ctx.font = mono;
    const tw = ctx.measureText(label).width;
    const pillY = Math.max(2, y1 - 20);
    const pillX = Math.max(2, Math.min(w - tw - 14, x1));
    ctx.fillStyle = "rgba(9,13,22,0.88)";
    ctx.fillRect(pillX, pillY, tw + 12, 18);
    ctx.fillStyle = color;
    ctx.fillRect(pillX, pillY, 3, 18);
    ctx.fillStyle = "#f8fafc";
    ctx.fillText(label, pillX + 6, pillY + 13);

    if (d.plateRegion) {
      const [px1, py1, px2, py2] = d.plateRegion;
      ctx.save();
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(px1, py1, px2 - px1, py2 - py1);
      ctx.setLineDash([]);
      const tag = `${d.licensePlate ?? ""} ${(d.plateConfidence ?? 0) >= 0 ? `${Math.round((d.plateConfidence ?? 0) * 100)}%` : ""}`.trim();
      if (tag) {
        ctx.font = "700 10px ui-monospace, SFMono-Regular, monospace";
        const tw2 = ctx.measureText(tag).width;
        const ty = Math.max(2, py1 - 15);
        const tx = Math.max(2, Math.min(w - tw2 - 10, px1));
        ctx.fillStyle = "rgba(8,51,68,0.92)";
        ctx.fillRect(tx, ty, tw2 + 8, 14);
        ctx.fillStyle = "#67e8f9";
        ctx.fillText(tag, tx + 4, ty + 10.5);
      }
      ctx.restore();
    }

    const first = d.violations[0];
    if (first) {
      const vw = ctx.measureText(first.message).width;
      const vy = Math.min(h - 20, y2 + 2);
      const vx = Math.max(2, Math.min(w - vw - 12, x1));
      ctx.fillStyle = critical ? "rgba(220,38,38,0.92)" : "rgba(217,119,6,0.92)";
      ctx.fillRect(vx, vy, vw + 10, 17);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(first.message, vx + 5, vy + 12);
    } else if (d.label === "person" && d.ppe) {
      const gear = `${d.ppe.hardHat ? "HAT:OK" : "HAT:NO"} | ${d.ppe.highVisVest ? "VEST:OK" : "VEST:NO"}`;
      const gw = ctx.measureText(gear).width;
      const gy = Math.min(h - 20, y2 + 2);
      const gx = Math.max(2, Math.min(w - gw - 12, x1));
      ctx.fillStyle = "rgba(16,185,129,0.9)";
      ctx.fillRect(gx, gy, gw + 10, 16);
      ctx.fillStyle = "#042f2e";
      ctx.fillText(gear, gx + 5, gy + 11.5);
    }
    ctx.restore();
  }

  if (t.violations.some((v) => v.severity === "CRITICAL")) {
    ctx.save();
    ctx.strokeStyle = "rgba(239,68,68,0.85)";
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.restore();
  }
}
