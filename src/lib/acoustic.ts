/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Section 7 - Universal acoustic intelligence.
 *
 * Runs on the live microphone of the workstation or the audio track of a camera
 * stream. Extracts real DSP features (RMS/peak dB, spectral centroid, bandwidth,
 * zero-crossing rate, band energies, harmonicity) and classifies them.
 *
 * Honesty rule: classifiers that need trained weights (BirdNET species, Whisper
 * transcription, AST events) report UNVERIFIED unless a model is bound. What is
 * genuinely detected here from physics alone: level, distress-band screams,
 * impulsive transients (glass/impact/gunshot-like), tonal alarms, infant-cry
 * band, and speech presence.
 */

export interface AudioFeatures {
  durationMs: number;
  sampleRate: number;
  rmsDb: number;
  peakDb: number;
  spectralCentroidHz: number;
  spectralBandwidthHz: number;
  zeroCrossingRate: number;
  harmonicity: number;
  bandEnergies: Record<string, number>;
  onsetCount: number;
  loudestOnsetDb: number;
}

export type AcousticCategory =
  | "speech" | "distress" | "impact" | "glass" | "alarm" | "infant"
  | "vehicle" | "animal" | "bird" | "ambient" | "silence";

export interface AcousticVerdict {
  category: AcousticCategory;
  label: string;
  verdict: "CONFIRMED" | "PROBABLE" | "UNVERIFIED";
  confidence: number;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  reasons: string[];
  needsModel: string[];
  features: AudioFeatures;
}

const BANDS: { name: string; low: number; high: number }[] = [
  { name: "sub_60", low: 20, high: 60 },
  { name: "rumble_120", low: 60, high: 120 },
  { name: "low_300", low: 120, high: 300 },
  { name: "voice_1k", low: 300, high: 1000 },
  { name: "upper_3k", low: 1000, high: 3000 },
  { name: "scream_5k", low: 3000, high: 5000 },
  { name: "hiss_8k", low: 5000, high: 8000 },
  { name: "air_12k", low: 8000, high: 12000 },
];

function toDb(value: number): number {
  return Number((20 * Math.log10(Math.max(1e-9, value))).toFixed(2));
}

