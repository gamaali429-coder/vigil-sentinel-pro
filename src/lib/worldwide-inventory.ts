/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { DetectedInventoryDto } from "@/types/vigilai";
import type { InventoryRuleMode, InventoryWatchRuleRow, LearningCategory, Severity } from "@/db/schema";

export type WorldDomainKey =
  | "electronics_it"
  | "ppe_safety"
  | "vehicles_fleet"
  | "animals_wildlife"
  | "retail_products"
  | "tools_industrial"
  | "hazmat_threats"
  | "medical_lab"
  | "people_identity"
  | "everyday_assets";

export type InventoryRiskTier = "NORMAL" | "HIGH_VALUE" | "RESTRICTED" | "HAZARD";
export type InventoryWindowKey = "1h" | "24h" | "7d" | "30d" | "all";
export type AssetTrend = "RISING" | "FALLING" | "STABLE";

export interface WorldDomainMeta {
  key: WorldDomainKey;
  code: string;
  label: string;
  shortLabel: string;
  hexColor: string;
  chipClass: string;
  dotClass: string;
  defaultRisk: InventoryRiskTier;
  keywords: string[];
}

export const WORLDWIDE_DOMAINS: WorldDomainMeta[] = [
  {
    key: "electronics_it",
    code: "IT-ELEC",
    label: "Electronics, IT & Hardware Plugins",
    shortLabel: "Electronics & IT",
    hexColor: "#06b6d4",
    chipClass: "border-cyan-500/35 bg-cyan-500/12 text-cyan-500 dark:text-cyan-300",
    dotClass: "bg-cyan-400",
    defaultRisk: "HIGH_VALUE",
    keywords: [
      "cell phone", "mobile phone", "smartphone", "iphone", "android", "phone", "laptop", "macbook",
      "notebook computer", "desktop", "computer", "pc", "monitor", "screen", "tv", "television",
      "display", "keyboard", "mouse", "tablet", "ipad", "smartwatch", "charger", "power bank",
      "adapter", "usb", "cable", "hdmi", "ethernet", "type-c", "vga", "earbuds", "airpods",
      "earphones", "headphones", "headset", "speaker", "microphone", "router", "modem", "switch",
      "access point", "server", "rack", "gpu", "graphics card", "cpu", "processor", "ram", "ssd",
      "hdd", "hard drive", "motherboard", "power supply", "psu", "raspberry pi", "arduino", "esp32",
      "microcontroller", "sensor", "pcb", "circuit board", "drone", "quadcopter", "uav", "cctv",
      "ip camera", "webcam", "camera", "projector", "printer", "scanner", "pos terminal", "barcode scanner",
      "solar inverter", "solar panel", "battery", "ups", "remote", "radio", "walkie", "power strip",
      "flash drive", "sd card", "webcam", "electronics",
    ],
  },
  {
    key: "ppe_safety",
    code: "SAF-PPE",
    label: "PPE & Safety Compliance Gear",
    shortLabel: "PPE & Safety",
    hexColor: "#f59e0b",
    chipClass: "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-300",
    dotClass: "bg-amber-400",
    defaultRisk: "NORMAL",
    keywords: [
      "hard hat", "hardhat", "helmet", "safety helmet", "motorcycle helmet", "high-vis vest",
      "high vis vest", "safety vest", "reflective vest", "hi-vis", "vest", "safety glasses",
      "safety goggles", "goggles", "welding mask", "welding helmet", "face shield", "respirator",
      "n95", "face mask", "mask", "safety gloves", "work gloves", "nitrile gloves", "gloves",
      "safety boots", "steel toe", "work boots", "boots", "fall harness", "safety harness",
      "harness", "lanyard", "ear muffs", "earplugs", "ear protection", "chemical apron",
      "lab coat", "hazmat suit", "coveralls", "fire extinguisher", "extinguisher", "first aid",
      "safety cone", "traffic cone", "cone", "barricade", "barrier", "life jacket", "buoy",
      "seatbelt", "seat belt", "airbag", "ppe",
    ],
  },
  {
    key: "vehicles_fleet",
    code: "VEH-FLT",
    label: "Vehicles, Transport & Fleet",
    shortLabel: "Vehicles & Fleet",
    hexColor: "#3b82f6",
    chipClass: "border-blue-500/35 bg-blue-500/12 text-blue-600 dark:text-blue-300",
    dotClass: "bg-blue-400",
    defaultRisk: "HIGH_VALUE",
    keywords: [
      "car", "sedan", "suv", "truck", "pickup", "lorry", "trailer", "semi", "bus", "coach",
      "van", "minivan", "motorcycle", "motorbike", "bike", "bicycle", "scooter", "e-scooter",
      "rickshaw", "tuk tuk", "ambulance", "police car", "fire truck", "taxi", "cab", "forklift",
      "excavator", "bulldozer", "crane", "loader", "tractor", "harvester", "roller", "dumper",
      "golf cart", "wheelbarrow", "boat", "ship", "vessel", "yacht", "canoe", "kayak", "airplane",
      "aircraft", "plane", "jet", "helicopter", "train", "locomotive", "subway", "tram", "metro",
      "license plate", "number plate", "tire", "tyre", "wheel", "vehicle", "fleet",
    ],
  },
  {
    key: "animals_wildlife",
    code: "BIO-ANI",
    label: "Global Animals & Wildlife",
    shortLabel: "Animals & Wildlife",
    hexColor: "#10b981",
    chipClass: "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300",
    dotClass: "bg-emerald-400",
    defaultRisk: "RESTRICTED",
    keywords: [
      "dog", "puppy", "german shepherd", "cat", "kitten", "cow", "cattle", "bull", "calf",
      "buffalo", "ox", "yak", "goat", "sheep", "lamb", "ram", "horse", "pony", "mare", "donkey",
      "mule", "camel", "pig", "boar", "hog", "lion", "tiger", "leopard", "cheetah", "jaguar",
      "panther", "elephant", "bear", "wolf", "fox", "jackal", "hyena", "deer", "stag", "elk",
      "antelope", "gazelle", "giraffe", "zebra", "rhino", "hippo", "monkey", "ape", "gorilla",
      "chimpanzee", "baboon", "rabbit", "hare", "squirrel", "rat", "mouse animal", "rodent",
      "hedgehog", "raccoon", "kangaroo", "koala", "panda", "otter", "bird", "eagle", "hawk",
      "falcon", "vulture", "crow", "raven", "pigeon", "dove", "sparrow", "parrot", "peacock",
      "owl", "duck", "goose", "swan", "chicken", "rooster", "hen", "turkey", "ostrich", "penguin",
      "flamingo", "seagull", "snake", "cobra", "viper", "python", "lizard", "gecko", "iguana",
      "crocodile", "alligator", "turtle", "tortoise", "frog", "toad", "fish", "shark", "dolphin",
      "whale", "octopus", "crab", "lobster", "shrimp", "bee", "wasp", "spider", "scorpion",
      "insect", "butterfly", "wildlife", "animal", "livestock",
    ],
  },
  {
    key: "retail_products",
    code: "RET-SKU",
    label: "Commercial, Retail & Food SKUs",
    shortLabel: "Retail & Food",
    hexColor: "#f97316",
    chipClass: "border-orange-500/35 bg-orange-500/12 text-orange-600 dark:text-orange-300",
    dotClass: "bg-orange-400",
    defaultRisk: "NORMAL",
    keywords: [
      "bottle", "water bottle", "pepsi", "coke", "cola", "soda", "beverage", "drink", "flask",
      "thermos", "can", "tin", "cup", "mug", "glass", "wine glass", "plate", "dish", "bowl",
      "fork", "knife utensil", "spoon", "tray", "box", "cardboard box", "carton", "parcel",
      "package", "crate", "pallet", "shipping box", "bag", "shopping bag", "tote", "snack",
      "chips", "bread", "donut", "cake", "cookie", "pizza", "burger", "sandwich", "hot dog",
      "apple", "banana", "orange", "mango", "broccoli", "carrot", "fruit", "vegetable", "grocery",
      "milk", "cheese", "egg", "yogurt", "meat", "perfume", "cosmetic", "lotion", "shampoo",
      "soap", "detergent", "toothpaste", "toothbrush", "shoe", "sneaker", "sandal", "heel",
      "shirt", "jacket", "coat", "jeans", "clothing", "garment", "hat", "cap", "tie", "handbag",
      "purse", "suitcase", "luggage", "watch", "ring", "necklace", "jewelry", "glasses", "sunglasses",
      "barcode", "qr code", "receipt", "product", "sku", "retail",
    ],
  },
  {
    key: "tools_industrial",
    code: "IND-TOL",
    label: "Industrial Tools & Machinery",
    shortLabel: "Tools & Machines",
    hexColor: "#6366f1",
    chipClass: "border-indigo-500/35 bg-indigo-500/12 text-indigo-600 dark:text-indigo-300",
    dotClass: "bg-indigo-400",
    defaultRisk: "NORMAL",
    keywords: [
      "hammer", "mallet", "drill", "power drill", "wrench", "spanner", "screwdriver", "pliers",
      "cutter", "saw", "chainsaw", "hacksaw", "grinder", "angle grinder", "sander", "chisel",
      "level", "tape measure", "caliper", "multimeter", "clamp", "vise", "ladder", "scaffold",
      "toolbox", "tool bag", "generator", "compressor", "air compressor", "pump", "water pump",
      "motor", "engine", "turbine", "welding torch", "welder", "solder", "pallet jack", "hoist",
      "winch", "jack", "valve", "pressure gauge", "gauge", "pipe", "duct", "cable reel",
      "extension cord", "conveyor", "cnc", "lathe", "machinery", "equipment", "tool", "shovel",
      "spade", "pickaxe", "rake", "hose",
    ],
  },
  {
    key: "hazmat_threats",
    code: "HAZ-SEC",
    label: "Hazmat, Fire & Security Threats",
    shortLabel: "Hazmat & Threats",
    hexColor: "#ef4444",
    chipClass: "border-red-500/40 bg-red-500/15 text-red-600 dark:text-red-300",
    dotClass: "bg-red-500",
    defaultRisk: "HAZARD",
    keywords: [
      "fire", "flame", "blaze", "smoke", "wildfire", "ember", "spark", "explosion", "blast",
      "chemical drum", "drum", "barrel", "chemical spill", "spill", "leak", "gas leak", "puddle",
      "gas cylinder", "propane", "lpg", "cylinder", "toxic", "acid", "corrosive", "flammable",
      "hazmat", "biohazard", "radiation", "radioactive", "fuel can", "jerry can", "oil slick",
      "knife", "dagger", "machete", "sword", "blade", "gun", "pistol", "handgun", "rifle",
      "shotgun", "firearm", "weapon", "grenade", "bomb", "explosive", "ammunition", "bullet",
      "crowbar", "bat", "baseball bat", "club", "pepper spray", "taser", "wire cutter", "bolt cutter",
      "suspicious package", "unattended bag", "hazard", "threat", "danger",
    ],
  },
  {
    key: "medical_lab",
    code: "MED-LAB",
    label: "Medical, Clinical & Lab Assets",
    shortLabel: "Medical & Lab",
    hexColor: "#ec4899",
    chipClass: "border-pink-500/35 bg-pink-500/12 text-pink-600 dark:text-pink-300",
    dotClass: "bg-pink-400",
    defaultRisk: "HIGH_VALUE",
    keywords: [
      "stethoscope", "syringe", "needle", "iv bag", "iv drip", "infusion", "wheelchair",
      "stretcher", "gurney", "hospital bed", "crutch", "walker", "defibrillator", "aed",
      "ecg", "ekg", "ventilator", "oxygen tank", "oxygen cylinder", "inhaler", "bp monitor",
      "thermometer", "oximeter", "microscope", "centrifuge", "beaker", "flask lab", "erlenmeyer",
      "test tube", "pipette", "petri dish", "bunsen", "fume hood", "biosafety", "incubator",
      "pill bottle", "medicine", "tablet med", "capsule", "vaccine", "vial", "ampoule", "bandage",
      "gauze", "scalpel", "surgical", "medical", "clinical", "autoclave", "xray", "mri", "ultrasound",
    ],
  },
  {
    key: "people_identity",
    code: "HUM-ID",
    label: "People, Faces & Enrolled Identities",
    shortLabel: "People & Faces",
    hexColor: "#8b5cf6",
    chipClass: "border-violet-500/35 bg-violet-500/12 text-violet-600 dark:text-violet-300",
    dotClass: "bg-violet-400",
    defaultRisk: "NORMAL",
    keywords: [
      "face:", "face", "person", "human", "man", "woman", "child", "boy", "girl", "student",
      "teacher", "professor", "worker", "employee", "staff", "manager", "engineer", "doctor",
      "nurse", "patient", "chef", "waiter", "guard", "security", "officer", "police", "driver",
      "visitor", "customer", "pedestrian", "crowd", "rider", "cyclist", "unknown person",
    ],
  },
  {
    key: "everyday_assets",
    code: "GEN-AST",
    label: "Everyday, Office & Facility Assets",
    shortLabel: "Everyday & Office",
    hexColor: "#a855f7",
    chipClass: "border-purple-500/35 bg-purple-500/12 text-purple-600 dark:text-purple-300",
    dotClass: "bg-purple-400",
    defaultRisk: "NORMAL",
    keywords: [
      "backpack", "wallet", "purse", "keys", "keychain", "umbrella", "book", "notebook",
      "textbook", "journal", "diary", "folder", "binder", "document", "paper", "envelope",
      "pen", "pencil", "marker", "stapler", "scissors", "ruler", "id card", "badge", "passport",
      "ticket", "card", "chair", "office chair", "armchair", "stool", "bench", "couch", "sofa",
      "bed", "mattress", "dining table", "desk", "table", "cabinet", "shelf", "bookshelf", "locker",
      "drawer", "door", "window", "mirror", "clock", "wall clock", "calendar", "whiteboard",
      "trash can", "bin", "waste bin", "lamp", "light", "fan", "ac", "air conditioner", "heater",
      "fridge", "refrigerator", "microwave", "oven", "toaster", "sink", "toilet", "vase", "plant",
      "potted plant", "flower", "teddy bear", "toy", "sports ball", "ball", "tennis racket",
      "skateboard", "surfboard", "snowboard", "skis", "kite", "hair drier", "towel", "pillow",
      "blanket", "carpet", "curtain", "frame", "poster", "sign", "traffic light", "stop sign",
      "parking meter", "fire hydrant", "bench", "suitcase",
    ],
  },
];

