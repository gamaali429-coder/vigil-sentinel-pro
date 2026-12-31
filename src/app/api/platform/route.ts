/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { demoRoster, platformFlags } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can, LAYER_LABEL, RBAC_SUMMARY, capabilitiesFor } from "@/lib/rbac";
import { vaultStatus } from "@/lib/vault";

export const dynamic = "force-dynamic";

const DEFAULT_FLAGS = {
  id: 1,
  requireLogin: true,
  kioskRole: "viewer",
  demoModuleEnabled: false,
  enforce2fa: false,
  allowSignup: true,
  biometricsEnabled: false,
  forensicModuleEnabled: true,
};

/**
 * Seeded classroom demo roster (Section 3). It lives in its own table and is
 * invisible unless an administrator explicitly enables the hidden module, so it
 * can never contaminate production identities.
 */
const DEMO_ROSTER = [
  { seatId: "S-01", fullName: "Min-jun Kim", nationality: "Korean", studentCode: "STU-KR-101", role: "student", roiX: 0.06, roiY: 0.62 },
  { seatId: "S-02", fullName: "Ayesha Siddiqui", nationality: "Pakistani", studentCode: "STU-PK-102", role: "student", roiX: 0.18, roiY: 0.62 },
  { seatId: "S-03", fullName: "Ethan Brooks", nationality: "English", studentCode: "STU-EN-103", role: "student", roiX: 0.30, roiY: 0.62 },
  { seatId: "S-04", fullName: "Hamza Tariq", nationality: "Pakistani", studentCode: "STU-PK-104", role: "student", roiX: 0.42, roiY: 0.62 },
  { seatId: "S-05", fullName: "Seo-yeon Park", nationality: "Korean", studentCode: "STU-KR-105", role: "student", roiX: 0.54, roiY: 0.62 },
  { seatId: "S-06", fullName: "Olivia Carter", nationality: "English", studentCode: "STU-EN-106", role: "student", roiX: 0.06, roiY: 0.80 },
  { seatId: "S-07", fullName: "Zainab Malik", nationality: "Pakistani", studentCode: "STU-PK-107", role: "student", roiX: 0.18, roiY: 0.80 },
  { seatId: "S-08", fullName: "Ji-hoon Lee", nationality: "Korean", studentCode: "STU-KR-108", role: "student", roiX: 0.30, roiY: 0.80 },
  { seatId: "S-09", fullName: "Usman Raza", nationality: "Pakistani", studentCode: "STU-PK-109", role: "student", roiX: 0.42, roiY: 0.80 },
  { seatId: "S-10", fullName: "Ha-eun Choi", nationality: "Korean", studentCode: "STU-KR-110", role: "student", roiX: 0.54, roiY: 0.80 },
  { seatId: "T-01", fullName: "Teacher / Instructor Podium Zone", nationality: "", studentCode: "TEA-ZONE-001", role: "teacher", roiX: 0.74, roiY: 0.30 },
];

async function ensureFlags() {
  let [row] = await db.select().from(platformFlags).limit(1);
  if (!row) {
    [row] = await db.insert(platformFlags).values(DEFAULT_FLAGS).onConflictDoNothing().returning();
    if (!row) [row] = await db.select().from(platformFlags).limit(1);
  }
  return row;
}

/** GET — public-safe platform state plus the caller's own capability layer. */
export async function GET() {
  const flagsRow = await ensureFlags();
  const user = await getCurrentUser();

  const publicState = {
    requireLogin: flagsRow.requireLogin,
    kioskRole: flagsRow.kioskRole,
    allowSignup: flagsRow.allowSignup,
    enforce2fa: flagsRow.enforce2fa,
    // The hidden module is only disclosed to an administrator; everyone else
    // sees it as absent, which is the point of a hidden module.
    demoModuleEnabled: can(user?.role, "admin.demoModule") ? flagsRow.demoModuleEnabled : false,
    layers: RBAC_SUMMARY,
    session: user
      ? { name: user.name, role: user.role, layer: LAYER_LABEL[user.role] ?? "Only View",
          capabilities: capabilitiesFor(user.role) }
      : null,
  };

  if (!can(user?.role, "admin.security")) return Response.json(publicState);

  return Response.json({
    ...publicState,
    admin: {
      biometricsEnabled: flagsRow.biometricsEnabled,
      forensicModuleEnabled: flagsRow.forensicModuleEnabled,
      vault: vaultStatus(),
      flags: flagsRow,
    },
  });
}

/** PUT — Administration layer only. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Administration layer required." }, { status: 403 });
  }

  const flagsRow = await ensureFlags();
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = { updatedAt: new Date() };

  for (const key of ["requireLogin", "demoModuleEnabled", "enforce2fa", "allowSignup",
                     "biometricsEnabled", "forensicModuleEnabled"] as const) {
    if (typeof body[key] === "boolean") patch[key] = body[key];
  }
  if (typeof body.kioskRole === "string" && ["admin", "operator", "viewer"].includes(body.kioskRole)) {
    patch.kioskRole = body.kioskRole;
  }

  // Disabling login is a serious act: refuse to combine it with a privileged
  // kiosk role, which would hand out admin rights to anyone on the network.
  if (patch.requireLogin === false && (patch.kioskRole ?? flagsRow.kioskRole) === "admin") {
    return Response.json(
      { error: "No-login mode cannot grant the Administration layer. Choose viewer or operator for kiosk mode." },
      { status: 400 },
    );
  }

  const [updated] = await db
    .update(platformFlags)
    .set(patch)
    .where(eq(platformFlags.id, flagsRow.id))
    .returning();

  await writeAudit(
    user.name,
    "platform.flags.updated",
    Object.keys(patch).filter((key) => key !== "updatedAt").join(", "),
    JSON.stringify(patch).slice(0, 300),
    patch.requireLogin === false || patch.demoModuleEnabled === true ? "warning" : "info",
  );

  return Response.json({ flags: updated });
}

/** POST — seed the hidden demo roster (only while the module is enabled). */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.demoModule")) {
    return Response.json({ error: "Administration layer required for the demo module." }, { status: 403 });
  }

  const flagsRow = await ensureFlags();
  if (!flagsRow.demoModuleEnabled) {
    return Response.json(
      { error: "The hidden demo module is disabled. Enable it first (Ctrl+Shift+D in the console)." },
      { status: 403 },
    );
  }

  const existing = await db.select({ id: demoRoster.id }).from(demoRoster).limit(1);
  if (existing.length === 0) {
    await db.insert(demoRoster).values(
      DEMO_ROSTER.map((entry) => ({ ...entry, roiW: 0.09, roiH: 0.16, enabled: true })),
    );
  }

  const rows = await db.select().from(demoRoster);
  await writeAudit(user.name, "platform.demo.roster_loaded", `${rows.length} seats`, "", "warning");
  return Response.json({ roster: rows, enabled: flagsRow.demoModuleEnabled });
}
