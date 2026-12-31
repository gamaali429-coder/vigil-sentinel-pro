/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ArrowLeft, Cctv, Cpu, Database, ScanText, ShieldCheck, Terminal } from "lucide-react";
import { Panel } from "@/components/ui";

export const dynamic = "force-dynamic";

const STEPS = [
  {
    title: "1 · Add a feed",
    body: "Live wall → Add feed. Choose Laptop camera for the built-in webcam, or paste an RTSP URL for CCTV. Every feed is a row in PostgreSQL and keeps its own mode, speed limit and ANPR toggle.",
  },
  {
    title: "2 · Start inference",
    body: "Press Start camera on the tile. Detection runs locally in this browser, so frames never leave the machine. Video files can be loaded the same way for evidence review.",
  },
  {
    title: "3 · Read the overlay",
    body: "Corner brackets mark each track with class, confidence, track ID and speed. Persistent tracks keep their ID across frames, which is what makes speed, wrong-way and loitering rules possible.",
  },
  {
    title: "4 · Review incidents",
    body: "Every breach is written to the incident ledger with the JPEG evidence frame and its SHA-256 digest. Filter by severity or camera, then export a CSV for the audit file.",
  },
  {
    title: "5 · Search in plain English",
    body: "NL search parses time windows, severity, speed thresholds, plates and violation codes locally — no LLM required. Example: vehicles over 70 km/h with plates this week.",
  },
  {
    title: "6 · Wire up alerts",
    body: "Alerts & export: add a Telegram bot token plus chat IDs, or Meta Cloud WhatsApp credentials, then press Test. Alerts fire only for incidents at or above the configured minimum severity.",
  },
];

export default async function SentinelRunbookPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/sentinel" className="btn btn-sm">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to console
        </Link>
        <span className="text-[11px] text-muted-token">World Sentinel AI · operations runbook</span>
      </div>

      <Panel title="Operations runbook" subtitle="From an empty hub to a working compliance pipeline">
        <div className="grid gap-2.5 md:grid-cols-2">
          {STEPS.map((step) => (
            <div key={step.title} className="rounded-lg border border-token surface-elevated p-3">
              <p className="text-[11.5px] font-bold text-cyan-600 dark:text-cyan-400">{step.title}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-secondary-token">{step.body}</p>
            </div>
          ))}
        </div>
      </Panel>

      <div className="grid gap-3 md:grid-cols-2">
        <Panel title="What is real here" subtitle="No simulation, no synthetic telemetry">
          <ul className="space-y-2 text-[11px] leading-relaxed text-secondary-token">
            <li className="flex gap-2">
              <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
              <span>
                Detection is a real COCO-SSD model running in this browser, followed by HSV PPE
                analysis, IoU tracking, speed kinematics and number-plate OCR.
              </span>
            </li>
            <li className="flex gap-2">
              <Database className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
              <span>
                Feeds, incidents, evidence frames and alert settings are rows in PostgreSQL, reached
                through authenticated API routes with role checks.
              </span>
            </li>
            <li className="flex gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
              <span>
                Evidence is hashed with SHA-256 at capture time; the digest is stored beside the
                frame so later edits become detectable.
              </span>
            </li>
            <li className="flex gap-2">
              <ScanText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
              <span>
                Plate OCR reads from pixels and reports a confidence; it never invents a plate value.
              </span>
            </li>
          </ul>
        </Panel>

        <Panel title="Connect a CCTV camera" subtitle="Browser feeds plus frames pushed by the bridge">
          <p className="text-[11px] leading-relaxed text-secondary-token">
            Browsers cannot open an RTSP stream, so the hub accepts frames pushed by a bridge
            process. Add the feed with its RTSP URL, then run:
          </p>
          <pre className="mt-2 overflow-x-auto rounded-lg border border-token bg-[#04080d] p-2.5 font-mono text-[10.5px] text-slate-200">
{`pip install opencv-python
python tools/rtsp_bridge.py --camera 2 \\
  --source "rtsp://user:pass@192.168.1.50:554/stream1"`}
          </pre>
          <p className="mt-2 text-[10.5px] leading-relaxed text-muted-token">
            The bridge posts JPEG frames to <span className="font-mono">/api/ingest</span>; this
            console runs the same inference pipeline over them, so CCTV and webcam behave
            identically.
          </p>
        </Panel>
      </div>

      <Panel title="Honest capability limits" subtitle="Stated up front rather than discovered later">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-muted-token">
                <th className="py-1.5 pr-3 font-semibold">Capability</th>
                <th className="py-1.5 pr-3 font-semibold">Status</th>
                <th className="py-1.5 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="text-secondary-token">
              {[
                ["People, cars, bikes, trucks, buses, bags, animals", "Automatic", "COCO-SSD classes, 40 boxes per frame"],
                ["Hard hat / hi-vis vest", "Automatic (colour)", "HSV analysis per body region with hysteresis"],
                ["Number plates", "Automatic + manual scan", "Edge-energy localisation and template OCR"],
                ["Speed in km/h", "Calibrated estimate", "Set metres-per-pixel or calibrate a road quad"],
                ["Boots, gloves, harness, seatbelt, welding helmet", "Manual review", "Needs a trained PPE model to be automatic"],
                ["Fire / smoke", "Automatic (pixel)", "HSV flame clustering, not a trained fire model"],
              ].map((row) => (
                <tr key={row[0]} className="border-t border-token">
                  <td className="py-1.5 pr-3 font-semibold text-primary-token">{row[0]}</td>
                  <td className="py-1.5 pr-3">{row[1]}</td>
                  <td className="py-1.5">{row[2]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Python edge hub (optional)" subtitle="Run inference server-side for 16 feeds">
        <p className="text-[11px] leading-relaxed text-secondary-token">
          The <span className="font-mono">world_sentinel_hub/</span> folder in this repository is a
          complete Python implementation (FastAPI + YOLOE + FastALPR) for machines that must monitor
          many cameras server-side. This web console and that hub share the same data model, so a
          deployment can start here and move to the Python edge hub without changing the workflow.
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Link href="/sentinel" className="btn btn-sm">
            <Cctv className="h-3.5 w-3.5" /> Console
          </Link>
          <a href="/api/sentinel/export" className="btn btn-sm">
            <Terminal className="h-3.5 w-3.5" /> Export ledger
          </a>
        </div>
      </Panel>
    </div>
  );
}
