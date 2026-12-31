/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { sentinelCameras, sentinelSettings } from "@/db/schema";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import SentinelConsole from "./sentinel-console";

export const dynamic = "force-dynamic";

type Role = "admin" | "supervisor" | "viewer";

export default async function SentinelPage() {
  const authenticated = await getCurrentUser();
  // The console shows live camera feeds and writes evidence, so it requires a
  // real session. Unauthenticated visitors go to the sign-in page.
  if (!authenticated) redirect("/login");

  const user = {
    id: authenticated.id,
    name: authenticated.name,
    role: authenticated.role as Role,
  };

  // First visit bootstraps the hub: default settings row and one laptop feed,
  // so the console is usable immediately instead of showing an empty wall.
  let [{ value: cameraCount }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(sentinelCameras);

  const [{ value: settingsCount }] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(sentinelSettings);

  if (Number(settingsCount) === 0) {
    await db.insert(sentinelSettings).values({ id: 1 }).onConflictDoNothing();
  }

  if (Number(cameraCount) === 0) {
    await db.insert(sentinelCameras).values([
      {
        name: "Laptop Camera",
        kind: "webcam",
        source: "browser camera",
        mode: "ALL_ENFORCEMENT",
        speedLimitKmh: 60,
        status: "ready",
        anpr: true,
        createdBy: user.name,
      },
      {
        name: "Highway Gate",
        kind: "rtsp",
        source: "rtsp://user:pass@192.168.1.50:554/stream1",
        mode: "ROAD_ENFORCEMENT",
        speedLimitKmh: 50,
        status: "standby",
        privacyBlur: true,
        anpr: true,
        createdBy: user.name,
      },
      {
        name: "Construction Yard",
        kind: "usb",
        source: "USB device 0",
        mode: "CONSTRUCTION_PPE",
        speedLimitKmh: 20,
        status: "standby",
        anpr: false,
        createdBy: user.name,
      },
    ]);
    [{ value: cameraCount }] = await db
      .select({ value: sql<number>`count(*)::int` })
      .from(sentinelCameras);
  }

  return (
    <SentinelConsole role={user.role} operatorName={user.name} />
  );
}
