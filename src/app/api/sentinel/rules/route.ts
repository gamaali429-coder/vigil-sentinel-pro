/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { complianceEvents, db, eventCaptures } from "@/db";
import { sentinelRules } from "@/db/schema";
import { getCurrentUser, writeAudit } from "@/lib/auth";
import { can } from "@/lib/rbac";
import {
  DEFAULT_THRESHOLDS,
  RULE_VOCABULARY_SIZE,
  embedText,
  matchRules,
  parseRule,
  type RuleThresholds,
} from "@/lib/rules/engine";

export const dynamic = "force-dynamic";

const MAX_IMAGES = 12;
const MAX_IMAGE_BYTES = 900_000;

const ruleSchema = z.object({
  title: z.string().min(2).max(200),
  body: z.string().max(20_000).default(""),
  kind: z.enum(["text", "policy", "visual"]).default("text"),
  scope: z.string().max(120).default("global"),
  zoneName: z.string().max(120).optional(),
  mode: z
    .enum(["ALL_ENFORCEMENT", "ROAD_ENFORCEMENT", "CONSTRUCTION_PPE", "OMNI_WORLD_PF"])
    .optional(),
  /** Reference photos uploaded together with the text (multi-image rules). */
  images: z.array(z.string().max(MAX_IMAGE_BYTES)).max(MAX_IMAGES).default([]),
  /** Manual overrides win over the parser's self-configuration. */
  violationType: z.string().max(64).optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  polarity: z.enum(["violation", "ethical", "neutral"]).optional(),
  weight: z.number().min(0.5).max(10).optional().default(2.0),
  // zod v4: `.partial()` is a method on the object schema, not a wrapper.
  thresholds: z.object({
    dwellSeconds: z.number().min(0).max(86_400),
    minConfidence: z.number().min(0).max(1),
    minSubjects: z.number().int().min(1).max(100),
    speedKmh: z.number().min(0).max(400),
    occupancyPct: z.number().min(0).max(100),
    cooldownSeconds: z.number().min(0).max(86_400),
    alertChannel: z.enum(["screen", "sound", "notification", "all"]),
  }).partial().optional(),
  enabled: z.boolean().default(true),
});

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const url = new URL(request.url);
  const scope = url.searchParams.get("scope");
  const enabled = url.searchParams.get("enabled");
  const limit = Math.min(2000, Number(url.searchParams.get("limit") ?? 500));

  const filters = [];
  if (scope) filters.push(eq(sentinelRules.scope, scope));
  if (enabled === "true") filters.push(eq(sentinelRules.enabled, true));

  const rows = await db
    .select()
    .from(sentinelRules)
    .where(filters.length ? sql`${sql.join(filters, sql` and `)}` : undefined)
    .orderBy(desc(sentinelRules.updatedAt))
    .limit(limit);

  const [countRow] = await db.select({ value: sql<number>`count(*)::int` }).from(sentinelRules);

  const includeCompliance = url.searchParams.get("includeCompliance") === "1";
  let compliance: Record<string, unknown> | undefined;
  if (includeCompliance) {
    const [events, possibleViolations] = await Promise.all([
      db.select().from(complianceEvents).orderBy(desc(complianceEvents.createdAt)).limit(500),
      db.select().from(eventCaptures).orderBy(desc(eventCaptures.createdAt)).limit(100),
    ]);

    const perRule = rows.map((rule) => {
      const ruleEvents = events.filter(
        (ev) =>
          ev.ruleCode.toLowerCase() === (rule.violationType || "").toLowerCase() ||
          ev.domain.toLowerCase() === (rule.mode || "").toLowerCase(),
      );
      const compliant = ruleEvents.filter((ev) => ev.isCompliant).length;
      const breaks = ruleEvents.length - compliant;
      const weight = Number(rule.weight || (rule.polarity === "violation" ? 2.5 : 1.0));
      const weightedDenom = compliant + breaks * weight;
      const pct = weightedDenom === 0 ? 100 : Number(((compliant / weightedDenom) * 100).toFixed(1));
      return {
        ruleId: rule.id,
        title: rule.title,
        violationType: rule.violationType,
        weight,
        checkedCount: ruleEvents.length,
        compliantCount: compliant,
        possibleViolationCount: breaks,
        compliancePct: pct,
      };
    });

    const camMap = new Map<string, { compliant: number; breaks: number; weightSum: number }>();
    for (const ev of events) {
      const cur = camMap.get(ev.cameraName) ?? { compliant: 0, breaks: 0, weightSum: 0 };
      const w = ev.isCompliant ? 1.0 : 2.5; // Possible rule breaks weighted higher
      if (ev.isCompliant) cur.compliant += 1;
      else cur.breaks += 1;
      cur.weightSum += w;
      camMap.set(ev.cameraName, cur);
    }
    const perCamera = Array.from(camMap.entries()).map(([cameraName, stat]) => ({
      cameraName,
      compliantCount: stat.compliant,
      possibleViolationCount: stat.breaks,
      compliancePct: stat.weightSum === 0 ? 100 : Number(((stat.compliant / stat.weightSum) * 100).toFixed(1)),
    }));

    const totalCompliant = events.filter((e) => e.isCompliant).length;
    const totalBreaks = events.length - totalCompliant;
    const overallDenom = totalCompliant + totalBreaks * 2.5;
    const overallPct = overallDenom === 0 ? 100 : Number(((totalCompliant / overallDenom) * 100).toFixed(1));

    const reviewerQueue = possibleViolations
      .filter((c) => c.eventType === "possible_violation")
      .map((c) => ({
        id: c.id,
        eventUid: c.eventUid,
        label: "Possible violation — needs review",
        cameraName: c.cameraName,
        location: c.location,
        personName: c.personName,
        confidence: c.confidence,
        reviewStatus: c.reviewStatus,
        reviewNotes: c.reviewNotes,
        createdAt: c.createdAt.toISOString(),
        shotsJson: c.shotsJson,
      }));

    compliance = {
      overallPct,
      breakWeight: 2.5,
      perRule,
      perCamera,
      reviewerQueue,
      wordingPolicy: "Non-accusatory: all rule breaks are labelled 'Possible violation — needs review'.",
    };
  }

  return Response.json({
    rules: rows,
    total: Number(countRow?.value ?? 0),
    vocabularySize: RULE_VOCABULARY_SIZE,
    embeddingDimensions: embedText("calibration probe").length,
    ...(compliance ? { compliance } : {}),
  });
}

