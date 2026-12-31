/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { findWorkspace } from "@/lib/workspaces";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getCurrentUser();
    const jar = await cookies();
    const workspace = findWorkspace(jar.get("vigilai_workspace")?.value);
    return NextResponse.json({
      authenticated: Boolean(user),
      user,
      workspace: { id: workspace.id, country: workspace.country, offset: workspace.offset },
    });
  } catch (err) {
    console.error("GET /api/auth/me failed:", err);
    return NextResponse.json({ authenticated: false, user: null }, { status: 500 });
  }
}
