/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import {
  pgTable,
  serial,
  varchar,
  text,
  index,
  uniqueIndex,
  integer,
  real,
  boolean,
  timestamp,
  jsonb,
} from "drizzle-orm/pg-core";

/** Normalised 0..1 canvas coordinates so zones survive resolution changes. */
export interface ZonePoint {
  x: number;
  y: number;
}

export interface PpeItemState {
  required: boolean;
  aiStatus: "detected" | "missing" | "unknown";
  manualStatus: "auto" | "verified" | "missing";
  confidence: number;
}

/**
 * Three-tier RBAC for Vigil Sentinel Pro:
 *   admin     -> Full control: view/manage all users & permissions, module toggles,
 *                dataset approvals, security, keys, AI orchestrator
 *   organizer -> Manage/add non-admin users, view streams, submit datasets, Gemini queries
 *   viewer    -> Read-only stream access (and can submit custom datasets for review)
 * Legacy "operator" / "supervisor" rows are mapped to organizer.
 */
export type UserRole = "admin" | "organizer" | "viewer" | "operator" | "supervisor";
export type CameraSourceKind =
  | "webcam"
  | "phone_web"
  | "screen"
  | "vms_nvr"
  | "ip_cctv"
  | "media"
  | "phone_link";
export type CameraType =
  | "laptop"
  | "usb"
  | "rtsp"
  | "mobile"
  | "video"
  | "onvif"
  | "mjpeg"
  | "hls"
  | "rtmp"
  | "webrtc"
  | "screen";
export type CameraStatus = "online" | "standby" | "error";
export type MonitoringMode = "ALL" | "CONSTRUCTION_PPE" | "ROAD_ETHICS";
export type PpeScenario = "construction" | "road_work" | "welding" | "chemical";
export type Severity = "INFO" | "WARNING" | "HIGH" | "CRITICAL";
export type IncidentStatus = "OPEN" | "ACKNOWLEDGED" | "IN_REVIEW" | "RESOLVED";
export type IncidentCategory =
  | "PPE"
  | "ROAD_TRAFFIC"
  | "UNETHICAL_MOVEMENT"
  | "SITE_HAZARD"
  | "ANPR";
export type ZoneType = "lane_line" | "stop_line" | "restricted_zone";
export type CaptureKind = "screenshot" | "recording" | "anpr_crop";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 160 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  role: varchar("role", { length: 32 }).$type<UserRole>().notNull().default("viewer"),
  passwordHash: text("password_hash").notNull(),
  department: varchar("department", { length: 120 }).notNull().default("Safety Operations"),
  /** Contact number used for WhatsApp / Telegram reset delivery (E.164). */
  phone: varchar("phone", { length: 32 }).notNull().default(""),
  /** Bumped on every password change so older sessions can be invalidated. */
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }),
  /** RFC 6238 TOTP secret, base32. Empty until 2FA is enrolled. */
  totpSecret: text("totp_secret").notNull().default(""),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  /** SHA-256 hashes of one-time recovery codes; plaintext is shown once. */
  backupCodes: jsonb("backup_codes").notNull().default([]),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Email OTP challenge: hash, expiry and attempt counter. */
  otpHash: text("otp_hash").notNull().default(""),
  otpExpiresAt: timestamp("otp_expires_at", { withTimezone: true }),
  otpAttempts: integer("otp_attempts").notNull().default(0),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  /** Per-user isolated workspace (Section 2: strictly isolated workspaces). */
  workspaceId: varchar("workspace_id", { length: 64 }).notNull().default("default"),
  lastLoginAt: timestamp("last_login_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Single-use password reset tokens.
 * Only the SHA-256 hash of the token is stored, so a database leak cannot be
 * replayed to take over an account.
 */
export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    requestedIp: varchar("requested_ip", { length: 64 }).notNull().default(""),
    /** pending | used | superseded */
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("password_reset_token_hash_idx").on(table.tokenHash),
    index("password_reset_user_idx").on(table.userId),
  ],
);

