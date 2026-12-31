/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import Link from "next/link";
import { desc, isNotNull, sql } from "drizzle-orm";
import { ArrowLeft, Globe2, Radar } from "lucide-react";
import { db } from "@/db";
import { sentinelCameras, sentinelIncidents, speciesObservations } from "@/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { Panel, buttonGhost } from "@/components/ui";

export const dynamic = "force-dynamic";

const W = 1000;
const H = 500;

/** Equirectangular projection: lon -180..180 -> x, lat 90..-90 -> y. */
function project(latitude: number, longitude: number): { x: number; y: number } {
  return {
    x: ((longitude + 180) / 360) * W,
    y: ((90 - latitude) / 180) * H,
  };
}

/**
 * Schematic landmass outlines. Base map tiles are deliberately not loaded: the
 * console must work with no internet, so the graticule plus these coarse
 * coastlines give geographic context without any external request.
 */
const LANDMASSES: { name: string; points: [number, number][] }[] = [
  { name: "North America", points: [[-168, 66], [-140, 70], [-95, 72], [-60, 60], [-52, 47], [-80, 25], [-97, 16], [-105, 22], [-125, 40], [-130, 55], [-168, 66]] },
  { name: "South America", points: [[-81, -4], [-60, 5], [-35, -6], [-38, -22], [-55, -35], [-65, -55], [-73, -45], [-71, -18], [-81, -4]] },
  { name: "Europe", points: [[-10, 58], [10, 70], [40, 68], [60, 60], [40, 46], [28, 36], [10, 38], [-10, 44], [-10, 58]] },
  { name: "Africa", points: [[-17, 20], [10, 34], [32, 31], [43, 12], [51, 12], [40, -4], [35, -24], [20, -35], [12, -18], [8, 4], [-17, 15], [-17, 20]] },
  { name: "Asia", points: [[60, 60], [100, 72], [140, 72], [170, 66], [145, 50], [130, 34], [122, 24], [105, 10], [95, 16], [78, 8], [70, 22], [58, 24], [45, 38], [60, 46], [60, 60]] },
  { name: "Oceania", points: [[113, -22], [130, -12], [142, -10], [150, -24], [146, -38], [130, -32], [115, -34], [113, -22]] },
];

