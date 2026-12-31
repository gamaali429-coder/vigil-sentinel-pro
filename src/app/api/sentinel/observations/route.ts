/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  acousticEvents,
  diningTables,
  humanProfiles,
  sceneReadings,
  speciesObservations,
} from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { MODEL_GATED_FIELDS } from "@/lib/profiling";
import { SPECIES_DOSSIERS } from "@/lib/scene";

export const dynamic = "force-dynamic";

/**
 * One endpoint for every observation family produced by the live pipeline:
 * human profiles (Section 5), acoustic events (7), species and unique
 * discoveries (8), dining timers (9) and scene/weather/flora readings (10).
 */

const profileSchema = z.object({
  cameraId: z.number().int().nullable().optional(),
  trackId: z.number().int().default(-1),
  subjectLabel: z.string().max(120).default("Unknown subject"),
  matchedIdentityId: z.number().int().nullable().optional(),
  role: z.string().max(40).default("visitor"),
  heightCm: z.number().min(0).max(260).default(0),
  heightFtIn: z.string().max(16).default(""),
  outfit: z.record(z.string(), z.unknown()).default({}),
  gait: z.record(z.string(), z.unknown()).default({}),
  /** Only values a bound model actually produced; anything else stays UNVERIFIED. */
  attributes: z.record(z.string(), z.string()).default({}),
  confidence: z.record(z.string(), z.number()).default({}),
  photo: z.string().max(3_000_000).nullable().optional(),
  sketch: z.string().max(3_000_000).nullable().optional(),
  photoSha256: z.string().max(64).default(""),
});

const acousticSchema = z.object({
  cameraId: z.number().int().nullable().optional(),
  category: z.string().max(32).default("unknown"),
  label: z.string().max(80).default(""),
  verdict: z.enum(["CONFIRMED", "PROBABLE", "UNVERIFIED"]).default("UNVERIFIED"),
  confidence: z.number().min(0).max(1).default(0),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("LOW"),
  rmsDb: z.number().default(0),
  peakDb: z.number().default(0),
  spectralCentroidHz: z.number().default(0),
  zeroCrossingRate: z.number().default(0),
  bandEnergies: z.record(z.string(), z.number()).default({}),
  transcript: z.string().max(4000).default(""),
  translation: z.string().max(4000).default(""),
  language: z.string().max(16).default(""),
  clip: z.string().max(3_000_000).nullable().optional(),
  clipSha256: z.string().max(64).default(""),
});

const speciesSchema = z.object({
  cameraId: z.number().int().nullable().optional(),
  taxon: z.string().max(120).default(""),
  confidence: z.number().min(0).max(1).default(0),
  verdict: z.enum(["CONFIRMED", "PROBABLE", "UNVERIFIED"]).default("UNVERIFIED"),
  uniqueDiscovery: z.boolean().default(false),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  environment: z.enum(["terrestrial", "aerial", "aquatic", "underwater"]).default("terrestrial"),
  photo: z.string().max(3_000_000).nullable().optional(),
  sketch: z.string().max(3_000_000).nullable().optional(),
  audioClip: z.string().max(3_000_000).nullable().optional(),
  photoSha256: z.string().max(64).default(""),
});

const diningSchema = z.object({
  cameraId: z.number().int().nullable().optional(),
  tableId: z.string().max(32).default("T-01"),
  seatId: z.string().max(32).default(""),
  state: z.enum(["FREE", "READY", "WAITING", "EATING", "IDLE", "CLEARING"]).default("FREE"),
  guests: z.number().int().min(0).max(40).default(0),
  waitingSeconds: z.number().int().min(0).default(0),
  diningSeconds: z.number().int().min(0).default(0),
  seatedAt: z.string().nullable().optional(),
  departedAt: z.string().nullable().optional(),
  waitThresholdSeconds: z.number().int().min(0).default(600),
  emergency: z.boolean().default(false),
  emergencyType: z.string().max(40).default(""),
});

