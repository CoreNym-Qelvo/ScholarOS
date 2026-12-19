import type { Metadata } from "next";
import { GradePilotAnalysis } from "@/features/gradepilot/analysis";

export const metadata: Metadata = { title: "GradePilot · AI Grade Analysis" };

export default async function Page({ searchParams }: { searchParams: Promise<{ report?: string | string[] }> }) {
  const query = await searchParams;
  const reportId = Array.isArray(query.report) ? query.report[0] : query.report;
  return <GradePilotAnalysis initialReportId={reportId} />;
}
