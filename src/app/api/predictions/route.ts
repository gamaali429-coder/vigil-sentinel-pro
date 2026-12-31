/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { generate10xPredictions } from "@/lib/predictive-engine";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const forecast = await generate10xPredictions();
    return NextResponse.json(forecast);
  } catch (err) {
    console.error("GET /api/predictions failed:", err);
    return NextResponse.json({ error: "Failed to compute 10x predictions." }, { status: 500 });
  }
}