export const DOMAIN_MAP: Record<WorldDomainKey, WorldDomainMeta> = WORLDWIDE_DOMAINS.reduce(
  (acc, meta) => {
    acc[meta.key] = meta;
    return acc;
  },
  {} as Record<WorldDomainKey, WorldDomainMeta>,
);

export interface ClassifiedWorldwideAsset {
  normalizedLabel: string;
  displayLabel: string;
  domainKey: WorldDomainKey;
  domainCode: string;
  domainLabel: string;
  riskTier: InventoryRiskTier;
  assetCode: string;
}

const RESTRICTED_KEYWORDS = [
  "mobile phone",
  "cell phone",
  "smartphone",
  "usb",
  "flash drive",
  "sd card",
  "drone",
  "quadcopter",
  "rat",
  "rodent",
  "snake",
  "scorpion",
  "spider",
];

const HAZARD_KEYWORDS = [
  "fire",
  "flame",
  "smoke",
  "explosion",
  "spill",
  "leak",
  "acid",
  "toxic",
  "corrosive",
  "biohazard",
  "radiation",
  "knife",
  "gun",
  "pistol",
  "rifle",
  "shotgun",
  "weapon",
  "explosive",
  "grenade",
  "bomb",
  "chemical drum",
  "gas cylinder",
  "propane",
  "crowbar",
];

