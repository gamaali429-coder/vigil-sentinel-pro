/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type {
  AnprLogDto,
  AuditLogDto,
  AuthUserDto,
  CameraSourceDto,
  IncidentDto,
  MediaCaptureDto,
  PpeReviewDto,
  RoadZoneDto,
  SystemSettingsDto,
} from "@/types/vigilai";

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { error: text };
    }
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body
        ? String((body as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body as T;
}

const json = (payload: unknown): RequestInit => ({
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

export async function getJSON<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
  return parse<T>(res);
}

export async function postJSON<T>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", ...json(payload) });
  return parse<T>(res);
}

export async function patchJSON<T>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(path, { method: "PATCH", ...json(payload) });
  return parse<T>(res);
}

export async function deleteJSON<T>(path: string): Promise<T> {
  const res = await fetch(path, { method: "DELETE" });
  return parse<T>(res);
}

/* ------------------------------------------------------------------ */
/* Endpoint typed helpers                                              */
/* ------------------------------------------------------------------ */

export const api = {
  me: () =>
    getJSON<{
      authenticated: boolean;
      user: AuthUserDto | null;
      workspace?: { id: string; country: string; offset: string } | null;
    }>("/api/auth/me"),
  login: (email: string, password: string) =>
    postJSON<{ user: AuthUserDto }>("/api/auth/login", { email, password }),
  logout: () => postJSON<{ ok: boolean }>("/api/auth/logout", {}),

  cameras: () => getJSON<{ cameras: CameraSourceDto[] }>("/api/cameras"),
  createCamera: (payload: Partial<CameraSourceDto>) =>
    postJSON<{ camera: CameraSourceDto }>("/api/cameras", payload),
  updateCamera: (id: number, payload: Partial<CameraSourceDto>) =>
    patchJSON<{ camera: CameraSourceDto }>(`/api/cameras/${id}`, payload),
  deleteCamera: (id: number) => deleteJSON<{ ok: boolean }>(`/api/cameras/${id}`),
  testCamera: (id: number) =>
    postJSON<{
      ok: boolean;
      diagnostics: { message: string; latencyMs: number; status: string; testedAt: string };
    }>(`/api/cameras/${id}/test`, {}),
  bridgeCameras: () =>
    getJSON<{
      reachable: boolean;
      model?: string;
      device?: string;
      loaded?: boolean;
      error?: string;
      scheduler?: {
        active_feeds: number;
        max_feeds: number;
        online_feeds: number;
        paused_feeds: number;
        motion_boosted_feeds: number;
        ai_throughput_fps: number;
        cpu_pct: number;
        ram_pct: number;
        gpu_vram_pct: number;
        guardrail_mode: "NORMAL" | "ECO_THROTTLE" | "EMERGENCY_SHED";
        recommended_tile_fps: number;
        inference_stride: number;
        by_source_kind: Record<string, number>;
      } | null;
      cameras: Array<{
        cameraId: string;
        name?: string;
        source: string;
        sourceKind?: string;
        subStreamUrl?: string;
        health: string;
        fps: number;
        motionScore?: number;
        tier?: string;
        paused?: boolean;
        proxyUrl: string;
        snapshotUrl?: string;
      }>;
    }>("/api/cameras/bridge"),
  phoneRoom: () =>
    getJSON<{
      ok: boolean;
      network?: { lanIp: string; port: string; lanHttpOrigin: string; lanHttpsOrigin: string };
      room: {
        id: number;
        roomCode: string;
        joinToken: string;
        pinRequired: boolean;
        labelPrefix: string;
        defaultZone: string;
        maxPhones: number;
        whipBaseUrl: string;
        expiresAt: string;
        joinPath: string;
      } | null;
      connectedPhones: Array<{ id: number; name: string; endpointUrl: string; location: string; status: string; lastTestedAt: string | null }>;
    }>("/api/cameras/phone-room"),
  createPhoneRoom: (payload: {
    rotate?: boolean;
    pin?: string;
    labelPrefix?: string;
    defaultZone?: string;
    maxPhones?: number;
    whipBaseUrl?: string;
  }) =>
    postJSON<{
      ok: boolean;
      network?: { lanIp: string; port: string; lanHttpOrigin: string; lanHttpsOrigin: string };
      room: { id: number; roomCode: string; joinToken: string; pinRequired: boolean; labelPrefix: string; defaultZone: string; maxPhones: number; whipBaseUrl: string; expiresAt: string; joinPath: string };
    }>("/api/cameras/phone-room", { action: "create_or_rotate", ...payload }),
  bulkConnectCameras: (cameras: Array<{ name: string; type?: string; sourceKind: string; endpointUrl: string; subStreamUrl?: string; location?: string; autoConnect?: boolean }>) =>
    postJSON<{ ok: boolean; registeredCount: number; skippedUnsafe: number; bridgeResult: { reachable?: boolean; started?: number; failed?: number; elapsed_ms?: number } }>("/api/cameras/bulk", { action: "bulk_connect", cameras }),
  vmsImportCameras: (payload: {
    host: string;
    port: number;
    username: string;
    password: string;
    vendor: string;
    startChannel: number;
    endChannel: number;
    locationPrefix: string;
    autoConnect: boolean;
  }) => postJSON<{ ok: boolean; importedCount: number; bridgeResult: { reachable?: boolean; started?: number; failed?: number; elapsed_ms?: number } }>("/api/cameras/bulk", { action: "vms_import", ...payload }),
  connectAllSavedCameras: () =>
    postJSON<{ ok: boolean; totalSaved: number; bridgeResult: { reachable?: boolean; started?: number; failed?: number; elapsed_ms?: number } }>("/api/cameras/bulk", { action: "connect_all_saved" }),
  wallBatchAction: (wallAction: "pause_all" | "resume_all" | "reconnect_offline" | "stop_offline") =>
    postJSON<{ ok: boolean; action: string; affected: number }>("/api/cameras/bulk", { action: "wall_action", wallAction }),
  discoverOnvif: (payload: { cidr?: string; multicast?: boolean; includeAdb?: boolean }) =>
    postJSON<{
      ok: boolean;
      count: number;
      cameras: Array<{ ip: string; vendor: string; protocol: string; port: number; suggested_url: string; sub_stream_url?: string; source_kind: string; discovery: string }>;
      adb: { adb_available: boolean; devices: Array<{ serial: string; model: string; state: string }> };
    }>("/api/cameras/discover-onvif", payload),
  startBridgeCamera: (payload: { cameraId: string; source: string; name?: string }) =>
    postJSON<{ ok: boolean; cameraId: string; proxyUrl: string }>("/api/cameras/bridge", {
      action: "start",
      ...payload,
    }),
  stopBridgeCamera: (cameraId: string) =>
    postJSON<{ ok: boolean; cameraId: string; stopped: boolean }>("/api/cameras/bridge", {
      action: "stop",
      cameraId,
    }),

  zones: (cameraId?: number) =>
    getJSON<{ zones: RoadZoneDto[] }>(cameraId ? `/api/zones?cameraId=${cameraId}` : "/api/zones"),
  createZone: (payload: Partial<RoadZoneDto>) => postJSON<{ zone: RoadZoneDto }>("/api/zones", payload),
  updateZone: (id: number, payload: Partial<RoadZoneDto>) =>
    patchJSON<{ zone: RoadZoneDto }>(`/api/zones/${id}`, payload),
  deleteZone: (id: number) => deleteJSON<{ ok: boolean }>(`/api/zones/${id}`),

  incidents: () => getJSON<{ incidents: IncidentDto[] }>("/api/incidents"),
  createIncident: (payload: Record<string, unknown>) =>
    postJSON<{ incident: IncidentDto; anprLog: AnprLogDto | null }>("/api/incidents", payload),
  updateIncident: (id: number, payload: Record<string, unknown>) =>
    patchJSON<{ incident: IncidentDto }>(`/api/incidents/${id}`, payload),
  deleteIncident: (id: number) => deleteJSON<{ ok: boolean }>(`/api/incidents/${id}`),

  anpr: () => getJSON<{ anprLogs: AnprLogDto[] }>("/api/anpr"),
  createAnpr: (payload: Record<string, unknown>) =>
    postJSON<{ anprLog: AnprLogDto }>("/api/anpr", payload),
  updateAnpr: (payload: { id: number; plateNumber?: string; verified?: boolean }) =>
    patchJSON<{ anprLog: AnprLogDto }>("/api/anpr", payload),

  ppeReviews: () => getJSON<{ reviews: PpeReviewDto[] }>("/api/ppe"),
  savePpeReview: (payload: Record<string, unknown>) =>
    postJSON<{ review: PpeReviewDto }>("/api/ppe", payload),

  media: () => getJSON<{ captures: MediaCaptureDto[] }>("/api/media"),
  saveCapture: (payload: Record<string, unknown>) =>
    postJSON<{ capture: MediaCaptureDto }>("/api/media", payload),
  deleteCapture: (id: number) => deleteJSON<{ ok: boolean }>(`/api/media/${id}`),

  analytics: () => getJSON<import("@/types/vigilai").AnalyticsPayloadDto>("/api/analytics"),
  saveSnapshot: (payload: Record<string, unknown>) =>
    postJSON<{ snapshot: unknown }>("/api/analytics", payload),

  settings: () => getJSON<{ settings: SystemSettingsDto | null }>("/api/settings"),
  updateSettings: (payload: Partial<SystemSettingsDto>) =>
    patchJSON<{ settings: SystemSettingsDto }>("/api/settings", payload),
  runRetentionPurge: (retentionDays: number) =>
    postJSON<{ purged: Record<string, number>; cutoffIso: string }>("/api/settings", { retentionDays }),

  audit: () => getJSON<{ logs: AuditLogDto[] }>("/api/audit"),
  logAudit: (payload: { action: string; target?: string; detail?: string; level?: string }) =>
    postJSON<{ ok: boolean }>("/api/audit", payload),

  /* Vigil Sentinel Pro — Modules, RBAC Users, Attendance, Inventory, Self-Learning, Gemini */
  modules: () => getJSON<{ toggles: import("@/types/vigilai").ModuleTogglesDto }>("/api/modules"),
  updateModules: (payload: Partial<import("@/types/vigilai").ModuleTogglesDto>) =>
    patchJSON<{ toggles: import("@/types/vigilai").ModuleTogglesDto }>("/api/modules", payload),

  users: () =>
    getJSON<{ users: import("@/types/vigilai").ManagedUserDto[]; scope: "all" | "non_admin" }>("/api/users"),
  createUser: (payload: { email: string; name: string; password: string; role: "admin" | "organizer" | "viewer"; department: string }) =>
    postJSON<{ user: import("@/types/vigilai").ManagedUserDto }>("/api/users", payload),
  updateUser: (id: number, payload: { name?: string; role?: "admin" | "organizer" | "viewer"; department?: string; newPassword?: string }) =>
    patchJSON<{ user: import("@/types/vigilai").ManagedUserDto }>(`/api/users/${id}`, payload),
  deleteUser: (id: number) => deleteJSON<{ ok: boolean; id: number }>(`/api/users/${id}`),

  attendance: () =>
    getJSON<{
      attendance: import("@/types/vigilai").StudentAttendanceDto[];
      summary: { total: number; present: number; late: number; absent: number };
    }>("/api/attendance"),
  logAttendance: (payload: Record<string, unknown>) =>
    postJSON<{ record: import("@/types/vigilai").StudentAttendanceDto }>("/api/attendance", payload),
  updateAttendance: (payload: { id: number; status: "present" | "late" | "absent"; notes?: string }) =>
    patchJSON<{ record: import("@/types/vigilai").StudentAttendanceDto }>("/api/attendance", payload),

  inventory: (
    params?:
      | string
      | {
          window?: import("@/lib/worldwide-inventory").InventoryWindowKey;
          domain?: string;
          camera?: string;
          search?: string;
          category?: string;
          minConf?: number;
          limit?: number;
        },
  ) => {
    const sp = new URLSearchParams();
    if (typeof params === "string" && params) {
      sp.set("category", params);
    } else if (params && typeof params === "object") {
      if (params.window) sp.set("window", params.window);
      if (params.domain && params.domain !== "all") sp.set("domain", params.domain);
      if (params.camera && params.camera !== "all") sp.set("camera", params.camera);
      if (params.search) sp.set("search", params.search);
      if (params.category) sp.set("category", params.category);
      if (params.minConf && params.minConf > 0) sp.set("minConf", String(params.minConf));
      if (params.limit) sp.set("limit", String(params.limit));
    }
    const qs = sp.toString();
    return getJSON<{
      inventory: Array<
        import("@/types/vigilai").DetectedInventoryDto & {
          worldwide?: import("@/lib/worldwide-inventory").ClassifiedWorldwideAsset;
        }
      >;
      summary: {
        total: number;
        byCategory: Record<string, number>;
        topItems: Array<{ label: string; category: string; count: number; lastSeen: string }>;
      };
      worldwide: import("@/lib/worldwide-inventory").WorldwideInventoryAnalytics & {
        watchRules: Array<Omit<import("@/db/schema").InventoryWatchRuleRow, "updatedAt"> & { updatedAt: string }>;
      };
    }>(qs ? `/api/inventory?${qs}` : "/api/inventory");
  },
  logInventoryItem: (payload: {
    label: string;
    cameraName?: string;
    confidence?: number;
    quantity?: number;
    source?: string;
  }) =>
    postJSON<{
      ok: boolean;
      worldwideClass: import("@/lib/worldwide-inventory").ClassifiedWorldwideAsset;
      breachedAlerts: import("@/lib/worldwide-inventory").EvaluatedWatchAlert[];
      inserted: Array<{ id: number }>;
    }>("/api/inventory", { action: "log_item", ...payload }),
  upsertInventoryRule: (payload: {
    id?: number;
    labelPattern: string;
    worldDomain?: string;
    ruleMode: import("@/db/schema").InventoryRuleMode;
    thresholdCount: number;
    cameraScope?: string;
    severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
    active?: boolean;
    notes?: string;
  }) =>
    postJSON<{
      ok: boolean;
      rule: Omit<import("@/db/schema").InventoryWatchRuleRow, "updatedAt"> & { updatedAt: string };
    }>("/api/inventory", { action: "upsert_rule", ...payload }),
  deleteInventoryRule: (id: number) =>
    postJSON<{ ok: boolean; id: number }>("/api/inventory", { action: "delete_rule", id }),
  deleteInventoryRow: (id: number) => deleteJSON<{ ok: boolean; id: number }>(`/api/inventory?id=${id}`),

  visionStatus: () =>
    getJSON<{
      yoloWorld: { reachable: boolean; model?: string; device?: string; classesLoaded?: number; error?: string };
      endpoint: string;
      activeClassCount: number;
      classes: Array<{ id: number; label: string; displayName: string; category: string; textPrompt: string; source: string }>;
    }>("/api/vision/detect"),
  visionDetect: (payload: { frame: string; cameraId?: number | null; confidenceThreshold?: number; extraClasses?: string[] }) =>
    postJSON<{
      ok: boolean;
      engine: string;
      fallback: boolean;
      model?: string;
      inferenceMs?: number;
      frameSize?: { width: number; height: number };
      filterStats?: {
        rawCount: number;
        passedCount: number;
        droppedCount: number;
        droppedByLayer: Record<string, number>;
      };
      classes: string[];
      detections: Array<{ label: string; confidence: number; box: number[]; category: string; matchedName: string | null }>;
      message?: string;
    }>("/api/vision/detect", payload),
  streamIngest: (payload: {
    cameraId?: number | null;
    cameraName: string;
    detections: Array<{
      label: string;
      confidence: number;
      box?: number[];
      category?: "everyday" | "electronics" | "ppe" | "face" | "custom";
      studentCode?: string;
      studentName?: string;
      source?: string;
    }>;
    evidenceUrl?: string | null;
    triggerSemanticAlert?: boolean;
  }) =>
    postJSON<{ accepted: boolean; jobId: string; queueDepth: number; count: number }>("/api/vision/stream-ingest", payload),
  queueStatus: () =>
    getJSON<{
      queue: {
        activeWorkers: number;
        maxConcurrency: number;
        pendingJobs: number;
        completedJobs: number;
        failedJobs: number;
        droppedJobs: number;
        recent: Array<{ id: string; kind: string; status: string; enqueuedAt: number; finishedAt?: number; error?: string }>;
      };
      geminiConfigured: boolean;
    }>("/api/vision/stream-ingest"),

  learningVectors: () =>
    getJSON<{ vectors: import("@/types/vigilai").LearningVectorDto[]; total: number }>("/api/learning/enroll"),
  enrollVector: (payload: {
    label: string;
    displayName: string;
    category: "everyday" | "electronics" | "ppe" | "face" | "custom";
    textPrompt?: string;
    imageDataUrl?: string | null;
  }) => postJSON<{ vector: import("@/types/vigilai").LearningVectorDto; embeddingDims: number }>("/api/learning/enroll", payload),
  deleteVector: (id: number) => deleteJSON<{ ok: boolean; id: number }>(`/api/learning/enroll?id=${id}`),

  learningQueue: () =>
    getJSON<{ items: import("@/types/vigilai").DatasetQueueItemDto[]; pendingCount: number }>("/api/learning/queue"),
  submitDataset: (payload: {
    label: string;
    displayName: string;
    category: "everyday" | "electronics" | "ppe" | "face" | "custom";
    textPrompt?: string;
    imageDataUrl?: string | null;
    notes?: string;
  }) => postJSON<{ item: import("@/types/vigilai").DatasetQueueItemDto }>("/api/learning/queue", payload),
  reviewDataset: (id: number, payload: { decision: "approved" | "rejected"; reviewNotes?: string }) =>
    patchJSON<{ item: import("@/types/vigilai").DatasetQueueItemDto; enrolledVectorId: number | null }>(`/api/learning/queue/${id}`, payload),

  geminiStatus: () =>
    getJSON<{ configured: boolean; model: string; alerts: import("@/types/vigilai").SemanticAlertDto[] }>("/api/gemini"),
  geminiAnalyze: (payload: { mode: "query" | "report" | "alert"; question?: string }) =>
    postJSON<{
      alert: import("@/types/vigilai").SemanticAlertDto;
      geminiLive: boolean;
      configured: boolean;
      model: string;
      warning?: string;
    }>("/api/gemini", payload),
  acknowledgeSemanticAlert: (id: number, acknowledged: boolean) =>
    patchJSON<{ alert: import("@/types/vigilai").SemanticAlertDto }>("/api/gemini", { id, acknowledged }),

  /* Enterprise Master Spec: Granular Flags, Compliance %, 7-AI Router, Pro Attendance, Roster, Hard Negatives */
  flags: () =>
    getJSON<{ flags: import("@/types/vigilai").FeatureFlagDto[]; map: Record<string, boolean> }>("/api/flags"),
  updateFlag: (flagKey: string, enabled: boolean) =>
    patchJSON<{ flags: import("@/types/vigilai").FeatureFlagDto[]; map: Record<string, boolean>; bridgeSyncQueued: boolean }>(
      "/api/flags",
      { flagKey, enabled },
    ),

  compliance: (window: "live" | "daily" | "weekly" | "monthly" = "daily") =>
    getJSON<import("@/lib/compliance-analytics").ComplianceDashboardPayload>(`/api/compliance?window=${window}`),
  recordComplianceEvents: (
    events: Array<{
      domain: "traffic" | "ppe" | "chemical" | "animal" | "hazard";
      ruleCode: string;
      cameraId?: number | null;
      cameraName: string;
      trackId: string;
      isCompliant: boolean;
      missingItems?: string[];
      hazardType?: string;
      severity?: "INFO" | "WARNING" | "HIGH" | "CRITICAL";
      confidence?: number;
      plateOrEntity?: string;
    }>,
  ) => postJSON<{ ok: boolean; recorded: number }>("/api/compliance", { events }),

  hardNegatives: () => getJSON<{ hardNegatives: import("@/types/vigilai").HardNegativeDto[] }>("/api/hard-negatives"),
  addHardNegative: (payload: { cameraName: string; label: string; bbox?: number[]; reason?: string; incidentId?: number | null }) =>
    postJSON<{ hardNegative: import("@/types/vigilai").HardNegativeDto }>("/api/hard-negatives", payload),
  deleteHardNegative: (id: number) => deleteJSON<{ ok: boolean; id: number }>(`/api/hard-negatives?id=${id}`),

  aiRouterStatus: () =>
    getJSON<{
      privacyLocalOnly: boolean;
      configuredCount: number;
      providers: import("@/lib/ai-router").ProviderStatusInfo[];
      alerts: import("@/types/vigilai").SemanticAlertDto[];
    }>("/api/gemini/analyze"),
  aiRouterAnalyze: (payload: {
    mode: "query" | "report" | "alert";
    question?: string;
    provider?: import("@/lib/ai-router").FreeAiProviderId;
    powerMode?: import("@/lib/ai-router").AiPowerMode;
  }) =>
    postJSON<{
      alert: import("@/types/vigilai").SemanticAlertDto;
      provider: string;
      model: string;
      latencyMs: number;
      liveAi: boolean;
      privacyLocalOnly: boolean;
      attempted: Array<{ provider: string; error: string }>;
    }>("/api/gemini/analyze", payload),

  attendancePro: (params?: { period?: "daily" | "weekly" | "monthly"; date?: string; department?: string }) => {
    const qs = new URLSearchParams();
    if (params?.period) qs.set("period", params.period);
    if (params?.date) qs.set("date", params.date);
    if (params?.department) qs.set("department", params.department);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return getJSON<{
      period: "daily" | "weekly" | "monthly";
      startKey: string;
      endKey: string;
      policy: import("@/types/vigilai").AttendancePolicyDto;
      departments: string[];
      kpis: {
        rosterCount: number;
        attendanceRatePct: number;
        onTimePct: number;
        latePct: number;
        absentPct: number;
        liveOnsiteCount: number;
        avgHoursPerDay: number;
      };
      trend: Array<{ dateKey: string; attendancePct: number; attended: number; late: number; absent: number; total: number }>;
      scorecards: Array<{
        memberCode: string;
        fullName: string;
        department: string;
        roleType: string;
        shift: string;
        daysTotal: number;
        daysAttended: number;
        daysLate: number;
        daysAbsent: number;
        attendancePct: number;
        totalHours: number;
        riskFlag: "HIGH_RISK" | "CHRONIC_LATE" | "GOOD";
      }>;
      logs: import("@/types/vigilai").AttendanceDailyLogDto[];
    }>(`/api/attendance/pro${suffix}`);
  },
  attendanceManualOverride: (payload: Record<string, unknown>) =>
    postJSON<{ ok: boolean; status: string }>("/api/attendance/pro", { action: "manual_override", ...payload }),
  attendanceAutoAbsentSweep: (dateKey?: string, force = false) =>
    postJSON<{ ok: boolean; markedAbsent: number; skippedReason?: string }>("/api/attendance/pro", {
      action: "auto_absent_sweep",
      dateKey,
      force,
    }),
  updateAttendancePolicy: (payload: Partial<import("@/types/vigilai").AttendancePolicyDto>) =>
    patchJSON<{ policy: import("@/types/vigilai").AttendancePolicyDto }>("/api/attendance/pro", payload),

  roster: () => getJSON<{ members: import("@/types/vigilai").RosterMemberDto[]; total: number }>("/api/roster"),
  upsertRosterMember: (payload: Record<string, unknown>) =>
    postJSON<{ member: import("@/types/vigilai").RosterMemberDto }>("/api/roster", payload),
  deleteRosterMember: (id: number) => deleteJSON<{ ok: boolean; id: number }>(`/api/roster?id=${id}`),
};
