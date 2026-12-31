/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
export type PpeItemKey =
  | "hard_hat"
  | "high_visibility_vest"
  | "safety_boots"
  | "safety_glasses"
  | "work_gloves"
  | "respirator"
  | "hearing_protection"
  | "welding_helmet"
  | "full_body_harness"
  | "face_shield"
  | "protective_clothing";

export type PpeScenario = "construction" | "road_work" | "welding" | "chemical";
export type MonitoringMode = "ALL" | "CONSTRUCTION_PPE" | "ROAD_ETHICS";
export type Severity = "INFO" | "WARNING" | "HIGH" | "CRITICAL";
export type IncidentCategory =
  | "PPE"
  | "ROAD_TRAFFIC"
  | "UNETHICAL_MOVEMENT"
  | "SITE_HAZARD"
  | "ANPR";

export interface PpeGearDefinition {
  key: PpeItemKey;
  label: string;
  shortLabel: string;
  bodyZone:
    | "head"
    | "eyes_face"
    | "respiratory"
    | "ears"
    | "torso"
    | "hands"
    | "feet"
    | "fall_arrest";
  detectionMethod: "ai_vision_cv" | "ppe_model_or_manual";
  standard: string;
  recommendation: string;
}

export const PPE_GEAR_CATALOG: PpeGearDefinition[] = [
  {
    key: "hard_hat",
    label: "Hard Hat / Safety Helmet",
    shortLabel: "Hard Hat",
    bodyZone: "head",
    detectionMethod: "ai_vision_cv",
    standard: "ANSI Z89.1 / EN 397",
    recommendation: "Wear impact-rated hard hat with chin strap secured and level brim.",
  },
  {
    key: "high_visibility_vest",
    label: "High-Visibility Vest",
    shortLabel: "Hi-Vis Vest",
    bodyZone: "torso",
    detectionMethod: "ai_vision_cv",
    standard: "ANSI/ISEA 107 Class 2-3",
    recommendation: "Wear retro-reflective neon vest fully zipped with clean reflector bands.",
  },
  {
    key: "safety_boots",
    label: "Safety Boots (Steel / Composite Toe)",
    shortLabel: "Safety Boots",
    bodyZone: "feet",
    detectionMethod: "ppe_model_or_manual",
    standard: "ASTM F2413 / EN ISO 20345",
    recommendation: "Wear slip-resistant, puncture-proof safety footwear with ankle support.",
  },
  {
    key: "safety_glasses",
    label: "Safety Glasses / Goggles",
    shortLabel: "Safety Glasses",
    bodyZone: "eyes_face",
    detectionMethod: "ppe_model_or_manual",
    standard: "ANSI Z87.1+",
    recommendation: "Wear impact-rated eyewear with side shields; anti-fog in humid bays.",
  },
  {
    key: "work_gloves",
    label: "Work Gloves (Cut / Impact Rated)",
    shortLabel: "Work Gloves",
    bodyZone: "hands",
    detectionMethod: "ppe_model_or_manual",
    standard: "EN 388 / ANSI Cut A4+",
    recommendation: "Use task-matched cut-resistant, insulated or chemical barrier gloves.",
  },
  {
    key: "respirator",
    label: "Respirator / Particulate Mask",
    shortLabel: "Respirator",
    bodyZone: "respiratory",
    detectionMethod: "ppe_model_or_manual",
    standard: "NIOSH N95 / P100",
    recommendation: "Wear fit-tested respirator; dual-cartridge for fume or vapour exposure.",
  },
  {
    key: "hearing_protection",
    label: "Hearing Protection (Muffs / Plugs)",
    shortLabel: "Hearing Prot.",
    bodyZone: "ears",
    detectionMethod: "ppe_model_or_manual",
    standard: "NRR 25+ / EN 352",
    recommendation: "Mandatory in zones above 85 dBA; double protection above 100 dBA.",
  },
  {
    key: "welding_helmet",
    label: "Auto-Darkening Welding Helmet",
    shortLabel: "Welding Helmet",
    bodyZone: "head",
    detectionMethod: "ai_vision_cv",
    standard: "ANSI Z87.1 / EN 175",
    recommendation: "Set Shade 10-13 for arc current before striking; inspect lens for cracks.",
  },
  {
    key: "full_body_harness",
    label: "Full-Body Fall Arrest Harness",
    shortLabel: "Body Harness",
    bodyZone: "fall_arrest",
    detectionMethod: "ppe_model_or_manual",
    standard: "ANSI Z359.11 / EN 361",
    recommendation: "Mandatory above 1.8 m, on ladders or scaffolds, with lanyard anchored overhead.",
  },
  {
    key: "face_shield",
    label: "Full Face Shield",
    shortLabel: "Face Shield",
    bodyZone: "eyes_face",
    detectionMethod: "ppe_model_or_manual",
    standard: "ANSI Z87.1 / EN 166",
    recommendation: "Wear polycarbonate splash/spark shield over primary safety glasses.",
  },
  {
    key: "protective_clothing",
    label: "Protective / FR / Chemical Suit",
    shortLabel: "Protective Suit",
    bodyZone: "torso",
    detectionMethod: "ai_vision_cv",
    standard: "NFPA 2112 / EN 943",
    recommendation: "Wear flame-resistant coveralls or chemical barrier suit with sealed seams.",
  },
];

