import { buildAssessmentCore, type AssessmentCore } from "@/lib/assessment-core";
import type { GradeCourse } from "@/lib/gradepilot";
import type { State } from "@/lib/model";
import type { User } from "./config";
import { loadSyncContext } from "./gradepilot-sync";

function courseInput(course: State["courses"][number]): GradeCourse {
  return {
    id: course.id, code: course.code, name: course.name, credits: course.credits, status: course.status,
    targetGrade: course.targetGrade, gradingRules: course.gradingRules ?? "", color: course.color,
    gradeLevel: course.gradeLevel,
  };
}

export async function loadAssessmentCore(user: User): Promise<AssessmentCore> {
  const { state, assessments, preview } = await loadSyncContext(user);
  return buildAssessmentCore({
    courses: state.courses.filter(course => course.status !== "Dropped").map(courseInput),
    assessments,
    preview,
    generatedAt: new Date().toISOString(),
  });
}
