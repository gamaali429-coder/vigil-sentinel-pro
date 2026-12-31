/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Three-tier role-based access control (Vigil Sentinel Pro).
 *
 *   ADMIN     (admin)     Full control: view/manage all user accounts & permissions,
 *                         dynamic module toggles, dataset approvals, security, keys,
 *                         AI orchestrator, vault, backups.
 *   ORGANIZER (organizer) Manage/add non-admin users (viewer/organizer), view streams,
 *                         rules, attendance/inventory logs, Gemini queries, submit datasets.
 *                         Cannot view/modify Admin accounts, permissions, or module toggles.
 *   VIEWER    (viewer)    Read-only stream access, dashboards, and submit datasets to
 *                         the manual upload queue for Admin review.
 *
 * Legacy "operator" / "supervisor" roles map to Organizer permissions.
 */

import type { UserRole } from "@/db/schema";

export type Capability =
  | "view.feeds"
  | "view.map"
  | "view.timers"
  | "view.analytics"
  | "view.dossier"
  | "view.attendance"
  | "view.inventory"
  | "gemini.query"
  | "gemini.report"
  | "learning.submit"
  | "learning.enroll"
  | "learning.approve"
  | "users.add"
  | "control.camera.start"
  | "control.camera.settings"
  | "control.ptz"
  | "control.recording"
  | "control.rules"
  | "control.timer.override"
  | "control.alert.acknowledge"
  | "control.sketch.review"
  | "export.csv"
  | "export.pdf"
  | "vault.read"
  | "vault.write"
  | "vault.import"
  | "admin.users"
  | "admin.users.permissions"
  | "admin.modules.toggle"
  | "admin.security"
  | "admin.encryptionKeys"
  | "admin.orchestrator"
  | "admin.apiKeys"
  | "admin.featureGates"
  | "admin.activation"
  | "admin.demoModule"
  | "admin.audit"
  | "admin.backups";

export const LAYER_LABEL: Record<string, string> = {
  admin: "Admin (Full Control)",
  organizer: "Organizer (Manage Users & Streams)",
  operator: "Organizer (Manage Users & Streams)",
  supervisor: "Organizer (Manage Users & Streams)",
  viewer: "Viewer (Read-Only)",
};

const VIEW: Capability[] = [
  "view.feeds",
  "view.map",
  "view.timers",
  "view.analytics",
  "view.dossier",
  "view.attendance",
  "view.inventory",
  "learning.submit",
];

const ORGANIZER: Capability[] = [
  ...VIEW,
  "users.add",
  "gemini.query",
  "gemini.report",
  "control.camera.start",
  "control.camera.settings",
  "control.ptz",
  "control.recording",
  "control.rules",
  "control.timer.override",
  "control.alert.acknowledge",
  "control.sketch.review",
  "export.csv",
  "export.pdf",
];

const ADMIN: Capability[] = [
  ...ORGANIZER,
  "learning.enroll",
  "learning.approve",
  "vault.read",
  "vault.write",
  "vault.import",
  "admin.users",
  "admin.users.permissions",
  "admin.modules.toggle",
  "admin.security",
  "admin.encryptionKeys",
  "admin.orchestrator",
  "admin.apiKeys",
  "admin.featureGates",
  "admin.activation",
  "admin.demoModule",
  "admin.audit",
  "admin.backups",
];

const MATRIX: Record<string, Capability[]> = {
  viewer: VIEW,
  organizer: ORGANIZER,
  operator: ORGANIZER,
  supervisor: ORGANIZER,
  admin: ADMIN,
};

export function normaliseRole(role: string | null | undefined): UserRole {
  if (role === "admin" || role === "organizer" || role === "viewer") return role;
  if (role === "operator" || role === "supervisor") return "organizer";
  return "viewer";
}

export function capabilitiesFor(role: string | null | undefined): Capability[] {
  return MATRIX[normaliseRole(role)] ?? VIEW;
}

export function can(role: string | null | undefined, capability: Capability): boolean {
  return capabilitiesFor(role).includes(capability);
}

export function canAny(role: string | null | undefined, capabilities: Capability[]): boolean {
  const owned = capabilitiesFor(role);
  return capabilities.some((capability) => owned.includes(capability));
}

export function layerOf(role: string | null | undefined): string {
  return LAYER_LABEL[normaliseRole(role)] ?? LAYER_LABEL.viewer!;
}

export function rolesWith(capability: Capability): string[] {
  return Object.entries(MATRIX)
    .filter(([, list]) => list.includes(capability))
    .map(([role]) => role);
}

export const RBAC_SUMMARY = [
  {
    layer: "Admin (Full Control)",
    role: "admin",
    detail:
      "Full control over internal credentials, all user accounts and permissions, dynamic feature toggles (Student Attendance / PPE Safety), dataset approvals, vector store enrollment, Gemini AI reports, security, and audit logs.",
  },
  {
    layer: "Organizer (Manage Users & Streams)",
    role: "organizer",
    detail:
      "Add Viewer/Organizer accounts, view live camera streams, review attendance and inventory logs, query Gemini AI, and submit datasets for Admin review. Cannot view/modify Admin credentials, permissions, or module toggles.",
  },
  {
    layer: "Viewer (Read-Only)",
    role: "viewer",
    detail:
      "Read-only access to live streams, attendance, inventory, and active modules. Can submit custom datasets to the upload queue for Admin approval. No user management, toggle, delete, or approval rights.",
  },
];
