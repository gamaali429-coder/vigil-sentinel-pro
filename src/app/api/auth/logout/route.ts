/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { destroySession, SESSION_COOKIE, writeAudit } from "@/lib/auth";

export async function POST() {
  try {
    const user = await destroySession();
    if (user) {
      await writeAudit(user.name, "auth.logout", user.email, "Session destroyed and cookie cleared.");
    }
    const response = NextResponse.json({ ok: true });
    // Explicitly clear both the session cookie and the shift workspace label.
    response.cookies.set(SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    response.cookies.set("vigilai_workspace", "", { path: "/", maxAge: 0 });
    return response;
  } catch (err) {
    console.error("POST /api/auth/logout failed:", err);
    return NextResponse.json({ error: "Logout failed." }, { status: 500 });
  }
}
