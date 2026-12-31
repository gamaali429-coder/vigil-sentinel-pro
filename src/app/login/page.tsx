/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { Metadata } from "next";
import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, users } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { ensureSeeded } from "@/lib/db-seed-shim";
import LoginForm from "./login-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Sign in · Vigil Sentinel Pro",
  description:
    "Role-based access to the Vigil Sentinel Pro vision command center: live detection, attendance, rules and self-learning.",
};

export default async function LoginPage() {
  await ensureSeeded().catch(() => undefined);
  const [countRow] = await db.select({ count: sql<number>`count(*)::int` }).from(users).catch(() => [{ count: 1 }]);
  if (Number(countRow?.count ?? 1) === 0) redirect("/setup");

  const user = await getCurrentUser();
  if (user) redirect("/");

  return <LoginForm />;
}
