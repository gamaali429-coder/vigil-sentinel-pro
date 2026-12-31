/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
/**
 * Hybrid BM25 + Dense Token-Vector RRF RAG & Sandboxed Read-Only Tool-Calling Engine
 * Upgrades Own AI / 7-Provider Analyst from basic prompt slicing into a citation-backed agent.
 */

import { desc } from "drizzle-orm";
import { attendanceDailyLogs, complianceEvents, cyberBlockedIps, cyberEvents, db, soundEvents, type KnowledgeChunkRow } from "@/db";
import { computeComplianceAnalytics } from "@/lib/compliance-analytics";
import { generate10xPredictions } from "@/lib/predictive-engine";

export interface HybridCitation {
  sourceFile: string;
  title: string;
  chunkIndex: number;
  score: number;
  excerpt: string;
}

function tokenize(text: string): string[] {
  return (text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Reciprocal Rank Fusion (RRF) combining BM25 lexical matching + cosine token-vector similarity.
 */
export function retrieveHybridRag(query: string, chunks: KnowledgeChunkRow[], topK = 8): HybridCitation[] {
  if (!chunks.length) return [];
  const qToks = tokenize(query);
  if (!qToks.length) {
    return chunks.slice(0, topK).map((c) => ({
      sourceFile: c.sourceFile,
      title: c.title,
      chunkIndex: c.chunkIndex,
      score: 0.5,
      excerpt: c.content.slice(0, 500),
    }));
  }

  const N = chunks.length;
  const docToks = chunks.map((c) => tokenize(`${c.title} ${c.content}`));
  const avgLen = docToks.reduce((s, d) => s + d.length, 0) / Math.max(1, N);

  const df = new Map<string, number>();
  for (const toks of docToks) {
    for (const t of new Set(toks)) df.set(t, (df.get(t) ?? 0) + 1);
  }

  // 1. BM25 lexical scores
  const k1 = 1.5;
  const b = 0.75;
  const bm25Scores = docToks.map((toks) => {
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    let score = 0;
    for (const qt of qToks) {
      const f = tf.get(qt) ?? 0;
      if (!f) continue;
      const docFreq = df.get(qt) ?? 1;
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (toks.length / Math.max(1, avgLen)))));
    }
    return score;
  });

  // 2. Dense TF-weighted cosine similarity proxy
  const qSet = new Set(qToks);
  const denseScores = docToks.map((toks) => {
    if (!toks.length) return 0;
    let inter = 0;
    for (const t of new Set(toks)) if (qSet.has(t)) inter += 1;
    return inter / Math.sqrt(qSet.size * new Set(toks).size);
  });

  const rankOrder = (arr: number[]) =>
    arr
      .map((val, idx) => ({ val, idx }))
      .sort((a, b) => b.val - a.val)
      .reduce((acc, item, rank) => {
        acc[item.idx] = rank + 1;
        return acc;
      }, new Array<number>(arr.length).fill(arr.length));

  const rBm25 = rankOrder(bm25Scores);
  const rDense = rankOrder(denseScores);
  const qLower = query.toLowerCase().trim();

  return chunks
    .map((c, i) => {
      const rrf = 1 / (60 + rBm25[i]!) + 1 / (60 + rDense[i]!);
      const phraseBoost = c.content.toLowerCase().includes(qLower) ? 0.012 : 0;
      return {
        sourceFile: c.sourceFile,
        title: c.title,
        chunkIndex: c.chunkIndex,
        score: Number((rrf + phraseBoost).toFixed(5)),
        excerpt: c.content.slice(0, 500),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/**
 * Sandboxed read-only tool-calling layer returning live database metrics based on user intent.
 */
export async function executeReadOnlyAnalystTools(question: string): Promise<{
  toolsInvoked: string[];
  toolContext: Record<string, unknown>;
}> {
  const q = (question || "").toLowerCase();
  const toolsInvoked: string[] = [];
  const toolContext: Record<string, unknown> = {};

  if (/(compliance|ppe|helmet|vest|hazard|score|safety|traffic|chemical|animal)/.test(q) || !q) {
    toolsInvoked.push("query_live_compliance");
    const c = await computeComplianceAnalytics("daily");
    toolContext.liveCompliance = {
      masterSafetyScorePct: c.masterSafetyScorePct,
      masterRiskGrade: c.masterRiskGrade,
      domains: c.domains.map((d) => ({ domain: d.label, pct: d.compliancePct, violations: d.violatingTracks })),
    };
  }
  if (/(attend|absent|late|present|shift|student|worker|employee|come|out)/.test(q)) {
    toolsInvoked.push("query_attendance_logs");
    const rows = await db.select().from(attendanceDailyLogs).orderBy(desc(attendanceDailyLogs.updatedAt)).limit(25);
    toolContext.attendanceSummary = {
      total: rows.length,
      absent: rows.filter((r) => r.status === "ABSENT").length,
      late: rows.filter((r) => r.status === "LATE").length,
      recent: rows.slice(0, 10).map((r) => ({ code: r.studentCode, name: r.studentName, status: r.status, lateMin: r.lateMinutes })),
    };
  }
  if (/(cyber|hack|attack|waf|defcon|ban|ip|spoof|prompt)/.test(q)) {
    toolsInvoked.push("query_cyber_shield");
    const [evs, bans] = await Promise.all([
      db.select().from(cyberEvents).orderBy(desc(cyberEvents.id)).limit(15),
      db.select().from(cyberBlockedIps),
    ]);
    toolContext.cyberShield = {
      recentAttacks: evs.length,
      quarantinedIps: bans.length,
      latest: evs.slice(0, 5).map((e) => ({ type: e.attackType, severity: e.severity, ip: e.sourceIp })),
    };
  }
  if (/(sound|audio|gunshot|scream|siren|gas|hiss|noise|mic|voice|transcript)/.test(q)) {
    toolsInvoked.push("query_sound_events");
    const sRows = await db.select().from(soundEvents).orderBy(desc(soundEvents.id)).limit(15);
    toolContext.soundEvents = sRows.map((s) => ({
      label: s.soundLabel,
      domain: s.domain,
      severity: s.severity,
      db: s.decibelPeak,
      fusion: s.visualFusionConfirmed,
      transcript: s.transcriptSnippet,
    }));
  }
  if (/(predict|forecast|trend|tomorrow|week|risk|future)/.test(q)) {
    toolsInvoked.push("query_10x_predictions");
    toolContext.predictions = await generate10xPredictions();
  }
  if (toolsInvoked.length === 0) {
    toolsInvoked.push("query_recent_compliance_events");
    const evs = await db.select().from(complianceEvents).orderBy(desc(complianceEvents.id)).limit(10);
    toolContext.recentEvents = evs.map((e) => ({ domain: e.domain, rule: e.ruleCode, ok: e.isCompliant, severity: e.severity }));
  }

  return { toolsInvoked, toolContext };
}