export interface PpeScenarioConfig {
  key: PpeScenario;
  name: string;
  shortName: string;
  description: string;
  required: PpeItemKey[];
  recommended: PpeItemKey[];
}

export const PPE_SCENARIOS: Record<PpeScenario, PpeScenarioConfig> = {
  construction: {
    key: "construction",
    name: "Construction Site",
    shortName: "Construction",
    description:
      "Structural works with crane/excavator proximity, overhead drop risk and fall-arrest enforcement.",
    required: [
      "hard_hat",
      "high_visibility_vest",
      "safety_boots",
      "safety_glasses",
      "work_gloves",
      "full_body_harness",
    ],
    recommended: ["hearing_protection", "respirator"],
  },
  road_work: {
    key: "road_work",
    name: "Road Work & Highway Crew",
    shortName: "Road Work",
    description:
      "Live traffic corridor maintenance demanding maximum visibility plus head and hearing protection.",
    required: [
      "hard_hat",
      "high_visibility_vest",
      "safety_boots",
      "work_gloves",
      "hearing_protection",
      "safety_glasses",
    ],
    recommended: ["respirator", "protective_clothing"],
  },
  welding: {
    key: "welding",
    name: "Welding & Hot Work",
    shortName: "Welding",
    description:
      "Arc welding, cutting and grinding bays requiring UV/IR shielding, FR garments and fume filtration.",
    required: [
      "welding_helmet",
      "face_shield",
      "work_gloves",
      "protective_clothing",
      "safety_boots",
      "respirator",
    ],
    recommended: ["hearing_protection", "safety_glasses"],
  },
  chemical: {
    key: "chemical",
    name: "Chemical & Hazmat Handling",
    shortName: "Chemical",
    description:
      "Corrosive and toxic transfer operations requiring respiratory seal, splash protection and barrier suit.",
    required: [
      "respirator",
      "safety_glasses",
      "face_shield",
      "protective_clothing",
      "work_gloves",
      "safety_boots",
    ],
    recommended: ["hard_hat", "high_visibility_vest"],
  },
};

export interface VehicleSafetyRuleSet {
  vehicleType: "car" | "motorcycle" | "bicycle";
  title: string;
  rules: Array<{
    id: string;
    label: string;
    enforcement: string;
    severity: Severity;
  }>;
}