function shortHash(text: string): string {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h % 9000 + 1000).toString();
}

function titleCase(str: string): string {
  return str
    .replace(/^face:/i, "Face: ")
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function matchesKeyword(haystack: string, kw: string): boolean {
  if (kw.endsWith(":")) return haystack.startsWith(kw);
  if (haystack === kw) return true;
  if (kw.includes(" ")) return haystack.includes(kw);
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(haystack);
}

/**
 * Maps any detected object label across the globe into one of the 10 Worldwide
 * Inventory Domains, assigning an ISO/UNSPSC-style domain code, risk tier, and
 * deterministic asset SKU code.
 */
export function classifyWorldwideAsset(
  rawLabel: string,
  legacyCategory?: LearningCategory | string,
): ClassifiedWorldwideAsset {
  const normalized = (rawLabel || "unknown").trim().toLowerCase();

  let matched: WorldDomainMeta | undefined;
  if (normalized.startsWith("face:") || legacyCategory === "face") {
    matched = DOMAIN_MAP.people_identity;
  } else {
    // Check hazmat first so safety threats (e.g., "chemical drum", "knife", "gun")
    // are never misclassified as harmless retail/utensil items.
    const priorityOrder: WorldDomainKey[] = [
      "hazmat_threats",
      "ppe_safety",
      "medical_lab",
      "electronics_it",
      "vehicles_fleet",
      "animals_wildlife",
      "tools_industrial",
      "people_identity",
      "retail_products",
      "everyday_assets",
    ];
    for (const key of priorityOrder) {
      const domain = DOMAIN_MAP[key];
      if (domain.keywords.some((kw) => matchesKeyword(normalized, kw))) {
        matched = domain;
        break;
      }
    }
  }

  if (!matched) {
    if (legacyCategory === "electronics") matched = DOMAIN_MAP.electronics_it;
    else if (legacyCategory === "ppe") matched = DOMAIN_MAP.ppe_safety;
    else if (legacyCategory === "face") matched = DOMAIN_MAP.people_identity;
    else matched = DOMAIN_MAP.everyday_assets;
  }

  let riskTier: InventoryRiskTier = matched.defaultRisk;
  if (matched.key === "hazmat_threats" || HAZARD_KEYWORDS.some((kw) => matchesKeyword(normalized, kw))) {
    riskTier = "HAZARD";
  } else if (RESTRICTED_KEYWORDS.some((kw) => matchesKeyword(normalized, kw))) {
    riskTier = "RESTRICTED";
  } else if (matched.key === "ppe_safety" || matched.key === "everyday_assets" || matched.key === "retail_products") {
    riskTier = "NORMAL";
  }

  const prefix = matched.code.split("-")[0] ?? "AST";
  const slug = normalized
    .replace(/^face:/, "")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 4)
    .toUpperCase() || "OBJ";

  return {
    normalizedLabel: normalized,
    displayLabel: titleCase(normalized),
    domainKey: matched.key,
    domainCode: matched.code,
    domainLabel: matched.label,
    riskTier,
    assetCode: `${prefix}-${slug}-${shortHash(normalized)}`,
  };
}

