import type { Metadata } from "next";
import { GradePilotCourses } from "@/features/gradepilot/course-list";

export const metadata: Metadata = { title: "GradePilot · My Grades" };

export default function Page() {
  return <GradePilotCourses />;
}
