import { GradePilotCourseDetail } from "@/features/gradepilot/course-detail";

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <GradePilotCourseDetail courseId={courseId} />;
}