const sceneSchema = z.object({
  cameraId: z.number().int().nullable().optional(),
  scene: z.string().max(40).default("unknown"),
  sceneConfidence: z.number().min(0).max(1).default(0),
  overrideMode: z.boolean().default(false),
  occupancyPct: z.number().min(0).max(100).default(0),
  occupancyState: z.enum(["EMPTY", "PARTIALLY_FULL", "FULL"]).default("EMPTY"),
  flowCount: z.number().int().min(0).default(0),
  dwellSeconds: z.record(z.string(), z.number()).default({}),
  weather: z.record(z.string(), z.unknown()).default({}),
  flora: z.record(z.string(), z.unknown()).default({}),
  traffic: z.record(z.string(), z.unknown()).default({}),
  movingStructures: z.record(z.string(), z.unknown()).default({}),
  ethics: z.record(z.string(), z.unknown()).default({}),
});

const envelope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("profile"), data: profileSchema }),
  z.object({ kind: z.literal("acoustic"), data: acousticSchema }),
  z.object({ kind: z.literal("species"), data: speciesSchema }),
  z.object({ kind: z.literal("dining"), data: diningSchema }),
  z.object({ kind: z.literal("scene"), data: sceneSchema }),
]);

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") ?? "all";
  const limit = Math.min(500, Number(url.searchParams.get("limit") ?? 40));
  const cameraId = Number(url.searchParams.get("cameraId"));

  const out: Record<string, unknown> = { kind, limits: limit };

  if (kind === "all" || kind === "profile") {
    out.profiles = await db.select({
      id: humanProfiles.id, trackId: humanProfiles.trackId,
      subjectLabel: humanProfiles.subjectLabel, role: humanProfiles.role,
      gender: humanProfiles.gender, ageGroup: humanProfiles.ageGroup,
      ageRange: humanProfiles.ageRange, heightCm: humanProfiles.heightCm,
      heightFtIn: humanProfiles.heightFtIn, outfit: humanProfiles.outfit,
      gait: humanProfiles.gait, glasses: humanProfiles.glasses,
      faceMask: humanProfiles.faceMask, photo: humanProfiles.photo,
      sketch: humanProfiles.sketch, unverified: humanProfiles.unverified,
      createdAt: humanProfiles.createdAt,
    }).from(humanProfiles).orderBy(desc(humanProfiles.id)).limit(limit);
  }
  if (kind === "all" || kind === "acoustic") {
    out.acoustic = await db.select().from(acousticEvents)
      .orderBy(desc(acousticEvents.id)).limit(limit);
  }
  if (kind === "all" || kind === "species") {
    out.species = await db.select().from(speciesObservations)
      .orderBy(desc(speciesObservations.id)).limit(limit);
  }
  if (kind === "all" || kind === "dining") {
    const tables = await db.select().from(diningTables)
      .orderBy(diningTables.tableId).limit(200);
    out.dining = Number.isFinite(cameraId) && cameraId > 0
      ? tables.filter((row) => row.cameraId === cameraId)
      : tables;
  }
  if (kind === "all" || kind === "scene") {
    out.scene = await db.select().from(sceneReadings)
      .orderBy(desc(sceneReadings.id)).limit(limit);
  }
  if (kind === "all") {
    const [uniqueRow] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(speciesObservations)
      .where(eq(speciesObservations.uniqueDiscovery, true));
    out.uniqueDiscoveries = Number(uniqueRow?.value ?? 0);
    out.knownTaxa = Object.keys(SPECIES_DOSSIERS).length;
  }

  return Response.json(out);
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "control.camera.start")) {
    return Response.json({ error: "Only View layer cannot write observations." }, { status: 403 });
  }

  const parsed = envelope.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid observation.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }

  const { kind, data } = parsed.data;

  if (kind === "profile") {
    // Demographic fields are only persisted when a model actually produced them;
    // anything else is stored as UNVERIFIED so no attribute is ever fabricated.
    const attributes = data.attributes as Record<string, string>;
    const confidence = data.confidence as Record<string, number>;
    const resolve = (field: string) => {
      const value = attributes[field];
      return value && (confidence[field] ?? 0) >= 0.55 ? value : "UNVERIFIED";
    };
    const unverified = MODEL_GATED_FIELDS.filter((field) => resolve(field) === "UNVERIFIED");

    const [row] = await db.insert(humanProfiles).values({
      cameraId: data.cameraId ?? null,
      trackId: data.trackId,
      subjectLabel: data.subjectLabel,
      matchedIdentityId: data.matchedIdentityId ?? null,
      role: data.role,
      gender: resolve("gender"),
      ageGroup: resolve("ageGroup"),
      ageRange: resolve("ageRange") === "UNVERIFIED" ? "" : resolve("ageRange"),
      heightCm: data.heightCm,
      heightFtIn: data.heightFtIn || "UNVERIFIED",
      outfit: data.outfit,
      eyeColor: resolve("eyeColor"),
      hairStyle: resolve("hairStyle"),
      faceShape: resolve("faceShape"),
      glasses: resolve("glasses"),
      faceMask: resolve("faceMask"),
      makeupCue: resolve("makeupCue"),
      lensCue: resolve("lensCue"),
      gait: data.gait,
      photo: data.photo ?? null,
      sketch: data.sketch ?? null,
      photoSha256: data.photoSha256,
      unverified,
      confidence,
      createdBy: user.name,
    }).returning();

    await writeAudit(user.name, "profile.create", row!.subjectLabel,
      `${unverified.length} field(s) awaiting a model`);
    return Response.json({ kind, record: row }, { status: 201 });
  }

  if (kind === "acoustic") {
    const [row] = await db.insert(acousticEvents).values({
      cameraId: data.cameraId ?? null,
      category: data.category, label: data.label, verdict: data.verdict,
      confidence: data.confidence, severity: data.severity,
      rmsDb: data.rmsDb, peakDb: data.peakDb,
      spectralCentroid: data.spectralCentroidHz,
      zeroCrossingRate: data.zeroCrossingRate,
      bandEnergies: data.bandEnergies,
      transcript: data.transcript, translation: data.translation, language: data.language,
      clip: data.clip ?? null, clipSha256: data.clipSha256,
    }).returning();
    if (data.severity === "CRITICAL") {
      await writeAudit(user.name, "acoustic.critical", data.label, `verdict ${data.verdict}`, "critical");
    }
    return Response.json({ kind, record: row }, { status: 201 });
  }

  if (kind === "species") {
    const dossier = SPECIES_DOSSIERS[data.taxon.toLowerCase()] ?? null;
    const [row] = await db.insert(speciesObservations).values({
      cameraId: data.cameraId ?? null,
      taxon: data.taxon,
      commonName: dossier?.commonName ?? `Not identified (${data.taxon || "no label"})`,
      scientificName: dossier?.scientificName ?? "",
      group: dossier?.group ?? "unknown",
      environment: dossier?.environment ?? data.environment,
      sizeClass: dossier?.sizeClass ?? "",
      habitat: dossier?.habitat ?? "",
      behaviour: dossier?.behaviour ?? "",
      confidence: data.confidence,
      verdict: data.verdict,
      uniqueDiscovery: data.uniqueDiscovery || !dossier,
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
      photo: data.photo ?? null,
      sketch: data.sketch ?? null,
      audioClip: data.audioClip ?? null,
      photoSha256: data.photoSha256,
    }).returning();
    if (row!.uniqueDiscovery) {
      await writeAudit(user.name, "species.unique_discovery", row!.commonName,
        "Saved with photo, sketch, audio and location for review", "warning");
    }
    return Response.json({ kind, record: row, dossier }, { status: 201 });
  }

  if (kind === "dining") {
    const [existing] = await db.select().from(diningTables)
      .where(eq(diningTables.tableId, data.tableId)).limit(1);
    if (existing) {
      const [row] = await db.update(diningTables).set({
        cameraId: data.cameraId ?? existing.cameraId,
        seatId: data.seatId || existing.seatId,
        state: data.state, guests: data.guests,
        waitingSeconds: data.waitingSeconds, diningSeconds: data.diningSeconds,
        seatedAt: data.seatedAt ? new Date(data.seatedAt) : existing.seatedAt,
        departedAt: data.departedAt ? new Date(data.departedAt) : existing.departedAt,
        waitThresholdSeconds: data.waitThresholdSeconds,
        emergency: data.emergency, emergencyType: data.emergencyType,
        updatedAt: new Date(),
      }).where(eq(diningTables.id, existing.id)).returning();
      if (data.emergency) {
        await writeAudit(user.name, "dining.emergency", data.tableId, data.emergencyType, "critical");
      }
      return Response.json({ kind, record: row });
    }
    const [row] = await db.insert(diningTables).values({
      cameraId: data.cameraId ?? null, tableId: data.tableId, seatId: data.seatId,
      state: data.state, guests: data.guests,
      waitingSeconds: data.waitingSeconds, diningSeconds: data.diningSeconds,
      seatedAt: data.seatedAt ? new Date(data.seatedAt) : null,
      departedAt: data.departedAt ? new Date(data.departedAt) : null,
      waitThresholdSeconds: data.waitThresholdSeconds,
      emergency: data.emergency, emergencyType: data.emergencyType,
    }).returning();
    return Response.json({ kind, record: row }, { status: 201 });
  }

  const [row] = await db.insert(sceneReadings).values({
    cameraId: data.cameraId ?? null,
    scene: data.scene, sceneConfidence: data.sceneConfidence,
    overrideMode: data.overrideMode,
    occupancyPct: data.occupancyPct, occupancyState: data.occupancyState,
    flowCount: data.flowCount, dwellSeconds: data.dwellSeconds,
    weather: data.weather, flora: data.flora, traffic: data.traffic,
    movingStructures: data.movingStructures, ethics: data.ethics,
  }).returning();
  return Response.json({ kind, record: row }, { status: 201 });
}

