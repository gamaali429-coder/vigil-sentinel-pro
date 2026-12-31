/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { GoogleGenAI } from "@google/genai";

/**
 * Gemini API integration using the current official @google/genai SDK.
 * Reads GEMINI_API_KEY (free Google AI Studio key) from environment variables.
 * Never hardcodes credentials and fails gracefully when no key is configured.
 */

const DEFAULT_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const FALLBACK_MODEL = "gemini-2.5-flash-lite";

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim());
}

export function getGeminiModelName(): string {
  return DEFAULT_MODEL;
}

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

export interface GeminiResult {
  ok: boolean;
  configured: boolean;
  model: string;
  text: string;
  fallbackUsed: boolean;
  error?: string;
}

async function generateText(prompt: string, systemInstruction: string): Promise<GeminiResult> {
  const client = getClient();
  if (!client) {
    return {
      ok: false,
      configured: false,
      model: DEFAULT_MODEL,
      fallbackUsed: false,
      text: "",
      error: "GEMINI_API_KEY is not set in .env. Add a free Google AI Studio key to enable live Gemini analysis.",
    };
  }

  for (const model of [DEFAULT_MODEL, FALLBACK_MODEL]) {
    try {
      const response = await client.models.generateContent({
        model,
        contents: `${systemInstruction}\n\n${prompt}`,
      });
      const text = response.text?.trim() ?? "";
      if (text) {
        return {
          ok: true,
          configured: true,
          model,
          fallbackUsed: model !== DEFAULT_MODEL,
          text,
        };
      }
    } catch (err) {
      if (model === FALLBACK_MODEL) {
        return {
          ok: false,
          configured: true,
          model,
          fallbackUsed: true,
          text: "",
          error: err instanceof Error ? err.message : "Gemini request failed.",
        };
      }
    }
  }

  return {
    ok: false,
    configured: true,
    model: DEFAULT_MODEL,
    fallbackUsed: false,
    text: "",
    error: "Gemini returned an empty response.",
  };
}

export async function analyzeDetectionContext(context: {
  summaryType: "alert" | "report" | "query";
  question?: string;
  attendance: Array<{ studentName: string; studentCode: string; status: string; confidence: number; detectedAt: string }>;
  inventory: Array<{ label: string; category: string; confidence: number; cameraName: string; detectedAt: string }>;
  incidents: Array<{ title: string; severity: string; violationType: string; cameraName: string; createdAt: string }>;
}): Promise<GeminiResult> {
  const compactContext = JSON.stringify(
    {
      attendanceCount: context.attendance.length,
      recentAttendance: context.attendance.slice(0, 25),
      inventoryCount: context.inventory.length,
      recentInventory: context.inventory.slice(0, 35),
      incidentCount: context.incidents.length,
      recentIncidents: context.incidents.slice(0, 20),
    },
    null,
    2,
  );

  if (context.summaryType === "query") {
    return generateText(
      `User Question: ${context.question ?? "Summarize recent detections."}\n\nLive Detection Logs (JSON):\n${compactContext}`,
      "You are Vigil Sentinel Pro AI Security Analyst. Answer accurately and concisely using ONLY the provided detection logs (student attendance, everyday electronics/inventory, PPE safety incidents). Mention specific items, counts, student names, and timestamps where available. Do not invent facts.",
    );
  }

  if (context.summaryType === "report") {
    return generateText(
      `Generate a concise executive Security & Safety Report from these live logs:\n${compactContext}\n\nFormat with short headings: Overall Risk Level, Student Attendance Summary, PPE Compliance & Safety Incidents, Everyday Items & Electronics Inventory, Recommended Actions.`,
      "You are Vigil Sentinel Pro Chief AI Safety Analyst. Produce clear, structured, actionable security reports grounded strictly in the provided JSON data.",
    );
  }

  return generateText(
    `Evaluate these latest detections and incidents and produce a crisp automated semantic alert (max 4 sentences) stating the highest risk, affected zone/camera, and immediate action:\n${compactContext}`,
    "You are Vigil Sentinel Pro Real-Time Alert Engine. Write brief, human-readable alerts highlighting PPE hazards, unauthorized electronics, or attendance anomalies.",
  );
}

/** Deterministic local summary fallback when GEMINI_API_KEY is not configured yet. */
export function buildLocalFallbackSummary(context: {
  summaryType: "alert" | "report" | "query";
  question?: string;
  attendance: Array<{ studentName: string; status: string }>;
  inventory: Array<{ label: string; category: string }>;
  incidents: Array<{ title: string; severity: string }>;
}): string {
  const electronics = context.inventory.filter((i) => i.category === "electronics");
  const ppe = context.inventory.filter((i) => i.category === "ppe");
  const critical = context.incidents.filter((i) => i.severity === "CRITICAL" || i.severity === "HIGH");
  const present = context.attendance.filter((a) => a.status === "present").length;
  const late = context.attendance.filter((a) => a.status === "late").length;

  const topItems = Array.from(
    context.inventory.reduce((acc, row) => acc.set(row.label, (acc.get(row.label) ?? 0) + 1), new Map<string, number>()),
  )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, count]) => `${label} (${count})`)
    .join(", ");

  if (context.summaryType === "alert") {
    return `[Local Preview — add GEMINI_API_KEY for full AI reasoning] ${critical.length} high/critical incidents active, ${present} students present (${late} late), ${electronics.length} electronics and ${ppe.length} PPE items tracked. Top detected: ${topItems || "none yet"}.`;
  }

  return [
    `[Local Preview — set GEMINI_API_KEY in .env for Gemini 2.5 Flash deep analysis]`,
    context.question ? `Query: "${context.question}"` : "Security & Safety Snapshot:",
    `• Attendance: ${context.attendance.length} logs (${present} present, ${late} late).`,
    `• Everyday / Electronics: ${electronics.length} personal electronics detected across ${context.inventory.length} total inventory events.`,
    `• PPE & Safety: ${ppe.length} PPE detections, ${critical.length} high/critical incidents (${context.incidents.length} total).`,
    `• Most frequent objects: ${topItems || "None logged yet."}`,
  ].join("\n");
}
