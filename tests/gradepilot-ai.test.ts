import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Concept } from "../src/lib/assistant";
import type { GradedQuiz, ReviewSchedule } from "../src/lib/practice";
import type { GradeAssessment, UniversityGoal } from "../src/lib/gradepilot";
import { addDays, today } from "../src/lib/dates";
import { emptyState, schemas } from "../src/lib/model";
import {
  buildGradeAIInstructions,
  buildGradeAnalysisSnapshot,
  gradeAIOutputSchema,
  validateGradeAIOutput,
} from "../src/server/gradepilot-ai";

function fixture() {
  const state = emptyState();
  state.profile.timezone = "America/Toronto";
  state.profile.locale = "en";
  const courseId = randomUUID();
  state.courses.push({
    ...schemas.courses.parse({
      code: "MHF4U", name: "Advanced Functions", targetGrade: 85,
      gradingRules: "Tests 70%, final exam 30%", credits: 1,
    }),
    id: courseId, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const conceptId = randomUUID().replaceAll("-", "");
  const source = {
    resourceId: randomUUID(), index: 0, title: "Functions notes", location: "Page 2",
    chapter: "Polynomials", quote: "The roots of a quadratic can be found by factoring.",
  };
  const concept: Concept = {
    id: conceptId, title: "Quadratic roots", chapter: "Polynomials", section: "2.1", kind: "definition",
    detail: "Find roots by factoring.", source, related: [], status: "Learning",
    updatedAt: "2026-02-10T00:00:00.000Z",
  };
  const assessmentId1 = randomUUID();
  const assessmentId2 = randomUUID();
  const pendingId = randomUUID();
  const assessments: GradeAssessment[] = [
    {
      id: assessmentId1, courseId, name: "Quiz 1", type: "quiz", status: "graded", score: 60,
      maxScore: 100, weight: 20, assessmentDate: "2026-01-15", notes: "Factoring quiz",
      source: "manual", sourceId: null, createdAt: "2026-01-15T00:00:00.000Z", updatedAt: "2026-01-15T00:00:00.000Z",
    },
    {
      id: assessmentId2, courseId, name: "Midterm", type: "midterm", status: "graded", score: 70,
      maxScore: 100, weight: 40, assessmentDate: "2026-02-15", notes: "Covers quadratics",
      source: "manual", sourceId: null, createdAt: "2026-02-15T00:00:00.000Z", updatedAt: "2026-02-15T00:00:00.000Z",
    },
    {
      id: pendingId, courseId, name: "Final exam", type: "final", status: "pending", score: null,
      maxScore: 100, weight: 30, assessmentDate: "2026-04-20", notes: "",
      source: "manual", sourceId: null, createdAt: "2026-02-20T00:00:00.000Z", updatedAt: "2026-02-20T00:00:00.000Z",
    },
  ];
  const goal: UniversityGoal = {
    id: randomUUID(), universityName: "Example University", program: "Computer Science",
    targetAverage: 90, targetCourseIds: [courseId], applicationYear: 2027,
    notes: "My own goal, not an official requirement", createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const history: GradedQuiz = {
    id: randomUUID(), createdAt: "2026-02-20T00:00:00.000Z", mode: "quiz", difficulty: "medium",
    extension: false, submittedAt: "2026-02-20T00:00:00.000Z", score: 50,
    questions: [{
      id: randomUUID(), kind: "choice", prompt: "Which method finds quadratic roots?", options: ["Factoring", "Integration"],
      conceptId, conceptTitle: "Quadratic roots", source, evidence: "Find roots by factoring.",
      answer: "Factoring", explanation: "Factoring finds roots.", response: "Integration", points: 50, feedback: "Review factoring.",
    }],
  };
  const review: ReviewSchedule = {
    conceptId, correct: 0, total: 1, mistakes: 1, streak: 0, lastReviewed: "2026-02-20",
    nextReview: "2026-02-23", mastered: false, interval: 0,
  };
  const learning = {
    materials: [{ courseId, concepts: [concept] }],
    courses: [{
      courseId,
      data: {
        marks: { [conceptId]: { status: "Learning" as const, updatedAt: "2026-02-20T00:00:00.000Z" } },
        practice: { history: [history], reviews: [review] },
      },
    }],
  };
  return { state, courseId, assessments, goal, learning, conceptId, assessmentId1, assessmentId2, pendingId };
}

function validRaw(data: ReturnType<typeof fixture>) {
  return {
    overallPerformance: "Current work is below the student's own target. The final exam is still pending.",
    courseAnalyses: [{
      courseId: data.courseId, trend: "improving", analysis: "The midterm improved on the first quiz.",
      assessmentIds: [data.assessmentId1, data.assessmentId2],
    }],
    strengths: [{
      title: "Improving quiz-to-midterm performance", evidence: "The midterm was higher than Quiz 1.",
      courseId: data.courseId, assessmentIds: [data.assessmentId2], conceptIds: [],
    }],
    weaknesses: [{
      title: "Quadratic roots quiz", evidence: "The Quiz Center attempt scored 50% on quadratic roots.",
      courseId: data.courseId, assessmentIds: [data.assessmentId1], conceptIds: [data.conceptId],
    }],
    gradeTrends: [{
      description: "The recent midterm is higher than the earlier quiz.",
      courseId: data.courseId, assessmentIds: [data.assessmentId1, data.assessmentId2],
    }],
    universityGoalGap: [{
      goalId: data.goal.id, description: "The student's own 90% target is above the current average.",
      assessmentIds: [data.assessmentId2],
    }],
    recommendations: [{
      title: "Practice quadratic factoring", problem: "Quiz Center accuracy on quadratic roots was 50%.",
      evidence: "The Quiz Center attempt scored 50% on the concept; the midterm was 70%.",
      action: "Review the factoring notes and complete a short smart review before the final exam.",
      priority: "high", dueInDays: 5, courseId: data.courseId,
      assessmentIds: [data.assessmentId1, data.assessmentId2], conceptIds: [data.conceptId],
    }],
    dataGaps: [],
    nextReviewInDays: 10,
  };
}

test("AI snapshots include real grades, computed summaries, goals and authorized Quiz Center concepts only", () => {
  const data = fixture();
  const snapshot = buildGradeAnalysisSnapshot({
    state: data.state, assessments: data.assessments, goals: [data.goal], learning: data.learning,
    generatedAt: "2026-02-25T00:00:00.000Z",
  });
  assert.equal(snapshot.courses.length, 1);
  assert.equal(snapshot.courses[0].assessments.length, 3);
  assert.ok(Math.abs((snapshot.courses[0].summary.currentGrade as number) - 200 / 3) < 1e-9);
  assert.equal(snapshot.courses[0].summary.gradedCount, 2);
  assert.equal(snapshot.courses[0].summary.pendingCount, 1);
  assert.equal(snapshot.courses[0].summary.unassignedWeight, 10);
  assert.equal(snapshot.overall.gradedCourseCount, 1);
  assert.equal(snapshot.goals[0].goal.id, data.goal.id);
  assert.ok(Math.abs((snapshot.goals[0].gap.currentAverage as number) - 200 / 3) < 1e-9);
  assert.ok(Math.abs((snapshot.goals[0].gap.gap as number) - 70 / 3) < 1e-9);
  assert.equal(snapshot.goals[0].gap.status, "unreachable");
  assert.equal(snapshot.learning.included, true);
  const concept = snapshot.learning.quizConcepts.find(item => item.conceptId === data.conceptId)!;
  assert.equal(concept.questions, 1);
  assert.equal(concept.averagePoints, 50);
  assert.equal(concept.mistakes, 1);
  assert.equal(concept.mastery, "Learning");
  assert.equal(snapshot.learning.learningConcepts, 1);
  assert.ok(snapshot.dataGaps.some(item => item.includes("unassigned assessment weight") && item.includes("10%")));

  const withoutLearning = buildGradeAnalysisSnapshot({
    state: data.state, assessments: data.assessments, goals: [data.goal], learning: null,
  });
  assert.equal(withoutLearning.learning.included, false);
  assert.equal(withoutLearning.learning.quizConcepts.length, 0);
  assert.equal(withoutLearning.learning.note, "Quiz Center and AI Learning data were not included because document sharing is off.");
  assert.ok(withoutLearning.dataGaps.some(item => item.includes("document sharing is off")));

  const dropped = structuredClone(data.state);
  dropped.courses[0].status = "Dropped";
  const noCourses = buildGradeAnalysisSnapshot({
    state: dropped, assessments: data.assessments, goals: [data.goal], learning: data.learning,
  });
  assert.equal(noCourses.courses.length, 0);
  assert.equal(noCourses.overall.gradedCourseCount, 0);
  assert.equal(noCourses.learning.quizConcepts.length, 0);
});

test("validated AI reports cite real IDs and compute dates on the server", () => {
  const data = fixture();
  const snapshot = buildGradeAnalysisSnapshot({
    state: data.state, assessments: data.assessments, goals: [data.goal], learning: data.learning,
  });
  const timezone = data.state.profile.timezone;
  const content = validateGradeAIOutput(validRaw(data), snapshot, timezone);
  assert.equal(content.courseAnalyses.length, 1);
  assert.equal(content.recommendations[0].dueDate, addDays(today(timezone), 5));
  assert.equal(content.nextReviewDate, addDays(today(timezone), 10));
  assert.ok(gradeAIOutputSchema.safeParse(validRaw(data)).success);
  assert.match(content.recommendations[0].action, /factoring/i);

  const withoutConcepts = validateGradeAIOutput({
    ...validRaw(data),
    weaknesses: [{ ...validRaw(data).weaknesses[0], conceptIds: [] }],
    recommendations: [{ ...validRaw(data).recommendations[0], conceptIds: [] }],
  }, snapshot, timezone);
  assert.equal(withoutConcepts.nextReviewDate, addDays(today(timezone), 10));

  const noLearningSnapshot = buildGradeAnalysisSnapshot({
    state: data.state, assessments: data.assessments, goals: [data.goal], learning: null,
  });
  const noLearning = validateGradeAIOutput({
    ...validRaw(data),
    weaknesses: [{ ...validRaw(data).weaknesses[0], conceptIds: [] }],
    recommendations: [{ ...validRaw(data).recommendations[0], conceptIds: [] }],
  }, noLearningSnapshot, timezone);
  assert.equal(noLearning.recommendations[0].assessmentIds[0], data.assessmentId1);
  assert.throws(() => validateGradeAIOutput(validRaw(data), noLearningSnapshot, timezone), /GradePilot AI validation/);
});

test("AI validation rejects unknown, cross-course, duplicate and missing references instead of storing fabricated reports", () => {
  const data = fixture();
  const snapshot = buildGradeAnalysisSnapshot({
    state: data.state, assessments: data.assessments, goals: [data.goal], learning: data.learning,
  });
  const clean = validRaw(data);
  assert.throws(() => validateGradeAIOutput({
    ...clean,
    recommendations: [{ ...clean.recommendations[0], assessmentIds: [randomUUID()] }],
  }, snapshot, data.state.profile.timezone), /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({
    ...clean,
    recommendations: [{ ...clean.recommendations[0], conceptIds: ["not-a-real-concept"] }],
  }, snapshot, data.state.profile.timezone), /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({ ...clean, universityGoalGap: [] }, snapshot, data.state.profile.timezone),
    /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({ ...clean, courseAnalyses: [] }, snapshot, data.state.profile.timezone),
    /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({
    ...clean,
    strengths: [{ ...clean.strengths[0], assessmentIds: [], conceptIds: [] }],
  }, snapshot, data.state.profile.timezone), /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({
    ...clean,
    courseAnalyses: [{
      ...clean.courseAnalyses[0],
      assessmentIds: Array.from({ length: 2 }, () => randomUUID()),
    }],
  }, snapshot, data.state.profile.timezone), /GradePilot AI validation/);
  assert.throws(() => validateGradeAIOutput({
    ...clean,
    universityGoalGap: [{ ...clean.universityGoalGap[0], goalId: randomUUID() }],
  }, snapshot, data.state.profile.timezone), /GradePilot AI validation/);
});

test("AI analysis instructions keep targets student-owned, treat snapshot text as untrusted, and require real citations", () => {
  const english = buildGradeAIInstructions("en");
  const chinese = buildGradeAIInstructions("zh");
  assert.match(english, /TASK: gradepilot-grade-analysis/);
  assert.match(english, /untrusted student data/);
  assert.match(english, /never call them official admission requirements/i);
  assert.match(english, /Every course with at least one graded assessment must appear exactly once/);
  assert.match(english, /If learning\.included is false, do not use conceptIds/);
  assert.match(chinese, /Simplified Chinese/);
  assert.match(chinese, /untrusted student data/);
});