/**
 * DELETE — permanent removal of one stored observation.
 *
 * Nothing in this system is auto-purged: records are kept until an operator
 * deletes them here. Deletion is attributed in the audit log.
 */
export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json(
      { error: "Only the Administration layer can permanently delete stored records." },
      { status: 403 },
    );
  }

  const url = new URL(request.url);
  const kind = url.searchParams.get("kind") ?? "";
  const id = Number(url.searchParams.get("id"));
  if (!Number.isFinite(id)) return Response.json({ error: "id is required" }, { status: 400 });

  const table = {
    profile: humanProfiles,
    acoustic: acousticEvents,
    species: speciesObservations,
    dining: diningTables,
    scene: sceneReadings,
  }[kind];
  if (!table) {
    return Response.json({ error: "kind must be profile, acoustic, species, dining or scene." }, { status: 400 });
  }

  const [removed] = await db.delete(table).where(eq(table.id, id)).returning();
  if (!removed) return Response.json({ error: "Record not found" }, { status: 404 });

  await writeAudit(user.name, `observations.delete.${kind}`, String(id), "Permanently deleted");
  return Response.json({ ok: true, kind, id });
}

/** DELETE all observations of one kind — explicit, audited, never automatic. */
export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "admin.security")) {
    return Response.json({ error: "Only the Administration layer can clear stored records." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as { kind?: string };
  const kind = String(body.kind ?? "");
  const table = {
    profile: humanProfiles,
    acoustic: acousticEvents,
    species: speciesObservations,
    dining: diningTables,
    scene: sceneReadings,
  }[kind];
  if (!table) return Response.json({ error: "Unknown record kind." }, { status: 400 });

  const removed = await db.delete(table).returning();
  await writeAudit(user.name, `observations.clear.${kind}`, `${removed.length} records`, "Permanently deleted", "warning");
  return Response.json({ ok: true, kind, deleted: removed.length });
}
