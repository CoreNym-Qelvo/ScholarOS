import type { Metadata } from "next";
import { GradePilotHistory } from "@/features/gradepilot/history";

export const metadata: Metadata = { title: "GradePilot · Performance History" };

export default async function Page({ searchParams }: { searchParams: Promise<{ course?: string | string[] }> }) {
  const query = await searchParams;
  const courseId = Array.isArray(query.course) ? query.course[0] : query.course;
  return <GradePilotHistory initialCourseId={courseId} />;
}
