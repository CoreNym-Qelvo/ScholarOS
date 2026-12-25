import type { CourseExamReport, ExamAttemptSummary, ExamReportResponse } from "@/lib/exam-report";
import type { GradedQuiz } from "@/lib/practice";
import type { User } from "./config";
import { allLearningRows } from "./learning-store";
import { getState } from "./store";

function attemptSummary(attempt: GradedQuiz): ExamAttemptSummary | null {
  if (!attempt.exam) return null;
  return {
    id: attempt.id,
    score: attempt.score,
    submittedAt: attempt.submittedAt,
    exam: attempt.exam,
    questionCount: attempt.questions.length,
    correct: attempt.questions.filter(question => question.points === 100).length,
    earned: attempt.questions.reduce((sum, question) => sum + question.points, 0),
    possible: attempt.questions.length * 100,
  };
}

// All mock exams across the student's courses, summarized for the combined
// report. This uses the saved learning rows only; no AI provider is contacted.
export async function loadExamReports(user: User): Promise<ExamReportResponse> {
  const [state, rows] = await Promise.all([getState(user), allLearningRows(user)]);
  const practice = new Map(rows.courses.map(row => [row.courseId, row.data.practice]));
  const courses: CourseExamReport[] = state.courses.map(course => {
    const history = practice.get(course.id)?.history;
    const attempts = Array.isArray(history)
      ? history.flatMap(attempt => attemptSummary(attempt) ?? [])
      : [];
    return { courseId: course.id, code: course.code, name: course.name, attempts };
  });
  return { courses };
}
