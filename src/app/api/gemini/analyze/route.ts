/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { z } from "zod";
import {
  attendanceDailyLogs,
  db,
  detectedInventory,
  incidents,
  knowledgeChunks,
  semanticAlerts,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { getAiRouterStatus, runFreeAiRouter, type FreeAiProviderId } from "@/lib/ai-router";
import { requireAuth, requireCapability, writeAudit } from "@/lib/auth";
import { computeComplianceAnalytics } from "@/lib/compliance-analytics";
import { extractClientIp, guardPromptAndRAG, inspectIncomingRequest } from "@/lib/cyber-shield";
import { getFlagMap } from "@/lib/feature-flags";
import { executeReadOnlyAnalystTools, retrieveHybridRag } from "@/lib/hybrid-rag";

export const dynamic = "force-dynamic";

const analyzeSchema = z.object({
  mode: z.enum(["query", "report", "alert"]).default("query"),
  question: z.string().trim().max(1500).optional(),
  provider: z
    .enum(["auto", "gemini", "openrouter", "groq", "cerebras", "mistral", "github", "ollama"])
    .optional()
    .default("auto"),
  powerMode: z.enum(["flagship", "balanced"]).optional().default("flagship"),
});

/** GET — Status of all 7 Free AI providers, cooldowns, privacy mode, and recent analyst logs. */
export async function GET() {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const [routerStatus, alerts] = await Promise.all([
      getAiRouterStatus(),
      db.select().from(semanticAlerts).orderBy(desc(semanticAlerts.createdAt)).limit(40),
    ]);

    return NextResponse.json({
      ...routerStatus,
      alerts,
    });
  } catch (err) {
    console.error("GET /api/gemini/analyze failed:", err);
    return NextResponse.json({ error: "Failed to load 7-provider AI router status." }, { status: 500 });
  }
}

/**
 * POST — 7-Provider 100% Free AI Auto-Failover Analyst grounded across ALL 5 live feeds:
 *   1. Recent Incidents (PPE, Traffic, Chemical, Animal, Hazards)
 *   2. Live Track-Deduplicated Rule Compliance % (`compliance_events`)
 *   3. Pro Attendance Come/Out, Late & Absent Logs (`attendance_daily_logs`)
 *   4. Verified Electronics & Asset Inventory (`detected_inventory`)
 *   5. Approved SOPs, MSDS & Safety Manuals (`knowledge_chunks` RAG)
 */
