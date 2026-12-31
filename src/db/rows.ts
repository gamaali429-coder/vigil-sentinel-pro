/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Row-level select types derived from the Drizzle schema. Kept separate so the
 * DTO layer can override date serialisation without duplicating every column.
 */
import type {
  anprLogs,
  auditLogs,
  cameraSources,
  complianceSnapshots,
  incidents,
  mediaCaptures,
  ppeReviews,
  roadZones,
  systemSettings,
  users,
} from "@/db/schema";

export type UserRow = typeof users.$inferSelect;
export type CameraSourceRow = Omit<typeof cameraSources.$inferSelect, "lastTestedAt" | "createdAt">;
export type RoadZoneRow = Omit<typeof roadZones.$inferSelect, "createdAt">;
export type IncidentRow = Omit<
  typeof incidents.$inferSelect,
  "acknowledgedAt" | "resolvedAt" | "createdAt"
>;
export type AnprLogRow = Omit<typeof anprLogs.$inferSelect, "createdAt">;
export type PpeReviewRow = Omit<typeof ppeReviews.$inferSelect, "createdAt">;
export type MediaCaptureRow = Omit<typeof mediaCaptures.$inferSelect, "createdAt">;
export type AuditLogRow = Omit<typeof auditLogs.$inferSelect, "createdAt">;
export type SettingsRow = Omit<typeof systemSettings.$inferSelect, "updatedAt">;
export type SnapshotRow = Omit<typeof complianceSnapshots.$inferSelect, "recordedAt">;
