/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type {
  AnprLogRow,
  AuditLogRow,
  CameraSourceRow,
  IncidentRow,
  MediaCaptureRow,
  PpeReviewRow,
  RoadZoneRow,
  SettingsRow,
  SnapshotRow,
  UserRow,
} from "@/db/rows";
import type { PpeItemState } from "@/db/schema";
import type { MonitoringMode, PpeScenario } from "@/lib/safety-config";

export type AuthUserDto = Pick<UserRow, "id" | "email" | "name" | "role" | "department">;

export type CameraSourceDto = CameraSourceRow & {
  lastTestedAt: string | null;
  createdAt: string;
};

export type RoadZoneDto = RoadZoneRow & { createdAt: string };

export type IncidentDto = IncidentRow & {
  acknowledgedAt: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type AnprLogDto = AnprLogRow & { createdAt: string };

export type PpeReviewDto = PpeReviewRow & { createdAt: string };

export type MediaCaptureDto = MediaCaptureRow & { createdAt: string };

export type AuditLogDto = AuditLogRow & { createdAt: string };

export type SystemSettingsDto = SettingsRow & { updatedAt: string };

export type ComplianceSnapshotDto = SnapshotRow & { recordedAt: string };

export interface AnalyticsPayloadDto {
  summary: {
    overallCompliancePct: number;
    ppeCompliancePct: number;
    roadSpeedCompliancePct: number;
    movementEthicsPct: number;
    hazardSafetyPct: number;
    totalIncidents: number;
    openIncidents: number;
    criticalIncidents: number;
    totalAnprCaptures: number;
    verifiedPlates: number;
    peakSpeedKmh: number;
    onlineCameras: number;
    totalCameras: number;
    evidenceCaptures: number;
  };
  timeSeries: Array<{
    id: number;
    label: string;
    overallPct: number;
    ppePct: number;
    roadSpeedPct: number;
    movementEthicsPct: number;
    hazardSafetyPct: number;
    peopleCount: number;
    carsCount: number;
    bikesCount: number;
    trucksCount: number;
    peakSpeedKmh: number;
  }>;
  byCategory: Array<{ category: string; count: number }>;
  bySeverity: Array<{ severity: string; count: number }>;
  topViolations: Array<{ violationType: string; count: number }>;
  perCamera: Array<{ cameraName: string; incidents: number; compliancePct: number }>;
}

export interface HealthPayloadDto {
  ok: boolean;
  status: string;
  timestamp: string;
  uptimeSeconds: number;
  components: {
    database: { status: string; engine: string; latencyMs: number };
    aiEngine: { status: string; runtime: string; modelsSupported: string[] };
    anprEngine: { status: string; mode: string };
    cameraFleet: { status: string; total: number; online: number };
  };
  counts: {
    cameras: number;
    incidents: number;
    anprLogs: number;
    zones: number;
    ppeReviews: number;
    mediaCaptures: number;
    auditLogs: number;
  };
}

export interface LivePpeSyncDto {
  hardHat: boolean;
  vest: boolean;
  workers: number;
}

export type ActiveTab =
  | "vision"
  | "scan"
  | "objects"
  | "people"
  | "recordings"
  | "rules"
  | "universal"
  | "compliance"
  | "attendance"
  | "sound"
  | "ppe"
  | "learning"
  | "gemini"
  | "nextgen"
  | "admin"
  | "api_vault"
  | "live"
  | "cameras"
  | "road"
  | "incidents"
  | "analytics"
  | "system";

export interface ModuleTogglesDto {
  id: number;
  studentAttendance: boolean;
  ppeSafety: boolean;
  showOtherModules: boolean;
  yoloWorldEnabled: boolean;
  geminiAnalysisEnabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface ManagedUserDto {
  id: number;
  email: string;
  name: string;
  role: string;
  department: string;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface LearningVectorDto {
  id: number;
  label: string;
  displayName: string;
  category: "everyday" | "electronics" | "ppe" | "face" | "custom";
  textPrompt: string;
  imageDataUrl: string | null;
  source: string;
  approvedBy: string;
  active: boolean;
  createdAt: string;
}

export interface DatasetQueueItemDto {
  id: number;
  label: string;
  displayName: string;
  category: "everyday" | "electronics" | "ppe" | "face" | "custom";
  textPrompt: string;
  imageDataUrl: string | null;
  fileCategory?: string;
  fileName?: string;
  sha256?: string;
  keyframeCount?: number;
  chunksJson?: string[];
  discoveredClassesJson?: string[];
  extractedSummary?: string;
  trainingMode?: string;
  notes: string;
  submittedBy: string;
  submittedByRole: string;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string;
  enrolledVectorId: number | null;
  createdAt: string;
}

export interface FeatureFlagDto {
  id: number;
  flagKey: string;
  category: string;
  label: string;
  description: string;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface HardNegativeDto {
  id: number;
  cameraId: number | null;
  cameraName: string;
  label: string;
  bboxJson: number[];
  reason: string;
  incidentId: number | null;
  createdBy: string;
  createdAt: string;
}

export interface RosterMemberDto {
  id: number;
  memberCode: string;
  fullName: string;
  department: string;
  roleType: string;
  shiftStart: string;
  shiftEnd: string;
  lateGraceMinutes: number;
  chemicalAuthorized: boolean;
  active: boolean;
  createdAt: string;
}

export interface AttendancePolicyDto {
  id: number;
  defaultShiftStart: string;
  defaultShiftEnd: string;
  lateGraceMinutes: number;
  absentCutoffTime: string;
  earlyLeaveMinutesThreshold: number;
  overtimeMinutesThreshold: number;
  workingDays: string;
  onsiteTimeoutMinutes: number;
  updatedBy: string;
  updatedAt: string;
}

export interface AttendanceDailyLogDto {
  id: number;
  studentCode: string;
  studentName: string;
  department: string;
  dateKey: string;
  checkInAt: string | null;
  checkOutAt: string | null;
  lastSeenAt: string | null;
  durationMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  expectedStartTime?: string;
  expectedEndTime?: string;
  status: "PRESENT" | "LATE" | "ABSENT" | "EARLY_LEAVE" | "OVERTIME" | "EXCUSED" | "ON_LEAVE";
  entrySource: string;
  cameraName: string;
  confidence: number;
  notes: string;
  evidenceFile: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface StudentAttendanceDto {
  id: number;
  studentCode: string;
  studentName: string;
  cameraId: number | null;
  cameraName: string;
  status: "present" | "late" | "absent";
  confidence: number;
  faceVectorId: number | null;
  evidenceUrl: string | null;
  source: string;
  notes: string;
  detectedAt: string;
}

export interface DetectedInventoryDto {
  id: number;
  cameraId: number | null;
  cameraName: string;
  label: string;
  category: "everyday" | "electronics" | "ppe" | "face" | "custom";
  confidence: number;
  boxJson: number[];
  matchedVectorId: number | null;
  source: string;
  detectedAt: string;
}

export interface SemanticAlertDto {
  id: number;
  kind: "alert" | "report" | "query";
  severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
  title: string;
  summary: string;
  prompt: string;
  modelUsed: string;
  rawContextJson: Record<string, unknown>;
  createdBy: string;
  acknowledged: boolean;
  createdAt: string;
}

export type { MonitoringMode, PpeScenario, PpeItemState };
