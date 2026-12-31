/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { db } from "@/db";
import { integrityManifest } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { PROTECTED_PATHS, recordTamper, sealIntegrity, verifyIntegrity } from "@/lib/integrity";

export const dynamic = "force-dynamic";

/** GET — verify every protected file against the sealed manifest. */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Administration layer required." }, { status: 403 });
  }

  const report = await verifyIntegrity();
  const sealed = await db.select().from(integrityManifest);

  if (report.tampered.length) {
    await recordTamper(user.name, report.tampered);
  }

  return Response.json({
    ok: report.ok,
    verifiedAt: report.verifiedAt,
    protectedFiles: PROTECTED_PATHS.length,
    sealedFiles: sealed.length,
    tampered: report.tampered,
    missing: report.missing.map((entry) => entry.path),
    entries: report.entries,
    lockdownRecommended: report.tampered.length > 0,
    message: report.ok
      ? "All protected files match their sealed hashes."
      : `${report.tampered.length} protected file(s) were modified after sealing. Safe lockdown recommended.`,
  });
}

/** POST — seal the current hashes as the trusted baseline. */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Administration layer required." }, { status: 403 });
  }

  const before = await verifyIntegrity();
  const result = await sealIntegrity(user.name);
  return Response.json({
    ...result,
    previouslyTampered: before.tampered.map((entry) => entry.path),
    message: `Sealed ${result.sealed} protected files as the new trusted baseline.`,
  });
}