/**
 * POST — create a rule. The engine parses it, self-configures thresholds, maps
 * it to a mode/zone and stores a semantic embedding. Manual fields override the
 * parser, and `dryRun` previews the self-configuration without storing.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "control.rules")) {
    return Response.json(
      { error: "Only the Administration or Only Control layer can create rules." },
      { status: 403 },
    );
  }

  const parsed = ruleSchema.safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) {
    return Response.json(
      { error: "Invalid rule.", details: parsed.error.flatten().fieldErrors },
      { status: 400 },
    );
  }
  const input = parsed.data;

  // Autonomous self-configuration from the regulation text.
  const analysis = parseRule(input.title, input.body, input.images.length);
  const thresholds: RuleThresholds = { ...DEFAULT_THRESHOLDS, ...analysis.thresholds, ...input.thresholds };

  const row = {
    title: input.title,
    body: input.body,
    kind: input.kind,
    scope: input.scope,
    zoneName: input.zoneName || analysis.zoneHint,
    mode: input.mode ?? analysis.mode,
    violationType: input.violationType || analysis.violationType,
    severity: input.severity ?? analysis.severity,
    polarity: input.polarity ?? analysis.polarity,
    weight: input.weight ?? (input.polarity === "violation" ? 2.5 : 1.5),
    thresholds,
    images: input.images,
    embedding: embedText(`${input.title} ${input.body}`),
    autoConfigured: !input.thresholds && !input.violationType,
    parseNotes: analysis.notes.join(" · "),
    enabled: input.enabled,
    createdBy: user.name,
  };

  if (new URL(request.url).searchParams.get("dryRun") === "1") {
    return Response.json({ dryRun: true, analysis, thresholds, embeddingDimensions: row.embedding.length });
  }

  const [created] = await db.insert(sentinelRules).values(row).returning();
  await writeAudit(user.name, "rules.create", created!.title,
    `${created!.violationType} · ${created!.severity} · ${analysis.notes.length} auto-config notes`);

  return Response.json({ rule: created, analysis }, { status: 201 });
}

export async function PATCH(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "control.rules")) {
    return Response.json({ error: "Only the Administration or Only Control layer can edit rules." }, { status: 403 });
  }

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown> & { id?: number };
  const id = Number(body.id);
  if (!Number.isFinite(id)) return Response.json({ error: "id is required" }, { status: 400 });

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  for (const key of ["title", "body", "scope", "zoneName", "mode", "violationType", "severity", "polarity"] as const) {
    if (typeof body[key] === "string") patch[key] = body[key];
  }
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body.weight === "number" && body.weight >= 0.5 && body.weight <= 10) patch.weight = body.weight;
  if (body.thresholds && typeof body.thresholds === "object") {
    patch.thresholds = { ...DEFAULT_THRESHOLDS, ...(body.thresholds as Partial<RuleThresholds>) };
  }
  if (Array.isArray(body.images)) patch.images = body.images.slice(0, MAX_IMAGES);
  if (typeof body.title === "string" || typeof body.body === "string") {
    const [current] = await db.select().from(sentinelRules).where(eq(sentinelRules.id, id)).limit(1);
    if (current) {
      const text = `${(body.title as string) ?? current.title} ${(body.body as string) ?? current.body}`;
      patch.embedding = embedText(text);
      patch.parseNotes = parseRule(String(body.title ?? current.title), String(body.body ?? current.body),
        Array.isArray(body.images) ? body.images.length : (current.images as string[]).length).notes.join(" · ");
    }
  }

  const [updated] = await db.update(sentinelRules).set(patch).where(eq(sentinelRules.id, id)).returning();
  if (!updated) return Response.json({ error: "Rule not found" }, { status: 404 });
  await writeAudit(user.name, "rules.update", updated.title, updated.enabled ? "enabled" : "disabled");
  return Response.json({ rule: updated });
}

export async function DELETE(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  if (!can(user.role, "control.rules")) {
    return Response.json({ error: "Only the Administration or Only Control layer can delete rules." }, { status: 403 });
  }
  const id = Number(new URL(request.url).searchParams.get("id"));
  const [removed] = await db.delete(sentinelRules).where(eq(sentinelRules.id, id)).returning();
  if (!removed) return Response.json({ error: "Rule not found" }, { status: 404 });
  await writeAudit(user.name, "rules.delete", removed.title, "");
  return Response.json({ ok: true });
}

/**
 * PUT — evaluate the rule base against a live detection context.
 * This is what turns an English regulation into an alert with no code change.
 */
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as {
    labels?: string[];
    text?: string;
    zone?: string;
    mode?: string;
    speedKmh?: number;
    occupancyPct?: number;
    dwellSeconds?: number;
    subjectCount?: number;
    limit?: number;
  };

  const rows = await db.select().from(sentinelRules).where(eq(sentinelRules.enabled, true)).limit(5000);
  const matches = matchRules(
    rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      violationType: row.violationType,
      severity: row.severity,
      mode: row.mode,
      zoneName: row.zoneName,
      thresholds: (row.thresholds as RuleThresholds) ?? DEFAULT_THRESHOLDS,
      embedding: (row.embedding as number[]) ?? [],
      enabled: row.enabled,
    })),
    {
      labels: body.labels ?? [],
      text: body.text,
      zone: body.zone,
      mode: body.mode,
      speedKmh: body.speedKmh,
      occupancyPct: body.occupancyPct,
      dwellSeconds: body.dwellSeconds,
      subjectCount: body.subjectCount,
    },
    body.limit ?? 12,
  );

  return Response.json({
    matched: matches.length,
    evaluated: rows.length,
    results: matches.map((match) => ({
      id: match.rule.id,
      title: match.rule.title,
      violationType: match.rule.violationType,
      severity: match.rule.severity,
      score: match.score,
      reasons: match.reasons,
      thresholds: match.rule.thresholds,
    })),
  });
}