export async function POST(request: Request) {
  try {
    await ensureSeeded();
    const gate = await requireCapability("gemini.query");
    if ("response" in gate) return gate.response;

    const rawText = await request.text();
    const wafGuard = await inspectIncomingRequest(request, { rawBody: rawText, role: gate.user.role });
    if (!wafGuard.allowed) {
      return NextResponse.json({ error: wafGuard.reason }, { status: wafGuard.status });
    }

    let rawJson: unknown = {};
    try {
      rawJson = rawText ? JSON.parse(rawText) : {};
    } catch {
      return NextResponse.json({ error: "Malformed JSON." }, { status: 400 });
    }

    const parsed = analyzeSchema.safeParse(rawJson);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid AI query payload." }, { status: 400 });
    }

    const flags = await getFlagMap();
    const includeRag = flags.rag_knowledge_injection !== false;

    const [compliance, incidentRows, attendanceRows, inventoryRows, ragRows] = await Promise.all([
      computeComplianceAnalytics("daily"),
      db.select().from(incidents).orderBy(desc(incidents.createdAt)).limit(25),
      db.select().from(attendanceDailyLogs).orderBy(desc(attendanceDailyLogs.updatedAt)).limit(40),
      db.select().from(detectedInventory).orderBy(desc(detectedInventory.detectedAt)).limit(40),
      includeRag
        ? db.select().from(knowledgeChunks).orderBy(desc(knowledgeChunks.createdAt)).limit(12)
        : Promise.resolve([]),
    ]);

    const groundedPayload = {
      masterSafetyScorePct: compliance.masterSafetyScorePct,
      masterRiskGrade: compliance.masterRiskGrade,
      overallHazardFreePct: compliance.overallHazardFreePct,
      domainCompliancePct: compliance.domains.map((d) => ({
        domain: d.label,
        compliancePct: d.compliancePct,
        hazardFreePct: d.hazardFreePct,
        compliantTracks: d.compliantTracks,
        violatingTracks: d.violatingTracks,
        grade: d.grade,
      })),
      missingGearBreakdown: compliance.missingGearBreakdown.slice(0, 10),
      activeHazards: compliance.activeHazards.slice(0, 8),
      recentIncidents: incidentRows.slice(0, 15).map((i) => ({
        code: i.incidentCode,
        title: i.title,
        severity: i.severity,
        violationType: i.violationType,
        camera: i.cameraName,
        plate: i.licensePlate,
        at: i.createdAt.toISOString(),
      })),
      attendanceLogs: attendanceRows.slice(0, 20).map((a) => ({
        code: a.studentCode,
        name: a.studentName,
        department: a.department,
        date: a.dateKey,
        status: a.status,
        lateMinutes: a.lateMinutes,
        durationMinutes: a.durationMinutes,
      })),
      inventorySummary: inventoryRows.slice(0, 20).map((i) => ({
        label: i.label,
        category: i.category,
        camera: i.cameraName,
        confidence: i.confidence,
      })),
      trainedSopKnowledge: ragRows.map((c) => ({
        title: c.title,
        excerpt: c.content.slice(0, 600),
      })),
    };

    const rawQuestion =
      parsed.data.question?.trim() ||
      (parsed.data.mode === "report"
        ? "Generate a concise Executive Compliance, Hazard, Attendance & Security Report."
        : "Summarize current compliance percentages, missing PPE/hazards, and immediate actions.");

    // OWASP LLM01:2026 Prompt Injection & Indirect RAG Poisoning Firewall
    const promptCheck = await guardPromptAndRAG(
      rawQuestion,
      ragRows.map((c) => c.content.slice(0, 600)),
      extractClientIp(request),
    );
    if (!promptCheck.safe) {
      return NextResponse.json({ error: promptCheck.reason }, { status: 403 });
    }

    const question = promptCheck.sanitizedPrompt;
    const hybridCitations = includeRag ? retrieveHybridRag(question, ragRows, 8) : [];
    const { toolsInvoked, toolContext } = await executeReadOnlyAnalystTools(question);
    groundedPayload.trainedSopKnowledge = hybridCitations.map((c) => ({
      title: `${c.title} (${c.sourceFile}#${c.chunkIndex})`,
      excerpt: c.excerpt,
    }));
    (groundedPayload as Record<string, unknown>).liveToolOutputs = toolContext;

    const systemPrompt =
      "You are Vigil Sentinel Pro AI Security & Compliance Analyst. Ground every answer strictly in the provided live JSON telemetry (Master Safety Score %, domain compliance %, missing PPE/hazards, attendance Come/Out logs, electronics inventory, and trained SOPs). Give exact numbers and percentages. Never invent records.";

    const userPrompt = `Mode: ${parsed.data.mode.toUpperCase()}\nQuestion: ${question}\n\nLive System Telemetry (JSON):\n${JSON.stringify(groundedPayload, null, 2)}`;

    const fallbackText = [
      `[Deterministic Offline Summary — add any of the 7 free AI keys in .env or run Local Ollama]`,
      `• Master Site Safety Score: ${compliance.masterSafetyScorePct}% (${compliance.masterRiskGrade}) · Hazard-Free: ${compliance.overallHazardFreePct}%`,
      ...compliance.domains.map(
        (d) =>
          `• ${d.label}: ${d.compliancePct}% compliant (${d.compliantTracks}/${d.totalTracks} tracks, ${d.violatingTracks} violations)`,
      ),
      compliance.missingGearBreakdown.length > 0
        ? `• Top Missing Gear / Hazards: ${compliance.missingGearBreakdown.slice(0, 5).map((m) => `${m.item} (${m.missingRatePct}% missing)`).join(", ")}`
        : "• Missing Gear / Hazards: 0 missing items recorded in window.",
      `• Attendance Logs: ${attendanceRows.length} records (${attendanceRows.filter((a) => a.status === "LATE").length} late, ${attendanceRows.filter((a) => a.status === "ABSENT").length} absent).`,
      `• Inventory & Incidents: ${inventoryRows.length} items detected · ${incidentRows.length} incidents logged.`,
    ].join("\n");

    const aiRes = await runFreeAiRouter({
      preferredProvider: parsed.data.provider as FreeAiProviderId,
      powerMode: parsed.data.powerMode,
      systemPrompt,
      userPrompt,
      fallbackText,
    });

    const title =
      parsed.data.mode === "report"
        ? `Executive Safety & Compliance Report (${new Date().toLocaleDateString()})`
        : parsed.data.mode === "alert"
        ? `Semantic Alert — ${compliance.masterRiskGrade} (${compliance.masterSafetyScorePct}%)`
        : question.slice(0, 140);

    const [saved] = await db
      .insert(semanticAlerts)
      .values({
        kind: parsed.data.mode,
        severity: compliance.masterSafetyScorePct < 70 ? "CRITICAL" : compliance.masterSafetyScorePct < 85 ? "HIGH" : "INFO",
        title,
        summary: aiRes.text,
        prompt: question,
        modelUsed: `${aiRes.provider} (${aiRes.model}) · ${aiRes.latencyMs}ms`,
        rawContextJson: {
          provider: aiRes.provider,
          model: aiRes.model,
          latencyMs: aiRes.latencyMs,
          fallbackUsed: aiRes.fallbackUsed,
          masterSafetyScorePct: compliance.masterSafetyScorePct,
        },
        createdBy: gate.user.name,
      })
      .returning();

    await writeAudit(
      gate.user.name,
      `ai_router.${parsed.data.mode}`,
      aiRes.provider,
      `${aiRes.model} in ${aiRes.latencyMs}ms`,
      "info",
    );

    return NextResponse.json({
      alert: saved,
      provider: aiRes.provider,
      model: aiRes.model,
      latencyMs: aiRes.latencyMs,
      liveAi: aiRes.ok,
      privacyLocalOnly: aiRes.privacyLocalOnly,
      attempted: aiRes.attempted,
      citations: hybridCitations,
      toolsInvoked,
    });
  } catch (err) {
    console.error("POST /api/gemini/analyze failed:", err);
    return NextResponse.json({ error: "7-Provider AI analysis failed." }, { status: 500 });
  }
}