export const VEHICLE_SAFETY_RULES: VehicleSafetyRuleSet[] = [
  {
    vehicleType: "car",
    title: "Car / Four-Wheeler Rules",
    rules: [
      { id: "car_seatbelt", label: "Seatbelt Fastened", enforcement: "Cabin PPE model + manual verification", severity: "HIGH" },
      { id: "car_lane", label: "Stay Inside Lane", enforcement: "Lane-line crossing + zig-zag tortuosity", severity: "HIGH" },
      { id: "car_stopline", label: "Stop at Stop Line", enforcement: "Virtual stop line + RED HSV signal + ANPR", severity: "CRITICAL" },
      { id: "car_wrongway", label: "No Wrong-Way Driving", enforcement: "Flow vector vs configured direction + ANPR", severity: "CRITICAL" },
      { id: "car_distance", label: "Safe Following Distance", enforcement: "Tailgating gap ratio + brake-check Δv/Δt", severity: "WARNING" },
      { id: "car_speed", label: "Calibrated Speed Limit", enforcement: "Track displacement × m/px + ANPR capture", severity: "CRITICAL" },
    ],
  },
  {
    vehicleType: "motorcycle",
    title: "Motorcycle / Two-Wheeler Rules",
    rules: [
      { id: "moto_helmet", label: "Approved Riding Helmet", enforcement: "Rider head-region CV helmet check", severity: "HIGH" },
      { id: "moto_jacket", label: "Protective Riding Jacket", enforcement: "Torso armour check + manual audit", severity: "WARNING" },
      { id: "moto_gloves", label: "Protective Riding Gloves", enforcement: "Hand gear check + manual audit", severity: "WARNING" },
      { id: "moto_lane", label: "Stay Inside Lane", enforcement: "Lane line + footpath breach monitor", severity: "HIGH" },
      { id: "moto_wrongway", label: "No Wrong-Way Driving", enforcement: "Flow vector monitor + ANPR capture", severity: "CRITICAL" },
      { id: "moto_overload", label: "No Triple Riding / Phone Use", enforcement: "IoU rider counter > 2 + phone gesture", severity: "HIGH" },
    ],
  },
  {
    vehicleType: "bicycle",
    title: "Bicycle Rules",
    rules: [
      { id: "bike_helmet", label: "Approved Cycling Helmet", enforcement: "Cyclist head-region helmet check", severity: "HIGH" },
      { id: "bike_lights", label: "Front & Rear Lights", enforcement: "Low-light luminance visibility audit", severity: "WARNING" },
      { id: "bike_reflective", label: "Reflective Clothing / Vest", enforcement: "Hi-vis torso pixel luminance analysis", severity: "WARNING" },
      { id: "bike_lane", label: "Stay Inside Lane / Cycle Corridor", enforcement: "Lane-line + wrong-way vector check", severity: "HIGH" },
    ],
  },
];

export interface ViolationRuleMeta {
  code: string;
  title: string;
  category: IncidentCategory;
  severity: Severity;
  penalty: number;
  triggersAnpr: boolean;
  description: string;
}

