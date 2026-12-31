/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import Link from "next/link";
import { ArrowLeft, Fingerprint, KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { listGates } from "@/lib/integrity";
import { Panel, buttonGhost } from "@/components/ui";
import SecurityConsole from "./security-console";

export const dynamic = "force-dynamic";

export default async function SecurityPage() {
  const user = await getCurrentUser();
  const isAdmin = can(user?.role, "admin.security");
  const gates = isAdmin ? await listGates() : [];
  const enabled = gates.filter((gate) => gate.enabled).length;

  if (!isAdmin) {
    return (
      <div className="space-y-3">
        <Link href="/sentinel" className="btn btn-sm">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to console
        </Link>
        <Panel title="Administrator access required" subtitle="These controls are restricted to the Administration role">
          <p className="flex items-start gap-2 text-[11.5px] leading-relaxed text-muted-token">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            Integrity sealing, hardware-bound activation keys and future-feature approval are restricted to the
            Administration layer. Your current role is
            <span className="font-mono font-semibold text-primary-token">{user?.role ?? "anonymous"}</span>.
            Feature gates are listed read-only below.
          </p>
          <ul className="mt-3 space-y-1.5">
            {gates.length === 0 && (
              <li className="text-[11px] text-muted-token">
                Gates are hidden from non-administrators so an unapproved module is never advertised.
              </li>
            )}
          </ul>
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/sentinel" className="btn btn-sm">
          <ArrowLeft className="h-3.5 w-3.5" /> Console
        </Link>
        <Link href="/sentinel/intelligence" className="btn btn-sm">
          <ShieldCheck className="h-3.5 w-3.5" /> Intelligence
        </Link>
        <span className="text-[11px] text-muted-token">
          File integrity, activation keys and feature approvals
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          <span className="badge">{enabled}/{gates.length} gates approved</span>
        </span>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Panel
          title="File integrity"
          subtitle="Every protected file is hashed, so unauthorised edits are detected"
          icon={<Fingerprint className="h-4 w-4 text-cyan-500" />}
        >
          <p className="text-[11px] leading-relaxed text-muted-token">
            Protected files include the auth, RBAC, TOTP, vault, password-reset, rule engine, profiling, acoustic,
            scene, vision, integrity modules, the database schema and every security route. Verification re-hashes them
            and reports drift; a modified file raises a critical audit entry and recommends safe lockdown.
          </p>
          <SecurityConsole />
        </Panel>

        <Panel
          title="Hardware-bound activation"
          subtitle="Installer-issued keys, signed over a machine fingerprint"
          icon={<KeyRound className="h-4 w-4 text-cyan-500" />}
        >
          <p className="text-[11px] leading-relaxed text-muted-token">
            A key is HMAC-signed over <span className="font-mono">fingerprint | scopes | expiry</span>, so the same key
            presented on cloned hardware is rejected and audited as a fingerprint mismatch. Only the SHA-256 of a key is
            stored; the plaintext is shown once at issue time.
          </p>
          <p className="mt-2 rounded-lg border border-token bg-raised/40 px-2.5 py-2 text-[10.5px] leading-relaxed text-muted-token">
            Gates marked <span className="font-semibold text-amber-400">requires activation</span> cannot be approved
            until a key has been issued and activated on this host.
          </p>
        </Panel>
      </div>

      <Panel
        title="Feature approvals"
        subtitle="A new feature stays off until an administrator approves it"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[11px]">
            <thead>
              <tr className="text-left text-muted-token">
                <th className="py-1.5 pr-3 font-semibold">Feature</th>
                <th className="py-1.5 pr-3 font-semibold">Section</th>
                <th className="py-1.5 pr-3 font-semibold">Activation</th>
                <th className="py-1.5 pr-3 font-semibold">State</th>
                <th className="py-1.5 font-semibold">Approved by</th>
              </tr>
            </thead>
            <tbody>
              {gates.map((gate) => (
                <tr key={gate.key} className="border-t border-token">
                  <td className="py-1.5 pr-3 font-semibold text-primary-token">{gate.label}</td>
                  <td className="py-1.5 pr-3 font-mono text-muted-token">{gate.section}</td>
                  <td className="py-1.5 pr-3">
                    {gate.requiresActivation ? (
                      <span className="badge">key required</span>
                    ) : (
                      <span className="text-muted-token">free</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3">
                    <span className={`badge ${gate.enabled ? "sev-info" : ""}`}>
                      {gate.enabled ? "approved" : "denied"}
                    </span>
                  </td>
                  <td className="py-1.5 text-muted-token">{gate.approvedBy || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 flex items-start gap-2 text-[10.5px] leading-relaxed text-muted-token">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
          Biometric and forensic modules stay denied by default. Approving one writes an attributed audit entry with the
          administrator name and timestamp, so a capability change is always traceable to a person.
        </p>
      </Panel>

      <div className="flex flex-wrap gap-1.5">
        <Link href="/sentinel/map" className={buttonGhost}>Global map</Link>
        <Link href="/sentinel/runbook" className={buttonGhost}>Runbook</Link>
        <a href="/api/sentinel/export" className={buttonGhost}>Export incident CSV</a>
      </div>
    </div>
  );
}
