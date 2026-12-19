import { lookupCourse } from "./course-catalog";
import { codeKey, type Course } from "./model";

export const maxImportRows = 100;
export const maxImportLength = 24000;

const errors = {
  columns: ["Use code, grade, and credits, followed by an optional name.", "请按课程代码、成绩、学分的顺序填写，最后可以添加课程名称。"],
  code: ["Enter a valid course code.", "请输入有效的课程代码。"],
  grade: ["Enter a grade from 0 to 100 or leave it blank.", "成绩必须在 0 到 100 之间，也可以留空。"],
  credits: ["Enter credits from 0 to 30.", "请输入 0 到 30 之间的学分。"],
  name: ["Enter a name for a course outside the catalog, up to 180 characters.", "课程库未收录的课程须填写名称，最多 180 个字符。"],
  duplicate: ["This code is repeated in the pasted list.", "这个代码在粘贴的列表里重复出现。"],
} as const;

export function importError(error: keyof typeof errors, locale: "en" | "zh") {
  return errors[error][locale === "zh" ? 1 : 0];
}

type ImportedCourse = Pick<Course, "code" | "name" | "credits" | "subject" | "gradeLevel"> & { score: number | null };
type ImportRow =
  | { line: number; course: ImportedCourse; existing: boolean }
  | { line: number; error: keyof typeof errors };

const unquote = (value: string) => value.trim().replace(/^"((?:[^"]|"")*)"$/, (_, text: string) => text.replaceAll('""', '"'));
const decimal = (value: string) => /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;

export function completedCoursePreview(text: string, courses: Pick<Course, "code">[]) {
  const existing = new Set(courses.map(course => codeKey(course.code)));
  const seen = new Set<string>();
  const rows: ImportRow[] = [];
  for (const [index, raw] of text.split(/\r\n|\r|\n/).entries()) {
    if (!raw.trim()) continue;
    const separator = raw.includes("\t") ? "\t" : raw.includes(",") ? "," : "，";
    const parts = raw.split(separator);
    const [codeInput = "", grade = "", creditsInput = ""] = parts.slice(0, 3).map(unquote);
    if (!rows.length && /^(?:code|course code|课程代码|課程代碼)$/i.test(codeInput) &&
        /^(?:grade|score|成绩|成績)$/i.test(grade)) continue;

    const line = index + 1;
    const code = codeKey(codeInput);
    const catalog = lookupCourse(code);
    const name = unquote(parts.slice(3).join(separator)) || catalog?.name || "";
    const score = grade ? decimal(grade.replace(/%$/, "").trim()) : null;
    const credits = decimal(creditsInput);
    let error: keyof typeof errors | undefined;
    if (parts.length < 3) error = "columns";
    else if (!/^[A-Z0-9][A-Z0-9-]{0,23}$/.test(code)) error = "code";
    else if (seen.has(code)) error = "duplicate";
    else if (score !== null && !(score >= 0 && score <= 100)) error = "grade";
    else if (!(credits >= 0 && credits <= 30)) error = "credits";
    else if (!existing.has(code) && (!name || name.length > 180)) error = "name";
    if (error) {
      rows.push({ line, error });
    } else {
      seen.add(code);
      rows.push({
        line, existing: existing.has(code),
        course: { code, name, score, credits, subject: catalog?.subject ?? "", gradeLevel: catalog?.gradeLevel ?? "" },
      });
    }
    if (rows.length > maxImportRows) break;
  }
  return rows;
}