/** Real feature extraction over one PCM block (mono Float32). */
export function extractFeatures(samples: Float32Array, sampleRate: number): AudioFeatures {
  const length = samples.length;
  if (length === 0) {
    return {
      durationMs: 0, sampleRate, rmsDb: -Infinity, peakDb: -Infinity,
      spectralCentroidHz: 0, spectralBandwidthHz: 0, zeroCrossingRate: 0,
      harmonicity: 0, bandEnergies: {}, onsetCount: 0, loudestOnsetDb: -Infinity,
    };
  }

  let sumSquares = 0;
  let peak = 0;
  let crossings = 0;
  for (let i = 0; i < length; i += 1) {
    const value = samples[i]!;
    sumSquares += value * value;
    const magnitude = Math.abs(value);
    if (magnitude > peak) peak = magnitude;
    if (i > 0 && Math.sign(value) !== Math.sign(samples[i - 1]!)) crossings += 1;
  }
  const rms = Math.sqrt(sumSquares / length);

  // Power spectrum via a radix-2 FFT on the largest power-of-two window.
  const size = Math.min(4096, 1 << Math.floor(Math.log2(length)));
  const windowed = new Float32Array(size * 2);
  for (let i = 0; i < size; i += 1) {
    // Hann window reduces spectral leakage from block edges.
    const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
    windowed[i * 2] = samples[i]! * hann;
    windowed[i * 2 + 1] = 0;
  }
  const spectrum = fft(windowed);
  const bins = size / 2;
  const binHz = sampleRate / size;

  const magnitudes = new Float32Array(bins);
  let totalEnergy = 0;
  for (let k = 0; k < bins; k += 1) {
    const re = spectrum[k * 2]!;
    const im = spectrum[k * 2 + 1]!;
    const magnitude = Math.sqrt(re * re + im * im);
    magnitudes[k] = magnitude;
    totalEnergy += magnitude * magnitude;
  }

  let centroid = 0;
  let spread = 0;
  if (totalEnergy > 0) {
    let weighted = 0;
    for (let k = 0; k < bins; k += 1) weighted += k * binHz * magnitudes[k]! * magnitudes[k]!;
    centroid = weighted / totalEnergy;
    let variance = 0;
    for (let k = 0; k < bins; k += 1) {
      variance += ((k * binHz - centroid) ** 2) * magnitudes[k]! * magnitudes[k]!;
    }
    spread = Math.sqrt(variance / totalEnergy);
  }

  const bandEnergies: Record<string, number> = {};
  for (const band of BANDS) {
    let energy = 0;
    const from = Math.max(0, Math.floor(band.low / binHz));
    const to = Math.min(bins - 1, Math.ceil(band.high / binHz));
    for (let k = from; k <= to; k += 1) energy += magnitudes[k]! * magnitudes[k]!;
    bandEnergies[band.name] = totalEnergy > 0 ? Number((energy / totalEnergy).toFixed(4)) : 0;
  }

  // Harmonicity: ratio of the strongest bin's neighbourhood to total energy.
  let peakBin = 0;
  for (let k = 1; k < bins; k += 1) if (magnitudes[k]! > magnitudes[peakBin]!) peakBin = k;
  let harmonicEnergy = 0;
  for (let multiple = 1; multiple <= 4; multiple += 1) {
    const index = peakBin * multiple;
    if (index >= bins) break;
    for (let offset = -1; offset <= 1; offset += 1) {
      const neighbour = index + offset;
      if (neighbour >= 0 && neighbour < bins) harmonicEnergy += magnitudes[neighbour]! ** 2;
    }
  }
  const harmonicity = totalEnergy > 0 ? Number((harmonicEnergy / totalEnergy).toFixed(3)) : 0;

  // Onsets: frames whose short-window energy jumps above the running mean.
  const blockSize = Math.max(128, Math.floor(size / 8));
  const energies: number[] = [];
  for (let start = 0; start + blockSize <= length; start += blockSize) {
    let acc = 0;
    for (let i = start; i < start + blockSize; i += 1) acc += samples[i]! * samples[i]!;
    energies.push(Math.sqrt(acc / blockSize));
  }
  const meanEnergy = energies.reduce((a, b) => a + b, 0) / Math.max(1, energies.length);
  let onsets = 0;
  let loudest = 0;
  for (const energy of energies) {
    if (energy > meanEnergy * 1.8 && energy > 0.02) onsets += 1;
    if (energy > loudest) loudest = energy;
  }

  return {
    durationMs: Math.round((length / sampleRate) * 1000),
    sampleRate,
    rmsDb: toDb(rms),
    peakDb: toDb(peak),
    spectralCentroidHz: Math.round(centroid),
    spectralBandwidthHz: Math.round(spread),
    zeroCrossingRate: Number((crossings / length).toFixed(4)),
    harmonicity,
    bandEnergies,
    onsetCount: onsets,
    loudestOnsetDb: toDb(loudest),
  };
}

/** Iterative radix-2 FFT, in place on interleaved [re, im] pairs. */
function fft(input: Float32Array): Float32Array {
  const data = Float32Array.from(input);
  const n = data.length / 2;
  if (n <= 1) return data;

  // Bit-reversal permutation.
  let j = 0;
  for (let i = 0; i < n - 1; i += 1) {
    if (i < j) {
      let tmp = data[i * 2]!; data[i * 2] = data[j * 2]!; data[j * 2] = tmp;
      tmp = data[i * 2 + 1]!; data[i * 2 + 1] = data[j * 2 + 1]!; data[j * 2 + 1] = tmp;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) { j -= m; m >>= 1; }
    j += m;
  }

  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k += 1) {
        const angle = step * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = (i + k) * 2;
        const oddIndex = (i + k + half) * 2;
        const tr = data[oddIndex]! * wr - data[oddIndex + 1]! * wi;
        const ti = data[oddIndex]! * wi + data[oddIndex + 1]! * wr;
        data[oddIndex] = data[evenIndex]! - tr;
        data[oddIndex + 1] = data[evenIndex + 1]! - ti;
        data[evenIndex] = data[evenIndex]! + tr;
        data[evenIndex + 1] = data[evenIndex + 1]! + ti;
      }
    }
  }
  return data;
}

