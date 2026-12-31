/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { Metadata } from "next";
import ForgotPasswordForm from "./forgot-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Reset password · World Sentinel AI",
  description: "Request a single-use password reset link for your operator account.",
};

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm />;
}
