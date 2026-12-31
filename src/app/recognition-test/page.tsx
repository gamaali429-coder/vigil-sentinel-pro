/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { RecognitionTestPanel } from "@/components/RecognitionTestPanel";

export default function RecognitionTestPage() {
  return (
    <main className="mx-auto min-h-screen max-w-[1440px] p-4 lg:p-6 space-y-4">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 rounded-lg border border-token surface-elevated px-3 py-1.5 text-xs font-semibold text-secondary-token hover:text-primary-token"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Command Center
        </Link>
        <p className="text-xs font-bold uppercase tracking-wider text-muted-token">
          Recognition Test Workbench
        </p>
      </div>
      <RecognitionTestPanel />
    </main>
  );
}
