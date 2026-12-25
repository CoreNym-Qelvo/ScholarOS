import { strict as assert } from "node:assert";
import test from "node:test";
import { buildAssessmentCore, examAssessmentType } from "../src/lib/assessment-core";
import type {
  GradeAssessment, GradeCourse, GradeSyncPreview, SyncCandidate,
} from "../src/lib/gradepilot";

const course: GradeCourse = {
  id: "course-1", code: "SPH4U", name: "Physics", credits: 1, status: "In Progress",
  targetGrade: 85, gradingRules: "", color: "#b7a0fc", gradeLevel: "12",
};

function candidate(overrides: Partial<SyncCandidate> & Pick<SyncCandidate, "key" | "source" | "sourceId">): SyncCandidate {
  return {
    courseId: course.id, courseCode: course.code, courseName: course.name,
    name: "Record", type: "assignment", score: 70, maxScore: 100, percentage: 70, weight: 30,
    assessmentDate: "2026-02-04", notes: "",
    existingSyncedId: null, differsFromSynced: false, manualMatchId: null,
    duplicateKeys: [], duplicateAssessmentIds: [], ...overrides,
  };
}

function assessment(id: string, overrides: Partial<GradeAssessment> = {}): GradeAssessment {
  return {
    id, courseId: course.id, name: "Homework 1", type: "assignment", status: "graded",
    score: 80, maxScore: 100, weight: 20, assessmentDate: "2026-02-01", notes: "",
    source: "manual", sourceId: null, createdAt: "2026-02-01T12:00:00.000Z",
    updatedAt: "2026-02-01T12:00:00.000Z", ...overrides,
  };
}

test("mock exams map to the GradePilot quiz, midterm and final assessment types", () => {
  assert.equal(examAssessmentType(undefined), "quiz");
  assert.equal(examAssessmentType({ minutes: 30, phase: "custom", level: "quiz" }), "quiz");
  assert.equal(examAssessmentType({ minutes: 30, phase: "custom", level: "major", term: "midterm" }), "midterm");
  assert.equal(examAssessmentType({ minutes: 30, phase: "custom", level: "major", term: "final" }), "final");
  assert.equal(examAssessmentType({ minutes: 30, phase: "custom", level: "major" }), "test");
});

test("the unified view counts GradePilot once, adds unambiguous unsynced sources and excludes ambiguous records", () => {
  const manual = assessment("manual-1");
  const synced = assessment("synced-1", {
    name: "Quiz 1", source: "assignment", sourceId: "assignment-1", score: 90, weight: 10,
    assessmentDate: "2026-02-02",
  });
  const mock = assessment("mock-1", {
    name: "AI mock exam · Final exam · 2026-02-04", type: "final", source: "mock_exam",
    sourceId: "mock-attempt", score: 60, weight: 0, assessmentDate: "2026-02-04", status: "graded",
  });
  const preview: GradeSyncPreview = {
    candidates: [
      candidate({ key: "assignment:assignment-1", source: "assignment", sourceId: "assignment-1",
        name: "Quiz 1", existingSyncedId: synced.id }),
      candidate({ key: "grade:grade-1", source: "grade", sourceId: "grade-1",
        name: "Lab 1", type: "assignment", score: 70, weight: 30 }),
      candidate({ key: "mock_exam:mock-attempt", source: "mock_exam", sourceId: "mock-attempt",
        name: mock.name, type: "final", score: 60, weight: 0 }),
      candidate({ key: "grade:manual-match", source: "grade", sourceId: "manual-match",
        name: "Homework 1", manualMatchId: manual.id }),
      candidate({ key: "assignment:duplicate", source: "assignment", sourceId: "duplicate",
        name: "Homework 1", duplicateAssessmentIds: [manual.id] }),
      candidate({ key: "quiz_center:amb-1", source: "quiz_center", sourceId: "amb-1",
        name: "Ambiguous quiz", type: "quiz", weight: 0, duplicateKeys: ["quiz_center:amb-2"] }),
    ],
    counts: { total: 6, available: 2, alreadySynced: 1, outOfDate: 0, manualMatches: 1, possibleDuplicates: 1 },
  };
  const core = buildAssessmentCore({
    courses: [course], assessments: [manual, synced],
    preview, generatedAt: "2026-12-25T00:00:00.000Z",
  });
  const result = core.courses[0];
  assert.equal(result.records.length, 4);
  assert.equal(result.records.filter(record => record.inGradePilot).length, 2);
  assert.equal(result.records.filter(record => !record.inGradePilot).map(record => record.name).sort().join(","),
    "AI mock exam · Final exam · 2026-02-04,Lab 1");
  assert.ok(Math.abs((result.summary.currentGrade ?? 0) - 76.66666666666667) < 1e-9);
  assert.ok(Math.abs((result.gradePilotSummary.currentGrade ?? 0) - 83.33333333333333) < 1e-9);
  assert.equal(result.records.find(record => record.name === "AI mock exam · Final exam · 2026-02-04")?.type, "final");
  assert.deepEqual(result.excluded.map(record => record.reason).sort(),
    ["duplicate", "manual_match", "needs_review", "synced_source"]);
  assert.equal(core.totals.totalRecords, 4);
  assert.equal(core.totals.unsyncedRecords, 2);
  assert.equal(core.totals.mockExamRecords, 1);
  assert.equal(core.totals.needsReview, 1);
  assert.equal(core.totals.unsyncedRecords, core.totals.totalRecords - 2);
});
