import type { Metadata } from "next";
import { GradePilotCalculator } from "@/features/gradepilot/calculator";

export const metadata: Metadata = { title: "GradePilot · Grade Calculator" };

export default async function Page({ searchParams }: { searchParams: Promise<{ course?: string | string[] }> }) {
  const query = await searchParams;
  const courseId = Array.isArray(query.course) ? query.course[0] : query.course;
  return <GradePilotCalculator initialCourseId={courseId} />;
}
