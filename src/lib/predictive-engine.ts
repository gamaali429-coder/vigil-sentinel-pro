/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { desc, gte } from "drizzle-orm";
import {
  attendanceDailyLogs,
  complianceEvents,
  cyberBlockedIps,
  cyberEvents,
  db,
  rosterMembers,
  soundEvents,
  type ComplianceDomain,
} from "@/db";
import { ensureSeeded } from "@/db/seed";
import { todayDateKey } from "@/lib/attendance-engine";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function linearSlope(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - meanX) * (values[i]! - meanY);
    den += (i - meanX) * (i - meanX);
  }
  return den === 0 ? 0 : num / den;
}

export async function generate10xPredictions() {
  await ensureSeeded();
  const now = new Date();
  const cutoff14dKey = todayDateKey(new Date(now.getTime() - 14 * 86_400_000));
  const cutoff24hDate = new Date(now.getTime() - 24 * 3_600_000);

  const [compRows, attRows, rosterRows, cyber24h, blockedIps, sound24h] = await Promise.all([
    db.select().from(complianceEvents).where(gte(complianceEvents.dateKey, cutoff14dKey)),
    db.select().from(attendanceDailyLogs).where(gte(attendanceDailyLogs.dateKey, cutoff14dKey)),
    db.select().from(rosterMembers),
    db.select().from(cyberEvents).where(gte(cyberEvents.createdAt, cutoff24hDate)).orderBy(desc(cyberEvents.id)),
    db.select().from(cyberBlockedIps),
    db.select().from(soundEvents).where(gte(soundEvents.createdAt, cutoff24hDate)),
  ]);

  // 1. Multi-Domain Compliance Forecast (Next 24h + Next 7 Days + Peak Risk Hour)
  const domains: ComplianceDomain[] = ["traffic", "ppe", "chemical", "animal", "hazard"];
  const domainForecasts = domains.map((dom) => {
    const rows = compRows.filter((r) => r.domain === dom);
    const byDay = new Map<string, { ok: number; tot: number }>();
    const byHour = new Map<number, { ok: number; tot: number }>();

    for (const r of rows) {
      const d = byDay.get(r.dateKey) || { ok: 0, tot: 0 };
      d.tot += 1;
      if (r.isCompliant) d.ok += 1;
      byDay.set(r.dateKey, d);

      const hr = Number(r.hourKey.slice(11, 13)) || 0;
      const h = byHour.get(hr) || { ok: 0, tot: 0 };
      h.tot += 1;
      if (r.isCompliant) h.ok += 1;
      byHour.set(hr, h);
    }

    const sortedDays = Array.from(byDay.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const dailySeries = sortedDays.map(([, v]) => (v.tot > 0 ? (v.ok / v.tot) * 100 : 100));

    let ewma = dailySeries[0] ?? 100;
    for (const val of dailySeries.slice(1)) ewma = 0.35 * val + 0.65 * ewma;
    const slope = linearSlope(dailySeries);

    const predictedNext24hPct = Math.round(clamp(ewma + slope, 0, 100) * 10) / 10;
    const predicted7dPct = Math.round(clamp(ewma + slope * 3.5, 0, 100) * 10) / 10;

    let peakRiskHour = -1;
    let lowestHourPct = 101;
    for (const [hr, st] of byHour.entries()) {
      if (st.tot < 1) continue;
      const pct = (st.ok / st.tot) * 100;
      if (pct < lowestHourPct) {
        lowestHourPct = pct;
        peakRiskHour = hr;
      }
    }

    const trend: "DEGRADING" | "IMPROVING" | "STABLE" =
      slope <= -1.2 ? "DEGRADING" : slope >= 1.0 ? "IMPROVING" : "STABLE";
    const recommendedAction =
      predictedNext24hPct < 75
        ? `Immediate intervention: Pre-shift safety briefing & strict Layer-6 VLM audit required for ${dom.toUpperCase()}.`
        : peakRiskHour >= 0 && lowestHourPct < 85
          ? `Peak violation risk detected around ${String(peakRiskHour).padStart(2, "0")}:00 (${lowestHourPct.toFixed(0)}% avg). Schedule supervisor patrol.`
          : `Maintain standard automated monitoring (${dom.toUpperCase()} healthy).`;

    return {
      domain: dom,
      samples14d: rows.length,
      currentEwmaPct: Math.round(ewma * 10) / 10,
      predictedNext24hPct,
      predicted7dPct,
      trend,
      peakRiskHour: peakRiskHour >= 0 ? `${String(peakRiskHour).padStart(2, "0")}:00` : "Insufficient data",
      recommendedAction,
    };
  });

  // 2. Predictive Absenteeism & Chronic-Late Drift Model (Tomorrow's Forecast)
  const tomorrowDow = (now.getDay() + 1) % 7;
  const attendanceRisks = rosterRows
    .filter((m) => m.active)
    .map((member) => {
      const mLogs = attRows.filter((l) => l.studentCode === member.memberCode);
      const total = mLogs.length;
      const absents = mLogs.filter((l) => l.status === "ABSENT").length;
      const lates = mLogs.filter((l) => l.status === "LATE").length;
      const avgLateMins =
        lates > 0 ? mLogs.reduce((acc, l) => acc + l.lateMinutes, 0) / lates : 0;

      const sameDowLogs = mLogs.filter((l) => {
        const [y, mo, d] = l.dateKey.split("-").map(Number);
        return new Date(y!, (mo ?? 1) - 1, d ?? 1).getDay() === tomorrowDow;
      });
      const dowAbsentRate =
        sameDowLogs.length > 0
          ? sameDowLogs.filter((l) => l.status === "ABSENT").length / sameDowLogs.length
          : 0;

      const baseAbsentRate = total > 0 ? absents / total : 0.05;
      const lateDriftFactor = total > 0 ? (lates / total) * 0.25 + Math.min(0.2, avgLateMins / 180) : 0;
      const absenceProbabilityPct = Math.round(
        clamp((baseAbsentRate * 0.6 + dowAbsentRate * 0.25 + lateDriftFactor) * 100, 2, 98),
      );

      return {
        memberCode: member.memberCode,
        fullName: member.fullName,
        department: member.department,
        absenceProbabilityPct,
        lateTrendAvgMins: Math.round(avgLateMins),
        riskTier:
          absenceProbabilityPct >= 60
            ? ("CRITICAL_RISK" as const)
            : absenceProbabilityPct >= 35
              ? ("ELEVATED" as const)
              : ("LOW" as const),
      };
    })
    .sort((a, b) => b.absenceProbabilityPct - a.absenceProbabilityPct)
    .slice(0, 25);

  // 3. Cyber Threat DEFCON Level (1-5) & Surge Predictor
  const criticalCount = cyber24h.filter((e) => e.severity === "CRITICAL").length;
  const highCount = cyber24h.filter((e) => e.severity === "HIGH").length;
  const recent1h = cyber24h.filter((e) => Date.now() - e.createdAt.getTime() < 3_600_000).length;

  const threatScore = clamp(criticalCount * 22 + highCount * 10 + recent1h * 8 + blockedIps.length * 4, 0, 100);
  const defconLevel =
    threatScore >= 80 ? 1 : threatScore >= 55 ? 2 : threatScore >= 30 ? 3 : threatScore >= 10 ? 4 : 5;

  const soundCritical = sound24h.filter((s) => s.severity === "CRITICAL" || s.severity === "HIGH").length;
  const fusionConfirmed = sound24h.filter((s) => s.visualFusionConfirmed).length;
  const industrialAnomalies = sound24h.filter((s) => s.soundLabel.startsWith("industrial_anomaly_")).length;
  const audioTamperCount = sound24h.filter((s) => s.domain === "audio_cyber_tamper").length;
  const soundSafePct24h = sound24h.length === 0 ? 100 : Number((((sound24h.length - soundCritical) / sound24h.length) * 100).toFixed(1));

  return {
    generatedAt: now.toISOString(),
    domainForecasts,
    attendanceRisks,
    cyberForecast: {
      defconLevel,
      threatScorePct: threatScore,
      attacksLast24h: cyber24h.length,
      attacksLast1h: recent1h,
      activeQuarantinedIps: blockedIps.length,
      autoRecommendation:
        defconLevel <= 2
          ? "HIGH ATTACK VELOCITY: Enable DEFCON-1 Lockdown and inspect quarantined IPs immediately."
          : defconLevel === 3
            ? "Elevated probing detected. Keep Honeypot & OWASP Prompt Firewall active."
            : "Normal threat posture — autonomous defenses nominal.",
    },
    acousticForecast: {
      soundSafePct24h,
      totalSoundEvents24h: sound24h.length,
      fusionConfirmedCount: fusionConfirmed,
      industrialAnomaliesCount: industrialAnomalies,
      audioTamperCount,
      recommendation:
        audioTamperCount > 0
          ? "Inspect microphones immediately — jamming or cut signal detected."
          : industrialAnomalies > 0
            ? "Predictive maintenance alert — schedule bearing/valve/motor check."
            : "All monitored acoustic zones operating nominally.",
    },
  };
}
