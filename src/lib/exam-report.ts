import type { Locale } from "./language";
import type { ExamInfo } from "./practice";

// Compact per-course summaries used by the all-course report. Full questions
// remain in the course-scoped practice history.
export type ExamAttemptSummary = {
  id: string;
  score: number;
  submittedAt: string;
  exam: ExamInfo;
  questionCount: number;
  correct: number;
  earned: number;
  possible: number;
};

export type CourseExamReport = {
  courseId: string;
  code: string;
  name: string;
  attempts: ExamAttemptSummary[];
};

export type ExamReportResponse = { courses: CourseExamReport[] };

export const examReportFilters = ["all", "quiz", "major", "midterm", "final"] as const;
export type ExamReportFilter = typeof examReportFilters[number];

export type ExamReportSummary = {
  courseCount: number;
  coveredCourses: number;
  examCount: number;
  earned: number;
  possible: number;
  percent: number;
};

// A report uses the name the student chose. English names are never reordered
// or translated. Only the untouched default label falls back to the saved
// first and last names, which also preserves the English spelling.
export function reportStudentName(profile: { name: string; firstName?: string; lastName?: string }) {
  const stored = profile.name.trim();
  const first = profile.firstName?.trim() ?? "";
  const last = profile.lastName?.trim() ?? "";
  if (stored && stored !== "Student") return stored;
  if (first && last) {
    const han = /^\p{Script=Han}+$/u;
    return han.test(first) && han.test(last) ? last + first : `${first} ${last}`;
  }
  return first || last || stored;
}

export function examTypeLabel(exam: ExamInfo | undefined, locale: Locale) {
  const zh = locale === "zh";
  if (exam?.level === "major") {
    if (exam.term === "midterm") return zh ? "大考 · 期中" : "Major exam · Midterm";
    if (exam.term === "final") return zh ? "大考 · 期末" : "Major exam · Final";
    return zh ? "大考" : "Major exam";
  }
  if (exam?.level === "quiz") return zh ? "小考" : "Quiz";
  return zh ? "模拟考试" : "Mock exam";
}

export function examReportFilterLabel(filter: ExamReportFilter, locale: Locale) {
  const zh = locale === "zh";
  if (filter === "quiz") return zh ? "小考" : "Quiz";
  if (filter === "major") return zh ? "大考" : "Major exam";
  if (filter === "midterm") return zh ? "期中" : "Midterm";
  if (filter === "final") return zh ? "期末" : "Final";
  return zh ? "全部考试" : "All exams";
}

export function matchesExamFilter(attempt: Pick<ExamAttemptSummary, "exam">, filter: ExamReportFilter) {
  if (filter === "all") return true;
  if (filter === "quiz") return attempt.exam.level === "quiz";
  if (filter === "major") return attempt.exam.level === "major";
  if (filter === "midterm") return attempt.exam.level === "major" && attempt.exam.term === "midterm";
  return attempt.exam.level === "major" && attempt.exam.term === "final";
}

export function filterExamReports(courses: CourseExamReport[], filter: ExamReportFilter): CourseExamReport[] {
  if (filter === "all") return courses;
  return courses.map(course => ({
    ...course,
    attempts: course.attempts.filter(attempt => matchesExamFilter(attempt, filter)),
  }));
}

export function summarizeAttempts(attempts: ExamAttemptSummary[]) {
  const earned = attempts.reduce((sum, attempt) => sum + attempt.earned, 0);
  const possible = attempts.reduce((sum, attempt) => sum + attempt.possible, 0);
  return {
    examCount: attempts.length,
    earned,
    possible,
    percent: possible ? Math.round(earned / possible * 1000) / 10 : 0,
  };
}

export function summarizeExamReports(courses: CourseExamReport[]): ExamReportSummary {
  const attempts = courses.flatMap(course => course.attempts);
  const summary = summarizeAttempts(attempts);
  return {
    courseCount: courses.length,
    coveredCourses: courses.filter(course => course.attempts.length > 0).length,
    ...summary,
  };
}
