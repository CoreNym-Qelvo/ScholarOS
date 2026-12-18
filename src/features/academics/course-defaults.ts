import type { CourseTemplate, Profile } from "@/lib/model";

// Only copy editable course fields. A template's ID and metadata never belong to the new course.
export function courseDefaults(profile: Profile, template?: CourseTemplate) {
  if (!template) return {
    school: profile.schoolName,
    schoolWebsite: profile.schoolWebsite,
    gradeLevel: profile.currentGrade,
  };
  const { school, schoolWebsite, code, name, subject, gradeLevel, credits, description,
    gradingRules, semesterSchedule, startDate, endDate } = template;
  return {
    school, schoolWebsite, code, name, subject, gradeLevel, credits:String(credits),
    description, gradingRules, semesterSchedule, startDate, endDate,
  };
}
