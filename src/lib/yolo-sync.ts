/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { eq } from "drizzle-orm";
import { db, learningVectors } from "@/db";

/** Notify the Python YOLO-World microservice asynchronously when classes change. */
export async function syncYoloWorldClasses(): Promise<void> {
  const url = (process.env.YOLO_WORLD_URL || "http://127.0.0.1:8010").replace(/\/$/, "");
  const rows = await db
    .select({ label: learningVectors.label, category: learningVectors.category })
    .from(learningVectors)
    .where(eq(learningVectors.active, true));

  const classes = Array.from(
    new Set(rows.map((r) => (r.category === "face" && r.label.startsWith("face:") ? "face" : r.label))),
  );

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    await fetch(`${url}/classes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ classes }),
      signal: controller.signal,
    });
    clearTimeout(timer);
  } catch {
    /* YOLO-World service may be offline; Next.js /api/vision/detect still serves live DB classes. */
  }
}
