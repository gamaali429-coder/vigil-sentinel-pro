/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq, ilike, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { identityVault, vaultAccessLog } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { mapRecord, parseCsv, sealProfile, vaultStatus, type VaultProfile } from "@/lib/vault";

export const dynamic = "force-dynamic";

const importSchema = z.object({
  format: z.enum(["csv", "json"]).default("csv"),
  /** Raw CSV text or a JSON array of records. */
  payload: z.string().min(2).max(4_000_000),
  organisation: z.string().max(160).default(""),
  source: z.string().max(240).default("manual paste"),
  seatMap: z.record(z.string(), z.string()).optional(),
});

const singleSchema = z.object({
  externalId: z.string().min(1).max(64),
  label: z.string().max(160).default(""),
  kind: z.string().max(32).default("person"),
  seatId: z.string().max(16).optional(),
  profile: z.record(z.string(), z.unknown()),
});

/** GET — list vault metadata. Never returns plaintext; admins only. */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "vault.read")) {
    return Response.json(
      { error: "Only the Administration layer can read the identity vault." },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim() ?? "";
  const workspace = url.searchParams.get("workspace") ?? "default";
  const limit = Math.min(500, Number(url.searchParams.get("limit") ?? 200));

  const filter = query
    ? or(ilike(identityVault.label, `%${query}%`), ilike(identityVault.externalId, `%${query}%`))
    : eq(identityVault.workspaceId, workspace);

  const rows = await db
    .select({
      id: identityVault.id,
      externalId: identityVault.externalId,
      label: identityVault.label,
      kind: identityVault.kind,
      organisation: identityVault.organisation,
      workspaceId: identityVault.workspaceId,
      seatId: identityVault.seatId,
      plaintextSha256: identityVault.plaintextSha256,
      importedFrom: identityVault.importedFrom,
      createdBy: identityVault.createdBy,
      createdAt: identityVault.createdAt,
      hasPhoto: sql<boolean>`(${identityVault.photoCipher} is not null)`,
    })
    .from(identityVault)
    .where(filter)
    .orderBy(desc(identityVault.id))
    .limit(limit);

  const [countRow] = await db.select({ value: sql<number>`count(*)::int` }).from(identityVault);

  await db.insert(vaultAccessLog).values({
    actor: user.name,
    action: "vault.list",
    detail: `${rows.length} of ${countRow?.value ?? 0} records (metadata only)`,
  });

  return Response.json({
    records: rows,
    total: Number(countRow?.value ?? 0),
    vault: vaultStatus(),
    // Plaintext is only ever released one record at a time, audited.
    disclosure: "Profile contents are encrypted with AES-256-GCM and released per record on request.",
  });
}

/** POST — import a roster (CSV or JSON) into the encrypted vault. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "vault.import")) {
    return Response.json({ error: "Only the Administration layer can import identities." }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const parsed = importSchema.safeParse(body);

  if (parsed.success) {
    const records =
      parsed.data.format === "csv"
        ? parseCsv(parsed.data.payload)
        : (JSON.parse(parsed.data.payload) as Record<string, unknown>[]);

    if (!Array.isArray(records) || records.length === 0) {
      return Response.json({ error: "No records found in that file." }, { status: 400 });
    }

    let stored = 0;
    const skipped: string[] = [];
    for (const record of records.slice(0, 5000)) {
      const profile = mapRecord(record as Record<string, unknown>);
      const label = profile.fullName || profile.email || "";
      const externalId =
        profile.externalId || (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 48) : "");
      if (!label && !externalId) {
        skipped.push("record with no name or id");
        continue;
      }
      const seatId = profile.seatId ?? (parsed.data.seatMap?.[externalId] || null);
      const sealed = sealProfile(profile);
      await db.insert(identityVault).values({
        externalId: externalId || `auto-${Date.now()}-${stored}`,
        label: label.slice(0, 160),
        kind: (profile.role || "person").slice(0, 32),
        organisation: (profile.organisation || parsed.data.organisation).slice(0, 160),
        workspaceId: "default",
        seatId,
        cipher: sealed.cipher,
        iv: sealed.iv,
        tag: sealed.tag,
        plaintextSha256: sealed.sha256,
        importedFrom: parsed.data.source.slice(0, 240),
        createdBy: user.name,
      });
      stored += 1;
    }

    await writeAudit(user.name, "vault.import", parsed.data.source, `${stored} identities sealed`);
    return Response.json({ ok: true, stored, skipped: skipped.slice(0, 5), vault: vaultStatus() }, { status: 201 });
  }

  // Otherwise expect a single explicit record.
  const single = singleSchema.safeParse(body);
  if (!single.success) {
    return Response.json(
      { error: "Send CSV/JSON bulk import, or a single record with externalId + profile." },
      { status: 400 },
    );
  }

  const profile = mapRecord(single.data.profile as Record<string, unknown>);
  const sealed = sealProfile(profile);
  const [row] = await db
    .insert(identityVault)
    .values({
      externalId: single.data.externalId,
      label: single.data.label || profile.fullName || "",
      kind: single.data.kind,
      organisation: profile.organisation ?? "",
      workspaceId: "default",
      seatId: single.data.seatId ?? profile.seatId ?? null,
      cipher: sealed.cipher,
      iv: sealed.iv,
      tag: sealed.tag,
      plaintextSha256: sealed.sha256,
      importedFrom: "manual entry",
      createdBy: user.name,
    })
    .returning();

  await writeAudit(user.name, "vault.create", row.externalId, "identity sealed");
  return Response.json({ ok: true, id: row.id, externalId: row.externalId }, { status: 201 });
}

/** PUT — decrypt one record. Audited individually: this is the sensitive path. */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "vault.read")) {
    return Response.json({ error: "Only the Administration layer can decrypt identities." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { id?: number; reason?: string };
  const id = Number(body.id);
  if (!Number.isFinite(id)) return Response.json({ error: "id is required" }, { status: 400 });

  const [row] = await db.select().from(identityVault).where(eq(identityVault.id, id)).limit(1);
  if (!row) return Response.json({ error: "Record not found" }, { status: 404 });

  const { openProfile, verifyIntegrity } = await import("@/lib/vault");
  const intact = verifyIntegrity(
    { cipher: row.cipher, iv: row.iv, tag: row.tag },
    row.plaintextSha256,
  );
  if (!intact) {
    await db.insert(vaultAccessLog).values({
      identityId: row.id,
      actor: user.name,
      action: "vault.tamper_detected",
      detail: "Integrity check failed — ciphertext or tag was modified.",
    });
    await writeAudit(user.name, "vault.tamper", row.externalId, "integrity check failed", "critical");
    return Response.json(
      { error: "Integrity check failed for this record. It was modified after sealing and is now locked." },
      { status: 409 },
    );
  }

  const profile: VaultProfile | null = openProfile({ cipher: row.cipher, iv: row.iv, tag: row.tag });
  await db.insert(vaultAccessLog).values({
    identityId: row.id,
    actor: user.name,
    action: "vault.decrypt",
    detail: String(body.reason ?? "unspecified").slice(0, 200),
  });
  await writeAudit(user.name, "vault.decrypt", row.externalId, String(body.reason ?? ""));

  return Response.json({ record: { ...row, profile }, integrity: "verified" });
}
