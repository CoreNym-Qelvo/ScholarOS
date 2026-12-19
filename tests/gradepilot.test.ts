import { strict as assert } from "node:assert";
import test from "node:test";
import type { GradeAssessment, GradeCourse, UniversityGoal } from "../src/lib/gradepilot";
import {
  buildGradeHistorySeries,
  calculateCourseGrade,
  calculateTargetGrade,
  compareCoursePhases,
  evaluateCourse,
  goalGap,
  inferAssessmentType,
  normalizeAssessmentName,
  summarizeGradePilot,
} from "../src/lib/gradepilot-engine";
import { schemas } from "../src/lib/model";

let sequence = 0;
function assessment(overrides: Partial<GradeAssessment> & { score?: number | null; maxScore?: number; weight?: number }): GradeAssessment {
  const score = overrides.score === undefined ? 80 : overrides.score;
  const status = overrides.status ?? (score === null ? "pending" : "graded");
  const createdAt = overrides.createdAt ?? `2026-01-${String(++sequence).padStart(2, "0")}T12:00:00.000Z`;
  return {
    id: overrides.id ?? `a${++sequence}`,
    courseId: overrides.courseId ?? "course-1",
    name: overrides.name ?? "Assessment",
    type: overrides.type ?? "assignment",
    status,
    score,
    maxScore: overrides.maxScore ?? 100,
    weight: overrides.weight ?? 100,
    assessmentDate: overrides.assessmentDate ?? "2026-01-01",
    notes: overrides.notes ?? "",
    source: overrides.source ?? "manual",
    sourceId: overrides.sourceId ?? null,
    createdAt,
    updatedAt: overrides.updatedAt ?? createdAt,
  };
}

const course = (id: string, targetGrade: number | null, status = "In Progress"): GradeCourse => ({
  id, code: id.toUpperCase(), name: `Course ${id}`, credits: 1, status, targetGrade,
  gradingRules: "", color: "#b7a0fc", gradeLevel: "12",
});

test("current grade uses only graded work and keeps zero scores while pending work stays uncounted", () => {
  const items = [
    assessment({ id: "a", score: 80, maxScore: 100, weight: 20 }),
    assessment({ id: "b", score: 0, maxScore: 50, weight: 10 }),
    assessment({ id: "c", score: null, status: "pending", weight: 30, type: "quiz" }),
    assessment({ id: "d", score: null, status: "upcoming", weight: 10, type: "final" }),
  ];
  const summary = calculateCourseGrade(items, 85);
  assert.equal(summary.gradedCount, 2);
  assert.equal(summary.pendingCount, 1);
  assert.equal(summary.upcomingCount, 1);
  assert.equal(summary.gradedWeight, 30);
  assert.equal(summary.pendingWeight, 40);
  assert.equal(summary.assignedWeight, 70);
  assert.equal(summary.unassignedWeight, 30);
  assert.equal(summary.remainingWeight, 70);
  assert.ok(Math.abs((summary.currentGrade as number) - 1600 / 30) < 1e-9);
  assert.ok(Math.abs(summary.currentContribution - 16) < 1e-9);
  assert.ok(summary.projection);
  assert.equal(summary.projection!.items.reduce((sum, item) => sum + item.weight, 0), 70);
  assert.ok(summary.projection!.optimistic >= summary.projection!.expected);
  assert.ok(summary.projection!.expected >= summary.projection!.conservative);
  assert.ok(summary.currentGrade! >= 0 && summary.currentGrade! <= 100);
  assert.equal(summary.typePerformance.find(item => item.type === "assignment")!.average, 53.333333333333336);
  assert.equal(summary.typePerformance.find(item => item.type === "quiz")!.average, null);

  const changed = items.map(item => item.id === "b" ? { ...item, score: 40 } : item);
  const next = calculateCourseGrade(changed, 85);
  assert.ok(Math.abs((next.currentGrade as number) - 80) < 1e-9);
  assert.equal(next.unassignedWeight, 30);
});

