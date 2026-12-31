/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Detection categories shown in the console filter.
 *
 * Names are plain and descriptive so an operator knows what each one covers
 * without reading documentation. Each category lists the detector labels that
 * belong to it, so filtering is exact rather than guessed.
 */

export interface DetectionCategory {
  id: string;
  label: string;
  hint: string;
  colour: string;
  labels: string[];
}

export const CATEGORIES: DetectionCategory[] = [
  {
    id: "people",
    label: "People",
    hint: "Persons, pedestrians, workers, riders",
    colour: "#34d399",
    labels: ["person", "man", "woman", "boy", "girl", "child", "pedestrian", "worker", "rider"],
  },
  {
    id: "vehicles",
    label: "Vehicles",
    hint: "Cars, trucks, buses, vans, taxis",
    colour: "#38bdf8",
    labels: ["car", "truck", "bus", "van", "suv", "pickup truck", "taxi", "auto rickshaw", "train"],
  },
  {
    id: "two-wheelers",
    label: "Motorbikes & bicycles",
    hint: "Motorcycles, scooters, bicycles",
    colour: "#22d3ee",
    labels: ["motorcycle", "motorbike", "scooter", "bicycle", "bike"],
  },
  {
    id: "animals",
    label: "Animals",
    hint: "Dogs, cats, cattle, horses, wildlife",
    colour: "#fb923c",
    labels: [
      "dog", "cat", "cow", "horse", "sheep", "goat", "elephant", "bear", "deer", "zebra",
      "giraffe", "lion", "tiger", "monkey", "pig", "camel", "donkey", "buffalo", "mouse", "rat",
    ],
  },
  {
    id: "birds",
    label: "Birds",
    hint: "All bird species, including raptors and waterfowl",
    colour: "#fbbf24",
    labels: ["bird", "eagle", "hawk", "owl", "parrot", "crow", "pigeon", "duck", "hen", "peacock", "seagull"],
  },
  {
    id: "marine",
    label: "Sea & underwater life",
    hint: "Fish, sharks, dolphins, whales, turtles, coral",
    colour: "#0ea5e9",
    labels: ["fish", "shark", "dolphin", "whale", "sea turtle", "turtle", "jellyfish", "coral", "crab", "octopus", "seal", "ray"],
  },
  {
    id: "reptiles",
    label: "Reptiles & insects",
    hint: "Snakes, lizards, butterflies and other insects",
    colour: "#a3e635",
    labels: ["snake", "lizard", "crocodile", "turtle", "butterfly", "insect", "bee", "spider", "frog", "toad"],
  },
  {
    id: "ppe",
    label: "Safety gear",
    hint: "Helmets, vests, gloves, goggles, harnesses",
    colour: "#facc15",
    labels: [
      "hard hat", "safety helmet", "helmet", "safety vest", "high visibility vest", "vest",
      "safety gloves", "gloves", "safety goggles", "goggles", "face mask", "mask",
      "safety harness", "harness", "safety boots", "boots", "welding helmet", "face shield",
    ],
  },
  {
    id: "hazards",
    label: "Hazards",
    hint: "Fire, smoke, spills, machinery",
    colour: "#fb7185",
    labels: ["fire", "smoke", "flame", "liquid spill", "spill", "excavator", "crane", "forklift", "bulldozer", "ladder"],
  },
  {
    id: "weapons",
    label: "Weapons & threats",
    hint: "Knives, guns, blunt objects",
    colour: "#ef4444",
    labels: ["knife", "gun", "weapon", "pistol", "rifle", "sword", "machete", "bat", "rod"],
  },
  {
    id: "belongings",
    label: "Bags & belongings",
    hint: "Backpacks, suitcases, handbags, unattended items",
    colour: "#c084fc",
    labels: ["backpack", "suitcase", "handbag", "duffel bag", "luggage", "bag", "box", "cardboard box"],
  },
  {
    id: "plants",
    label: "Plants & flowers",
    hint: "Trees, plants, flowers, foliage",
    colour: "#4ade80",
    labels: ["tree", "plant", "potted plant", "flower", "grass", "bush", "leaf", "cactus", "forest"],
  },
  {
    id: "traffic-furniture",
    label: "Road signs & signals",
    hint: "Traffic lights, stop signs, cones, plates",
    colour: "#94a3b8",
    labels: ["traffic light", "stop sign", "traffic cone", "cone", "license plate", "road sign", "street sign"],
  },
  {
    id: "conduct",
    label: "Behaviour objects",
    hint: "Phones, cigarettes, litter, food and drink",
    colour: "#f472b6",
    labels: ["cell phone", "phone", "cigarette", "bottle", "cup", "plastic bag", "trash", "garbage", "food", "plate"],
  },
];

const LABEL_TO_CATEGORY = new Map<string, string>();
for (const category of CATEGORIES) {
  for (const label of category.labels) LABEL_TO_CATEGORY.set(label, category.id);
}

export function categoryOfLabel(label: string): string {
  const key = label.trim().toLowerCase();
  return LABEL_TO_CATEGORY.get(key) ?? "other";
}

export function categoryLabel(id: string): string {
  return CATEGORIES.find((category) => category.id === id)?.label ?? "Other objects";
}

export function categoryColour(id: string): string {
  return CATEGORIES.find((category) => category.id === id)?.colour ?? "#94a3b8";
}

/** True when a label belongs to any of the selected categories (empty = all). */
export function matchesCategories(label: string, selected: string[]): boolean {
  if (selected.length === 0) return true;
  return selected.includes(categoryOfLabel(label));
}

/** Counts detections per category for the live category bar. */
export function countByCategory(labels: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const label of labels) {
    const id = categoryOfLabel(label);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

export const OTHER_CATEGORY: DetectionCategory = {
  id: "other",
  label: "Other objects",
  hint: "Anything the detector labels outside the groups above",
  colour: "#94a3b8",
  labels: [],
};
