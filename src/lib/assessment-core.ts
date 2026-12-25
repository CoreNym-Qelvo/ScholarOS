import type { ExamInfo } from "./practice";
import type {
  AssessmentSource, AssessmentStatus, AssessmentType, GradeAssessment, GradeCourse, GradeSummary,
  GradeSyncPreview, SyncCandidate,
} from "./gradepilot";
import { calculateCourseGrade } from "./gradepilot-engine";

const typeNames: Record<AssessmentType, string> = {
  assignment: "Assignment", quiz: "Quiz", test: "Test", midterm: "Midterm", final: "Final exam",
  project: "Project", presentation: "Presentation", other: "Other",
};

export function examAssessmentType(exam: ExamInfo | undefined): AssessmentType {
  if (!exam) return "quiz";
  if (exam.level === "major") {
    if (exam.term === "midterm") return "midterm";
    if (exam.term === "final") return "final";
    return "test";
  }
  return "quiz";
}

export function assessmentTypeName(type: AssessmentType) {
  return typeNames[type];
}

export type AssessmentCoreRecord = {
  id: string;
  courseId: string;
  name: string;
  type: AssessmentType;
  status: AssessmentStatus;
  score: number | null;
  maxScore: number;
  weight: number;
  assessmentDate: string;
  notes: string;
  source: AssessmentSource;
  sourceId: string | null;
  inGradePilot: boolean;
  createdAt: string;
  updatedAt: string;
};

export type AssessmentCoreExclusionReason =
  "synced_source" | "out_of_date" | "manual_match" | "duplicate" | "needs_review";

export type AssessmentCoreExcluded = {
  key: string;
  courseId: string;
  name: string;
  type: AssessmentType;
  source: AssessmentSource;
  sourceId: string;
  reason: AssessmentCoreExclusionReason;
  duplicateOf: string | null;
};

export type AssessmentCoreCourse = {
  course: GradeCourse;
  /** Read-only projection combining unambiguous source records with GradePilot. */
  summary: GradeSummary;
  /** The existing GradePilot calculation, shown for comparison. */
  gradePilotSummary: GradeSummary;
  records: AssessmentCoreRecord[];
  excluded: AssessmentCoreExcluded[];
};

export type AssessmentCoreTotals = {
  unifiedAverage: number | null;
  gradePilotAverage: number | null;
  totalRecords: number;
  gradedRecords: number;
  unsyncedRecords: number;
  mockExamRecords: number;
  excludedRecords: number;
  needsReview: number;
};

export type AssessmentCore = {
  generatedAt: string;
  courses: AssessmentCoreCourse[];
  totals: AssessmentCoreTotals;
};

function average(values: (number | null)[]) {
  const present = values.filter((value): value is number => value !== null);
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
}

function coreRecord(assessment: GradeAssessment, inGradePilot: boolean): AssessmentCoreRecord {
  return {
    id: assessment.id, courseId: assessment.courseId, name: assessment.name, type: assessment.type,
    status: assessment.status, score: assessment.score, maxScore: assessment.maxScore, weight: assessment.weight,
    assessmentDate: assessment.assessmentDate, notes: assessment.notes, source: assessment.source,
    sourceId: assessment.sourceId, inGradePilot, createdAt: assessment.createdAt, updatedAt: assessment.updatedAt,
  };
}

function syntheticAssessment(candidate: SyncCandidate): GradeAssessment {
  const stamp = candidate.assessmentDate ? `${candidate.assessmentDate}T12:00:00.000Z` : "1970-01-01T00:00:00.000Z";
  return {
    id: candidate.key, courseId: candidate.courseId, name: candidate.name, type: candidate.type,
    status: "graded", score: candidate.score, maxScore: candidate.maxScore, weight: candidate.weight,
    assessmentDate: candidate.assessmentDate, notes: candidate.notes, source: candidate.source,
    sourceId: candidate.sourceId, createdAt: stamp, updatedAt: stamp,
  };
}