test("editing a score or changing weights immediately changes the current grade and target requirement", () => {
  const first = calculateTargetGrade([
    assessment({ score: 80, weight: 60 }),
    assessment({ score: null, status: "pending", weight: 40, type: "final" }),
  ], 90);
  assert.equal(first.requiredScore, 105);
  assert.equal(first.status, "unreachable");
  assert.equal(first.maxPossibleFinal, 88);
  assert.equal(first.remainingWeight, 40);
  assert.ok(Math.abs(first.currentContribution - 48) < 1e-9);
  assert.equal(first.hasGradedWork, true);

  const edited = calculateTargetGrade([
    assessment({ score: 95, weight: 80 }),
    assessment({ score: null, status: "upcoming", weight: 20, type: "final" }),
  ], 90);
  assert.equal(edited.status, "achievable");
  assert.equal(edited.requiredScore, 70);
  assert.equal(edited.maxPossibleFinal, 96);
  assert.equal(edited.currentGrade, 95);
});

test("weights below 100% remain visible, target calculations show the unattainable maximum, and weights above 100% disable projections", () => {
  const partial = calculateCourseGrade([
    assessment({ score: 80, weight: 40 }),
    assessment({ score: 90, weight: 30 }),
  ], 90);
  assert.equal(partial.assignedWeight, 70);
  assert.equal(partial.unassignedWeight, 30);
  assert.equal(partial.overAllocatedWeight, 0);
  assert.ok(Math.abs((partial.currentGrade as number) - 84.28571428571429) < 1e-9);
  assert.equal(partial.projection!.items.find(item => item.type === null)!.weight, 30);
  assert.equal(partial.target!.status, "unreachable");
  assert.ok(Math.abs((partial.target!.requiredScore as number) - 310 / 3) < 1e-9);
  assert.ok(Math.abs((partial.target!.maxPossibleFinal as number) - 89) < 1e-9);

  const complete = calculateCourseGrade([
    assessment({ score: 77, weight: 100 }),
  ], 80);
  assert.equal(complete.projection!.complete, true);
  assert.equal(complete.projection!.expected, 77);
  assert.equal(complete.projection!.remainingWeight, 0);
  assert.equal(complete.target!.status, "unreachable");
  assert.equal(complete.target!.reason, "no_remaining_work");
  assert.equal(complete.target!.maxPossibleFinal, 77);

  const over = calculateCourseGrade([
    assessment({ score: 80, weight: 60 }),
    assessment({ score: 90, weight: 50 }),
  ], 95);
  assert.equal(over.overAllocatedWeight, 10);
  assert.equal(over.projection, null);
  assert.equal(over.projectionUnavailable, "weights_exceed_100");
  assert.equal(over.target!.status, "invalid");
  assert.equal(over.target!.reason, "weights_exceed_100");
  assert.ok(over.currentGrade !== null);
});

