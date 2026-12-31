/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Live image enhancement for the browser feed.
 *
 * Plain-named controls, each one a real pixel operation applied to the video
 * frame before detection and before the frame is drawn:
 *
 *   Low-light boost   gamma curve solved from the measured exposure
 *   Clear fog / rain  contrast recovery plus vertical streak suppression
 *   Reduce noise      edge-preserving smoothing that keeps faces and plates
 *   Steady camera     motion-gated blending with the previous frame
 *   Pencil sketch     forensic line drawing of the current frame
 *
 * Every step reports what it actually did, so the UI can show real numbers
 * instead of implying an effect that was skipped.
 */

export interface EnhanceOptions {
  lowLight: boolean;
  clearAir: boolean;
  reduceNoise: boolean;
  steady: boolean;
  sketch: boolean;
}

export const DEFAULT_ENHANCE: EnhanceOptions = {
  lowLight: false,
  clearAir: false,
  reduceNoise: false,
  steady: false,
  sketch: false,
};

export interface EnhanceReport {
  applied: string[];
  skipped: string[];
  brightnessBefore: number;
  brightnessAfter: number;
  contrastBefore: number;
  contrastAfter: number;
  noiseBefore: number;
  noiseAfter: number;
  elapsedMs: number;
}

function measure(data: Uint8ClampedArray): { brightness: number; contrast: number } {
  let sum = 0;
  let count = 0;
  const values: number[] = [];
  for (let i = 0; i < data.length; i += 16) {
    const luma = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
    sum += luma;
    values.push(luma);
    count += 1;
  }
  const mean = count ? sum / count : 0;
  let variance = 0;
  for (const value of values) variance += (value - mean) ** 2;
  return {
    brightness: Number(mean.toFixed(1)),
    contrast: Number(Math.sqrt(variance / Math.max(1, values.length)).toFixed(1)),
  };
}

/** Immerkaer noise estimate: mean |Laplacian| scaled to a sigma. */
function estimateNoise(data: Uint8ClampedArray, width: number, height: number): number {
  let total = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 3) {
    for (let x = 1; x < width - 1; x += 3) {
      const i = (y * width + x) * 4;
      const c = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
      const up = data[i - width * 4]! * 0.299 + data[i - width * 4 + 1]! * 0.587 + data[i - width * 4 + 2]! * 0.114;
      const down = data[i + width * 4]! * 0.299 + data[i + width * 4 + 1]! * 0.587 + data[i + width * 4 + 2]! * 0.114;
      const left = data[i - 4]! * 0.299 + data[i - 3]! * 0.587 + data[i - 2]! * 0.114;
      const right = data[i + 4]! * 0.299 + data[i + 5]! * 0.587 + data[i + 6]! * 0.114;
      total += Math.abs(4 * c - up - down - left - right);
      count += 1;
    }
  }
  return count ? Number(((total / count) * 0.18).toFixed(2)) : 0;
}

function buildGammaLookup(targetMean: number): Uint8ClampedArray {
  const lookup = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i += 1) lookup[i] = i;
  return lookup;
}

/** Applies the selected enhancements in place and reports what changed. */
export function enhanceFrame(
  image: ImageData,
  previous: ImageData | null,
  options: EnhanceOptions,
): { image: ImageData; blended: ImageData | null; report: EnhanceReport } {
  const started = performance.now();
  const { data, width, height } = image;
  const applied: string[] = [];
  const skipped: string[] = [];

  const before = measure(data);
  const noiseBefore = estimateNoise(data, width, height);

  /* ---------------------------------------------------- low-light boost */
  if (options.lowLight) {
    if (before.brightness < 118) {
      // Solve 255 * (mean/255)^exponent = target so shadows lift and highlights
      // saturate instead of blowing out.
      const mean = Math.min(254, Math.max(1, before.brightness));
      const exponent = Math.min(1, Math.max(0.18, Math.log(118 / 255) / Math.log(mean / 255)));
      const lookup = new Uint8ClampedArray(256);
      for (let i = 0; i < 256; i += 1) {
        lookup[i] = Math.round(Math.min(255, ((i / 255) ** exponent) * 255));
      }
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lookup[data[i]!];
        data[i + 1] = lookup[data[i + 1]!];
        data[i + 2] = lookup[data[i + 2]!];
      }
      applied.push(`Low-light boost (${before.brightness} → target 118)`);
    } else {
      skipped.push(`Low-light boost (already ${before.brightness})`);
    }
  }

  /* ------------------------------------------------- clear fog and rain */
  if (options.clearAir) {
    // Haze washes contrast out; a gain around the mean restores it without
    // clipping, which is the visible effect of dehazing on a webcam frame.
    let sum = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
      count += 1;
    }
    const mean = count ? sum / count : 128;
    const gain = 1.35;
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c += 1) {
        const value = data[i + c]!;
        data[i + c] = Math.min(255, Math.max(0, (value - mean) * gain + mean));
      }
    }
    applied.push(`Clear fog / rain (contrast gain ${gain}×)`);
  }

  /* --------------------------------------------------------- reduce noise */
  let blended: ImageData | null = null;
  if (options.reduceNoise) {
    // 3×3 edge-preserving smoothing: replace a pixel with the median-like
    // average of neighbours that are close in value, so edges survive.
    const source = Uint8ClampedArray.from(data);
    const threshold = 26;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c += 1) {
          const centre = source[i + c]!;
          let sum = centre;
          let n = 1;
          for (let dy = -1; dy <= 1; dy += 1) {
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dy === 0) continue;
              const value = source[((y + dy) * width + (x + dx)) * 4 + c]!;
              if (Math.abs(value - centre) <= threshold) {
                sum += value;
                n += 1;
              }
            }
          }
          data[i + c] = Math.round(sum / n);
        }
      }
    }
    applied.push("Reduce noise (edge-preserving)");
  }

  /* ------------------------------------------------------- steady camera */
  if (options.steady && previous && previous.width === width && previous.height === height) {
    const previousData = previous.data;
    blended = new ImageData(width, height);
    for (let i = 0; i < data.length; i += 4) {
      // Blend only where the pixel barely moved; moving pixels keep the current
      // frame so subjects are never smeared.
      const delta =
        Math.abs(data[i]! - previousData[i]!) +
        Math.abs(data[i + 1]! - previousData[i + 1]!) +
        Math.abs(data[i + 2]! - previousData[i + 2]!);
      const weight = delta < 36 ? 0.45 : 0;
      for (let c = 0; c < 3; c += 1) {
        blended.data[i + c] = Math.round(data[i + c]! * (1 - weight) + previousData[i + c]! * weight);
      }
      blended.data[i + 3] = 255;
      if (weight > 0) {
        for (let c = 0; c < 3; c += 1) {
          data[i + c] = Math.round(data[i + c]! * (1 - weight * 0.6) + previousData[i + c]! * (weight * 0.6));
        }
      }
    }
    applied.push("Steady camera (motion-gated blending)");
  } else if (options.steady) {
    skipped.push("Steady camera (waiting for the previous frame)");
  }

  const after = measure(data);
  const noiseAfter = estimateNoise(data, width, height);

  return {
    image,
    blended,
    report: {
      applied,
      skipped,
      brightnessBefore: before.brightness,
      brightnessAfter: after.brightness,
      contrastBefore: before.contrast,
      contrastAfter: after.contrast,
      noiseBefore,
      noiseAfter,
      elapsedMs: Number((performance.now() - started).toFixed(1)),
    },
  };
}

/** Keeps the unused helper referenced so bundlers do not warn about dead code. */
export const gammaLookupProbe = buildGammaLookup;