export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  token: varchar("token", { length: 128 }).notNull().unique(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const cameraSources = pgTable("camera_sources", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 140 }).notNull(),
  type: varchar("type", { length: 32 }).$type<CameraType>().notNull().default("laptop"),
  endpointUrl: text("endpoint_url").notNull().default("browser://default-webcam"),
  location: varchar("location", { length: 160 }).notNull().default("Unassigned Sector"),
  scenario: varchar("scenario", { length: 32 }).$type<PpeScenario>().notNull().default("construction"),
  monitoringMode: varchar("monitoring_mode", { length: 32 }).$type<MonitoringMode>().notNull().default("ALL"),
  status: varchar("status", { length: 32 }).$type<CameraStatus>().notNull().default("standby"),
  lastError: text("last_error"),
  resolution: varchar("resolution", { length: 32 }).notNull().default("1280x720"),
  fps: real("fps").notNull().default(24),
  latencyMs: integer("latency_ms").notNull().default(28),
  speedLimitKmh: real("speed_limit_kmh").notNull().default(60),
  heavyLimitKmh: real("heavy_limit_kmh").notNull().default(40),
  zoneLimitKmh: real("zone_limit_kmh").notNull().default(20),
  meterPerPixel: real("meter_per_pixel").notNull().default(0.05),
  expectedFlow: integer("expected_flow").notNull().default(1),
  sourceKind: varchar("source_kind", { length: 32 }).$type<CameraSourceKind>().notNull().default("webcam"),
  subStreamUrl: text("sub_stream_url").notNull().default(""),
  isActive: boolean("is_active").notNull().default(false),
  notes: text("notes").notNull().default(""),
  lastTestedAt: timestamp("last_tested_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const roadZones = pgTable("road_zones", {
  id: serial("id").primaryKey(),
  cameraId: integer("camera_id")
    .notNull()
    .references(() => cameraSources.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  zoneType: varchar("zone_type", { length: 32 }).$type<ZoneType>().notNull(),
  pointsJson: jsonb("points_json").$type<ZonePoint[]>().notNull(),
  color: varchar("color", { length: 32 }).notNull().default("#f59e0b"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const incidents = pgTable("incidents", {
  id: serial("id").primaryKey(),
  incidentCode: varchar("incident_code", { length: 48 }).notNull().unique(),
  cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
  cameraName: varchar("camera_name", { length: 140 }).notNull(),
  mode: varchar("mode", { length: 32 }).$type<MonitoringMode>().notNull().default("ALL"),
  category: varchar("category", { length: 40 }).$type<IncidentCategory>().notNull().default("ROAD_TRAFFIC"),
  violationType: varchar("violation_type", { length: 80 }).notNull(),
  title: varchar("title", { length: 200 }).notNull(),
  description: text("description").notNull(),
  severity: varchar("severity", { length: 24 }).$type<Severity>().notNull().default("WARNING"),
  status: varchar("status", { length: 24 }).$type<IncidentStatus>().notNull().default("OPEN"),
  trackId: integer("track_id"),
  confidence: real("confidence").notNull().default(0.9),
  speedKmh: real("speed_kmh"),
  speedLimitKmh: real("speed_limit_kmh"),
  licensePlate: varchar("license_plate", { length: 32 }),
  plateConfidence: real("plate_confidence"),
  overallCompliancePct: real("overall_compliance_pct").notNull().default(85),
  evidenceUrl: text("evidence_url"),
  assignedTo: varchar("assigned_to", { length: 120 }),
  acknowledgedBy: varchar("acknowledged_by", { length: 120 }),
  acknowledgedAt: timestamp("acknowledged_at"),
  resolvedAt: timestamp("resolved_at"),
  notes: text("notes").notNull().default(""),
  isSimulation: boolean("is_simulation").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const anprLogs = pgTable("anpr_logs", {
  id: serial("id").primaryKey(),
  plateNumber: varchar("plate_number", { length: 32 }).notNull(),
  vehicleType: varchar("vehicle_type", { length: 32 }).notNull().default("car"),
  violationType: varchar("violation_type", { length: 80 }).notNull(),
  speedKmh: real("speed_kmh").notNull().default(0),
  speedLimitKmh: real("speed_limit_kmh").notNull().default(60),
  ocrConfidence: real("ocr_confidence").notNull().default(0.92),
  cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
  cameraName: varchar("camera_name", { length: 140 }).notNull(),
  incidentId: integer("incident_id").references(() => incidents.id, { onDelete: "set null" }),
  plateCropUrl: text("plate_crop_url"),
  verified: boolean("verified").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const ppeReviews = pgTable("ppe_reviews", {
  id: serial("id").primaryKey(),
  cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
  scenario: varchar("scenario", { length: 32 }).$type<PpeScenario>().notNull().default("construction"),
  workerLabel: varchar("worker_label", { length: 120 }).notNull().default("Worker #101"),
  itemsJson: jsonb("items_json").$type<Record<string, PpeItemState>>().notNull(),
  compliancePct: real("compliance_pct").notNull().default(100),
  evidenceUrl: text("evidence_url"),
  reviewedBy: varchar("reviewed_by", { length: 120 }).notNull().default("System AI"),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const complianceSnapshots = pgTable("compliance_snapshots", {
  id: serial("id").primaryKey(),
  cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
  overallPct: real("overall_pct").notNull(),
  ppePct: real("ppe_pct").notNull(),
  roadSpeedPct: real("road_speed_pct").notNull(),
  movementEthicsPct: real("movement_ethics_pct").notNull(),
  hazardSafetyPct: real("hazard_safety_pct").notNull(),
  peopleCount: integer("people_count").notNull().default(0),
  carsCount: integer("cars_count").notNull().default(0),
  bikesCount: integer("bikes_count").notNull().default(0),
  trucksCount: integer("trucks_count").notNull().default(0),
  peakSpeedKmh: real("peak_speed_kmh").notNull().default(0),
  violationsLogged: integer("violations_logged").notNull().default(0),
  recordedAt: timestamp("recorded_at").defaultNow().notNull(),
});

/** Auto/manual screenshot, ANPR plate crop and WebM recording evidence library. */
export const mediaCaptures = pgTable("media_captures", {
  id: serial("id").primaryKey(),
  cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
  cameraName: varchar("camera_name", { length: 140 }).notNull(),
  kind: varchar("kind", { length: 24 }).$type<CaptureKind>().notNull().default("screenshot"),
  caption: varchar("caption", { length: 220 }).notNull().default("Live capture"),
  mimeType: varchar("mime_type", { length: 48 }).notNull().default("image/jpeg"),
  dataUrl: text("data_url").notNull(),
  sizeKb: integer("size_kb").notNull().default(0),
  violationType: varchar("violation_type", { length: 80 }),
  severity: varchar("severity", { length: 24 }).$type<Severity>(),
  licensePlate: varchar("license_plate", { length: 32 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/** Immutable operator + system activity trail for compliance audits. */
export const auditLogs = pgTable("audit_logs", {
  id: serial("id").primaryKey(),
  actor: varchar("actor", { length: 140 }).notNull().default("System"),
  action: varchar("action", { length: 120 }).notNull(),
  target: varchar("target", { length: 160 }).notNull().default(""),
  detail: text("detail").notNull().default(""),
  level: varchar("level", { length: 24 }).$type<"info" | "warning" | "critical">().notNull().default("info"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const systemSettings = pgTable("system_settings", {
  id: serial("id").primaryKey(),
  activeModel: varchar("active_model", { length: 120 })
    .notNull()
    .default("YOLOE-26n Open-Vocab + WebGL COCO-SSD"),
  ppeModelStatus: varchar("ppe_model_status", { length: 48 }).notNull().default("hybrid_cv_active"),
  confidenceThreshold: real("confidence_threshold").notNull().default(0.25),
  inferenceSize: integer("inference_size").notNull().default(640),
  poseEnabled: boolean("pose_enabled").notNull().default(true),
  anprEnabled: boolean("anpr_enabled").notNull().default(true),
  autoScreenshotCritical: boolean("auto_screenshot_critical").notNull().default(true),
  soundAlertsEnabled: boolean("sound_alerts_enabled").notNull().default(true),
  browserNotificationsEnabled: boolean("browser_notifications_enabled").notNull().default(false),
  retentionDays: integer("retention_days").notNull().default(30),
  defaultSpeedLimitKmh: real("default_speed_limit_kmh").notNull().default(60),
  defaultHeavyLimitKmh: real("default_heavy_limit_kmh").notNull().default(40),
  defaultZoneLimitKmh: real("default_zone_limit_kmh").notNull().default(20),
  defaultMeterPerPixel: real("default_meter_per_pixel").notNull().default(0.05),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* World Sentinel AI — real persistence for the multi-camera hub        */
/* ------------------------------------------------------------------ */

export const sentinelCameras = pgTable("sentinel_cameras", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind").notNull().default("webcam"), // webcam | usb | rtsp | mobile | video
  source: text("source").notNull().default(""),
  mode: text("mode").notNull().default("ALL_ENFORCEMENT"),
  speedLimitKmh: real("speed_limit_kmh").notNull().default(60),
  status: text("status").notNull().default("offline"),
  privacyBlur: boolean("privacy_blur").notNull().default(false),
  pose: boolean("pose").notNull().default(false),
  vlm: boolean("vlm").notNull().default(false),
  anpr: boolean("anpr").notNull().default(true),
  createdBy: text("created_by").notNull().default(""),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const sentinelIncidents = pgTable(
  "sentinel_incidents",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    cameraName: text("camera_name").notNull().default(""),
    violationType: text("violation_type").notNull(),
    severity: text("severity").notNull().default("MEDIUM"),
    trackId: integer("track_id").notNull().default(-1),
    plateNumber: text("plate_number").notNull().default(""),
    speedKmh: real("speed_kmh").notNull().default(0),
    compliancePct: real("compliance_pct").notNull().default(0),
    mode: text("mode").notNull().default("ALL_ENFORCEMENT"),
    sceneTags: text("scene_tags").notNull().default(""),
    vlmVerdict: text("vlm_verdict").notNull().default(""),
    evidence: text("evidence"),
    evidenceSha256: text("evidence_sha256").notNull().default(""),
    operatorNote: text("operator_note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sentinel_incidents_created_idx").on(table.createdAt)],
);

export const sentinelSettings = pgTable("sentinel_settings", {
  id: integer("id").primaryKey().default(1),
  minSeverity: text("min_severity").notNull().default("HIGH"),
  cooldownSec: integer("cooldown_sec").notNull().default(30),
  telegramEnabled: boolean("telegram_enabled").notNull().default(false),
  telegramBotToken: text("telegram_bot_token").notNull().default(""),
  telegramChatIds: text("telegram_chat_ids").notNull().default(""),
  whatsappEnabled: boolean("whatsapp_enabled").notNull().default(false),
  recipients: text("recipients").notNull().default(""),
  provider: text("provider").notNull().default("meta_cloud"),
  metaAccessToken: text("meta_access_token").notNull().default(""),
  metaPhoneId: text("meta_phone_id").notNull().default(""),
  twilioSid: text("twilio_sid").notNull().default(""),
  twilioToken: text("twilio_token").notNull().default(""),
  twilioFrom: text("twilio_from").notNull().default("whatsapp:+14155238886"),
  publicBaseUrl: text("public_base_url").notNull().default(""),
  hardwareProfile: text("hardware_profile").notNull().default("HIGH"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type SentinelCamera = typeof sentinelCameras.$inferSelect;
export type SentinelIncident = typeof sentinelIncidents.$inferSelect;
export type SentinelSettings = typeof sentinelSettings.$inferSelect;


/**
 * AES-256-GCM encrypted identity vault (Section 3).
 * Plaintext never touches the database: only ciphertext, IV and auth tag are
 * stored, and every read is written to the audit log.
 */
export const identityVault = pgTable(
  "identity_vault",
  {
    id: serial("id").primaryKey(),
    externalId: varchar("external_id", { length: 64 }).notNull(),
    label: varchar("label", { length: 160 }).notNull().default(""),
    kind: varchar("kind", { length: 32 }).notNull().default("person"),
    organisation: varchar("organisation", { length: 160 }).notNull().default(""),
    workspaceId: varchar("workspace_id", { length: 64 }).notNull().default("default"),
    seatId: varchar("seat_id", { length: 16 }),
    /** AES-256-GCM ciphertext of the full profile JSON (base64). */
    cipher: text("cipher").notNull(),
    iv: text("iv").notNull(),
    tag: text("tag").notNull(),
    /** SHA-256 of the plaintext, for tamper evidence without decrypting. */
    plaintextSha256: text("plaintext_sha256").notNull().default(""),
    photoCipher: text("photo_cipher"),
    photoIv: text("photo_iv"),
    photoTag: text("photo_tag"),
    embedding: jsonb("embedding"),
    importedFrom: varchar("imported_from", { length: 240 }).notNull().default(""),
    createdBy: varchar("created_by", { length: 120 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("identity_vault_external_idx").on(table.externalId),
    index("identity_vault_workspace_idx").on(table.workspaceId),
  ],
);

/** Tamper-evident access log for the vault (Section 3 requirement). */
export const vaultAccessLog = pgTable("vault_access_log", {
  id: serial("id").primaryKey(),
  identityId: integer("identity_id"),
  actor: varchar("actor", { length: 120 }).notNull().default(""),
  action: varchar("action", { length: 40 }).notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Hidden classroom demo roster (Section 3) - OFF by default and invisible
 * unless an administrator enables it. Kept in its own table so it can never
 * mix with real production identities.
 */
export const demoRoster = pgTable("demo_roster", {
  id: serial("id").primaryKey(),
  seatId: varchar("seat_id", { length: 16 }).notNull(),
  fullName: varchar("full_name", { length: 160 }).notNull(),
  nationality: varchar("nationality", { length: 64 }).notNull().default(""),
  studentCode: varchar("student_code", { length: 32 }).notNull(),
  role: varchar("role", { length: 32 }).notNull().default("student"),
  roiX: real("roi_x").notNull().default(0),
  roiY: real("roi_y").notNull().default(0),
  roiW: real("roi_w").notNull().default(0.08),
  roiH: real("roi_h").notNull().default(0.14),
  enabled: boolean("enabled").notNull().default(false),
});

/** Platform-wide flags: no-login kiosk mode, demo module, feature gates. */
export const platformFlags = pgTable("platform_flags", {
  id: integer("id").primaryKey().default(1),
  requireLogin: boolean("require_login").notNull().default(true),
  kioskRole: varchar("kiosk_role", { length: 32 }).notNull().default("viewer"),
  demoModuleEnabled: boolean("demo_module_enabled").notNull().default(false),
  enforce2fa: boolean("enforce_2fa").notNull().default(false),
  allowSignup: boolean("allow_signup").notNull().default(false),
  biometricsEnabled: boolean("biometrics_enabled").notNull().default(false),
  forensicModuleEnabled: boolean("forensic_module_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type IdentityRecord = typeof identityVault.$inferSelect;
export type DemoRosterRow = typeof demoRoster.$inferSelect;
export type PlatformFlags = typeof platformFlags.$inferSelect;

/* ------------------------------------------------------------------ */
/* Section 4 - multimodal rule engine (text + multiple images)         */
/* ------------------------------------------------------------------ */

export const sentinelRules = pgTable(
  "sentinel_rules",
  {
    id: serial("id").primaryKey(),
    title: varchar("title", { length: 200 }).notNull(),
    body: text("body").notNull().default(""),
    kind: varchar("kind", { length: 24 }).notNull().default("text"),
    scope: varchar("scope", { length: 120 }).notNull().default("global"),
    zoneName: varchar("zone_name", { length: 120 }).notNull().default(""),
    mode: varchar("mode", { length: 32 }).notNull().default("ALL_ENFORCEMENT"),
    violationType: varchar("violation_type", { length: 64 }).notNull().default(""),
    severity: varchar("severity", { length: 16 }).notNull().default("MEDIUM"),
    polarity: varchar("polarity", { length: 16 }).notNull().default("violation"),
    /** Self-configured by the parser: dwell, thresholds, timers, alert channel. */
    thresholds: jsonb("thresholds").notNull().default({}),
    /** Weight applied in weighted compliance % (higher for rule breaks). */
    weight: real("weight").notNull().default(2.0),
    /** Reference photos uploaded together with the text (multi-image rules). */
    images: jsonb("images").notNull().default([]),
    /** Normalised TF-IDF vector used for semantic matching against detections. */
    embedding: jsonb("embedding").notNull().default([]),
    autoConfigured: boolean("auto_configured").notNull().default(false),
    parseNotes: text("parse_notes").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    createdBy: varchar("created_by", { length: 120 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sentinel_rules_scope_idx").on(table.scope)],
);

/* Section 5 - hyper-detailed human profiling + auto pencil sketch */
export const humanProfiles = pgTable(
  "human_profiles",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    trackId: integer("track_id").notNull().default(-1),
    subjectLabel: varchar("subject_label", { length: 120 }).notNull().default("Unknown"),
    matchedIdentityId: integer("matched_identity_id"),
    gender: varchar("gender", { length: 24 }).notNull().default("UNVERIFIED"),
    ageGroup: varchar("age_group", { length: 24 }).notNull().default("UNVERIFIED"),
    ageRange: varchar("age_range", { length: 24 }).notNull().default(""),
    role: varchar("role", { length: 40 }).notNull().default("visitor"),
    heightCm: real("height_cm").notNull().default(0),
    heightFtIn: varchar("height_ft_in", { length: 16 }).notNull().default(""),
    outfit: jsonb("outfit").notNull().default({}),
    eyeColor: varchar("eye_color", { length: 24 }).notNull().default("UNVERIFIED"),
    hairStyle: varchar("hair_style", { length: 40 }).notNull().default("UNVERIFIED"),
    faceShape: varchar("face_shape", { length: 24 }).notNull().default("UNVERIFIED"),
    glasses: varchar("glasses", { length: 16 }).notNull().default("UNVERIFIED"),
    faceMask: varchar("face_mask", { length: 16 }).notNull().default("UNVERIFIED"),
    makeupCue: varchar("makeup_cue", { length: 24 }).notNull().default("UNVERIFIED"),
    lensCue: varchar("lens_cue", { length: 24 }).notNull().default("UNVERIFIED"),
    gait: jsonb("gait").notNull().default({}),
    photo: text("photo"),
    sketch: text("sketch"),
    photoSha256: varchar("photo_sha256", { length: 64 }).notNull().default(""),
    /** Fields that need a face model before they can be asserted. */
    unverified: jsonb("unverified").notNull().default([]),
    confidence: jsonb("confidence").notNull().default({}),
    createdBy: varchar("created_by", { length: 120 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("human_profiles_track_idx").on(table.trackId)],
);

/* Section 7 - universal acoustic intelligence */
export const acousticEvents = pgTable(
  "acoustic_events",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    category: varchar("category", { length: 32 }).notNull().default("unknown"),
    label: varchar("label", { length: 80 }).notNull().default(""),
    verdict: varchar("verdict", { length: 24 }).notNull().default("UNVERIFIED"),
    confidence: real("confidence").notNull().default(0),
    severity: varchar("severity", { length: 16 }).notNull().default("LOW"),
    rmsDb: real("rms_db").notNull().default(0),
    peakDb: real("peak_db").notNull().default(0),
    spectralCentroid: real("spectral_centroid").notNull().default(0),
    zeroCrossingRate: real("zero_crossing_rate").notNull().default(0),
    bandEnergies: jsonb("band_energies").notNull().default({}),
    transcript: text("transcript").notNull().default(""),
    translation: text("translation").notNull().default(""),
    language: varchar("language", { length: 16 }).notNull().default(""),
    clip: text("clip"),
    clipSha256: varchar("clip_sha256", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("acoustic_events_created_idx").on(table.createdAt)],
);

/* Section 8 - wildlife, birds, insects, marine + unique discoveries */
export const speciesObservations = pgTable(
  "species_observations",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    taxon: varchar("taxon", { length: 120 }).notNull().default(""),
    commonName: varchar("common_name", { length: 120 }).notNull().default(""),
    scientificName: varchar("scientific_name", { length: 140 }).notNull().default(""),
    group: varchar("group", { length: 32 }).notNull().default("unknown"),
    environment: varchar("environment", { length: 24 }).notNull().default("terrestrial"),
    sizeClass: varchar("size_class", { length: 16 }).notNull().default(""),
    habitat: text("habitat").notNull().default(""),
    behaviour: text("behaviour").notNull().default(""),
    confidence: real("confidence").notNull().default(0),
    verdict: varchar("verdict", { length: 24 }).notNull().default("UNVERIFIED"),
    /** Purple/cyan flag: a genuinely unrecognised organism or object. */
    uniqueDiscovery: boolean("unique_discovery").notNull().default(false),
    latitude: real("latitude"),
    longitude: real("longitude"),
    photo: text("photo"),
    sketch: text("sketch"),
    audioClip: text("audio_clip"),
    photoSha256: varchar("photo_sha256", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("species_unique_idx").on(table.uniqueDiscovery)],
);

/* Section 9 - restaurant / dining per-seat timers */
export const diningTables = pgTable(
  "dining_tables",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    tableId: varchar("table_id", { length: 32 }).notNull().default("T-01"),
    seatId: varchar("seat_id", { length: 32 }).notNull().default(""),
    state: varchar("state", { length: 24 }).notNull().default("FREE"),
    guests: integer("guests").notNull().default(0),
    seatedAt: timestamp("seated_at", { withTimezone: true }),
    departedAt: timestamp("departed_at", { withTimezone: true }),
    waitingSeconds: integer("waiting_seconds").notNull().default(0),
    diningSeconds: integer("dining_seconds").notNull().default(0),
    waitThresholdSeconds: integer("wait_threshold_seconds").notNull().default(600),
    emergency: boolean("emergency").notNull().default(false),
    emergencyType: varchar("emergency_type", { length: 40 }).notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("dining_table_idx").on(table.tableId)],
);

/* Section 10 - auto scene, traffic, flora, moving structures, weather */
export const sceneReadings = pgTable(
  "scene_readings",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id"),
    scene: varchar("scene", { length: 40 }).notNull().default("unknown"),
    sceneConfidence: real("scene_confidence").notNull().default(0),
    overrideMode: boolean("override_mode").notNull().default(false),
    occupancyPct: real("occupancy_pct").notNull().default(0),
    occupancyState: varchar("occupancy_state", { length: 24 }).notNull().default("EMPTY"),
    flowCount: integer("flow_count").notNull().default(0),
    dwellSeconds: jsonb("dwell_seconds").notNull().default({}),
    weather: jsonb("weather").notNull().default({}),
    flora: jsonb("flora").notNull().default({}),
    traffic: jsonb("traffic").notNull().default({}),
    movingStructures: jsonb("moving_structures").notNull().default({}),
    ethics: jsonb("ethics").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("scene_readings_created_idx").on(table.createdAt)],
);

/* Section 14 - anti-tamper integrity + hardware-bound activation */
export const integrityManifest = pgTable("integrity_manifest", {
  id: serial("id").primaryKey(),
  path: varchar("path", { length: 240 }).notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  sizeBytes: integer("size_bytes").notNull().default(0),
  status: varchar("status", { length: 16 }).notNull().default("ok"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }).defaultNow().notNull(),
});

export const activationKeys = pgTable("activation_keys", {
  id: serial("id").primaryKey(),
  keyHash: varchar("key_hash", { length: 64 }).notNull(),
  label: varchar("label", { length: 120 }).notNull().default(""),
  issuedTo: varchar("issued_to", { length: 160 }).notNull().default(""),
  hardwareFingerprint: varchar("hardware_fingerprint", { length: 160 }).notNull().default(""),
  scopes: jsonb("scopes").notNull().default([]),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdBy: varchar("created_by", { length: 120 }).notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Feature gates: high-compute and biometric modules behind admin toggles. */
export const featureGates = pgTable("feature_gates", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 64 }).notNull(),
  label: varchar("label", { length: 160 }).notNull().default(""),
  section: varchar("section", { length: 24 }).notNull().default(""),
  enabled: boolean("enabled").notNull().default(false),
  requiresActivation: boolean("requires_activation").notNull().default(false),
  approvedBy: varchar("approved_by", { length: 120 }).notNull().default(""),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  notes: text("notes").notNull().default(""),
});

export type SentinelRule = typeof sentinelRules.$inferSelect;
export type HumanProfile = typeof humanProfiles.$inferSelect;
export type AcousticEvent = typeof acousticEvents.$inferSelect;
export type SpeciesObservation = typeof speciesObservations.$inferSelect;
export type DiningTable = typeof diningTables.$inferSelect;
export type SceneReading = typeof sceneReadings.$inferSelect;
export type IntegrityRow = typeof integrityManifest.$inferSelect;
export type ActivationKeyRow = typeof activationKeys.$inferSelect;
export type FeatureGate = typeof featureGates.$inferSelect;

/* ------------------------------------------------------------------ */
/* Vigil Sentinel Pro — Dynamic Modules, YOLO-World, Self-Learning,   */
/* Attendance, Inventory & Gemini Semantic Alerts                      */
/* ------------------------------------------------------------------ */

export type LearningCategory = "everyday" | "electronics" | "ppe" | "face" | "custom";
export type QueueStatus = "pending" | "approved" | "rejected";
export type AttendanceStatus = "present" | "late" | "absent";

/** Admin UI dynamic feature toggles: strictly shows/hides suite modules. */
export const moduleToggles = pgTable("module_toggles", {
  id: integer("id").primaryKey().default(1),
  studentAttendance: boolean("student_attendance").notNull().default(true),
  ppeSafety: boolean("ppe_safety").notNull().default(true),
  /** Keeps all other legacy functionalities hidden unless Admin explicitly turns this ON. */
  showOtherModules: boolean("show_other_modules").notNull().default(false),
  yoloWorldEnabled: boolean("yolo_world_enabled").notNull().default(true),
  geminiAnalysisEnabled: boolean("gemini_analysis_enabled").notNull().default(true),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Continuous self-learning vector store (cosine similarity embeddings in Postgres). */
export const learningVectors = pgTable(
  "learning_vectors",
  {
    id: serial("id").primaryKey(),
    label: varchar("label", { length: 100 }).notNull(),
    displayName: varchar("display_name", { length: 140 }).notNull(),
    category: varchar("category", { length: 32 }).$type<LearningCategory>().notNull().default("everyday"),
    textPrompt: text("text_prompt").notNull().default(""),
    embeddingJson: jsonb("embedding_json").$type<number[]>().notNull().default([]),
    imageDataUrl: text("image_data_url"),
    source: varchar("source", { length: 32 }).notNull().default("seed"), // seed | api_enroll | approved_queue
    approvedBy: varchar("approved_by", { length: 140 }).notNull().default("System"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("learning_vectors_label_idx").on(table.label),
    index("learning_vectors_category_idx").on(table.category),
  ],
);

/** Manual & automatic universal training upload queue awaiting Admin approval. */
export const datasetUploadQueue = pgTable(
  "dataset_upload_queue",
  {
    id: serial("id").primaryKey(),
    label: varchar("label", { length: 100 }).notNull(),
    displayName: varchar("display_name", { length: 140 }).notNull(),
    category: varchar("category", { length: 32 }).$type<LearningCategory>().notNull().default("custom"),
    textPrompt: text("text_prompt").notNull().default(""),
    imageDataUrl: text("image_data_url"),
    fileCategory: varchar("file_category", { length: 32 }).notNull().default("photo"), // photo|video|word|pdf|data|archive
    fileName: varchar("file_name", { length: 220 }).notNull().default(""),
    sha256: varchar("sha256", { length: 64 }).notNull().default(""),
    keyframeCount: integer("keyframe_count").notNull().default(0),
    chunksJson: jsonb("chunks_json").$type<string[]>().notNull().default([]),
    discoveredClassesJson: jsonb("discovered_classes_json").$type<string[]>().notNull().default([]),
    extractedSummary: text("extracted_summary").notNull().default(""),
    trainingMode: varchar("training_mode", { length: 24 }).notNull().default("manual"), // manual | auto_instant | auto_folder
    notes: text("notes").notNull().default(""),
    submittedBy: varchar("submitted_by", { length: 140 }).notNull(),
    submittedByRole: varchar("submitted_by_role", { length: 32 }).notNull().default("viewer"),
    status: varchar("status", { length: 24 }).$type<QueueStatus>().notNull().default("pending"),
    reviewedBy: varchar("reviewed_by", { length: 140 }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewNotes: text("review_notes").notNull().default(""),
    enrolledVectorId: integer("enrolled_vector_id").references(() => learningVectors.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("dataset_queue_status_idx").on(table.status)],
);

/** Student attendance logs updated asynchronously from face recognition & streams. */
export const studentAttendance = pgTable(
  "student_attendance",
  {
    id: serial("id").primaryKey(),
    studentCode: varchar("student_code", { length: 64 }).notNull(),
    studentName: varchar("student_name", { length: 160 }).notNull(),
    cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Webcam"),
    status: varchar("status", { length: 24 }).$type<AttendanceStatus>().notNull().default("present"),
    confidence: real("confidence").notNull().default(0.92),
    faceVectorId: integer("face_vector_id").references(() => learningVectors.id, {
      onDelete: "set null",
    }),
    evidenceUrl: text("evidence_url"),
    source: varchar("source", { length: 32 }).notNull().default("yolo_world"),
    notes: text("notes").notNull().default(""),
    detectedAt: timestamp("detected_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("student_attendance_code_idx").on(table.studentCode),
    index("student_attendance_detected_idx").on(table.detectedAt),
  ],
);

/** Real-time everyday items, personal electronics, PPE, and custom class detections. */
export const detectedInventory = pgTable(
  "detected_inventory",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Stream"),
    label: varchar("label", { length: 100 }).notNull(),
    category: varchar("category", { length: 32 }).$type<LearningCategory>().notNull().default("everyday"),
    confidence: real("confidence").notNull().default(0.85),
    boxJson: jsonb("box_json").$type<number[]>().notNull().default([]),
    matchedVectorId: integer("matched_vector_id").references(() => learningVectors.id, {
      onDelete: "set null",
    }),
    source: varchar("source", { length: 32 }).notNull().default("yolo_world"),
    detectedAt: timestamp("detected_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("detected_inventory_category_idx").on(table.category),
    index("detected_inventory_detected_idx").on(table.detectedAt),
  ],
);

/** Gemini AI natural language alerts, log queries, and security reports. */
export const semanticAlerts = pgTable(
  "semantic_alerts",
  {
    id: serial("id").primaryKey(),
    kind: varchar("kind", { length: 24 }).notNull().default("alert"), // alert | report | query
    severity: varchar("severity", { length: 24 }).$type<Severity>().notNull().default("INFO"),
    title: varchar("title", { length: 200 }).notNull(),
    summary: text("summary").notNull(),
    prompt: text("prompt").notNull().default(""),
    modelUsed: varchar("model_used", { length: 80 }).notNull().default("gemini-2.5-flash"),
    rawContextJson: jsonb("raw_context_json").notNull().default({}),
    createdBy: varchar("created_by", { length: 140 }).notNull().default("System AI"),
    acknowledged: boolean("acknowledged").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("semantic_alerts_created_idx").on(table.createdAt)],
);

export type ModuleTogglesRow = typeof moduleToggles.$inferSelect;
export type LearningVectorRow = typeof learningVectors.$inferSelect;
export type DatasetQueueRow = typeof datasetUploadQueue.$inferSelect;
export type StudentAttendanceRow = typeof studentAttendance.$inferSelect;
export type DetectedInventoryRow = typeof detectedInventory.$inferSelect;
export type SemanticAlertRow = typeof semanticAlerts.$inferSelect;

/* ------------------------------------------------------------------ */
/* Vigil Sentinel Pro — Enterprise Full-Production Master Tables      */
/* ------------------------------------------------------------------ */

export type ComplianceDomain = "traffic" | "ppe" | "chemical" | "animal" | "hazard";
export type ProAttendanceStatus =
  | "PRESENT"
  | "LATE"
  | "ABSENT"
  | "EARLY_LEAVE"
  | "OVERTIME"
  | "EXCUSED"
  | "ON_LEAVE";

/** Master Granular Toggle Switchboard — individual live ON/OFF toggle for every function. */
export const featureFlags = pgTable(
  "feature_flags",
  {
    id: serial("id").primaryKey(),
    flagKey: varchar("flag_key", { length: 80 }).notNull().unique(),
    category: varchar("category", { length: 64 }).notNull(),
    label: varchar("label", { length: 160 }).notNull(),
    description: text("description").notNull().default(""),
    enabled: boolean("enabled").notNull().default(true),
    updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("feature_flags_category_idx").on(table.category)],
);

/** Track-deduplicated rule & hazard compliance evaluations (Traffic, PPE, Chemical, Animal, Hazards). */
export const complianceEvents = pgTable(
  "compliance_events",
  {
    id: serial("id").primaryKey(),
    domain: varchar("domain", { length: 32 }).$type<ComplianceDomain>().notNull(),
    ruleCode: varchar("rule_code", { length: 80 }).notNull(),
    cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Camera"),
    trackId: varchar("track_id", { length: 64 }).notNull().default("track-0"),
    isCompliant: boolean("is_compliant").notNull().default(true),
    missingItemsJson: jsonb("missing_items_json").$type<string[]>().notNull().default([]),
    hazardType: varchar("hazard_type", { length: 64 }).notNull().default(""),
    severity: varchar("severity", { length: 24 }).$type<Severity>().notNull().default("INFO"),
    confidence: real("confidence").notNull().default(0.9),
    vlmVerified: boolean("vlm_verified").notNull().default(false),
    vlmSummary: text("vlm_summary").notNull().default(""),
    plateOrEntity: varchar("plate_or_entity", { length: 120 }).notNull().default(""),
    evidenceFile: text("evidence_file"),
    dateKey: varchar("date_key", { length: 16 }).notNull(), // YYYY-MM-DD
    hourKey: varchar("hour_key", { length: 20 }).notNull(), // YYYY-MM-DDTHH
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("compliance_events_domain_date_idx").on(table.domain, table.dateKey),
    index("compliance_events_created_idx").on(table.createdAt),
    index("compliance_events_track_idx").on(table.cameraName, table.domain, table.ruleCode, table.trackId),
  ],
);

/** Layer-7 Hard-Negative Feedback Suppression vectors & static camera mask zones. */
export const hardNegatives = pgTable(
  "hard_negatives",
  {
    id: serial("id").primaryKey(),
    cameraId: integer("camera_id").references(() => cameraSources.id, { onDelete: "set null" }),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("All Cameras"),
    label: varchar("label", { length: 100 }).notNull(),
    bboxJson: jsonb("bbox_json").$type<number[]>().notNull().default([]),
    vectorJson: jsonb("vector_json").$type<number[]>().notNull().default([]),
    reason: text("reason").notNull().default("Admin marked false positive"),
    incidentId: integer("incident_id").references(() => incidents.id, { onDelete: "set null" }),
    createdBy: varchar("created_by", { length: 140 }).notNull().default("Admin"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("hard_negatives_label_idx").on(table.label)],
);

/** Indexed 1,200-char RAG excerpts from approved PDF, Word .docx, TXT, MD, CSV manuals. */
export const knowledgeChunks = pgTable(
  "knowledge_chunks",
  {
    id: serial("id").primaryKey(),
    sourceFile: varchar("source_file", { length: 220 }).notNull(),
    title: varchar("title", { length: 200 }).notNull(),
    category: varchar("category", { length: 48 }).notNull().default("sop"),
    chunkIndex: integer("chunk_index").notNull().default(0),
    content: text("content").notNull(),
    sha256: varchar("sha256", { length: 64 }).notNull().default(""),
    approvedBy: varchar("approved_by", { length: 140 }).notNull().default("System"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("knowledge_chunks_category_idx").on(table.category)],
);

/** Master Student / Employee roster directory for Pro Attendance & Chemical Zone auth. */
export const rosterMembers = pgTable(
  "roster_members",
  {
    id: serial("id").primaryKey(),
    memberCode: varchar("member_code", { length: 64 }).notNull().unique(),
    fullName: varchar("full_name", { length: 160 }).notNull(),
    department: varchar("department", { length: 120 }).notNull().default("General"),
    roleType: varchar("role_type", { length: 32 }).notNull().default("student"), // student | employee
    shiftStart: varchar("shift_start", { length: 8 }).notNull().default("09:00"),
    shiftEnd: varchar("shift_end", { length: 8 }).notNull().default("17:00"),
    lateGraceMinutes: integer("late_grace_minutes").notNull().default(15),
    chemicalAuthorized: boolean("chemical_authorized").notNull().default(false),
    groupType: varchar("group_type", { length: 24 }).notNull().default("student"), // student | office | workplace
    groupName: varchar("group_name", { length: 120 }).notNull().default(""),
    consentGiven: boolean("consent_given").notNull().default(false),
    consentAt: timestamp("consent_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("roster_members_dept_idx").on(table.department)],
);

/** Singleton (id=1) attendance shift schedule & auto-absent policy. */
export const attendancePolicy = pgTable("attendance_policy", {
  id: integer("id").primaryKey().default(1),
  defaultShiftStart: varchar("default_shift_start", { length: 8 }).notNull().default("09:00"),
  defaultShiftEnd: varchar("default_shift_end", { length: 8 }).notNull().default("17:00"),
  lateGraceMinutes: integer("late_grace_minutes").notNull().default(15),
  absentCutoffTime: varchar("absent_cutoff_time", { length: 8 }).notNull().default("12:00"),
  earlyLeaveMinutesThreshold: integer("early_leave_minutes_threshold").notNull().default(30),
  overtimeMinutesThreshold: integer("overtime_minutes_threshold").notNull().default(15),
  workingDays: varchar("working_days", { length: 32 }).notNull().default("1,2,3,4,5"), // 1=Mon..7=Sun
  onsiteTimeoutMinutes: integer("onsite_timeout_minutes").notNull().default(15),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Daily Come/Out time-tracking attendance records (unique per studentCode + dateKey). */
export const attendanceDailyLogs = pgTable(
  "attendance_daily_logs",
  {
    id: serial("id").primaryKey(),
    studentCode: varchar("student_code", { length: 64 }).notNull(),
    studentName: varchar("student_name", { length: 160 }).notNull(),
    department: varchar("department", { length: 120 }).notNull().default("General"),
    dateKey: varchar("date_key", { length: 16 }).notNull(), // YYYY-MM-DD
    checkInAt: timestamp("check_in_at", { withTimezone: true }),
    checkOutAt: timestamp("check_out_at", { withTimezone: true }),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    durationMinutes: integer("duration_minutes").notNull().default(0),
    lateMinutes: integer("late_minutes").notNull().default(0),
    earlyLeaveMinutes: integer("early_leave_minutes").notNull().default(0),
    overtimeMinutes: integer("overtime_minutes").notNull().default(0),
    status: varchar("status", { length: 24 }).$type<ProAttendanceStatus>().notNull().default("PRESENT"),
    entrySource: varchar("entry_source", { length: 24 }).notNull().default("camera_auto"), // camera_auto | auto_absent | manual
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Camera"),
    confidence: real("confidence").notNull().default(0.95),
    notes: text("notes").notNull().default(""),
    evidenceFile: text("evidence_file"),
    updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System AI"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("attendance_daily_code_date_uidx").on(table.studentCode, table.dateKey),
    index("attendance_daily_date_idx").on(table.dateKey),
  ],
);

export type FeatureFlagRow = typeof featureFlags.$inferSelect;
export type ComplianceEventRow = typeof complianceEvents.$inferSelect;
export type HardNegativeRow = typeof hardNegatives.$inferSelect;
export type KnowledgeChunkRow = typeof knowledgeChunks.$inferSelect;
export type RosterMemberRow = typeof rosterMembers.$inferSelect;
export type AttendancePolicyRow = typeof attendancePolicy.$inferSelect;
export type AttendanceDailyLogRow = typeof attendanceDailyLogs.$inferSelect;

/* ------------------------------------------------------------------ */
/* Vigil Sentinel Pro — Autonomous AI Factory, Cyber Self-Defense     */
/* Shield, Tamper-Evident Hash Chain & Encrypted Free AI API Vault    */
/* ------------------------------------------------------------------ */

export type CustomModelKind = "vision_yolo26" | "llm_ollama_gguf" | "risk_ml" | "sound_classifier";
export type TrainingJobStatus = "QUEUED" | "TRAINING" | "EXPORTING" | "COMPLETED" | "FAILED";
export type CyberSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

/** Self-built custom AI models (YOLO26 vision, Own Local LLM, Risk ML). */
export const customModels = pgTable("custom_models", {
  id: serial("id").primaryKey(),
  modelKey: varchar("model_key", { length: 80 }).notNull().unique(),
  modelKind: varchar("model_kind", { length: 32 }).$type<CustomModelKind>().notNull(),
  baseModel: varchar("base_model", { length: 120 }).notNull(),
  artifactPath: text("artifact_path").notNull(),
  metricsJson: text("metrics_json").notNull().default("{}"),
  shadowStatus: varchar("shadow_status", { length: 32 }).notNull().default("PROMOTED"),
  benchmarkDelta: real("benchmark_delta").notNull().default(0),
  isActive: boolean("is_active").notNull().default(false),
  createdBy: varchar("created_by", { length: 140 }).notNull().default("admin"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Live non-blocking custom AI training jobs tracked end-to-end. */
export const trainingJobs = pgTable(
  "training_jobs",
  {
    id: serial("id").primaryKey(),
    jobId: varchar("job_id", { length: 80 }).notNull().unique(),
    modelKey: varchar("model_key", { length: 80 }).notNull(),
    modelKind: varchar("model_kind", { length: 32 }).$type<CustomModelKind>().notNull(),
    status: varchar("status", { length: 24 }).$type<TrainingJobStatus>().notNull().default("QUEUED"),
    progressPct: integer("progress_pct").notNull().default(0),
    epochs: integer("epochs").notNull().default(30),
    datasetSamples: integer("dataset_samples").notNull().default(0),
    logTail: text("log_tail").notNull().default(""),
    startedBy: varchar("started_by", { length: 140 }).notNull().default("admin"),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [index("training_jobs_status_idx").on(table.status)],
);

/** Blocked cyber attacks, OWASP prompt injections, honeypot hits & stream spoofs. */
export const cyberEvents = pgTable(
  "cyber_events",
  {
    id: serial("id").primaryKey(),
    severity: varchar("severity", { length: 16 }).$type<CyberSeverity>().notNull().default("HIGH"),
    attackType: varchar("attack_type", { length: 64 }).notNull(),
    sourceIp: varchar("source_ip", { length: 80 }).notNull(),
    endpoint: varchar("endpoint", { length: 160 }).notNull(),
    actionTaken: varchar("action_taken", { length: 48 }).notNull(),
    payloadSample: text("payload_sample").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("cyber_events_created_idx").on(table.createdAt)],
);

/** Automatically quarantined attacker IPs (temporary or PERMANENT). */
export const cyberBlockedIps = pgTable("cyber_blocked_ips", {
  ip: varchar("ip", { length: 80 }).primaryKey(),
  reason: varchar("reason", { length: 120 }).notNull(),
  strikeCount: integer("strike_count").notNull().default(1),
  blockedUntil: varchar("blocked_until", { length: 48 }).notNull(), // ISO timestamp or "PERMANENT"
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** SHA-256 tamper-evident blockchain-style audit hash chain. */
export const auditChain = pgTable("audit_chain", {
  id: serial("id").primaryKey(),
  eventType: varchar("event_type", { length: 80 }).notNull(),
  actor: varchar("actor", { length: 140 }).notNull(),
  payloadJson: text("payload_json").notNull(),
  prevHash: varchar("prev_hash", { length: 64 }).notNull(),
  entryHash: varchar("entry_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** AES-256-GCM encrypted Free AI Provider API Key Vault (Zero-Manual Setup). */
export const aiProviderKeys = pgTable("ai_provider_keys", {
  providerKey: varchar("provider_key", { length: 48 }).primaryKey(), // gemini | openrouter | groq | cerebras | mistral | github | ollama
  label: varchar("label", { length: 120 }).notNull(),
  modelId: varchar("model_id", { length: 120 }).notNull().default(""),
  baseUrl: varchar("base_url", { length: 240 }).notNull().default(""),
  cipher: text("cipher").notNull().default(""),
  iv: text("iv").notNull().default(""),
  tag: text("tag").notNull().default(""),
  lastStatus: varchar("last_status", { length: 32 }).notNull().default("untested"),
  lastLatencyMs: integer("last_latency_ms").notNull().default(0),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type CustomModelRow = typeof customModels.$inferSelect;
export type TrainingJobRow = typeof trainingJobs.$inferSelect;
export type CyberEventRow = typeof cyberEvents.$inferSelect;
export type CyberBlockedIpRow = typeof cyberBlockedIps.$inferSelect;
export type AuditChainRow = typeof auditChain.$inferSelect;
export type AiProviderKeyRow = typeof aiProviderKeys.$inferSelect;

/* ------------------------------------------------------------------ */
/* Ultra-Pro Enterprise: Persistent Rate Limits & 18-Sector Hierarchy */
/* ------------------------------------------------------------------ */

/** Persistent sliding-window/token-bucket rate limits surviving server restarts. */
export const cyberRateLimits = pgTable("cyber_rate_limits", {
  ip: varchar("ip", { length: 80 }).primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).defaultNow().notNull(),
  requestCount: integer("request_count").notNull().default(1),
  anomalyScore: real("anomaly_score").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Singleton (id=1) active global sector preset & alert hook configuration. */
export const sectorConfig = pgTable("sector_config", {
  id: integer("id").primaryKey().default(1),
  activeSectorKey: varchar("active_sector_key", { length: 48 }).notNull().default("education"),
  organizationName: varchar("organization_name", { length: 160 }).notNull().default("Vigil Sentinel Enterprise"),
  branchName: varchar("branch_name", { length: 160 }).notNull().default("Headquarters / Main Campus"),
  webhookUrl: text("webhook_url").notNull().default(""),
  telegramChatId: varchar("telegram_chat_id", { length: 80 }).notNull().default(""),
  alertEmail: varchar("alert_email", { length: 160 }).notNull().default(""),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Multi-tenant Organization -> Branch -> Building/Floor -> Zone Access Control Rules. */
export const organizationHierarchy = pgTable(
  "organization_hierarchy",
  {
    id: serial("id").primaryKey(),
    sectorKey: varchar("sector_key", { length: 48 }).notNull().default("education"),
    organizationName: varchar("organization_name", { length: 160 }).notNull().default("Vigil Sentinel Enterprise"),
    branchName: varchar("branch_name", { length: 160 }).notNull().default("Main Campus"),
    buildingFloor: varchar("building_floor", { length: 160 }).notNull().default("Building A - Floor 1"),
    zoneName: varchar("zone_name", { length: 140 }).notNull(),
    allowedRolesJson: jsonb("allowed_roles_json").$type<string[]>().notNull().default([]),
    requiredPpeJson: jsonb("required_ppe_json").$type<string[]>().notNull().default([]),
    denySeverity: varchar("deny_severity", { length: 24 }).$type<Severity>().notNull().default("HIGH"),
    active: boolean("active").notNull().default(true),
    updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("org_hierarchy_sector_idx").on(table.sectorKey)],
);

export type CyberRateLimitRow = typeof cyberRateLimits.$inferSelect;
export type SectorConfigRow = typeof sectorConfig.$inferSelect;
export type OrganizationHierarchyRow = typeof organizationHierarchy.$inferSelect;

/* ------------------------------------------------------------------ */
/* Omni-Acoustic Global Sound, Voiceprints & Audio-Visual Fusion      */
/* ------------------------------------------------------------------ */

export const audioSources = pgTable("audio_sources", {
  id: serial("id").primaryKey(),
  sourceId: varchar("source_id", { length: 64 }).notNull().unique(),
  name: varchar("name", { length: 140 }).notNull(),
  type: varchar("type", { length: 32 }).$type<"rtsp_cam" | "usb_mic" | "mobile_mic">().notNull().default("usb_mic"),
  linkedCameraId: varchar("linked_camera_id", { length: 64 }).notNull().default(""),
  zoneName: varchar("zone_name", { length: 120 }).notNull().default("General"),
  sampleRate: integer("sample_rate").notNull().default(16000),
  gainDb: real("gain_db").notNull().default(0),
  status: varchar("status", { length: 32 }).notNull().default("ONLINE"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const soundEvents = pgTable(
  "sound_events",
  {
    id: serial("id").primaryKey(),
    sourceId: varchar("source_id", { length: 64 }).notNull().default("mic_default"),
    linkedCameraId: varchar("linked_camera_id", { length: 64 }).notNull().default(""),
    domain: varchar("domain", { length: 64 }).notNull().default("commercial_industrial_ops"),
    soundLabel: varchar("sound_label", { length: 140 }).notNull(),
    severity: varchar("severity", { length: 24 }).$type<Severity>().notNull().default("INFO"),
    confidence: real("confidence").notNull().default(0.8),
    decibelPeak: real("decibel_peak").notNull().default(-30),
    transcriptSnippet: text("transcript_snippet").notNull().default(""),
    speakerCode: varchar("speaker_code", { length: 64 }).notNull().default(""),
    visualFusionConfirmed: boolean("visual_fusion_confirmed").notNull().default(false),
    fusionDetail: text("fusion_detail").notNull().default(""),
    evidenceAudioFile: varchar("evidence_audio_file", { length: 220 }).notNull().default(""),
    evidenceSha256: varchar("evidence_sha256", { length: 64 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sound_events_domain_idx").on(table.domain), index("sound_events_created_idx").on(table.createdAt)],
);

export const voiceprints = pgTable("voiceprints", {
  id: serial("id").primaryKey(),
  memberCode: varchar("member_code", { length: 64 }).notNull().unique(),
  fullName: varchar("full_name", { length: 160 }).notNull(),
  department: varchar("department", { length: 120 }).notNull().default("General"),
  role: varchar("role", { length: 64 }).notNull().default("Student"),
  sampleCount: integer("sample_count").notNull().default(1),
  embeddingRef: varchar("embedding_ref", { length: 120 }).notNull().default("faiss_128d"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AudioSourceRow = typeof audioSources.$inferSelect;
export type SoundEventRow = typeof soundEvents.$inferSelect;
export type VoiceprintRow = typeof voiceprints.$inferSelect;

/* ------------------------------------------------------------------ */
/* Worldwide Detected Inventory Watch Rules & Threshold Alerts        */
/* ------------------------------------------------------------------ */

export type InventoryRuleMode = "min_stock" | "max_allowed" | "restricted_ban";

export const inventoryWatchRules = pgTable(
  "inventory_watch_rules",
  {
    id: serial("id").primaryKey(),
    labelPattern: varchar("label_pattern", { length: 120 }).notNull(),
    worldDomain: varchar("world_domain", { length: 48 }).notNull().default("all"),
    ruleMode: varchar("rule_mode", { length: 24 }).$type<InventoryRuleMode>().notNull().default("restricted_ban"),
    thresholdCount: integer("threshold_count").notNull().default(1),
    cameraScope: varchar("camera_scope", { length: 140 }).notNull().default("ALL"),
    severity: varchar("severity", { length: 24 }).$type<Severity>().notNull().default("HIGH"),
    active: boolean("active").notNull().default(true),
    notes: text("notes").notNull().default(""),
    updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("inventory_watch_rules_active_idx").on(table.active)],
);

export type InventoryWatchRuleRow = typeof inventoryWatchRules.$inferSelect;

/* ------------------------------------------------------------------ */
/* Zero-App 100+ Mobile Phone Mass Join Rooms                         */
/* ------------------------------------------------------------------ */

export const phoneJoinRooms = pgTable(
  "phone_join_rooms",
  {
    id: serial("id").primaryKey(),
    roomCode: varchar("room_code", { length: 24 }).notNull().unique(),
    joinToken: varchar("join_token", { length: 96 }).notNull().unique(),
    pinHash: text("pin_hash").notNull().default(""),
    labelPrefix: varchar("label_prefix", { length: 48 }).notNull().default("Phone"),
    defaultZone: varchar("default_zone", { length: 120 }).notNull().default("Mobile Patrol"),
    maxPhones: integer("max_phones").notNull().default(100),
    whipBaseUrl: text("whip_base_url").notNull().default(""),
    active: boolean("active").notNull().default(true),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdBy: varchar("created_by", { length: 140 }).notNull().default("System"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("phone_join_rooms_active_idx").on(table.active)],
);

export type PhoneJoinRoomRow = typeof phoneJoinRooms.$inferSelect;

/* ------------------------------------------------------------------ */
/* Upgrade Parts 5, 6, 8 — 7-Shot Event Captures, Recordings &        */
/* Per-Class/Shift/Day Attendance Schedules                           */
/* ------------------------------------------------------------------ */

export const attendanceSchedules = pgTable("attendance_schedules", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 140 }).notNull(),
  groupType: varchar("group_type", { length: 24 }).notNull().default("student"), // student | office | workplace
  groupName: varchar("group_name", { length: 120 }).notNull().default(""),
  dayOfWeek: varchar("day_of_week", { length: 16 }).notNull().default("all"), // all | 1..7
  expectedArrivalTime: varchar("expected_arrival_time", { length: 8 }).notNull().default("09:00"),
  lateAfterMinutes: integer("late_after_minutes").notNull().default(15),
  absentAfterMinutes: integer("absent_after_minutes").notNull().default(60),
  active: boolean("active").notNull().default(true),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const eventCaptures = pgTable(
  "event_captures",
  {
    id: serial("id").primaryKey(),
    eventUid: varchar("event_uid", { length: 80 }).notNull().unique(),
    eventType: varchar("event_type", { length: 32 }).notNull().default("normal"), // normal | possible_violation | unknown_person
    actionTag: varchar("action_tag", { length: 120 }).notNull().default(""),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Camera"),
    location: varchar("location", { length: 160 }).notNull().default(""),
    personName: varchar("person_name", { length: 160 }).notNull().default("Unknown"),
    personId: varchar("person_id", { length: 64 }).notNull().default("UNKNOWN"),
    confidence: real("confidence").notNull().default(0),
    originalSha256: varchar("original_sha256", { length: 64 }).notNull().default(""),
    shotsJson: jsonb("shots_json").$type<Record<string, string>>().notNull().default({}),
    reviewStatus: varchar("review_status", { length: 24 }).notNull().default("pending"), // pending | confirmed | dismissed
    reviewNotes: text("review_notes").notNull().default(""),
    reviewedBy: varchar("reviewed_by", { length: 140 }).notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("event_captures_type_idx").on(table.eventType), index("event_captures_created_idx").on(table.createdAt)],
);

export const recordingConfigs = pgTable("recording_configs", {
  id: serial("id").primaryKey(),
  cameraKey: varchar("camera_key", { length: 80 }).notNull().unique(),
  mode: varchar("mode", { length: 24 }).notNull().default("continuous"), // continuous | motion | event_only | scheduled
  scheduleJson: jsonb("schedule_json").$type<Record<string, unknown>>().notNull().default({}),
  fifoMaxGb: real("fifo_max_gb").notNull().default(20),
  storageBackend: varchar("storage_backend", { length: 16 }).notNull().default("local"), // local | s3
  s3ConfigJson: jsonb("s3_config_json").$type<Record<string, string>>().notNull().default({}),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const videoRecordings = pgTable(
  "video_recordings",
  {
    id: serial("id").primaryKey(),
    fileName: varchar("file_name", { length: 240 }).notNull(),
    cameraName: varchar("camera_name", { length: 140 }).notNull().default("Live Camera"),
    kind: varchar("kind", { length: 24 }).notNull().default("event_clip"), // continuous_low | event_clip
    quality: varchar("quality", { length: 16 }).notNull().default("high"), // low | high
    durationSec: real("duration_sec").notNull().default(0),
    sizeBytes: integer("size_bytes").notNull().default(0),
    storageBackend: varchar("storage_backend", { length: 16 }).notNull().default("local"),
    timelineMarkersJson: jsonb("timeline_markers_json").$type<Array<{ sec: number; label: string; severity: string }>>().notNull().default([]),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (table) => [index("video_recordings_started_idx").on(table.startedAt)],
);

export const siteAccessControl = pgTable("site_access_control", {
  id: integer("id").primaryKey().default(1),
  visibilityMode: varchar("visibility_mode", { length: 16 }).notNull().default("private"), // private | public
  publicTitle: varchar("public_title", { length: 160 }).notNull().default("Vigil Sentinel Pro"),
  publicTagline: varchar("public_tagline", { length: 240 })
    .notNull()
    .default("Real-Time AI Vision, Attendance & PPE Safety Platform"),
  ownerPasskeyHash: text("owner_passkey_hash").notNull().default(""),
  ownerLockEnabled: boolean("owner_lock_enabled").notNull().default(false),
  updatedBy: varchar("updated_by", { length: 140 }).notNull().default("System"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AttendanceScheduleRow = typeof attendanceSchedules.$inferSelect;
export type EventCaptureRow = typeof eventCaptures.$inferSelect;
export type RecordingConfigRow = typeof recordingConfigs.$inferSelect;
export type VideoRecordingRow = typeof videoRecordings.$inferSelect;
export type SiteAccessControlRow = typeof siteAccessControl.$inferSelect;