export const VIOLATION_CATALOG: Record<string, ViolationRuleMeta> = {
  OVERSPEEDING: {
    code: "OVERSPEEDING",
    title: "Calibrated Overspeeding",
    category: "ROAD_TRAFFIC",
    severity: "CRITICAL",
    penalty: 25,
    triggersAnpr: true,
    description: "Vehicle exceeded the calibrated km/h limit for its corridor class.",
  },
  RED_LIGHT_JUMPING: {
    code: "RED_LIGHT_JUMPING",
    title: "Red-Light / Stop-Line Jump",
    category: "ROAD_TRAFFIC",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: true,
    description: "Vehicle crossed the virtual stop line while the signal was RED.",
  },
  WRONG_WAY_DRIVING: {
    code: "WRONG_WAY_DRIVING",
    title: "Wrong-Way Driving",
    category: "ROAD_TRAFFIC",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: true,
    description: "Vehicle travelled opposite to the configured road flow vector.",
  },
  LANE_VIOLATION: {
    code: "LANE_VIOLATION",
    title: "Solid Lane Line Crossing",
    category: "ROAD_TRAFFIC",
    severity: "HIGH",
    penalty: 18,
    triggersAnpr: false,
    description: "Vehicle crossed a calibrated solid lane divider boundary.",
  },
  VEHICLE_ON_FOOTPATH: {
    code: "VEHICLE_ON_FOOTPATH",
    title: "Vehicle on Footpath / Restricted Zone",
    category: "ROAD_TRAFFIC",
    severity: "HIGH",
    penalty: 22,
    triggersAnpr: true,
    description: "Motor vehicle encroached into a pedestrian or restricted danger polygon.",
  },
  TAILGATING_UNSAFE_GAP: {
    code: "TAILGATING_UNSAFE_GAP",
    title: "Tailgating / Unsafe Following Gap",
    category: "ROAD_TRAFFIC",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Following vehicle held unsafe bumper-to-bumper clearance at speed.",
  },
  JAYWALKING_COLLISION_RISK: {
    code: "JAYWALKING_COLLISION_RISK",
    title: "Jaywalking / Pedestrian Near-Miss",
    category: "ROAD_TRAFFIC",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: false,
    description: "Pedestrian entered the close collision radius of a moving vehicle.",
  },
  ILLEGAL_STOPPING_BLOCKING: {
    code: "ILLEGAL_STOPPING_BLOCKING",
    title: "Illegal Stopping / Lane Blocking",
    category: "ROAD_TRAFFIC",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Vehicle stopped below 1.5 km/h for over 8 s inside an active lane on green.",
  },
  NO_RIDING_HELMET: {
    code: "NO_RIDING_HELMET",
    title: "Rider Without Approved Helmet",
    category: "ROAD_TRAFFIC",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: true,
    description: "Two-wheeler rider detected without protective headgear.",
  },
  OVERLOADING_TRIPLE_RIDING: {
    code: "OVERLOADING_TRIPLE_RIDING",
    title: "Two-Wheeler Overloading (Triple Riding)",
    category: "ROAD_TRAFFIC",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: true,
    description: "More than two occupants detected on one motorcycle or scooter.",
  },
  RECKLESS_ZIGZAG_SWERVING: {
    code: "RECKLESS_ZIGZAG_SWERVING",
    title: "Reckless Zig-Zagging / Swerving",
    category: "UNETHICAL_MOVEMENT",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: true,
    description: "Path tortuosity above 1.18 with repeated lateral reversals at speed.",
  },
  ILLEGAL_UTURN_REVERSING: {
    code: "ILLEGAL_UTURN_REVERSING",
    title: "Illegal U-Turn / Reversing",
    category: "UNETHICAL_MOVEMENT",
    severity: "CRITICAL",
    penalty: 30,
    triggersAnpr: true,
    description: "Heading reversed beyond 135° inside an active traffic lane.",
  },
  BRAKE_CHECKING_HAZARD: {
    code: "BRAKE_CHECKING_HAZARD",
    title: "Aggressive Brake-Checking",
    category: "UNETHICAL_MOVEMENT",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: true,
    description: "Hard deceleration below -7.5 m/s² directly ahead of a close follower.",
  },
  AGGRESSIVE_ACCELERATION: {
    code: "AGGRESSIVE_ACCELERATION",
    title: "Aggressive Acceleration Surge",
    category: "UNETHICAL_MOVEMENT",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Sudden reckless throttle surge above 6.5 m/s² in a monitored corridor.",
  },
  PHONE_WHILE_RIDING: {
    code: "PHONE_WHILE_RIDING",
    title: "Phone Distraction While Riding",
    category: "UNETHICAL_MOVEMENT",
    severity: "HIGH",
    penalty: 18,
    triggersAnpr: false,
    description: "Rider holding a phone or showing a phone-to-ear gesture while moving.",
  },
  LITTERING_OR_DUMPING: {
    code: "LITTERING_OR_DUMPING",
    title: "Unethical Littering / Illegal Dumping",
    category: "UNETHICAL_MOVEMENT",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Object separated from a person or vehicle and abandoned on the ground.",
  },
  FIGHT_OR_AGGRESSIVE_ACT: {
    code: "FIGHT_OR_AGGRESSIVE_ACT",
    title: "Physical Fight / Aggressive Movement",
    category: "UNETHICAL_MOVEMENT",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: false,
    description: "Overlapping subjects with high kinetic velocity or striking arm motion.",
  },
  SNATCHING_FLEE_MOVEMENT: {
    code: "SNATCHING_FLEE_MOVEMENT",
    title: "Snatch-and-Flee Sprint",
    category: "UNETHICAL_MOVEMENT",
    severity: "CRITICAL",
    penalty: 30,
    triggersAnpr: false,
    description: "Pedestrian sprinting above 14 km/h immediately after close contact.",
  },
  SPRINTING_PANIC_MOVEMENT: {
    code: "SPRINTING_PANIC_MOVEMENT",
    title: "Unusual High-Speed Running",
    category: "UNETHICAL_MOVEMENT",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Pedestrian moving far above normal walking speed without contact trigger.",
  },
  SMOKING_IN_HAZARD_ZONE: {
    code: "SMOKING_IN_HAZARD_ZONE",
    title: "Smoking in Restricted Hazard Zone",
    category: "UNETHICAL_MOVEMENT",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: false,
    description: "Cigarette or smoking activity inside a flammable or construction area.",
  },
  SUSPICIOUS_LOITERING: {
    code: "SUSPICIOUS_LOITERING",
    title: "Prolonged Loitering in Restricted Zone",
    category: "UNETHICAL_MOVEMENT",
    severity: "INFO",
    penalty: 6,
    triggersAnpr: false,
    description: "Subject remained inside a restricted perimeter for more than 15 seconds.",
  },
  NO_HARDHAT: {
    code: "NO_HARDHAT",
    title: "Missing Hard Hat / Safety Helmet",
    category: "PPE",
    severity: "HIGH",
    penalty: 20,
    triggersAnpr: false,
    description: "Worker inside a PPE zone without a detected hard hat.",
  },
  NO_SAFETY_VEST: {
    code: "NO_SAFETY_VEST",
    title: "Missing High-Visibility Vest",
    category: "PPE",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Worker inside an active site without a reflective high-visibility vest.",
  },
  UNSAFE_HEIGHT_WORK: {
    code: "UNSAFE_HEIGHT_WORK",
    title: "Elevated Work Without Harness / Helmet",
    category: "SITE_HAZARD",
    severity: "CRITICAL",
    penalty: 30,
    triggersAnpr: false,
    description: "Person on ladder or scaffold lacking a full-body fall arrest harness.",
  },
  DANGER_ZONE_INTRUSION: {
    code: "DANGER_ZONE_INTRUSION",
    title: "Restricted Danger Zone Breach",
    category: "SITE_HAZARD",
    severity: "HIGH",
    penalty: 22,
    triggersAnpr: false,
    description: "Unauthorised personnel crossed an active restricted hazard polygon.",
  },
  MACHINERY_PROXIMITY: {
    code: "MACHINERY_PROXIMITY",
    title: "Heavy Machinery Exclusion Breach",
    category: "SITE_HAZARD",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: false,
    description: "Worker within the critical swing or crush radius of plant equipment.",
  },
  MAN_DOWN_FALL: {
    code: "MAN_DOWN_FALL",
    title: "EMERGENCY: Man-Down / Fall Detected",
    category: "SITE_HAZARD",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: false,
    description: "Horizontal torso posture sustained beyond 2 s indicating a possible fall.",
  },
  FIRE_OR_SMOKE_DETECTED: {
    code: "FIRE_OR_SMOKE_DETECTED",
    title: "EMERGENCY: Fire / Smoke Hazard",
    category: "SITE_HAZARD",
    severity: "CRITICAL",
    penalty: 35,
    triggersAnpr: false,
    description: "Thermal flame or smoke signature detected inside the monitored area.",
  },
  SLIP_SPILL_HAZARD: {
    code: "SLIP_SPILL_HAZARD",
    title: "Liquid Spill / Slip Hazard",
    category: "SITE_HAZARD",
    severity: "WARNING",
    penalty: 12,
    triggersAnpr: false,
    description: "Unattended spill detected in a walkway or active work zone.",
  },
};

