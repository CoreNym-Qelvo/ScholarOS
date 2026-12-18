import { z } from "zod";
import { codeKey, semesterCourse, type Course, type Profile, type State } from "@/lib/model";
import { courseCatalog } from "@/lib/course-catalog";

export type Choice = z.infer<typeof semesterCourse>;
export const draftSchema = z.array(z.object({
  target: z.string(), courses: z.array(semesterCourse),
})).length(4);
export type SemesterDraft = z.infer<typeof draftSchema>[number];

export function planDraft(plan: Profile["semesterPlan"]): SemesterDraft[] {
  return Array.from({ length: 4 }, (_, i) => {
    const semester = plan?.[i];
    return {
      target: semester ? String(semester.targetCredits) : "",
      courses: semester?.courseIds.map(courseId => ({ kind: "existing" as const, courseId })) ?? [],
    };
  });
}

export function choiceId(item: Choice) {
  if (item.kind === "existing") return item.courseId;
  if (item.kind === "template") return item.templateId;
  return codeKey(item.code);
}

export function choiceDetails(data: Pick<State, "courses" | "courseTemplates">, item: Choice) {
  if (item.kind === "existing") return data.courses.find(c => c.id === item.courseId && c.status !== "Dropped");
  if (item.kind === "template") return data.courseTemplates.find(c => c.id === item.templateId);
  return item;
}

export function creditSum(values: number[]) {
  return +values.reduce((sum, n) => sum + n, 0).toFixed(4);
}

export type Option = {
  choice: Choice; code: string; name: string; credits: number; keywords?: string;
  gradeLevel?: string; subject?: string; school?: string; status?: Course["status"];
};

const keywords = new Map(courseCatalog.map(c => [c.code, c.keywords]));

export function courseOptions({ courses, courseTemplates, profile }: Pick<State, "courses" | "courseTemplates" | "profile">, selected: Choice[]) {
  const mine: Option[] = courses.filter(c => c.status !== "Dropped").map(c => ({
    ...c, choice: { kind:"existing", courseId:c.id }, keywords: keywords.get(codeKey(c.code)),
  }));
  const owned = new Set(mine.map(c => codeKey(c.code)));
  const templates: Option[] = courseTemplates.filter(c => !owned.has(codeKey(c.code))).map(c => ({
    ...c, choice: { kind:"template", templateId:c.id }, keywords: keywords.get(codeKey(c.code)),
  }));
  const catalog = new Map<string, Option>();
  for (const { keywords, ...course } of courseCatalog) {
    if (!owned.has(course.code)) catalog.set(course.code, {
      ...course, keywords, choice: { kind:"new", ...course },
    });
  }
  // Keep custom choices editable until the plan is saved as real courses.
  for (const item of selected) {
    if (item.kind !== "new") continue;
    const code = codeKey(item.code);
    if (!owned.has(code)) catalog.set(code, { ...item, choice:item, keywords:keywords.get(code) });
  }
  const common = [...catalog.values()].sort((a,b) =>
    Number(b.gradeLevel === profile.currentGrade) - Number(a.gradeLevel === profile.currentGrade));
  return { mine, templates, common };
}