test("scenario predictions use type performance, recent trend and observed variation with explicit assumptions", () => {
  const items = [
    assessment({ id: "q1", type: "quiz", assessmentDate: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z", score: 60, weight: 10 }),
    assessment({ id: "q2", type: "quiz", assessmentDate: "2026-01-02", createdAt: "2026-01-02T00:00:00.000Z", score: 100, weight: 10 }),
    assessment({ id: "t1", type: "test", assessmentDate: "2026-01-03", createdAt: "2026-01-03T00:00:00.000Z", score: 70, weight: 20 }),
    assessment({ id: "t2", type: "test", assessmentDate: "2026-01-04", createdAt: "2026-01-04T00:00:00.000Z", score: 90, weight: 20 }),
    assessment({ id: "final-pending", type: "final", assessmentDate: "2026-02-01", createdAt: "2026-01-05T00:00:00.000Z", score: null, status: "pending", weight: 40 }),
  ];
  const summary = calculateCourseGrade(items, 95);
  assert.equal(summary.currentGrade, 80);
  assert.equal(summary.trend.recentAverage, 84);
  assert.equal(summary.trend.previousAverage, 60);
  assert.equal(summary.trend.change, 24);
  assert.equal(summary.trend.direction, "up");
  assert.equal(summary.projection!.expected, 84.8);
  assert.equal(summary.projection!.optimistic, 88);
  assert.equal(summary.projection!.conservative, 80.8);
  assert.equal(summary.projection!.items.length, 1);
  assert.equal(summary.projection!.items[0].expected, 92);
  assert.match(summary.projection!.assumptions.expected, /half of the recent trend/);
  assert.equal(summary.typePerformance.find(item => item.type === "quiz")!.average, 80);
  assert.equal(summary.typePerformance.find(item => item.type === "test")!.average, 80);
  assert.equal(summary.target!.requiredScore, 117.5);
});

test("same-day assessments do not create a fake trend and phases require separate dates", () => {
  const sameDay = [
    assessment({ name: "Quiz 1", score: 80, weight: 10, assessmentDate: "2026-03-01", createdAt: "2026-03-01T10:00:00.000Z" }),
    assessment({ name: "Homework 1", score: 90, weight: 20, assessmentDate: "2026-03-01", createdAt: "2026-03-01T10:00:00.000Z" }),
  ];
  const summary = calculateCourseGrade(sameDay);
  assert.equal(summary.trend.direction, "insufficient");
  assert.equal(summary.trend.change, 0);
  assert.equal(summary.trend.recentAverage, summary.currentGrade);
  assert.equal(summary.trend.previousAverage, null);
  assert.equal(compareCoursePhases(sameDay).change, null);
  const acrossDates = [
    ...sameDay,
    assessment({ name: "Quiz 2", score: 95, weight: 10, assessmentDate: "2026-03-08", createdAt: "2026-03-08T10:00:00.000Z" }),
  ];
  assert.equal(calculateCourseGrade(acrossDates).trend.direction, "up");
  assert.ok(compareCoursePhases(acrossDates).change !== null);
});

test("insufficient data never produces a fabricated final prediction", () => {
  const noGraded = calculateCourseGrade([
    assessment({ score: null, status: "pending", weight: 40 }),
    assessment({ score: null, status: "upcoming", weight: 60 }),
  ]);
  assert.equal(noGraded.currentGrade, null);
  assert.equal(noGraded.projection, null);
  assert.equal(noGraded.projectionUnavailable, "no_graded_work");
  assert.equal(noGraded.target, null);
  assert.equal(noGraded.unassignedWeight, 0);

  const empty = calculateCourseGrade([]);
  assert.equal(empty.projectionUnavailable, "no_assessments");
  assert.equal(empty.target, null);
  assert.equal(empty.minPossibleFinal, null);
  const target = calculateTargetGrade([], 85);
  assert.equal(target.status, "achievable");
  assert.equal(target.requiredScore, 85);
  assert.equal(target.hasAssessments, false);
  assert.equal(target.hasGradedWork, false);

  const onlyUnassigned = calculateCourseGrade([assessment({ score: 90, weight: 0 })], 85);
  assert.equal(onlyUnassigned.currentGrade, null);
  assert.equal(onlyUnassigned.projectionUnavailable, "no_graded_work");
  assert.equal(onlyUnassigned.unassignedWeight, 100);
});

test("target results distinguish achievable, already secured, unreachable and invalid targets", () => {
  const items = [
    assessment({ score: 80, weight: 60 }),
    assessment({ score: null, status: "pending", weight: 40, type: "final" }),
  ];
  assert.equal(calculateTargetGrade(items, 70).status, "achievable");
  assert.ok(Math.abs((calculateTargetGrade(items, 70).requiredScore as number) - 55) < 1e-9);
  assert.equal(calculateTargetGrade(items, 45).status, "secured");
  assert.equal(calculateTargetGrade(items, 45).requiredScore, 0);
  assert.ok(Math.abs((calculateTargetGrade(items, 100).requiredScore as number) - 130) < 1e-9);
  assert.equal(calculateTargetGrade(items, 101).status, "invalid");
  assert.equal(calculateTargetGrade(items, -1).reason, "invalid_target");
  assert.equal(calculateTargetGrade(items, 48).maxPossibleFinal, 88);
});

test("type detection maps existing assignment, category and quiz labels without inventing new types", () => {
  assert.equal(inferAssessmentType("Quiz"), "quiz");
  assert.equal(inferAssessmentType("Midterm Exam"), "midterm");
  assert.equal(inferAssessmentType("Final Exam"), "final");
  assert.equal(inferAssessmentType("Unit Test"), "test");
  assert.equal(inferAssessmentType("Group Project"), "project");
  assert.equal(inferAssessmentType("Class Presentation"), "presentation");
  assert.equal(inferAssessmentType("Homework"), "assignment");
  assert.equal(inferAssessmentType("Lab"), "assignment");
  assert.equal(inferAssessmentType("Participation"), "other");
  assert.equal(normalizeAssessmentName("  Midterm   EXAM "), "midterm exam");
});

test("university goal gap analysis compares current, expected and maximum possible averages", () => {
  const goal: UniversityGoal = {
    id: "goal-1", universityName: "Example University", program: "Computer Science",
    targetAverage: 90, targetCourseIds: ["c1", "c2", "c3"], applicationYear: 2027,
    notes: "My own goal", createdAt: "", updatedAt: "",
  };
  const courses = [course("c1", 85), course("c2", 88), course("c3", 80)];
  const assessments = [
    assessment({ id: "c1a", courseId: "c1", score: 80, weight: 50 }),
    assessment({ id: "c1b", courseId: "c1", score: null, status: "pending", weight: 50, type: "final" }),
    assessment({ id: "c2a", courseId: "c2", score: 90, weight: 100 }),
  ];
  const result = goalGap(goal, courses, assessments);
  assert.equal(result.currentAverage, 85);
  assert.equal(result.expectedFinalAverage, 85);
  assert.equal(result.maxPossibleAverage, 90);
  assert.equal(result.gap, 5);
  assert.equal(result.requiredFutureAverage, 100);
  assert.equal(result.requiredFutureStatus, "achievable");
  assert.equal(result.status, "at_risk");
  assert.deepEqual(result.includedCourseIds, ["c1", "c2"]);
  assert.deepEqual(result.noDataCourseIds, ["c3"]);
  assert.equal(result.courseImpacts.find(item => item.courseId === "c1")!.potentialGainOverall, 5);
  assert.equal(result.courseImpacts.find(item => item.courseId === "c2")!.potentialGainOverall, 0);

  const unreachable = goalGap({ ...goal, targetAverage: 95 }, courses, assessments);
  assert.equal(unreachable.requiredFutureStatus, "unreachable");
  assert.equal(unreachable.status, "unreachable");
  assert.equal(unreachable.maxPossibleAverage, 90);
  assert.ok(unreachable.requiredFutureAverage! > 100);

  const met = goalGap({ ...goal, targetAverage: 80 }, courses, assessments);
  assert.equal(met.status, "met");
  assert.equal(met.gap, -5);

  const noData = goalGap({ ...goal, targetCourseIds: ["c3"] }, courses, assessments);
  assert.equal(noData.status, "insufficient_data");
  assert.equal(noData.currentAverage, null);
  assert.deepEqual(noData.noDataCourseIds, ["c3"]);
  assert.equal(noData.requiredFutureStatus, "unavailable");

  const missing = goalGap({ ...goal, targetCourseIds: ["c1", "deleted-course"] }, courses, assessments);
  assert.deepEqual(missing.missingCourseIds, ["deleted-course"]);
  assert.deepEqual(missing.includedCourseIds, ["c1"]);
});

test("overview metrics and risk flags use real current grades and ignore dropped courses", () => {
  const courses = [course("c1", 85), course("c2", 80), course("c3", 90, "Dropped")];
  const assessments = [
    assessment({ id: "c1a", courseId: "c1", score: 80, weight: 50, assessmentDate: "2026-01-01" }),
    assessment({ id: "c1b", courseId: "c1", score: null, status: "pending", weight: 50, assessmentDate: "2026-02-01" }),
    assessment({ id: "c2a", courseId: "c2", score: 90, weight: 100, assessmentDate: "2026-01-01" }),
    assessment({ id: "c3a", courseId: "c3", score: 20, weight: 100, assessmentDate: "2026-01-01" }),
  ];
  const overview = summarizeGradePilot(courses, assessments);
  assert.equal(overview.activeCourseCount, 2);
  assert.equal(overview.gradedCourseCount, 2);
  assert.equal(overview.courses.length, 2);
  assert.equal(overview.overallAverage, 85);
  assert.deepEqual(overview.highest, { courseId: "c2", grade: 90 });
  assert.deepEqual(overview.lowest, { courseId: "c1", grade: 80 });
  assert.equal(overview.targetAverage, 82.5);
  assert.equal(overview.predictedAverage, 85);
  assert.equal(overview.coursesAtRisk, 1);
  const c1 = overview.courses.find(entry => entry.course.id === "c1")!;
  assert.equal(c1.risk, true);
  assert.deepEqual(c1.riskReasons, ["below_target", "expected_below_target"]);
  assert.equal(overview.courses.find(entry => entry.course.id === "c2")!.risk, false);

  const declining = evaluateCourse(course("c4", null), [
    assessment({ courseId: "c4", score: 95, weight: 50, assessmentDate: "2026-01-01", createdAt: "2026-01-01T00:00:00.000Z" }),
    assessment({ courseId: "c4", score: 80, weight: 50, assessmentDate: "2026-01-02", createdAt: "2026-01-02T00:00:00.000Z" }),
  ]);
  assert.equal(declining.risk, true);
  assert.deepEqual(declining.riskReasons, ["declining"]);
});

test("history snapshots and phase comparisons are chronological and weight-aware", () => {
  const items = [
    assessment({ id: "one", score: 90, weight: 20, assessmentDate: "2026-01-03", createdAt: "2026-01-01T00:00:00.000Z" }),
    assessment({ id: "two", score: 80, weight: 30, assessmentDate: "2026-01-01", createdAt: "2026-01-02T00:00:00.000Z" }),
    assessment({ id: "three", score: 70, weight: 50, assessmentDate: "2026-01-02", createdAt: "2026-01-03T00:00:00.000Z" }),
    assessment({ id: "pending", score: null, status: "upcoming", weight: 20, assessmentDate: "2026-01-04" }),
  ];
  const series = buildGradeHistorySeries(items);
  assert.deepEqual(series.map(point => point.assessmentId), ["two", "three", "one"]);
  assert.equal(series[0].percentage, 80);
  assert.equal(series[0].cumulativeGrade, 80);
  assert.equal(series[1].cumulativeGrade, 73.75);
  assert.ok(Math.abs(series[2].cumulativeGrade - 77) < 1e-9);
  const phases = compareCoursePhases(items);
  assert.equal(phases.earlierCount, 1);
  assert.equal(phases.recentCount, 2);
  assert.equal(phases.earlierAverage, 80);
  assert.ok(Math.abs((phases.recentAverage as number) - 5300 / 70) < 1e-9);
  assert.ok(Math.abs((phases.change as number) - (5300 / 70 - 80)) < 1e-9);
  assert.equal(compareCoursePhases(items.slice(0, 1)).change, null);
});

test("course schemas keep existing target and grading rules available for GradePilot reuse", () => {
  const parsed = schemas.courses.parse({ code: "MHF4U", name: "Advanced Functions", targetGrade: 88, gradingRules: "Tests 70%, Final 30%" });
  assert.equal(parsed.targetGrade, 88);
  assert.equal(parsed.gradingRules, "Tests 70%, Final 30%");
  assert.throws(() => schemas.courses.parse({ code: "MHF4U", name: "Advanced Functions", targetGrade: 102 }));
});
