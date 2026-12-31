/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { ensureSeeded as seedDatabase } from "@/db/seed";

/**
 * Thin indirection so the login page can warm the demo dataset without
 * importing the database module into a component module graph by name.
 */
export async function ensureSeeded(): Promise<void> {
  await seedDatabase();
}
