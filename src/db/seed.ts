/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { count } from "drizzle-orm";
import {
  anprLogs,
  attendanceDailyLogs,
  attendancePolicy,
  auditLogs,
  cameraSources,
  complianceEvents,
  complianceSnapshots,
  datasetUploadQueue,
  db,
  detectedInventory,
  featureFlags,
  incidents,
  knowledgeChunks,
  learningVectors,
  moduleToggles,
  ppeReviews,
  roadZones,
  rosterMembers,
  semanticAlerts,
  studentAttendance,
  systemSettings,
  users,
} from "@/db";
import { DEFAULT_FEATURE_FLAGS } from "@/lib/feature-flags";
import { eq } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { PpeItemState } from "@/db/schema";
import { PPE_GEAR_CATALOG, PPE_SCENARIOS } from "@/lib/safety-config";
import { DEFAULT_OPEN_VOCAB_CLASSES, computeEmbedding } from "@/lib/vector-store";

let inflight: Promise<void> | null = null;

export function ensureSeeded(): Promise<void> {
  if (!inflight) {
    inflight = seed().catch((err) => {
      inflight = null;
      throw err;
    });
  }
  return inflight;
}

const total = async (table: PgTable) => {
  const [row] = await db.select({ value: count() }).from(table);
  return row?.value ?? 0;
};

function buildItems(
  scenario: keyof typeof PPE_SCENARIOS,
  overrides: Partial<Record<string, { ai: PpeItemState["aiStatus"]; manual: PpeItemState["manualStatus"]; conf: number }>>
): Record<string, PpeItemState> {
  const cfg = PPE_SCENARIOS[scenario];
  const out: Record<string, PpeItemState> = {};
  for (const gear of PPE_GEAR_CATALOG) {
    const required = cfg.required.includes(gear.key);
    const o = overrides[gear.key];
    out[gear.key] = {
      required,
      aiStatus: o?.ai ?? (required ? "unknown" : "unknown"),
      manualStatus: o?.manual ?? "auto",
      confidence: o?.conf ?? (required ? 0.55 : 0.2),
    };
  }
  return out;
}

