import { z } from "zod";
import { codeKey, semesterCourse, type Course, type Profile, type State } from "@/lib/model";
import { courseCatalog, lookupCourse } from "@/lib/course-catalog";

export type Choice = z.infer<typeof semesterCourse>;
export type SemesterDraft = NonNullable<Profile["semesterDraft"]>[number];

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

function catalogOption({ keywords, ...course }: typeof courseCatalog[number]): Option {
  return { ...course, keywords, choice: { kind:"new", ...course } };
}
const catalogOptions = new Map(courseCatalog.map(c => [c.code, catalogOption(c)]));

// A full school code is a distinct choice. Existing courses and templates always win.
export function schoolOption(code: string, index: Map<string, Option | null>) {
  if (code.length !== 6 || index.has(code)) return;
  const course = lookupCourse(code);
  if (course) return catalogOption(course);
}

export function courseOptions({ courses, courseTemplates, profile }: Pick<State, "courses" | "courseTemplates" | "profile">, selected: Choice[]) {
  const mine: Option[] = courses.filter(c => c.status !== "Dropped").map(c => ({
    ...c, choice: { kind:"existing", courseId:c.id }, keywords: lookupCourse(c.code)?.keywords,
  }));
  const owned = new Set(mine.map(c => codeKey(c.code)));
  const templates: Option[] = courseTemplates.filter(c => !owned.has(codeKey(c.code))).map(c => ({
    ...c, choice: { kind:"template", templateId:c.id }, keywords: lookupCourse(c.code)?.keywords,
  }));
  const catalog = new Map(catalogOptions);
  for (const code of owned) catalog.delete(code);
  // Keep custom choices editable until the plan is saved as real courses.
  for (const item of selected) {
    if (item.kind !== "new") continue;
    const code = codeKey(item.code);
    if (!owned.has(code)) catalog.set(code, { ...item, choice:item, keywords:lookupCourse(code)?.keywords });
  }
  const common = [...catalog.values()].sort((a,b) =>
    Number(b.gradeLevel === profile.currentGrade) - Number(a.gradeLevel === profile.currentGrade));
  return { mine, templates, common };
}

export function courseCodeIndex({ mine, templates, common }: ReturnType<typeof courseOptions>, preferred: Choice[]) {
  const index = new Map<string, Option | null>();
  // A school template takes precedence over the catalog. Ask before choosing between schools.
  for (const option of templates) {
    const code = codeKey(option.code);
    index.set(code, index.has(code) ? null : option);
  }
  for (const option of mine) index.set(codeKey(option.code), option);
  // Preserve explicit choices, including a custom course with the same code as a template.
  const ids = new Set(preferred.map(choiceId));
  for (const option of templates) {
    if (ids.has(choiceId(option.choice))) index.set(codeKey(option.code), option);
  }
  for (const option of common) {
    const code = codeKey(option.code);
    if (!index.has(code) || ids.has(choiceId(option.choice))) index.set(code, option);
  }
  return index;
}

export function readCourseCodes(text: string, index: Map<string, Option | null>, otherTerms: Map<string, number>) {
  const seen = new Set<string>();
  return text.split(/\r?\n/).map((line, i) => {
    const code = codeKey(line);
    const option = index.has(code) ? index.get(code) : schoolOption(code, index);
    const other = otherTerms.get(code);
    const issue = other ? "other" : seen.has(code) ? "duplicate" :
      option === null ? "ambiguous" : !option ? "unknown" : undefined;
    seen.add(code);
    return { line: i + 1, code, other, issue, option: issue ? undefined : option };
  }).filter(row => row.code);
}