function exclusion(candidate: SyncCandidate): {
  reason: AssessmentCoreExclusionReason;
  duplicateOf: string | null;
} | null {
  if (candidate.existingSyncedId) {
    return {
      reason: candidate.differsFromSynced ? "out_of_date" : "synced_source",
      duplicateOf: candidate.existingSyncedId,
    };
  }
  if (candidate.manualMatchId) return { reason: "manual_match", duplicateOf: candidate.manualMatchId };
  if (candidate.duplicateAssessmentIds.length) {
    return { reason: "duplicate", duplicateOf: candidate.duplicateAssessmentIds[0] };
  }
  if (candidate.duplicateKeys.length) return { reason: "needs_review", duplicateOf: null };
  return null;
}

/**
 * Build a read-only unified assessment view. GradePilot records are the
 * reference copy. Source records that are already represented, or that can be
 * matched to a GradePilot record by the sync rules, are listed but not counted
 * again. Unambiguous source records that have not been synced yet are included
 * with their source weight; ambiguous duplicates are excluded until reviewed.
 */
export function buildAssessmentCore(input: {
  courses: GradeCourse[];
  assessments: GradeAssessment[];
  preview: GradeSyncPreview;
  generatedAt: string;
}): AssessmentCore {
  const activeCourses = input.courses.filter(course => course.status !== "Dropped");
  const activeIds = new Set(activeCourses.map(course => course.id));
  const unified = new Map<string, GradeAssessment[]>();
  const reference = new Map<string, GradeAssessment[]>();
  const records = new Map<string, AssessmentCoreRecord[]>();
  const excluded = new Map<string, AssessmentCoreExcluded[]>();
  for (const course of activeCourses) {
    unified.set(course.id, []);
    reference.set(course.id, []);
    records.set(course.id, []);
    excluded.set(course.id, []);
  }

  for (const assessment of input.assessments) {
    if (!activeIds.has(assessment.courseId)) continue;
    reference.get(assessment.courseId)!.push(assessment);
    unified.get(assessment.courseId)!.push(assessment);
    records.get(assessment.courseId)!.push(coreRecord(assessment, true));
  }
  for (const candidate of input.preview.candidates) {
    if (!activeIds.has(candidate.courseId)) continue;
    const blocked = exclusion(candidate);
    if (blocked) {
      excluded.get(candidate.courseId)!.push({
        key: candidate.key, courseId: candidate.courseId, name: candidate.name, type: candidate.type,
        source: candidate.source, sourceId: candidate.sourceId, ...blocked,
      });
      continue;
    }
    const synthetic = syntheticAssessment(candidate);
    unified.get(candidate.courseId)!.push(synthetic);
    records.get(candidate.courseId)!.push(coreRecord(synthetic, false));
  }

  const courses = activeCourses.map(course => {
    const courseRecords = records.get(course.id)!;
    courseRecords.sort((left, right) =>
      (right.assessmentDate || right.createdAt).localeCompare(left.assessmentDate || left.createdAt) ||
      right.createdAt.localeCompare(left.createdAt) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id));
    return {
      course,
      summary: calculateCourseGrade(unified.get(course.id)!, course.targetGrade),
      gradePilotSummary: calculateCourseGrade(reference.get(course.id)!, course.targetGrade),
      records: courseRecords,
      excluded: excluded.get(course.id)!,
    };
  });
  const allRecords = courses.flatMap(course => course.records);
  const allExcluded = courses.flatMap(course => course.excluded);
  return {
    generatedAt: input.generatedAt,
    courses,
    totals: {
      unifiedAverage: average(courses.map(course => course.summary.currentGrade)),
      gradePilotAverage: average(courses.map(course => course.gradePilotSummary.currentGrade)),
      totalRecords: allRecords.length,
      gradedRecords: allRecords.filter(record => record.status === "graded").length,
      unsyncedRecords: allRecords.filter(record => !record.inGradePilot).length,
      mockExamRecords: allRecords.filter(record => record.source === "mock_exam").length,
      excludedRecords: allExcluded.length,
      needsReview: allExcluded.filter(record => record.reason === "needs_review").length,
    },
  };
}