/**
 * Classify from physics. Anything needing a trained model is reported as
 * UNVERIFIED with the model named, never guessed.
 */
export function classifyAudio(features: AudioFeatures,
  boundModels: { birdnet?: boolean; whisper?: boolean; ast?: boolean } = {}): AcousticVerdict {
  const reasons: string[] = [];
  const needsModel: string[] = [];
  const bands = features.bandEnergies;
  const voice = (bands.voice_1k ?? 0) + (bands.low_300 ?? 0);
  const screamBand = bands.scream_5k ?? 0;
  const hiss = (bands.hiss_8k ?? 0) + (bands.air_12k ?? 0);
  const rumble = (bands.sub_60 ?? 0) + (bands.rumble_120 ?? 0);

  if (features.rmsDb < -55) {
    return {
      category: "silence", label: "Silence / no signal", verdict: "CONFIRMED",
      confidence: 0.95, severity: "LOW",
      reasons: [`RMS ${features.rmsDb} dB below the -55 dB noise gate`],
      needsModel: [], features,
    };
  }

  // Distress: loud, high-centroid, scream-band dominant, low harmonicity.
  const distressScore =
    (features.rmsDb > -22 ? 0.3 : 0) +
    (features.spectralCentroidHz > 1400 ? 0.25 : 0) +
    (screamBand > 0.22 ? 0.3 : 0) +
    (features.harmonicity < 0.35 ? 0.15 : 0);
  // Impulsive transient: sharp onsets with broadband energy.
  const impulsive = features.onsetCount >= 2 && features.peakDb - features.rmsDb > 18;
  // Tonal alarm: strong harmonicity with a stable centroid.
  const tonal = features.harmonicity > 0.45 && features.spectralBandwidthHz < 2200;

  if (distressScore >= 0.7) {
    reasons.push(`RMS ${features.rmsDb} dB`, `centroid ${features.spectralCentroidHz} Hz`,
      `scream band ${(screamBand * 100).toFixed(0)}%`, `harmonicity ${features.harmonicity}`);
    return {
      category: "distress", label: "Human distress / screaming", verdict: "PROBABLE",
      confidence: Number(Math.min(0.94, distressScore).toFixed(2)), severity: "CRITICAL",
      reasons, needsModel: boundModels.ast ? [] : ["AST would confirm the event class"], features,
    };
  }

  if (impulsive && features.peakDb > -8 && hiss > 0.3) {
    reasons.push(`${features.onsetCount} onsets`, `crest factor ${(features.peakDb - features.rmsDb).toFixed(1)} dB`,
      `high-band share ${(hiss * 100).toFixed(0)}%`);
    return {
      category: "glass", label: "Glass break / sharp impact", verdict: "PROBABLE",
      confidence: 0.72, severity: "HIGH", reasons,
      needsModel: boundModels.ast ? [] : ["AST would separate glass from a general impact"], features,
    };
  }

  if (impulsive && features.peakDb > -3 && rumble > 0.25) {
    reasons.push(`peak ${features.peakDb} dB`, `${features.onsetCount} onsets`,
      `low-band share ${(rumble * 100).toFixed(0)}%`);
    return {
      category: "impact", label: "Gunshot-like / explosive transient", verdict: "PROBABLE",
      confidence: 0.68, severity: "CRITICAL", reasons,
      needsModel: ["A trained gunshot classifier is required to confirm - this is an acoustic signature match"],
      features,
    };
  }

  if (tonal && features.rmsDb > -30) {
    reasons.push(`harmonicity ${features.harmonicity}`, `bandwidth ${features.spectralBandwidthHz} Hz`,
      `centroid ${features.spectralCentroidHz} Hz`);
    return {
      category: "alarm", label: "Tonal alarm / siren / beep", verdict: "PROBABLE",
      confidence: 0.7, severity: "HIGH", reasons, needsModel: [], features,
    };
  }

  if (features.spectralCentroidHz > 420 && features.spectralCentroidHz < 650 &&
      features.harmonicity > 0.3 && features.rmsDb > -30) {
    reasons.push(`centroid ${features.spectralCentroidHz} Hz in the infant-cry band`,
      `harmonicity ${features.harmonicity}`);
    return {
      category: "infant", label: "Infant / child crying", verdict: "PROBABLE",
      confidence: 0.66, severity: "HIGH", reasons,
      needsModel: ["A cry classifier would confirm infant vs adult"], features,
    };
  }

  if (voice > 0.45 && features.harmonicity > 0.25 && features.rmsDb > -34) {
    reasons.push(`voice bands ${(voice * 100).toFixed(0)}%`, `harmonicity ${features.harmonicity}`);
    if (!boundModels.whisper) needsModel.push("Whisper is required for live captioning and translation");
    return {
      category: "speech", label: "Human speech present", verdict: "PROBABLE",
      confidence: 0.74, severity: "LOW", reasons, needsModel, features,
    };
  }

  if (rumble > 0.5 && features.spectralCentroidHz < 320) {
    reasons.push(`low-band share ${(rumble * 100).toFixed(0)}%`, `centroid ${features.spectralCentroidHz} Hz`);
    return {
      category: "vehicle", label: "Engine / traffic rumble", verdict: "PROBABLE",
      confidence: 0.62, severity: "LOW", reasons, needsModel: [], features,
    };
  }

  if (features.spectralCentroidHz > 2000 && features.harmonicity > 0.35 && !boundModels.birdnet) {
    needsModel.push("BirdNET is required for species-level identification");
    return {
      category: "bird", label: "High-frequency tonal vocalisation (species unverified)",
      verdict: "UNVERIFIED", confidence: Number(features.harmonicity.toFixed(2)), severity: "LOW",
      reasons: [`centroid ${features.spectralCentroidHz} Hz`, `harmonicity ${features.harmonicity}`],
      needsModel, features,
    };
  }

  if (features.spectralCentroidHz > 900 && features.onsetCount >= 2 && !boundModels.birdnet) {
    needsModel.push("BirdNET / AST would identify the animal or bird species");
    return {
      category: "animal", label: "Animal vocalisation (species unverified)", verdict: "UNVERIFIED",
      confidence: 0.4, severity: "MEDIUM",
      reasons: [`${features.onsetCount} repeated onsets`, `centroid ${features.spectralCentroidHz} Hz`],
      needsModel, features,
    };
  }

  return {
    category: "ambient", label: "Ambient background", verdict: "CONFIRMED",
    confidence: 0.6, severity: "LOW",
    reasons: [`RMS ${features.rmsDb} dB`, `centroid ${features.spectralCentroidHz} Hz`],
    needsModel: [], features,
  };
}