export interface WorldwideDomainStat {
  domainKey: WorldDomainKey;
  code: string;
  label: string;
  shortLabel: string;
  hexColor: string;
  chipClass: string;
  dotClass: string;
  count: number;
  uniqueInstances: number;
  uniqueClasses: number;
  sharePct: number;
  avgConfidence: number;
  highRiskCount: number;
}

export interface WorldwideCameraStat {
  cameraName: string;
  total: number;
  uniqueClasses: number;
  topDomain: WorldDomainKey;
  topDomainShort: string;
  avgConfidence: number;
  lastSeen: string;
}

export interface WorldwideSourceStat {
  source: string;
  count: number;
  sharePct: number;
}

export interface WorldwideTimelinePoint {
  bucket: string;
  label: string;
  total: number;
  electronics: number;
  ppe: number;
  hazmat: number;
  vehicles: number;
  other: number;
}

export interface WorldwideTopAsset {
  label: string;
  displayLabel: string;
  assetCode: string;
  legacyCategory: string;
  worldDomain: WorldDomainKey;
  domainCode: string;
  domainLabel: string;
  domainShort: string;
  chipClass: string;
  riskTier: InventoryRiskTier;
  count: number;
  uniqueInstances: number;
  cameraCount: number;
  cameras: string[];
  avgConfidence: number;
  maxConfidence: number;
  trend: AssetTrend;
  firstSeen: string;
  lastSeen: string;
}

