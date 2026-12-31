/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import { NextResponse } from "next/server";
import { desc, gte } from "drizzle-orm";
import { db, detectedInventory, inventoryWatchRules } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { requireAuth } from "@/lib/auth";
import {
  WORLDWIDE_DOMAINS,
  classifyWorldwideAsset,
  computeWorldwideInventoryAnalytics,
  getWindowStartDate,
  type InventoryWindowKey,
  type WorldDomainKey,
} from "@/lib/worldwide-inventory";

export const dynamic = "force-dynamic";

const ALLOWED_WINDOWS = new Set<InventoryWindowKey>(["1h", "24h", "7d", "30d", "all"]);
const ALLOWED_DOMAINS = new Set<string>(WORLDWIDE_DOMAINS.map((d) => d.key));

/** Prevent CSV formula injection (=, +, -, @, TAB, CR) before RFC-4180 quoting. */
function csvCell(raw: string | number | null | undefined): string {
  let str = String(raw ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export async function GET(request: Request) {
  try {
    await ensureSeeded();
    const auth = await requireAuth();
    if ("response" in auth) return auth.response;

    const url = new URL(request.url);
    const format = (url.searchParams.get("format") ?? "csv").toLowerCase();
    const rawWindow = (url.searchParams.get("window") ?? "all").toLowerCase() as InventoryWindowKey;
    const windowKey: InventoryWindowKey = ALLOWED_WINDOWS.has(rawWindow) ? rawWindow : "all";
    const domainParam = (url.searchParams.get("domain") ?? "").trim().toLowerCase();
    const cameraParam = (url.searchParams.get("camera") ?? "").trim().toLowerCase();
    const searchParam = (url.searchParams.get("search") ?? "").trim().toLowerCase();

    const windowStart = getWindowStartDate(windowKey);
    const rows = windowStart
      ? await db
          .select()
          .from(detectedInventory)
          .where(gte(detectedInventory.detectedAt, windowStart))
          .orderBy(desc(detectedInventory.detectedAt))
          .limit(2000)
      : await db
          .select()
          .from(detectedInventory)
          .orderBy(desc(detectedInventory.detectedAt))
          .limit(2000);

    const watchRules = await db.select().from(inventoryWatchRules);

    const filtered = rows.filter((row) => {
      if (cameraParam && cameraParam !== "all" && !row.cameraName.toLowerCase().includes(cameraParam)) {
        return false;
      }
      const cls = classifyWorldwideAsset(row.label, row.category);
      if (domainParam && domainParam !== "all" && ALLOWED_DOMAINS.has(domainParam)) {
        if (cls.domainKey !== (domainParam as WorldDomainKey)) return false;
      }
      if (searchParam) {
        const hay = `${row.label} ${row.cameraName} ${cls.assetCode} ${cls.domainLabel} ${cls.domainCode}`.toLowerCase();
        if (!hay.includes(searchParam)) return false;
      }
      return true;
    });

    const analytics = computeWorldwideInventoryAnalytics(
      filtered.map((r) => ({
        id: r.id,
        cameraName: r.cameraName,
        label: r.label,
        category: r.category,
        confidence: r.confidence,
        source: r.source,
        detectedAt: r.detectedAt.toISOString(),
      })),
      watchRules,
      windowKey,
    );

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

    if (format === "json") {
      const payload = {
        generatedAt: new Date().toISOString(),
        window: windowKey,
        totals: analytics.totals,
        byWorldDomain: analytics.byWorldDomain,
        topAssets: analytics.topAssets,
        watchAlerts: analytics.watchAlerts,
        rows: filtered.map((r) => {
          const cls = classifyWorldwideAsset(r.label, r.category);
          return {
            id: r.id,
            detectedAt: r.detectedAt.toISOString(),
            label: r.label,
            assetCode: cls.assetCode,
            worldwideDomain: cls.domainLabel,
            domainCode: cls.domainCode,
            riskTier: cls.riskTier,
            legacyCategory: r.category,
            cameraName: r.cameraName,
            confidencePct: Number((r.confidence * 100).toFixed(1)),
            source: r.source,
          };
        }),
      };

      return new NextResponse(JSON.stringify(payload, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="worldwide-inventory-${windowKey}-${stamp}.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const header = [
      "ID",
      "Detected_At",
      "Label",
      "Asset_Code",
      "Worldwide_Domain",
      "Domain_Code",
      "Risk_Tier",
      "Legacy_Category",
      "Camera",
      "Confidence_Pct",
      "Source",
    ].join(",");

    const lines = filtered.map((r) => {
      const cls = classifyWorldwideAsset(r.label, r.category);
      return [
        csvCell(r.id),
        csvCell(r.detectedAt.toISOString()),
        csvCell(r.label),
        csvCell(cls.assetCode),
        csvCell(cls.domainLabel),
        csvCell(cls.domainCode),
        csvCell(cls.riskTier),
        csvCell(r.category),
        csvCell(r.cameraName),
        csvCell((r.confidence * 100).toFixed(1)),
        csvCell(r.source),
      ].join(",");
    });

    return new NextResponse([header, ...lines].join("\r\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="worldwide-inventory-${windowKey}-${stamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("GET /api/inventory/export failed:", err);
    return NextResponse.json({ error: "Failed to export worldwide inventory." }, { status: 500 });
  }
}
