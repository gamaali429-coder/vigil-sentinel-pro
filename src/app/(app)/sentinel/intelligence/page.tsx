/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import IntelligenceConsole from "./intelligence-console";

export const dynamic = "force-dynamic";

export default async function IntelligencePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return <IntelligenceConsole />;
}