export const SEVERITY_META: Record<
  Severity,
  { label: string; rank: number; chip: string; dot: string; text: string }
> = {
  CRITICAL: {
    label: "Critical",
    rank: 4,
    chip: "bg-red-500/15 border-red-500/40 text-red-500 dark:text-red-400",
    dot: "bg-red-500",
    text: "text-red-500 dark:text-red-400",
  },
  HIGH: {
    label: "High",
    rank: 3,
    chip: "bg-orange-500/15 border-orange-500/40 text-orange-500 dark:text-orange-400",
    dot: "bg-orange-500",
    text: "text-orange-500 dark:text-orange-400",
  },
  WARNING: {
    label: "Warning",
    rank: 2,
    chip: "bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400",
    dot: "bg-amber-500",
    text: "text-amber-600 dark:text-amber-400",
  },
  INFO: {
    label: "Information",
    rank: 1,
    chip: "bg-sky-500/15 border-sky-500/40 text-sky-600 dark:text-sky-400",
    dot: "bg-sky-500",
    text: "text-sky-600 dark:text-sky-400",
  },
};

export const STATUS_META: Record<string, { label: string; chip: string }> = {
  OPEN: { label: "Open", chip: "bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-400" },
  ACKNOWLEDGED: { label: "Acknowledged", chip: "bg-cyan-500/15 border-cyan-500/40 text-cyan-600 dark:text-cyan-400" },
  IN_REVIEW: { label: "In Review", chip: "bg-indigo-500/15 border-indigo-500/40 text-indigo-600 dark:text-indigo-400" },
  RESOLVED: { label: "Resolved", chip: "bg-emerald-500/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400" },
};

export const MONITORING_MODES: Array<{ id: MonitoringMode; label: string; hint: string }> = [
  { id: "ALL", label: "All Rules", hint: "Road + PPE + hazards simultaneously" },
  { id: "ROAD_ETHICS", label: "Road & ANPR", hint: "Speed, lanes, signals, plate capture" },
  { id: "CONSTRUCTION_PPE", label: "PPE & Site", hint: "Gear, perimeters, machinery, falls" },
];