const toPath = (points: [number, number][]) =>
  points
    .map(([lon, lat], index) => {
      const { x, y } = project(lat, lon);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ") + " Z";

const SEVERITY_COLOUR: Record<string, string> = {
  CRITICAL: "#fb7185",
  HIGH: "#fbbf24",
  MEDIUM: "#38bdf8",
  LOW: "#94a3b8",
};

export default async function GlobalMapPage() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="p-6 text-center">
        <p className="text-[12px] text-muted-token">Sign in to view the global map.</p>
        <Link href="/login" className={buttonGhost}>Go to sign in</Link>
      </div>
    );
  }

  const [geotagged, cameras, incidentCount, uniqueCount] = await Promise.all([
    db.select().from(speciesObservations)
      .where(sql`${speciesObservations.latitude} is not null and ${speciesObservations.longitude} is not null`)
      .orderBy(desc(speciesObservations.id)).limit(300),
    db.select().from(sentinelCameras).orderBy(sentinelCameras.id),
    db.select({ value: sql<number>`count(*)::int` }).from(sentinelIncidents),
    db.select({ value: sql<number>`count(*)::int` }).from(speciesObservations)
      .where(isNotNull(speciesObservations.latitude)),
  ]);

  const graticule: number[] = [];
  for (let lon = -180; lon <= 180; lon += 30) graticule.push(lon);
  const parallels: number[] = [];
  for (let lat = -60; lat <= 60; lat += 30) parallels.push(lat);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/sentinel" className="btn btn-sm">
          <ArrowLeft className="h-3.5 w-3.5" /> Console
        </Link>
        <Link href="/sentinel/intelligence" className="btn btn-sm">
          <Radar className="h-3.5 w-3.5" /> Intelligence
        </Link>
        <span className="text-[11px] text-muted-token">
          Global incident and discovery map · offline schematic projection (no external tiles)
        </span>
      </div>

      <Panel
        title="World Sentinel map"
        subtitle={`${geotagged.length} geo-tagged observations · ${cameras.length} feeds · ${incidentCount[0]?.value ?? 0} incidents in the ledger`}
      >
        <div className="overflow-x-auto rounded-lg border border-token bg-[#04080d]">
          <svg viewBox={`0 0 ${W} ${H}`} className="block w-full min-w-[720px]" role="img"
            aria-label="World map with geo-tagged observations">
            <rect width={W} height={H} fill="#060d16" />

            {/* graticule */}
            {graticule.map((lon) => {
              const { x } = project(0, lon);
              return <line key={`m${lon}`} x1={x} y1={0} x2={x} y2={H} stroke="rgba(148,163,184,0.14)" strokeWidth={0.6} />;
            })}
            {parallels.map((lat) => {
              const { y } = project(lat, 0);
              return <line key={`p${lat}`} x1={0} y1={y} x2={W} y2={y} stroke="rgba(148,163,184,0.14)" strokeWidth={0.6} />;
            })}
            <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="rgba(34,211,238,0.35)" strokeWidth={1} strokeDasharray="6 5" />

            {/* landmasses */}
            {LANDMASSES.map((land) => (
              <path key={land.name} d={toPath(land.points)} fill="rgba(56,189,248,0.09)"
                stroke="rgba(148,163,184,0.4)" strokeWidth={0.8} />
            ))}

            {/* pins */}
            {geotagged.map((row) => {
              const { x, y } = project(Number(row.latitude), Number(row.longitude));
              const colour = row.uniqueDiscovery ? "#a78bfa" : SEVERITY_COLOUR[row.verdict] ?? "#22d3ee";
              return (
                <g key={row.id}>
                  <circle cx={x} cy={y} r={9} fill={colour} opacity={0.16}>
                    <animate attributeName="r" values="6;13;6" dur="3s" repeatCount="indefinite" />
                    <animate attributeName="opacity" values="0.28;0;0.28" dur="3s" repeatCount="indefinite" />
                  </circle>
                  <circle cx={x} cy={y} r={3.2} fill={colour} stroke="#04080d" strokeWidth={0.8}>
                    <title>{`${row.commonName} · ${row.verdict} · ${(row.confidence * 100).toFixed(0)}% · ${row.latitude}, ${row.longitude}`}</title>
                  </circle>
                </g>
              );
            })}

            <text x={12} y={20} fill="#8fa3b5" fontSize={10} fontFamily="ui-monospace, monospace">
              EQUIRECTANGULAR · LON -180..180 · LAT 90..-90
            </text>
            <text x={12} y={H - 12} fill="#8fa3b5" fontSize={10} fontFamily="ui-monospace, monospace">
              {geotagged.length} PINS · PURPLE = UNIQUE/UNKNOWN DISCOVERY
            </text>
          </svg>
        </div>

        {geotagged.length === 0 && (
          <p className="mt-2 rounded-lg border border-amber-400/35 bg-amber-400/10 px-3 py-2 text-[11px] leading-relaxed text-amber-300">
            No geo-tagged observations yet. Species and discovery records carry latitude/longitude; once a feed reports
            coordinates the pins appear here with live pulsing, colour-coded by verdict (purple marks a
            UNIQUE/UNKNOWN discovery).
          </p>
        )}
      </Panel>

      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="Colour legend" subtitle="Shared by overlays, pins and incident cards">
          <ul className="grid grid-cols-2 gap-1.5 text-[10.5px]">
            {[
              ["#34d399", "Green — safe / ethical / compliant"],
              ["#38bdf8", "Blue — neutral, info, translation, marine, free seat"],
              ["#fbbf24", "Amber — caution, waiting, loitering, phone misuse"],
              ["#fb7185", "Red — critical danger, weapon, emergency, tamper"],
              ["#a78bfa", "Purple — VIP, teacher, unique/unknown, endangered"],
              ["#94a3b8", "Cyan/grey — system and hardware state"],
            ].map(([colour, label]) => (
              <li key={label} className="flex items-center gap-1.5 rounded-md border border-token bg-raised/40 px-2 py-1.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colour }} />
                <span className="text-muted-token">{label}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title="Feeds and regions" subtitle={`${cameras.length} registered sources`}>
          <ul className="space-y-1.5">
            {cameras.map((camera) => (
              <li key={camera.id} className="flex items-center gap-2 rounded-md border border-token bg-raised/40 px-2 py-1.5">
                <Globe2 className="h-3.5 w-3.5 shrink-0 text-cyan-500" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-semibold">{camera.name}</span>
                  <span className="block truncate font-mono text-[9.5px] text-muted-token">{camera.source || camera.kind}</span>
                </span>
                <span className="shrink-0 font-mono text-[9.5px] text-muted-token">{camera.mode.replace(/_/g, " ")}</span>
              </li>
            ))}
            {cameras.length === 0 && (
              <li className="text-[11px] text-muted-token">No feeds registered yet.</li>
            )}
          </ul>
          <p className="mt-2 text-[10px] leading-relaxed text-muted-token">
            Base tiles are intentionally not fetched: the console must work on an isolated LAN. Add
            <span className="font-mono"> latitude/longitude</span> to a feed to pin it here, or record coordinates with
            a species/discovery observation.
          </p>
        </Panel>
      </div>
    </div>
  );
}