export interface EvaluatedWatchAlert {
  ruleId: number;
  labelPattern: string;
  worldDomain: string;
  ruleMode: InventoryRuleMode;
  thresholdCount: number;
  observedCount: number;
  uniqueObservedCount: number;
  cameraScope: string;
  severity: Severity;
  message: string;
}

export interface WorldwideInventoryAnalytics {
  window: InventoryWindowKey;
  totals: {
    totalDetections: number;
    uniqueClasses: number;
    uniqueAssetInstances: number;
    activeCameras: number;
    avgConfidence: number;
    highRiskCount: number;
    watchViolationsCount: number;
    activeDomainsCount: number;
  };
  byWorldDomain: WorldwideDomainStat[];
  byCamera: WorldwideCameraStat[];
  bySource: WorldwideSourceStat[];
  confidenceTiers: { high: number; medium: number; low: number };
  hourlyTimeline: WorldwideTimelinePoint[];
  topAssets: WorldwideTopAsset[];
  watchAlerts: EvaluatedWatchAlert[];
}

export function getWindowStartDate(windowKey: InventoryWindowKey): Date | null {
  const now = Date.now();
  if (windowKey === "1h") return new Date(now - 60 * 60 * 1000);
  if (windowKey === "24h") return new Date(now - 24 * 60 * 60 * 1000);
  if (windowKey === "7d") return new Date(now - 7 * 24 * 60 * 60 * 1000);
  if (windowKey === "30d") return new Date(now - 30 * 24 * 60 * 60 * 1000);
  return null;
}

function matchPattern(label: string, pattern: string): boolean {
  const cleanPattern = pattern.trim().toLowerCase();
  if (!cleanPattern || cleanPattern === "*") return true;
  if (cleanPattern.includes("*")) {
    const escaped = cleanPattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
    return new RegExp(`^${escaped}$`, "i").test(label);
  }
  return label.includes(cleanPattern);
}

/** Evaluates active Inventory Watch Rules against classified inventory records. */
export function evaluateWatchRules(
  rows: Array<{ label: string; cameraName: string; detectedAt: string | Date; category?: string }>,
  rules: InventoryWatchRuleRow[],
): EvaluatedWatchAlert[] {
  const alerts: EvaluatedWatchAlert[] = [];
  const activeRules = rules.filter((r) => r.active);
  if (activeRules.length === 0) return alerts;

  const classified = rows.map((row) => {
    const cls = classifyWorldwideAsset(row.label, row.category);
    const ts = new Date(row.detectedAt).getTime();
    const bucket2m = Number.isFinite(ts) ? Math.floor(ts / 120_000) : 0;
    return { row, cls, instanceKey: `${row.cameraName}::${cls.normalizedLabel}::${bucket2m}` };
  });

  for (const rule of activeRules) {
    const camScope = rule.cameraScope.trim().toLowerCase();
    const domainFilter = rule.worldDomain.trim().toLowerCase();
    const matched = classified.filter(({ row, cls }) => {
      if (domainFilter && domainFilter !== "all" && cls.domainKey !== domainFilter) return false;
      if (camScope && camScope !== "all" && !row.cameraName.toLowerCase().includes(camScope)) return false;
      return matchPattern(cls.normalizedLabel, rule.labelPattern);
    });

    const observedCount = matched.length;
    const uniqueObservedCount = new Set(matched.map((m) => m.instanceKey)).size;

    let breached = false;
    let message = "";
    if (rule.ruleMode === "restricted_ban" && observedCount >= 1) {
      breached = true;
      message = `Restricted item "${rule.labelPattern}" detected ${observedCount}x (${uniqueObservedCount} est. unique) on ${rule.cameraScope === "ALL" ? "all cameras" : rule.cameraScope}.`;
    } else if (rule.ruleMode === "max_allowed" && uniqueObservedCount > rule.thresholdCount) {
      breached = true;
      message = `"${rule.labelPattern}" exceeded max limit (${uniqueObservedCount} > ${rule.thresholdCount} est. unique) on ${rule.cameraScope === "ALL" ? "all cameras" : rule.cameraScope}.`;
    } else if (rule.ruleMode === "min_stock" && uniqueObservedCount < rule.thresholdCount) {
      breached = true;
      message = `Low stock for "${rule.labelPattern}": ${uniqueObservedCount} < required ${rule.thresholdCount} on ${rule.cameraScope === "ALL" ? "all cameras" : rule.cameraScope}.`;
    }

    if (breached) {
      alerts.push({
        ruleId: rule.id,
        labelPattern: rule.labelPattern,
        worldDomain: rule.worldDomain,
        ruleMode: rule.ruleMode,
        thresholdCount: rule.thresholdCount,
        observedCount,
        uniqueObservedCount,
        cameraScope: rule.cameraScope,
        severity: rule.severity,
        message,
      });
    }
  }

  const sevRank: Record<Severity, number> = { CRITICAL: 4, HIGH: 3, WARNING: 2, INFO: 1 };
  return alerts.sort((a, b) => (sevRank[b.severity] ?? 0) - (sevRank[a.severity] ?? 0));
}

