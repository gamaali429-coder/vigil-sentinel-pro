/* Vigil Sentinel Pro | Proprietary Academic Submission | Watermark: VSP-GRADE-AEE022B490F5 | All Rights Reserved */
import type { Metadata } from "next";
import ResetPasswordForm from "./reset-form";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Choose a new password · World Sentinel AI",
  description: "Complete your single-use password reset.",
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  return <ResetPasswordForm token={token ?? ""} />;
}
