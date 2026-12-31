/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { getCurrentUser } from "@/lib/auth";
import { searchIncidents, sentinelStats } from "@/lib/sentinel/search";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });

  const body = (await request.json().catch(() => ({}))) as { query?: string; limit?: number };
  const query = String(body.query ?? "").trim();
  if (!query) return Response.json({ error: "Query is required." }, { status: 400 });

  const limit = Math.min(200, Math.max(1, Number(body.limit ?? 60)));
  const [report, stats] = await Promise.all([searchIncidents(query, limit), sentinelStats()]);
  return Response.json({ ...report, stats });
}
