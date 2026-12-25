import { strict as assert } from "node:assert";
import test from "node:test";
import {
  examTypeLabel, filterExamReports, reportStudentName, summarizeAttempts, summarizeExamReports,
  type CourseExamReport, type ExamAttemptSummary,
} from "../src/lib/exam-report";
import { createPdfFromJpegPages } from "../src/lib/exam-report-pdf";
import type { ExamInfo } from "../src/lib/practice";

const exam = (level: ExamInfo["level"], term?: ExamInfo["term"]): ExamInfo => ({
  minutes: 30, phase: "custom", level, ...(term ? { term } : {}),
});

const attempt = (id: string, info: ExamInfo, score: number, questionCount: number): ExamAttemptSummary => ({
  id, score, submittedAt: "2026-12-20T12:00:00.000Z", exam: info, questionCount,
  correct: questionCount, earned: score * questionCount, possible: questionCount * 100,
});

const courses: CourseExamReport[] = [
  {
    courseId: "course-1", code: "SPH4U", name: "Physics", attempts: [
      attempt("quiz", exam("quiz"), 80, 5),
      attempt("midterm", exam("major", "midterm"), 90, 2),
      attempt("final", exam("major", "final"), 50, 4),
    ],
  },
  { courseId: "course-2", code: "ENG4U", name: "English", attempts: [] },
];

test("exam labels distinguish quizzes, midterms and finals", () => {
  assert.equal(examTypeLabel(exam("quiz"), "zh"), "小考");
  assert.equal(examTypeLabel(exam("major", "midterm"), "zh"), "大考 · 期中");
  assert.equal(examTypeLabel(exam("major", "final"), "zh"), "大考 · 期末");
  assert.equal(examTypeLabel(exam(undefined), "zh"), "模拟考试");
  assert.equal(examTypeLabel(exam("major", "final"), "en"), "Major exam · Final");
});

test("report student names keep English spelling unchanged", () => {
  assert.equal(reportStudentName({ name: "Alex Chen", firstName: "Alex", lastName: "Chen" }), "Alex Chen");
  assert.equal(reportStudentName({ name: "José García", firstName: "José", lastName: "García" }), "José García");
  assert.equal(reportStudentName({ name: "Student", firstName: "Alex", lastName: "Chen" }), "Alex Chen");
  assert.equal(reportStudentName({ name: "王浩阳", firstName: "浩阳", lastName: "王" }), "王浩阳");
  assert.equal(reportStudentName({ name: "Student", firstName: "浩阳", lastName: "王" }), "王浩阳");
});

test("all-subject reports total courses and individual exams, including empty courses", () => {
  const summary = summarizeExamReports(courses);
  assert.equal(summary.courseCount, 2);
  assert.equal(summary.coveredCourses, 1);
  assert.equal(summary.examCount, 3);
  assert.equal(summary.earned, 780);
  assert.equal(summary.possible, 1100);
  assert.equal(summary.percent, 70.9);
  assert.equal(filterExamReports(courses, "midterm")[0].attempts[0].id, "midterm");
  assert.equal(filterExamReports(courses, "major")[0].attempts.length, 2);
  assert.equal(filterExamReports(courses, "quiz")[0].attempts.length, 1);
  assert.equal(filterExamReports(courses, "final")[1].attempts.length, 0);
  assert.equal(filterExamReports(courses, "all")[0].attempts.length, 3);
  assert.equal(summarizeAttempts(courses[0].attempts).percent, 70.9);
});

test("the PDF writer produces a valid one-page structure with an embedded JPEG", async () => {
  const blob = createPdfFromJpegPages([
    { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), width: 1, height: 1 },
  ], "模拟考试成绩单");
  assert.equal(blob.type, "application/pdf");
  const text = Buffer.from(await blob.arrayBuffer()).toString("latin1");
  assert.match(text, /^%PDF-1\.4\n/);
  assert.match(text, /\/Type \/Page /);
  assert.match(text, /\/Count 1 /);
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.match(text, /xref\n0 7\n/);
  assert.match(text, /startxref\n\d+\n%%EOF/);
});
