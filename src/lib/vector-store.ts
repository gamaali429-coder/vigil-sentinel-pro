/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { LearningCategory } from "@/db/schema";

export const EMBEDDING_DIM = 64;

export interface OpenVocabSeedClass {
  label: string;
  displayName: string;
  category: LearningCategory;
  textPrompt: string;
}

/**
 * Default YOLO-World open-vocabulary classes loaded automatically with zero
 * manual training or per-class image uploads required.
 */
export const DEFAULT_OPEN_VOCAB_CLASSES: OpenVocabSeedClass[] = [
  // Everyday items & personal electronics
  { label: "mobile phone", displayName: "Mobile Phone", category: "electronics", textPrompt: "smartphone mobile phone cell phone held in hand or on desk" },
  { label: "laptop", displayName: "Laptop", category: "electronics", textPrompt: "laptop notebook computer open or closed" },
  { label: "charger", displayName: "Charger / Adapter", category: "electronics", textPrompt: "phone charger wall adapter usb charging cable" },
  { label: "power bank", displayName: "Power Bank", category: "electronics", textPrompt: "portable power bank battery pack charger" },
  { label: "earbuds", displayName: "Earbuds / TWS", category: "electronics", textPrompt: "wireless earbuds airpods earphones charging case" },
  { label: "headphones", displayName: "Headphones", category: "electronics", textPrompt: "over-ear headphones headset" },
  { label: "tablet", displayName: "Tablet / iPad", category: "electronics", textPrompt: "tablet ipad touchscreen device" },
  { label: "smartwatch", displayName: "Smartwatch", category: "electronics", textPrompt: "smartwatch fitness tracker wristwatch" },
  { label: "backpack", displayName: "Backpack / Bag", category: "everyday", textPrompt: "backpack school bag satchel carry bag" },
  { label: "water bottle", displayName: "Water Bottle", category: "everyday", textPrompt: "water bottle flask thermos beverage" },
  { label: "wallet", displayName: "Wallet", category: "everyday", textPrompt: "leather wallet purse cardholder" },
  { label: "keys", displayName: "Keys / Keychain", category: "everyday", textPrompt: "metal keys keychain car key" },
  { label: "book", displayName: "Book / Notebook", category: "everyday", textPrompt: "textbook notebook diary folder" },
  { label: "cup", displayName: "Cup / Mug", category: "everyday", textPrompt: "coffee cup mug tumbler" },
  // Construction PPE
  { label: "hard hat", displayName: "Hard Hat / Helmet", category: "ppe", textPrompt: "construction safety hard hat helmet yellow white" },
  { label: "high-vis vest", displayName: "High-Vis Safety Vest", category: "ppe", textPrompt: "high visibility reflective safety vest neon yellow orange" },
  { label: "safety glasses", displayName: "Safety Glasses", category: "ppe", textPrompt: "protective safety goggles glasses eyewear" },
  { label: "safety gloves", displayName: "Safety Gloves", category: "ppe", textPrompt: "industrial work gloves protective handwear" },
  { label: "safety boots", displayName: "Safety Boots", category: "ppe", textPrompt: "steel toe work boots construction footwear" },
  { label: "face mask", displayName: "Face Mask / Respirator", category: "ppe", textPrompt: "protective face mask respirator n95" },
  // Attendance / Face recognition anchor
  { label: "face", displayName: "Human Face", category: "face", textPrompt: "human face portrait student attendance identity" },
];