async function seed(): Promise<void> {
  const seedDemo = process.env.SEED_DEMO_DATA === "true";

  /* 1. Initial Admin Bootstrap (never hardcoded demo passwords) --- */
  if ((await total(users)) === 0) {
    const adminEmail = (process.env.INITIAL_ADMIN_EMAIL || "admin@local.sentinel").trim().toLowerCase();
    const configuredPassword = (process.env.INITIAL_ADMIN_PASSWORD || "").trim();
    const adminPassword = configuredPassword || randomBytes(12).toString("base64url");
    const adminHash = await bcrypt.hash(adminPassword, 10);
    await db.insert(users).values({
      email: adminEmail,
      name: "System Administrator",
      role: "admin",
      passwordHash: adminHash,
      department: "Administration",
    });
    if (!configuredPassword) {
      console.log(`[BOOTSTRAP] Created initial admin account: ${adminEmail}`);
      console.log(`[BOOTSTRAP] One-time generated password: ${adminPassword}`);
      console.log("[BOOTSTRAP] Change this password immediately after first login.");
    }
  }

  /* 1b. Ensure evaluation Control & View accounts always exist ---- */
  const evalAccounts: Array<{ email: string; name: string; role: "organizer" | "viewer"; password: string; department: string }> = [
    {
      email: "organizer@vigilai.pro",
      name: "Evaluation Supervisor (Control)",
      role: "organizer",
      password: process.env.EVAL_CONTROL_PASSWORD || "VSP-mQxYre7DjRLF",
      department: "Operations",
    },
    {
      email: "viewer@vigilai.pro",
      name: "Evaluation Viewer (Read-Only)",
      role: "viewer",
      password: process.env.EVAL_VIEWER_PASSWORD || "VSP-kR7nP2wX9qLm",
      department: "Observation",
    },
  ];
  for (const acct of evalAccounts) {
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, acct.email)).limit(1);
    if (existing.length === 0) {
      const hash = await bcrypt.hash(acct.password, 10);
      await db.insert(users).values({
        email: acct.email,
        name: acct.name,
        role: acct.role,
        passwordHash: hash,
        department: acct.department,
        failedLogins: 0,
      });
    }
  }

  /* 2. Essential singleton configuration tables -------------------- */
  if ((await total(systemSettings)) === 0) {
    await db.insert(systemSettings).values({
      activeModel: "YOLO26 + InsightFace buffalo_l",
      ppeModelStatus: "hybrid_cv_active",
      confidenceThreshold: 0.25,
      inferenceSize: 640,
      poseEnabled: true,
      anprEnabled: true,
      autoScreenshotCritical: true,
      soundAlertsEnabled: true,
      browserNotificationsEnabled: false,
      retentionDays: 30,
      defaultSpeedLimitKmh: 60,
      defaultHeavyLimitKmh: 40,
      defaultZoneLimitKmh: 20,
      defaultMeterPerPixel: 0.05,
    });
  }

  if ((await total(moduleToggles)) === 0) {
    await db.insert(moduleToggles).values({
      id: 1,
      studentAttendance: true,
      ppeSafety: true,
      showOtherModules: false,
      yoloWorldEnabled: true,
      geminiAnalysisEnabled: true,
      updatedBy: "System",
    });
  }

  if ((await total(learningVectors)) === 0) {
    await db.insert(learningVectors).values(
      DEFAULT_OPEN_VOCAB_CLASSES.map((cls) => ({
        label: cls.label,
        displayName: cls.displayName,
        category: cls.category,
        textPrompt: cls.textPrompt,
        embeddingJson: computeEmbedding(`${cls.label} ${cls.displayName} ${cls.textPrompt}`),
        imageDataUrl: null,
        source: "seed",
        approvedBy: "System",
        active: true,
      })),
    );
  }

  if ((await total(featureFlags)) < DEFAULT_FEATURE_FLAGS.length) {
    await db
      .insert(featureFlags)
      .values(
        DEFAULT_FEATURE_FLAGS.map((spec) => ({
          flagKey: spec.flagKey,
          category: spec.category,
          label: spec.label,
          description: spec.description,
          enabled: spec.defaultEnabled,
          updatedBy: "System",
        })),
      )
      .onConflictDoNothing();
  }

  if ((await total(attendancePolicy)) === 0) {
    await db
      .insert(attendancePolicy)
      .values({
        id: 1,
        defaultShiftStart: "09:00",
        defaultShiftEnd: "17:00",
        lateGraceMinutes: 15,
        absentCutoffTime: "12:00",
        earlyLeaveMinutesThreshold: 30,
        overtimeMinutesThreshold: 15,
        workingDays: "1,2,3,4,5",
        onsiteTimeoutMinutes: 15,
        updatedBy: "System",
      })
      .onConflictDoNothing();
  }

  // Stop here unless demo data is explicitly opted into.
  if (!seedDemo) {
    return;
  }

  /* 3. Optional demo camera sources (SEED_DEMO_DATA=true only) --- */
  let cams = await db.select().from(cameraSources);
  if (cams.length === 0) {
    cams = await db
      .insert(cameraSources)
      .values([
        {
          name: "CAM-01 Highway East Gate (RTSP)",
          type: "rtsp",
          endpointUrl: "rtsp://ops:vigilai@192.168.10.41:554/stream1",
          location: "Corridor 4 — Express Intersection",
          scenario: "road_work",
          monitoringMode: "ROAD_ETHICS",
          status: "standby",
          resolution: "1920x1080",
          fps: 30,
          latencyMs: 22,
          speedLimitKmh: 60,
          heavyLimitKmh: 40,
          zoneLimitKmh: 20,
          meterPerPixel: 0.048,
          expectedFlow: 1,
          isActive: true,
          notes: "Primary ANPR enforcement point; stop line calibrated at 48% frame width.",
        },
        {
          name: "CAM-02 Tower B Construction Yard (USB)",
          type: "usb",
          endpointUrl: "usb://uvc-industrial-cam-01",
          location: "Sector B — Structural Zone & Crane",
          scenario: "construction",
          monitoringMode: "CONSTRUCTION_PPE",
          status: "online",
          resolution: "1280x720",
          fps: 25,
          latencyMs: 18,
          speedLimitKmh: 25,
          heavyLimitKmh: 20,
          zoneLimitKmh: 15,
          meterPerPixel: 0.042,
          expectedFlow: 0,
          notes: "Excavator swing perimeter armed; harness mandatory above 1.8 m.",
        },
        {
          name: "CAM-03 Operator Laptop Webcam",
          type: "laptop",
          endpointUrl: "browser://navigator.mediaDevices/default",
          location: "Local Workstation Live Feed",
          scenario: "construction",
          monitoringMode: "ALL",
          status: "standby",
          resolution: "1280x720",
          fps: 24,
          latencyMs: 14,
          speedLimitKmh: 50,
          heavyLimitKmh: 35,
          zoneLimitKmh: 20,
          meterPerPixel: 0.05,
          expectedFlow: 1,
          notes: "Requires browser camera permission; real AI inference, never synthetic alerts.",
        },
        {
          name: "CAM-04 Fabrication & Welding Bay (Mobile)",
          type: "mobile",
          endpointUrl: "https://field-cam.local/mobile-webrtc",
          location: "Plant Bay 3 — Hot Work Enclosure",
          scenario: "welding",
          monitoringMode: "CONSTRUCTION_PPE",
          status: "standby",
          resolution: "1280x720",
          fps: 24,
          latencyMs: 36,
          speedLimitKmh: 15,
          heavyLimitKmh: 15,
          zoneLimitKmh: 10,
          meterPerPixel: 0.035,
          expectedFlow: 0,
          notes: "Mobile browsers over Wi-Fi require HTTPS for camera permission.",
        },
        {
          name: "CAM-05 Uploaded Audit Footage",
          type: "video",
          endpointUrl: "upload://traffic-audit-sample.mp4",
          location: "Offline Media Inspection Queue",
          scenario: "chemical",
          monitoringMode: "ALL",
          status: "standby",
          resolution: "1920x1080",
          fps: 30,
          latencyMs: 12,
          speedLimitKmh: 60,
          heavyLimitKmh: 40,
          zoneLimitKmh: 20,
          meterPerPixel: 0.05,
          expectedFlow: 1,
          notes: "Supports MP4, WebM, MOV, JPG and PNG frame-by-frame inference.",
        },
      ])
      .returning();
  }

  const cam1 = cams[0];
  const cam2 = cams[1] ?? cam1;
  const cam4 = cams[3] ?? cam1;
  if (!cam1) return;

  /* 4. Calibrated zones ------------------------------------------- */
  if ((await total(roadZones)) === 0) {
    await db.insert(roadZones).values([
      {
        cameraId: cam1.id,
        name: "Centre Express Lane Divider",
        zoneType: "lane_line",
        pointsJson: [
          { x: 0.06, y: 0.62 },
          { x: 0.94, y: 0.56 },
        ],
        color: "#06b6d4",
        enabled: true,
      },
      {
        cameraId: cam1.id,
        name: "Eastbound Signal Stop-Line",
        zoneType: "stop_line",
        pointsJson: [
          { x: 0.48, y: 0.34 },
          { x: 0.48, y: 0.88 },
        ],
        color: "#ef4444",
        enabled: true,
      },
      {
        cameraId: cam1.id,
        name: "Pedestrian Footpath (No Vehicles)",
        zoneType: "restricted_zone",
        pointsJson: [
          { x: 0.66, y: 0.66 },
          { x: 0.97, y: 0.66 },
          { x: 0.97, y: 0.95 },
          { x: 0.66, y: 0.95 },
        ],
        color: "#f59e0b",
        enabled: true,
      },
      {
        cameraId: cam2.id,
        name: "Excavator Swing Danger Perimeter",
        zoneType: "restricted_zone",
        pointsJson: [
          { x: 0.58, y: 0.48 },
          { x: 0.95, y: 0.48 },
          { x: 0.95, y: 0.92 },
          { x: 0.58, y: 0.92 },
        ],
        color: "#ef4444",
        enabled: true,
      },
    ]);
  }

  /* 5. Incidents + ANPR ledger ------------------------------------ */
  if ((await total(incidents)) === 0) {
    const now = Date.now();
    const mins = (m: number) => new Date(now - m * 60_000);
    const created = await db
      .insert(incidents)
      .values([
        {
          incidentCode: "INC-2026-1042",
          cameraId: cam1.id,
          cameraName: cam1.name,
          mode: "ROAD_ETHICS",
          category: "ROAD_TRAFFIC",
          violationType: "OVERSPEEDING",
          title: "Critical Overspeeding — 94.2 km/h in a 60 km/h corridor",
          description:
            "Tracked sedan #204 recorded 94.2 km/h (+34.2 over calibrated limit). ANPR captured plate KRX-8841 at 96.4% OCR confidence and cropped the bumper region for evidence.",
          severity: "CRITICAL",
          status: "OPEN",
          trackId: 204,
          confidence: 0.95,
          speedKmh: 94.2,
          speedLimitKmh: 60,
          licensePlate: "KRX-8841",
          plateConfidence: 0.964,
          overallCompliancePct: 71.4,
          evidenceUrl: null,
          assignedTo: "Dispatch Officer Patel",
          notes: "ANPR plate verified; queued for automated traffic citation.",
          isSimulation: true,
          createdAt: mins(7),
        },
        {
          incidentCode: "INC-2026-1041",
          cameraId: cam1.id,
          cameraName: cam1.name,
          mode: "ROAD_ETHICS",
          category: "ROAD_TRAFFIC",
          violationType: "RED_LIGHT_JUMPING",
          title: "Red-light stop-line breach — plate DL-09-CA-7721",
          description:
            "Vehicle #198 crossed the calibrated eastbound stop line at 52.8 km/h, 2.1 s after HSV analysis confirmed the signal was RED.",
          severity: "CRITICAL",
          status: "ACKNOWLEDGED",
          trackId: 198,
          confidence: 0.93,
          speedKmh: 52.8,
          speedLimitKmh: 60,
          licensePlate: "DL-09-CA-7721",
          plateConfidence: 0.941,
          overallCompliancePct: 74,
          evidenceUrl: null,
          assignedTo: "A. Vance",
          acknowledgedBy: "A. Vance",
          acknowledgedAt: mins(14),
          notes: "Signal HSV red state plus crossing-frame snapshot confirmed.",
          isSimulation: true,
          createdAt: mins(19),
        },
        {
          incidentCode: "INC-2026-1040",
          cameraId: cam2.id,
          cameraName: cam2.name,
          mode: "CONSTRUCTION_PPE",
          category: "PPE",
          violationType: "NO_HARDHAT",
          title: "Missing hard hat inside excavator swing perimeter",
          description:
            "Worker #114 entered the Sector B structural zone without a detected hard hat while the excavator boom operated within 4.1 m clearance.",
          severity: "HIGH",
          status: "IN_REVIEW",
          trackId: 114,
          confidence: 0.91,
          overallCompliancePct: 79.2,
          evidenceUrl: null,
          assignedTo: "Site Foreman Chen",
          acknowledgedBy: "A. Vance",
          acknowledgedAt: mins(32),
          notes: "Radio warning issued to Sector B lead; worker re-equipped with hard hat.",
          isSimulation: false,
          createdAt: mins(38),
        },
        {
          incidentCode: "INC-2026-1039",
          cameraId: cam1.id,
          cameraName: cam1.name,
          mode: "ROAD_ETHICS",
          category: "UNETHICAL_MOVEMENT",
          violationType: "RECKLESS_ZIGZAG_SWERVING",
          title: "Reckless zig-zag swerving across express lanes",
          description:
            "Motorcycle #312 showed path tortuosity 1.31 with three rapid lateral lane reversals at 74.5 km/h, and the rider wore no approved helmet.",
          severity: "HIGH",
          status: "OPEN",
          trackId: 312,
          confidence: 0.89,
          speedKmh: 74.5,
          speedLimitKmh: 60,
          licensePlate: "MH-12-TR-4409",
          plateConfidence: 0.908,
          overallCompliancePct: 76.5,
          evidenceUrl: null,
          assignedTo: "Traffic Enforcement Unit",
          notes: "Dual violation: swerving plus helmetless rider.",
          isSimulation: true,
          createdAt: mins(54),
        },
        {
          incidentCode: "INC-2026-1038",
          cameraId: cam1.id,
          cameraName: cam1.name,
          mode: "ROAD_ETHICS",
          category: "ROAD_TRAFFIC",
          violationType: "WRONG_WAY_DRIVING",
          title: "Wrong-way commercial van against eastbound flow",
          description: "Van #177 travelled right-to-left against the configured L→R traffic vector at 38.6 km/h.",
          severity: "CRITICAL",
          status: "RESOLVED",
          trackId: 177,
          confidence: 0.94,
          speedKmh: 38.6,
          speedLimitKmh: 40,
          licensePlate: "TX-890-VGL",
          plateConfidence: 0.952,
          overallCompliancePct: 81,
          evidenceUrl: null,
          assignedTo: "Dispatch Officer Patel",
          acknowledgedBy: "A. Vance",
          acknowledgedAt: mins(75),
          resolvedAt: mins(66),
          notes: "Security intercepted the delivery van at the gate; driver re-routed.",
          isSimulation: true,
          createdAt: mins(88),
        },
        {
          incidentCode: "INC-2026-1037",
          cameraId: cam4.id,
          cameraName: cam4.name,
          mode: "CONSTRUCTION_PPE",
          category: "SITE_HAZARD",
          violationType: "UNSAFE_HEIGHT_WORK",
          title: "Ladder work without full-body fall arrest harness",
          description: "Technician #108 climbed the elevated steel-bay ladder without an anchored harness.",
          severity: "CRITICAL",
          status: "RESOLVED",
          trackId: 108,
          confidence: 0.87,
          overallCompliancePct: 84.5,
          evidenceUrl: null,
          assignedTo: "HSE Supervisor Gomez",
          acknowledgedBy: "A. Vance",
          acknowledgedAt: mins(115),
          resolvedAt: mins(104),
          notes: "Work paused until harness inspection was completed and signed off.",
          isSimulation: false,
          createdAt: mins(130),
        },
        {
          incidentCode: "INC-2026-1036",
          cameraId: cam1.id,
          cameraName: cam1.name,
          mode: "ALL",
          category: "UNETHICAL_MOVEMENT",
          violationType: "LITTERING_OR_DUMPING",
          title: "Unethical street littering — abandoned packaging",
          description:
            "A plastic container separated from pedestrian track #405 and remained stationary beside the sidewalk perimeter.",
          severity: "WARNING",
          status: "RESOLVED",
          trackId: 405,
          confidence: 0.84,
          overallCompliancePct: 91.2,
          evidenceUrl: null,
          resolvedAt: mins(150),
          notes: "Logged for the municipal ethics audit report.",
          isSimulation: true,
          createdAt: mins(170),
        },
        {
          incidentCode: "INC-2026-1035",
          cameraId: cam2.id,
          cameraName: cam2.name,
          mode: "CONSTRUCTION_PPE",
          category: "SITE_HAZARD",
          violationType: "MACHINERY_PROXIMITY",
          title: "Worker inside heavy machinery exclusion radius",
          description:
            "Worker #121 approached within 2.6 m of the operating forklift mast, inside the calibrated exclusion radius.",
          severity: "CRITICAL",
          status: "RESOLVED",
          trackId: 121,
          confidence: 0.9,
          overallCompliancePct: 78.8,
          evidenceUrl: null,
          assignedTo: "Site Foreman Chen",
          acknowledgedBy: "J. Okafor",
          acknowledgedAt: mins(205),
          resolvedAt: mins(198),
          notes: "Machine halted; exclusion barrier repositioned and repainted.",
          isSimulation: false,
          createdAt: mins(215),
        },
      ])
      .returning();

    const plateRows = [
      { idx: 0, plate: "KRX-8841", type: "car", violation: "OVERSPEEDING", speed: 94.2, limit: 60, ocr: 0.964, verified: true, mins: 7 },
      { idx: 1, plate: "DL-09-CA-7721", type: "car", violation: "RED_LIGHT_JUMPING", speed: 52.8, limit: 60, ocr: 0.941, verified: true, mins: 19 },
      { idx: 3, plate: "MH-12-TR-4409", type: "motorcycle", violation: "RECKLESS_ZIGZAG_SWERVING", speed: 74.5, limit: 60, ocr: 0.908, verified: false, mins: 54 },
      { idx: 4, plate: "TX-890-VGL", type: "truck", violation: "WRONG_WAY_DRIVING", speed: 38.6, limit: 40, ocr: 0.952, verified: true, mins: 88 },
    ];

    await db.insert(anprLogs).values([
      ...plateRows.map((r) => ({
        plateNumber: r.plate,
        vehicleType: r.type,
        violationType: r.violation,
        speedKmh: r.speed,
        speedLimitKmh: r.limit,
        ocrConfidence: r.ocr,
        cameraId: cam1.id,
        cameraName: cam1.name,
        incidentId: created[r.idx]?.id ?? null,
        plateCropUrl: null,
        verified: r.verified,
        createdAt: mins(r.mins),
      })),
      {
        plateNumber: "CA-7ZPR-209",
        vehicleType: "car",
        violationType: "OVERSPEEDING",
        speedKmh: 81.4,
        speedLimitKmh: 60,
        ocrConfidence: 0.933,
        cameraId: cam1.id,
        cameraName: cam1.name,
        incidentId: null,
        plateCropUrl: null,
        verified: false,
        createdAt: mins(145),
      },
      {
        plateNumber: "UP-32-BX-5510",
        vehicleType: "car",
        violationType: "VEHICLE_ON_FOOTPATH",
        speedKmh: 18.2,
        speedLimitKmh: 20,
        ocrConfidence: 0.918,
        cameraId: cam1.id,
        cameraName: cam1.name,
        incidentId: null,
        plateCropUrl: null,
        verified: false,
        createdAt: mins(96),
      },
    ]);
  }

  /* 7. PPE compliance reviews ------------------------------------- */
  if ((await total(ppeReviews)) === 0) {
    await db.insert(ppeReviews).values([
      {
        cameraId: cam2.id,
        scenario: "construction",
        workerLabel: "Crew Alpha — Track #101",
        itemsJson: buildItems("construction", {
          hard_hat: { ai: "detected", manual: "verified", conf: 0.96 },
          high_visibility_vest: { ai: "detected", manual: "verified", conf: 0.94 },
          safety_boots: { ai: "unknown", manual: "verified", conf: 0.85 },
          safety_glasses: { ai: "detected", manual: "auto", conf: 0.88 },
          work_gloves: { ai: "detected", manual: "auto", conf: 0.82 },
          full_body_harness: { ai: "missing", manual: "missing", conf: 0.79 },
          hearing_protection: { ai: "detected", manual: "auto", conf: 0.76 },
        }),
        compliancePct: 83.3,
        evidenceUrl: null,
        reviewedBy: "A. Vance (Chief Safety Officer)",
        notes: "Harness required before the 14:00 scaffolding shift.",
      },
      {
        cameraId: cam4.id,
        scenario: "welding",
        workerLabel: "Hot-Work Bay 3 — Track #209",
        itemsJson: buildItems("welding", {
          welding_helmet: { ai: "detected", manual: "verified", conf: 0.95 },
          face_shield: { ai: "detected", manual: "verified", conf: 0.91 },
          work_gloves: { ai: "detected", manual: "verified", conf: 0.93 },
          protective_clothing: { ai: "detected", manual: "verified", conf: 0.92 },
          safety_boots: { ai: "unknown", manual: "verified", conf: 0.88 },
          respirator: { ai: "detected", manual: "verified", conf: 0.86 },
        }),
        compliancePct: 100,
        evidenceUrl: null,
        reviewedBy: "A. Vance (Chief Safety Officer)",
        notes: "Full hot-work PPE verified before arc welding approval.",
      },
      {
        cameraId: cam1.id,
        scenario: "road_work",
        workerLabel: "Highway Crew Delta — Track #318",
        itemsJson: buildItems("road_work", {
          hard_hat: { ai: "detected", manual: "verified", conf: 0.93 },
          high_visibility_vest: { ai: "detected", manual: "verified", conf: 0.95 },
          safety_boots: { ai: "unknown", manual: "verified", conf: 0.84 },
          work_gloves: { ai: "missing", manual: "missing", conf: 0.7 },
          hearing_protection: { ai: "detected", manual: "auto", conf: 0.81 },
          safety_glasses: { ai: "detected", manual: "auto", conf: 0.83 },
        }),
        compliancePct: 83.3,
        evidenceUrl: null,
        reviewedBy: "J. Okafor (Control Room Operator)",
        notes: "Glove replacement issued at the traffic control point.",
      },
    ]);
  }

  /* 8. Compliance time series ------------------------------------- */
  if ((await total(complianceSnapshots)) === 0) {
    const now = Date.now();
    const series = [
      { h: 11, ov: 92.4, ppe: 95, rd: 91.2, beh: 90.5, haz: 93, p: 14, c: 42, b: 9, t: 6, spd: 58.2, v: 2 },
      { h: 10, ov: 89.8, ppe: 92, rd: 88, beh: 87.4, haz: 92, p: 18, c: 56, b: 14, t: 8, spd: 64.5, v: 3 },
      { h: 9, ov: 84.2, ppe: 86.5, rd: 81.4, beh: 83, haz: 86, p: 24, c: 71, b: 18, t: 11, spd: 78.3, v: 6 },
      { h: 8, ov: 87.5, ppe: 90, rd: 85.2, beh: 86.5, haz: 89, p: 21, c: 63, b: 12, t: 9, spd: 69.1, v: 4 },
      { h: 7, ov: 91, ppe: 93.2, rd: 89.5, beh: 91, haz: 90, p: 19, c: 52, b: 11, t: 7, spd: 61.8, v: 2 },
      { h: 6, ov: 94.1, ppe: 96, rd: 93.4, beh: 92.8, haz: 94.5, p: 16, c: 48, b: 8, t: 5, spd: 57, v: 1 },
      { h: 5, ov: 88.6, ppe: 91, rd: 84.8, beh: 88.2, haz: 91, p: 22, c: 67, b: 15, t: 10, spd: 81.4, v: 4 },
      { h: 4, ov: 86.1, ppe: 88, rd: 82, beh: 85.5, haz: 90, p: 26, c: 74, b: 19, t: 12, spd: 74.5, v: 5 },
      { h: 3, ov: 90.4, ppe: 92.5, rd: 89, beh: 89.8, haz: 91, p: 20, c: 59, b: 13, t: 8, spd: 63.2, v: 2 },
      { h: 2, ov: 93.2, ppe: 95.4, rd: 91.8, beh: 92.4, haz: 93.5, p: 17, c: 51, b: 10, t: 6, spd: 59.4, v: 1 },
      { h: 1, ov: 82.9, ppe: 85, rd: 78.5, beh: 84, haz: 85, p: 25, c: 79, b: 21, t: 11, spd: 94.2, v: 7 },
      { h: 0, ov: 91.6, ppe: 94, rd: 89.8, beh: 90.4, haz: 92.5, p: 19, c: 61, b: 14, t: 8, spd: 66.8, v: 3 },
    ];

    await db.insert(complianceSnapshots).values(
      series.map((s) => ({
        cameraId: cam1.id,
        overallPct: s.ov,
        ppePct: s.ppe,
        roadSpeedPct: s.rd,
        movementEthicsPct: s.beh,
        hazardSafetyPct: s.haz,
        peopleCount: s.p,
        carsCount: s.c,
        bikesCount: s.b,
        trucksCount: s.t,
        peakSpeedKmh: s.spd,
        violationsLogged: s.v,
        recordedAt: new Date(now - s.h * 3_600_000),
      }))
    );
  }

  /* 9. Audit log --------------------------------------------------- */
  if ((await total(auditLogs)) === 0) {
    const now = Date.now();
    await db.insert(auditLogs).values([
      {
        actor: "System",
        action: "engine.start",
        target: "YOLOE-26n + WebGL COCO-SSD",
        detail: "Vision pipeline initialised with 30 open-vocabulary classes.",
        level: "info",
        createdAt: new Date(now - 42 * 60_000),
      },
      {
        actor: "A. Vance (Chief Safety Officer)",
        action: "camera.test",
        target: "CAM-01 Highway East Gate (RTSP)",
        detail: "TCP probe to 192.168.10.41:554 succeeded in 22 ms.",
        level: "info",
        createdAt: new Date(now - 36 * 60_000),
      },
      {
        actor: "A. Vance (Chief Safety Officer)",
        action: "anpr.verify",
        target: "KRX-8841",
        detail: "Plate OCR result confirmed against frame crop; citation queued.",
        level: "critical",
        createdAt: new Date(now - 6 * 60_000),
      },
      {
        actor: "J. Okafor (Control Room Operator)",
        action: "ppe.review.save",
        target: "Highway Crew Delta — Track #318",
        detail: "Road-work PPE audit saved at 83.3% with glove corrective action.",
        level: "warning",
        createdAt: new Date(now - 21 * 60_000),
      },
      {
        actor: "System",
        action: "settings.retention",
        target: "30 days",
        detail: "Retention policy applied to incidents, ANPR ledger and telemetry.",
        level: "info",
        createdAt: new Date(now - 90 * 60_000),
      },
    ]);
  }

  /* 10. Dynamic module toggles (Student Attendance & PPE ON, others hidden) */
  if ((await total(moduleToggles)) === 0) {
    await db.insert(moduleToggles).values({
      id: 1,
      studentAttendance: true,
      ppeSafety: true,
      showOtherModules: false,
      yoloWorldEnabled: true,
      geminiAnalysisEnabled: true,
      updatedBy: "System",
    });
  }

  /* 11. Self-learning vector store (open-vocab everyday/electronics/PPE/faces) */
  if ((await total(learningVectors)) === 0) {
    await db.insert(learningVectors).values(
      DEFAULT_OPEN_VOCAB_CLASSES.map((cls) => ({
        label: cls.label,
        displayName: cls.displayName,
        category: cls.category,
        textPrompt: cls.textPrompt,
        embeddingJson: computeEmbedding(`${cls.label} ${cls.displayName} ${cls.textPrompt}`),
        imageDataUrl: null,
        source: "seed",
        approvedBy: "System",
        active: true,
      })),
    );
  }

  /* 12. Sample pending dataset upload queue entry for Admin review */
  if ((await total(datasetUploadQueue)) === 0) {
    await db.insert(datasetUploadQueue).values([
      {
        label: "portable ssd",
        displayName: "Portable SSD Drive",
        category: "electronics",
        textPrompt: "compact external portable ssd drive usb-c aluminum case",
        notes: "Submitted for lab asset tracking during checkout.",
        submittedBy: "M. Rivera (Audit Observer)",
        submittedByRole: "viewer",
        status: "pending",
      },
      {
        label: "face:STU-2026-041",
        displayName: "Ali Hassan (Student)",
        category: "face",
        textPrompt: "student Ali Hassan CS-2026 glasses front portrait",
        notes: "New semester student enrollment awaiting Admin approval.",
        submittedBy: "J. Okafor (Stream Organizer)",
        submittedByRole: "organizer",
        status: "pending",
      },
    ]);
  }

  /* 13. Sample student attendance records */
  if ((await total(studentAttendance)) === 0) {
    const now = Date.now();
    await db.insert(studentAttendance).values([
      {
        studentCode: "STU-2026-001",
        studentName: "Ayesha Siddiqui",
        cameraId: cam2.id,
        cameraName: cam2.name,
        status: "present",
        confidence: 0.96,
        source: "yolo_world",
        notes: "Recognized at main lab entrance.",
        detectedAt: new Date(now - 35 * 60_000),
      },
      {
        studentCode: "STU-2026-002",
        studentName: "Min-jun Kim",
        cameraId: cam2.id,
        cameraName: cam2.name,
        status: "present",
        confidence: 0.94,
        source: "yolo_world",
        notes: "Auto-logged via face embedding match.",
        detectedAt: new Date(now - 28 * 60_000),
      },
      {
        studentCode: "STU-2026-003",
        studentName: "Ethan Brooks",
        cameraId: cam2.id,
        cameraName: cam2.name,
        status: "late",
        confidence: 0.91,
        source: "yolo_world",
        notes: "Arrived 12 minutes after session start.",
        detectedAt: new Date(now - 14 * 60_000),
      },
    ]);
  }

  /* 14. Sample detected everyday items, electronics & PPE inventory */
  if ((await total(detectedInventory)) === 0) {
    const now = Date.now();
    await db.insert(detectedInventory).values([
      { cameraId: cam2.id, cameraName: cam2.name, label: "mobile phone", category: "electronics", confidence: 0.95, source: "yolo_world", detectedAt: new Date(now - 6 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "laptop", category: "electronics", confidence: 0.97, source: "yolo_world", detectedAt: new Date(now - 8 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "charger", category: "electronics", confidence: 0.89, source: "yolo_world", detectedAt: new Date(now - 11 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "power bank", category: "electronics", confidence: 0.88, source: "yolo_world", detectedAt: new Date(now - 16 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "earbuds", category: "electronics", confidence: 0.86, source: "yolo_world", detectedAt: new Date(now - 19 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "hard hat", category: "ppe", confidence: 0.96, source: "yolo_world", detectedAt: new Date(now - 5 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "high-vis vest", category: "ppe", confidence: 0.94, source: "yolo_world", detectedAt: new Date(now - 5 * 60_000) },
      { cameraId: cam2.id, cameraName: cam2.name, label: "backpack", category: "everyday", confidence: 0.92, source: "yolo_world", detectedAt: new Date(now - 12 * 60_000) },
    ]);
  }

  /* 15. Sample initial semantic alert */
  if ((await total(semanticAlerts)) === 0) {
    await db.insert(semanticAlerts).values({
      kind: "alert",
      severity: "WARNING",
      title: "Baseline PPE & Electronics Monitoring Active",
      summary:
        "YOLO26 + Open-Vocabulary classes initialized for mobile phones, laptops, chargers, power banks, earbuds, Construction PPE, Traffic, Chemical/Hazmat, and Wildlife. Add any of the 7 free AI provider keys in .env for live reasoning.",
      modelUsed: "local-bootstrap",
      createdBy: "System AI",
      acknowledged: false,
    });
  }

  /* 16. Master Granular Feature Flags (all 37 live ON/OFF toggles) */
  if ((await total(featureFlags)) < DEFAULT_FEATURE_FLAGS.length) {
    await db
      .insert(featureFlags)
      .values(
        DEFAULT_FEATURE_FLAGS.map((spec) => ({
          flagKey: spec.flagKey,
          category: spec.category,
          label: spec.label,
          description: spec.description,
          enabled: spec.defaultEnabled,
          updatedBy: "System",
        })),
      )
      .onConflictDoNothing();
  }

  /* 17. Singleton Attendance Policy */
  if ((await total(attendancePolicy)) === 0) {
    await db
      .insert(attendancePolicy)
      .values({
        id: 1,
        defaultShiftStart: "09:00",
        defaultShiftEnd: "17:00",
        lateGraceMinutes: 15,
        absentCutoffTime: "12:00",
        earlyLeaveMinutesThreshold: 30,
        overtimeMinutesThreshold: 15,
        workingDays: "1,2,3,4,5",
        onsiteTimeoutMinutes: 15,
        updatedBy: "System",
      })
      .onConflictDoNothing();
  }

  /* 18. Master Roster Members + Daily Come/Out Attendance Baseline */
  if ((await total(rosterMembers)) === 0) {
    await db
      .insert(rosterMembers)
      .values([
        { memberCode: "STU-2026-001", fullName: "Ayesha Siddiqui", department: "Engineering Lab", roleType: "student", shiftStart: "09:00", shiftEnd: "17:00", lateGraceMinutes: 15, chemicalAuthorized: true },
        { memberCode: "STU-2026-002", fullName: "Min-jun Kim", department: "Engineering Lab", roleType: "student", shiftStart: "09:00", shiftEnd: "17:00", lateGraceMinutes: 15, chemicalAuthorized: true },
        { memberCode: "STU-2026-003", fullName: "Ethan Brooks", department: "Site Operations", roleType: "employee", shiftStart: "08:30", shiftEnd: "16:30", lateGraceMinutes: 15, chemicalAuthorized: false },
        { memberCode: "STU-2026-004", fullName: "Hamza Tariq", department: "Chemical Bay", roleType: "employee", shiftStart: "09:00", shiftEnd: "17:00", lateGraceMinutes: 15, chemicalAuthorized: true },
      ])
      .onConflictDoNothing();
  }

  if ((await total(attendanceDailyLogs)) === 0) {
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const in1 = new Date(now);
    in1.setHours(8, 56, 0, 0);
    const in2 = new Date(now);
    in2.setHours(9, 27, 0, 0);
    await db
      .insert(attendanceDailyLogs)
      .values([
        {
          studentCode: "STU-2026-001",
          studentName: "Ayesha Siddiqui",
          department: "Engineering Lab",
          dateKey,
          checkInAt: in1,
          checkOutAt: now,
          lastSeenAt: now,
          durationMinutes: Math.max(15, Math.round((now.getTime() - in1.getTime()) / 60_000)),
          lateMinutes: 0,
          status: "PRESENT",
          entrySource: "camera_auto",
          cameraName: cam2.name,
          confidence: 0.96,
          updatedBy: "Camera Auto-Track",
        },
        {
          studentCode: "STU-2026-003",
          studentName: "Ethan Brooks",
          department: "Site Operations",
          dateKey,
          checkInAt: in2,
          checkOutAt: now,
          lastSeenAt: now,
          durationMinutes: Math.max(10, Math.round((now.getTime() - in2.getTime()) / 60_000)),
          lateMinutes: 42,
          status: "LATE",
          entrySource: "camera_auto",
          cameraName: cam2.name,
          confidence: 0.92,
          updatedBy: "Camera Auto-Track",
        },
      ])
      .onConflictDoNothing();
  }

  /* 19. Baseline RAG SOP Knowledge Chunk */
  if ((await total(knowledgeChunks)) === 0) {
    await db.insert(knowledgeChunks).values({
      sourceFile: "site-safety-sop.md",
      title: "Vigil Sentinel Pro Site Safety & Compliance Policy",
      category: "sop",
      chunkIndex: 0,
      content:
        "Mandatory PPE in Construction & Loading zones: hard hat, high-visibility vest, safety boots, and gloves. Chemical Bay requires splash goggles, nitrile gloves, cartridge respirator, and authorized roster clearance. All motorized two-wheelers on campus roads require helmets; maximum corridor speed is 60 km/h (40 km/h heavy vehicles). Any Master Site Safety Score below 70% triggers CRITICAL escalation.",
      approvedBy: "System",
    });
  }

  /* 20. Initial track-deduplicated compliance events (only if empty) */
  if ((await total(complianceEvents)) === 0) {
    const now = new Date();
    const dateKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hourKey = `${dateKey}T${String(now.getHours()).padStart(2, "0")}`;
    await db.insert(complianceEvents).values([
      { domain: "ppe", ruleCode: "hard_hat", cameraId: cam2.id, cameraName: cam2.name, trackId: "W-101", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.96, dateKey, hourKey },
      { domain: "ppe", ruleCode: "high_vis_vest", cameraId: cam2.id, cameraName: cam2.name, trackId: "W-101", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.94, dateKey, hourKey },
      { domain: "ppe", ruleCode: "hard_hat", cameraId: cam2.id, cameraName: cam2.name, trackId: "W-102", isCompliant: false, missingItemsJson: ["hard_hat"], hazardType: "missing_hard_hat", severity: "HIGH", confidence: 0.91, dateKey, hourKey },
      { domain: "ppe", ruleCode: "gloves", cameraId: cam2.id, cameraName: cam2.name, trackId: "W-102", isCompliant: false, missingItemsJson: ["gloves"], hazardType: "missing_gloves", severity: "WARNING", confidence: 0.88, dateKey, hourKey },
      { domain: "traffic", ruleCode: "speed_limit", cameraId: cam1.id, cameraName: cam1.name, trackId: "V-201", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.95, plateOrEntity: "ABC-4421", dateKey, hourKey },
      { domain: "traffic", ruleCode: "motorcycle_helmet", cameraId: cam1.id, cameraName: cam1.name, trackId: "V-202", isCompliant: false, missingItemsJson: ["motorcycle_helmet"], hazardType: "rider_no_helmet", severity: "HIGH", confidence: 0.90, plateOrEntity: "MH-12-TR-4409", dateKey, hourKey },
      { domain: "chemical", ruleCode: "spill_free", cameraId: cam4.id, cameraName: cam4.name, trackId: "Z-CHEM-1", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.97, dateKey, hourKey },
      { domain: "animal", ruleCode: "animal_free_zone", cameraId: cam1.id, cameraName: cam1.name, trackId: "Z-GATE-1", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.95, dateKey, hourKey },
      { domain: "hazard", ruleCode: "fire_smoke_free", cameraId: cam4.id, cameraName: cam4.name, trackId: "Z-BAY-3", isCompliant: true, missingItemsJson: [], severity: "INFO", confidence: 0.98, dateKey, hourKey },
    ]);
  }
}