export type InventoryAnalyticsInputRow = Pick<
  DetectedInventoryDto,
  "id" | "cameraName" | "label" | "category" | "confidence" | "source" | "detectedAt"
>;

/** Computes full 10-domain worldwide analytics from real PostgreSQL detection rows. */
export function computeWorldwideInventoryAnalytics(
  rows: InventoryAnalyticsInputRow[],
  rules: InventoryWatchRuleRow[],
  windowKey: InventoryWindowKey,
): WorldwideInventoryAnalytics {
  const totalDetections = rows.length;
  const globalInstances = new Set<string>();
  const globalClasses = new Set<string>();
  const globalCameras = new Set<string>();
  let confSum = 0;
  let highRiskCount = 0;
  const confidenceTiers = { high: 0, medium: 0, low: 0 };

  const domainAccum = new Map<
    WorldDomainKey,
    { count: number; instances: Set<string>; classes: Set<string>; confSum: number; highRisk: number }
  >();
  for (const d of WORLDWIDE_DOMAINS) {
    domainAccum.set(d.key, { count: 0, instances: new Set(), classes: new Set(), confSum: 0, highRisk: 0 });
  }

  const camAccum = new Map<
    string,
    { count: number; classes: Set<string>; confSum: number; domainCounts: Map<WorldDomainKey, number>; lastSeenMs: number; lastSeenIso: string }
  >();
  const sourceAccum = new Map<string, number>();

  const assetAccum = new Map<
    string,
    {
      cls: ClassifiedWorldwideAsset;
      legacyCategory: string;
      count: number;
      instances: Set<string>;
      cameras: Set<string>;
      confSum: number;
      maxConf: number;
      timestamps: number[];
      firstSeenMs: number;
      lastSeenMs: number;
      firstSeenIso: string;
      lastSeenIso: string;
    }
  >();

  let minTs = Infinity;
  let maxTs = -Infinity;

  const parsedRows = rows.map((row) => {
    const cls = classifyWorldwideAsset(row.label, row.category);
    const tsMs = new Date(row.detectedAt).getTime();
    const validMs = Number.isFinite(tsMs) ? tsMs : Date.now();
    if (validMs < minTs) minTs = validMs;
    if (validMs > maxTs) maxTs = validMs;
    const bucket2m = Math.floor(validMs / 120_000);
    const instanceKey = `${row.cameraName}::${cls.normalizedLabel}::${bucket2m}`;
    return { row, cls, validMs, instanceKey };
  });

  const midpointMs =
    Number.isFinite(minTs) && Number.isFinite(maxTs) && maxTs > minTs ? (minTs + maxTs) / 2 : Date.now();

  for (const { row, cls, validMs, instanceKey } of parsedRows) {
    globalInstances.add(instanceKey);
    globalClasses.add(cls.normalizedLabel);
    globalCameras.add(row.cameraName);
    confSum += row.confidence;
    if (cls.riskTier === "HAZARD" || cls.riskTier === "RESTRICTED") highRiskCount += 1;

    if (row.confidence >= 0.85) confidenceTiers.high += 1;
    else if (row.confidence >= 0.6) confidenceTiers.medium += 1;
    else confidenceTiers.low += 1;

    const dAcc = domainAccum.get(cls.domainKey)!;
    dAcc.count += 1;
    dAcc.instances.add(instanceKey);
    dAcc.classes.add(cls.normalizedLabel);
    dAcc.confSum += row.confidence;
    if (cls.riskTier === "HAZARD" || cls.riskTier === "RESTRICTED") dAcc.highRisk += 1;

    let cAcc = camAccum.get(row.cameraName);
    if (!cAcc) {
      cAcc = {
        count: 0,
        classes: new Set(),
        confSum: 0,
        domainCounts: new Map(),
        lastSeenMs: validMs,
        lastSeenIso: new Date(validMs).toISOString(),
      };
      camAccum.set(row.cameraName, cAcc);
    }
    cAcc.count += 1;
    cAcc.classes.add(cls.normalizedLabel);
    cAcc.confSum += row.confidence;
    cAcc.domainCounts.set(cls.domainKey, (cAcc.domainCounts.get(cls.domainKey) ?? 0) + 1);
    if (validMs >= cAcc.lastSeenMs) {
      cAcc.lastSeenMs = validMs;
      cAcc.lastSeenIso = new Date(validMs).toISOString();
    }

    const srcKey = row.source || "yolo_world";
    sourceAccum.set(srcKey, (sourceAccum.get(srcKey) ?? 0) + 1);

    let aAcc = assetAccum.get(cls.normalizedLabel);
    if (!aAcc) {
      aAcc = {
        cls,
        legacyCategory: row.category,
        count: 0,
        instances: new Set(),
        cameras: new Set(),
        confSum: 0,
        maxConf: row.confidence,
        timestamps: [],
        firstSeenMs: validMs,
        lastSeenMs: validMs,
        firstSeenIso: new Date(validMs).toISOString(),
        lastSeenIso: new Date(validMs).toISOString(),
      };
      assetAccum.set(cls.normalizedLabel, aAcc);
    }
    aAcc.count += 1;
    aAcc.instances.add(instanceKey);
    aAcc.cameras.add(row.cameraName);
    aAcc.confSum += row.confidence;
    if (row.confidence > aAcc.maxConf) aAcc.maxConf = row.confidence;
    aAcc.timestamps.push(validMs);
    if (validMs < aAcc.firstSeenMs) {
      aAcc.firstSeenMs = validMs;
      aAcc.firstSeenIso = new Date(validMs).toISOString();
    }
    if (validMs >= aAcc.lastSeenMs) {
      aAcc.lastSeenMs = validMs;
      aAcc.lastSeenIso = new Date(validMs).toISOString();
    }
  }

  const byWorldDomain: WorldwideDomainStat[] = WORLDWIDE_DOMAINS.map((meta) => {
    const acc = domainAccum.get(meta.key)!;
    return {
      domainKey: meta.key,
      code: meta.code,
      label: meta.label,
      shortLabel: meta.shortLabel,
      hexColor: meta.hexColor,
      chipClass: meta.chipClass,
      dotClass: meta.dotClass,
      count: acc.count,
      uniqueInstances: acc.instances.size,
      uniqueClasses: acc.classes.size,
      sharePct: totalDetections > 0 ? Number(((acc.count / totalDetections) * 100).toFixed(1)) : 0,
      avgConfidence: acc.count > 0 ? Number(((acc.confSum / acc.count) * 100).toFixed(1)) : 0,
      highRiskCount: acc.highRisk,
    };
  }).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const byCamera: WorldwideCameraStat[] = Array.from(camAccum.entries())
    .map(([cameraName, acc]) => {
      let topDomain: WorldDomainKey = "everyday_assets";
      let topCount = -1;
      for (const [dKey, cnt] of acc.domainCounts.entries()) {
        if (cnt > topCount) {
          topCount = cnt;
          topDomain = dKey;
        }
      }
      return {
        cameraName,
        total: acc.count,
        uniqueClasses: acc.classes.size,
        topDomain,
        topDomainShort: DOMAIN_MAP[topDomain].shortLabel,
        avgConfidence: acc.count > 0 ? Number(((acc.confSum / acc.count) * 100).toFixed(1)) : 0,
        lastSeen: acc.lastSeenIso,
      };
    })
    .sort((a, b) => b.total - a.total);

  const bySource: WorldwideSourceStat[] = Array.from(sourceAccum.entries())
    .map(([source, count]) => ({
      source,
      count,
      sharePct: totalDetections > 0 ? Number(((count / totalDetections) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const topAssets: WorldwideTopAsset[] = Array.from(assetAccum.values())
    .map((acc) => {
      let trend: AssetTrend = "STABLE";
      if (acc.timestamps.length >= 2 && Number.isFinite(minTs) && maxTs > minTs) {
        const recent = acc.timestamps.filter((t) => t >= midpointMs).length;
        const older = acc.timestamps.length - recent;
        if (recent > older * 1.15) trend = "RISING";
        else if (older > recent * 1.15) trend = "FALLING";
      }
      const dMeta = DOMAIN_MAP[acc.cls.domainKey];
      return {
        label: acc.cls.normalizedLabel,
        displayLabel: acc.cls.displayLabel,
        assetCode: acc.cls.assetCode,
        legacyCategory: acc.legacyCategory,
        worldDomain: acc.cls.domainKey,
        domainCode: dMeta.code,
        domainLabel: dMeta.label,
        domainShort: dMeta.shortLabel,
        chipClass: dMeta.chipClass,
        riskTier: acc.cls.riskTier,
        count: acc.count,
        uniqueInstances: acc.instances.size,
        cameraCount: acc.cameras.size,
        cameras: Array.from(acc.cameras).slice(0, 5),
        avgConfidence: Number(((acc.confSum / acc.count) * 100).toFixed(1)),
        maxConfidence: Number((acc.maxConf * 100).toFixed(1)),
        trend,
        firstSeen: acc.firstSeenIso,
        lastSeen: acc.lastSeenIso,
      };
    })
    .sort((a, b) => b.count - a.count || b.uniqueInstances - a.uniqueInstances)
    .slice(0, 40);

  // Build time-series buckets sized to the selected window
  const timelineBuckets = new Map<string, WorldwideTimelinePoint>();
  const nowMs = Date.now();
  const buildBucketInfo = (ms: number): { key: string; label: string } => {
    const dt = new Date(ms);
    if (windowKey === "1h") {
      const m5 = Math.floor(dt.getMinutes() / 5) * 5;
      const key = `${dt.getUTCHours().toString().padStart(2, "0")}:${m5.toString().padStart(2, "0")}`;
      return { key: `${dt.toISOString().slice(0, 10)}T${key}`, label: `${dt.getHours().toString().padStart(2, "0")}:${m5.toString().padStart(2, "0")}` };
    }
    if (windowKey === "24h") {
      const h = dt.getUTCHours().toString().padStart(2, "0");
      return { key: `${dt.toISOString().slice(0, 10)}T${h}`, label: `${dt.getHours().toString().padStart(2, "0")}:00` };
    }
    const dayKey = dt.toISOString().slice(0, 10);
    return { key: dayKey, label: dayKey.slice(5) };
  };

  if (windowKey === "1h") {
    for (let i = 11; i >= 0; i -= 1) {
      const info = buildBucketInfo(nowMs - i * 5 * 60_000);
      timelineBuckets.set(info.key, { bucket: info.key, label: info.label, total: 0, electronics: 0, ppe: 0, hazmat: 0, vehicles: 0, other: 0 });
    }
  } else if (windowKey === "24h") {
    for (let i = 11; i >= 0; i -= 1) {
      const info = buildBucketInfo(nowMs - i * 2 * 3_600_000);
      timelineBuckets.set(info.key, { bucket: info.key, label: info.label, total: 0, electronics: 0, ppe: 0, hazmat: 0, vehicles: 0, other: 0 });
    }
  } else if (windowKey === "7d") {
    for (let i = 6; i >= 0; i -= 1) {
      const info = buildBucketInfo(nowMs - i * 86_400_000);
      timelineBuckets.set(info.key, { bucket: info.key, label: info.label, total: 0, electronics: 0, ppe: 0, hazmat: 0, vehicles: 0, other: 0 });
    }
  }

  for (const { cls, validMs } of parsedRows) {
    const info = buildBucketInfo(validMs);
    let point = timelineBuckets.get(info.key);
    if (!point) {
      point = { bucket: info.key, label: info.label, total: 0, electronics: 0, ppe: 0, hazmat: 0, vehicles: 0, other: 0 };
      timelineBuckets.set(info.key, point);
    }
    point.total += 1;
    if (cls.domainKey === "electronics_it") point.electronics += 1;
    else if (cls.domainKey === "ppe_safety") point.ppe += 1;
    else if (cls.domainKey === "hazmat_threats") point.hazmat += 1;
    else if (cls.domainKey === "vehicles_fleet") point.vehicles += 1;
    else point.other += 1;
  }

  const hourlyTimeline = Array.from(timelineBuckets.values())
    .sort((a, b) => a.bucket.localeCompare(b.bucket))
    .slice(-16);

  const watchAlerts = evaluateWatchRules(rows, rules);

  return {
    window: windowKey,
    totals: {
      totalDetections,
      uniqueClasses: globalClasses.size,
      uniqueAssetInstances: globalInstances.size,
      activeCameras: globalCameras.size,
      avgConfidence: totalDetections > 0 ? Number(((confSum / totalDetections) * 100).toFixed(1)) : 0,
      highRiskCount,
      watchViolationsCount: watchAlerts.length,
      activeDomainsCount: byWorldDomain.filter((d) => d.count > 0).length,
    },
    byWorldDomain,
    byCamera,
    bySource,
    confidenceTiers,
    hourlyTimeline,
    topAssets,
    watchAlerts,
  };
}