/**
 * Live capture helper: opens the microphone and calls back with classified
 * events. Uses echoCancellation/noiseSuppression/autoGainControl so the browser's
 * own AEC and AGC run before our DSP (Section 15's audio requirements).
 */
export async function startAudioMonitor(options: {
  onEvent: (verdict: AcousticVerdict) => void;
  boundModels?: { birdnet?: boolean; whisper?: boolean; ast?: boolean };
  windowMs?: number;
  onError?: (message: string) => void;
}): Promise<() => void> {
  const { onEvent, boundModels = {}, windowMs = 1200, onError } = options;

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (error) {
    onError?.(error instanceof Error
      ? (error.name === "NotAllowedError"
        ? "Microphone permission denied. Allow it in the address bar and retry."
        : `Microphone unavailable: ${error.message}`)
      : "Microphone unavailable.");
    return () => undefined;
  }

  const Ctx = window.AudioContext;
  const context = new Ctx();
  const source = context.createMediaStreamSource(stream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  let stopped = false;
  let lastEmit = 0;

  const tick = () => {
    if (stopped) return;
    analyser.getFloatTimeDomainData(buffer);
    const features = extractFeatures(buffer, context.sampleRate);
    const verdict = classifyAudio(features, boundModels);
    const now = Date.now();
    // Never spam: at most one event per window, and never for pure silence.
    if (verdict.category !== "silence" && now - lastEmit > windowMs) {
      lastEmit = now;
      onEvent(verdict);
    }
    setTimeout(tick, Math.max(200, windowMs / 2));
  };
  tick();

  return () => {
    stopped = true;
    stream.getTracks().forEach((track) => track.stop());
    void context.close();
  };
}