/** Normalise a vector to unit length so dot product equals cosine similarity. */
export function normalizeVector(vec: number[]): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i]! * vec[i]!;
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-8) return vec.map(() => 0);
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function hashToken(token: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/**
 * Generates a deterministic, normalised 64-D semantic+visual embedding vector
 * from text labels/prompts and an optional base64 image descriptor.
 * When the Python YOLO-World / CLIP microservice supplies an external embedding,
 * callers can store that directly instead (cosineSimilarity supports any shared dimension).
 */
export function computeEmbedding(text: string, imageDataUrl?: string | null): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\s_-]/g, " ");
  const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 2);

  // Text token + character trigram projection across first 48 dims
  for (const token of tokens) {
    const idx = hashToken(token, 2166136261) % 48;
    const sign = (hashToken(token, 0x9e3779b1) & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * 1.0;

    for (let i = 0; i <= token.length - 3; i += 1) {
      const tri = token.slice(i, i + 3);
      const tidx = hashToken(tri, 374761393) % 48;
      const tsign = (hashToken(tri, 668265263) & 1) === 0 ? 0.35 : -0.35;
      vec[tidx] = (vec[tidx] ?? 0) + tsign;
    }
  }

  // Optional base64 image byte-distribution signature across last 16 dims
  if (imageDataUrl && imageDataUrl.length > 64) {
    const comma = imageDataUrl.indexOf(",");
    const payload = comma >= 0 ? imageDataUrl.slice(comma + 1) : imageDataUrl;
    const step = Math.max(1, Math.floor(payload.length / 256));
    const bins = new Array<number>(16).fill(0);
    for (let i = 0; i < payload.length; i += step) {
      const code = payload.charCodeAt(i);
      bins[code % 16] = (bins[code % 16] ?? 0) + 1;
    }
    for (let b = 0; b < 16; b += 1) {
      vec[48 + b] = bins[b]! * 0.15;
    }
  }

  return normalizeVector(vec);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom < 1e-8 ? 0 : dot / denom;
}

export interface VectorCandidate {
  id: number;
  label: string;
  displayName: string;
  category: LearningCategory;
  embeddingJson: number[];
}

export interface VectorMatch {
  candidate: VectorCandidate;
  score: number;
}

export function findBestVectorMatch(
  queryEmbedding: number[],
  candidates: VectorCandidate[],
  categoryFilter?: LearningCategory,
  minScore = 0.35,
): VectorMatch | null {
  let best: VectorMatch | null = null;
  for (const candidate of candidates) {
    if (categoryFilter && candidate.category !== categoryFilter) continue;
    const score = cosineSimilarity(queryEmbedding, candidate.embeddingJson);
    if (score >= minScore && (!best || score > best.score)) {
      best = { candidate, score: Number(score.toFixed(4)) };
    }
  }
  return best;
}

/**
 * Maps raw COCO-SSD / YOLO labels to Vigil Sentinel Pro open-vocabulary categories
 * so everyday items, electronics, PPE, and faces are categorized uniformly.
 */
export function categorizeDetectionLabel(label: string): LearningCategory {
  const l = label.toLowerCase();
  if (
    l.includes("hard hat") ||
    l.includes("hardhat") ||
    l.includes("helmet") ||
    l.includes("vest") ||
    l.includes("safety") ||
    l.includes("goggle") ||
    l.includes("glove") ||
    l.includes("mask") ||
    l.includes("boot") ||
    l.includes("ppe")
  ) {
    return "ppe";
  }
  if (
    l.includes("phone") ||
    l.includes("laptop") ||
    l.includes("charger") ||
    l.includes("power bank") ||
    l.includes("powerbank") ||
    l.includes("earbud") ||
    l.includes("airpod") ||
    l.includes("headphone") ||
    l.includes("tablet") ||
    l.includes("keyboard") ||
    l.includes("mouse") ||
    l.includes("watch") ||
    l.includes("tv") ||
    l.includes("monitor") ||
    l.includes("remote") ||
    l.includes("cable")
  ) {
    return "electronics";
  }
  if (l.includes("face") || l.includes("student") || l.includes("identity")) {
    return "face";
  }
  if (
    l.includes("backpack") ||
    l.includes("bag") ||
    l.includes("bottle") ||
    l.includes("cup") ||
    l.includes("book") ||
    l.includes("wallet") ||
    l.includes("key") ||
    l.includes("chair") ||
    l.includes("person")
  ) {
    return "everyday";
  }
  return "custom";
}
