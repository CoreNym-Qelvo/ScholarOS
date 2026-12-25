// Shared GradePilot contracts. Calculations live in gradepilot-engine.ts so the
// browser, API routes and AI snapshot builder use the exact same formulas.

export const assessmentTypes = ["assignment", "quiz", "test", "midterm", "final", "project", "presentation", "other"] as const;
export type AssessmentType = typeof assessmentTypes[number];

/** Graded = score present. Pending = submitted and awaiting a grade. Upcoming = not completed yet. */
export const assessmentStatuses = ["graded", "pending", "upcoming"] as const;
export type AssessmentStatus = typeof assessmentStatuses[number];

export const assessmentSources = ["manual", "assignment", "grade", "quiz_center", "mock_exam"] as const;
export type AssessmentSource = typeof assessmentSources[number];
export type SyncedAssessmentSource = Exclude<AssessmentSource, "manual">;

export const assessmentPriorities = ["high", "medium", "low"] as const;
export type GradeAIPriority = typeof assessmentPriorities[number];

export const performanceTrends = ["improving", "declining", "stable", "insufficient"] as const;
export type PerformanceTrend = typeof performanceTrends[number];

export type GradeAssessment = {
  id: string;
  courseId: string;
  name: string;
  type: AssessmentType;
  status: AssessmentStatus;
  score: number | null;
  maxScore: number;
  weight: number;
  /** YYYY-MM-DD, or an empty string when the student did not enter a date. */
  assessmentDate: string;
  notes: string;
  source: AssessmentSource;
  sourceId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type UniversityGoal = {
  id: string;
  universityName: string;
  program: string;
  targetAverage: number;
  targetCourseIds: string[];
  applicationYear: number | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

export type GradeHistoryEventType = "created" | "updated" | "deleted" | "synced" | "sync_updated";

export type AssessmentSnapshot = Pick<GradeAssessment,
  "id" | "name" | "type" | "status" | "score" | "maxScore" | "weight" | "assessmentDate">;

export type GradeHistoryPayload = {
  assessment: AssessmentSnapshot | null;
  previous: AssessmentSnapshot | null;
  summary: {
    currentGrade: number | null;
    gradedWeight: number;
    assignedWeight: number;
    unassignedWeight: number;
    expectedFinal: number | null;
  } | null;
};

export type GradeHistoryEvent = {
  id: string;
  courseId: string;
  assessmentId: string | null;
  event: GradeHistoryEventType;
  payload: GradeHistoryPayload;
  createdAt: string;
};

/* ------------------------------ calculation types ------------------------------ */

export type PredictionUnavailableReason = "no_assessments" | "no_graded_work" | "weights_exceed_100";
export type ScenarioName = "optimistic" | "expected" | "conservative";

export type ProjectionItem = {
  assessmentId: string | null;
  name: string;
  type: AssessmentType | null;
  weight: number;
  optimistic: number;
  expected: number;
  conservative: number;
};

/**
 * Scenario-based final-grade projection. These are program estimates with
 * explicit assumptions, never guarantees and never AI output.
 */
export type FinalProjection = {
  optimistic: number;
  expected: number;
  conservative: number;
  /** Weight not yet graded (pending/upcoming plus unassigned weight), out of 100. */
  remainingWeight: number;
  complete: boolean;
  assumptions: Record<ScenarioName, string>;
  items: ProjectionItem[];
};

export type TargetStatus = "achievable" | "secured" | "unreachable" | "invalid";

export type TargetResult = {
  target: number;
  requiredScore: number | null;
  status: TargetStatus;
  reason: "weights_exceed_100" | "no_remaining_work" | "target_already_secured" | "invalid_target" | null;
  gradedWeight: number;
  remainingWeight: number;
  currentGrade: number | null;
  /** Points toward the final 100 already earned from graded work. */
  currentContribution: number;
  maxPossibleFinal: number | null;
  minPossibleFinal: number | null;
  hasAssessments: boolean;
  hasGradedWork: boolean;
};

export type TypePerformance = {
  type: AssessmentType;
  count: number;
  gradedCount: number;
  pendingCount: number;
  totalWeight: number;
  gradedWeight: number;
  average: number | null;
  best: number | null;
  worst: number | null;
};

export type TrendInfo = {
  recentAverage: number | null;
  previousAverage: number | null;
  /** Recent average minus previous average, in percentage points. Zero when not enough evidence. */
  change: number;
  direction: "up" | "down" | "stable" | "insufficient";
  window: number;
};

export type GradeSummary = {
  currentGrade: number | null;
  gradedWeight: number;
  pendingWeight: number;
  assignedWeight: number;
  unassignedWeight: number;
  overAllocatedWeight: number;
  /** Weight not yet graded plus unassigned weight (100 - graded weight). */
  remainingWeight: number;
  gradedCount: number;
  pendingCount: number;
  upcomingCount: number;
  totalCount: number;
  currentContribution: number;
  projection: FinalProjection | null;
  projectionUnavailable: PredictionUnavailableReason | null;
  target: TargetResult | null;
  typePerformance: TypePerformance[];
  trend: TrendInfo;
  minPossibleFinal: number | null;
  maxPossibleFinal: number | null;
  hasAssessments: boolean;
};

export type GradeHistoryPoint = {
  assessmentId: string;
  name: string;
  type: AssessmentType;
  date: string;
  percentage: number;
  cumulativeGrade: number;
  weight: number;
};

export type PhaseComparison = {
  earlierAverage: number | null;
  recentAverage: number | null;
  change: number | null;
  earlierCount: number;
  recentCount: number;
};

/* --------------------------------- goals/overview ------------------------------- */

export type GradeCourse = {
  id: string;
  code: string;
  name: string;
  credits: number;
  status: string;
  targetGrade: number | null;
  gradingRules: string;
  color: string;
  gradeLevel: string;
};

export type RiskReason = "below_target" | "expected_below_target" | "declining";

export type CourseEvaluation = {
  course: GradeCourse;
  summary: GradeSummary;
  risk: boolean;
  riskReasons: RiskReason[];
};

export type GradeOverviewSummary = {
  courses: CourseEvaluation[];
  overallAverage: number | null;
  highest: { courseId: string; grade: number } | null;
  lowest: { courseId: string; grade: number } | null;
  targetAverage: number | null;
  predictedAverage: number | null;
  coursesAtRisk: number;
  activeCourseCount: number;
  gradedCourseCount: number;
};

export type GoalGapStatus = "insufficient_data" | "met" | "on_track" | "at_risk" | "unreachable";
export type RequiredFutureStatus = "achievable" | "secured" | "unreachable" | "unavailable";

export type GoalCourseImpact = {
  courseId: string;
  code: string;
  name: string;
  currentGrade: number;
  expectedFinal: number;
  maxPossibleFinal: number;
  remainingWeight: number;
  currentContribution: number;
  /** Average points this course could add if remaining work hits 100% instead of the expected scenario. */
  potentialGainOverall: number;
};

export type GoalGapResult = {
  goalId: string;
  targetAverage: number;
  currentAverage: number | null;
  expectedFinalAverage: number | null;
  maxPossibleAverage: number | null;
  /** target - current; positive means the student is below their own goal. */
  gap: number | null;
  expectedGap: number | null;
  maxGap: number | null;
  requiredFutureAverage: number | null;
  requiredFutureStatus: RequiredFutureStatus;
  status: GoalGapStatus;
  includedCourseIds: string[];
  noDataCourseIds: string[];
  missingCourseIds: string[];
  unavailableProjectionCourseIds: string[];
  courseImpacts: GoalCourseImpact[];
};

/* ------------------------------------ sync ------------------------------------- */

export type SyncCandidate = {
  key: string;
  source: SyncedAssessmentSource;
  sourceId: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  name: string;
  type: AssessmentType;
  score: number;
  maxScore: number;
  percentage: number;
  weight: number;
  assessmentDate: string;
  notes: string;
  existingSyncedId: string | null;
  differsFromSynced: boolean;
  manualMatchId: string | null;
  /** Other sync candidates in this course with the same normalized name and date. */
  duplicateKeys: string[];
  /** Existing synced records from another source with the same normalized name and date. */
  duplicateAssessmentIds: string[];
};

export type GradeSyncPreview = {
  candidates: SyncCandidate[];
  counts: {
    total: number;
    available: number;
    alreadySynced: number;
    outOfDate: number;
    manualMatches: number;
    possibleDuplicates: number;
  };
};

/* --------------------------------- reports / AI -------------------------------- */

export type SnapshotAssessment = Pick<GradeAssessment,
  "id" | "name" | "type" | "status" | "score" | "maxScore" | "weight" | "assessmentDate" | "notes" | "source" | "sourceId">;

export type SnapshotCourse = {
  id: string;
  code: string;
  name: string;
  status: string;
  credits: number;
  gradingRules: string;
  targetGrade: number | null;
  summary: GradeSummary;
  assessments: SnapshotAssessment[];
};

export type QuizConceptPerformance = {
  courseId: string;
  conceptId: string;
  conceptTitle: string;
  attempts: number;
  questions: number;
  correct: number;
  mistakes: number;
  averagePoints: number;
  mastery: "Not Started" | "Learning" | "Mastered" | null;
  reviewed: boolean;
};

export type GradeAnalysisLearningSnapshot = {
  included: boolean;
  note: string | null;
  quizConcepts: QuizConceptPerformance[];
  masteredConcepts: number;
  learningConcepts: number;
  totalConcepts: number;
};

export type GradeAnalysisSnapshot = {
  generatedAt: string;
  locale: "en" | "zh";
  student: { timezone: string; currentGrade: string; program: string; schoolName: string };
  overall: {
    overallAverage: number | null;
    targetAverage: number | null;
    predictedAverage: number | null;
    coursesAtRisk: number;
    activeCourseCount: number;
    gradedCourseCount: number;
  };
  courses: SnapshotCourse[];
  goals: Array<{ goal: UniversityGoal; gap: GoalGapResult }>;
  learning: GradeAnalysisLearningSnapshot;
  dataGaps: string[];
};

export type GradeAICitation = {
  assessmentIds: string[];
  conceptIds: string[];
};

export type GradeAICourseAnalysis = {
  courseId: string;
  trend: PerformanceTrend;
  analysis: string;
  assessmentIds: string[];
};

export type GradeAIStrength = GradeAICitation & {
  title: string;
  evidence: string;
  courseId: string | null;
};

export type GradeAIWeakness = GradeAICitation & {
  title: string;
  evidence: string;
  courseId: string | null;
};

export type GradeAITrend = {
  description: string;
  courseId: string | null;
  assessmentIds: string[];
};

export type GradeAIGoalGap = {
  goalId: string;
  description: string;
  assessmentIds: string[];
};

export type GradeAIRecommendation = GradeAICitation & {
  title: string;
  problem: string;
  evidence: string;
  action: string;
  priority: GradeAIPriority;
  dueInDays: number;
  /** Filled by the server from dueInDays and the student's local date. */
  dueDate: string;
  courseId: string | null;
};

/** Validated AI narrative after the server has checked every reference against the snapshot. */
export type GradeAIAnalysis = {
  overallPerformance: string;
  courseAnalyses: GradeAICourseAnalysis[];
  strengths: GradeAIStrength[];
  weaknesses: GradeAIWeakness[];
  gradeTrends: GradeAITrend[];
  universityGoalGap: GradeAIGoalGap[];
  recommendations: GradeAIRecommendation[];
  dataGaps: string[];
  nextReviewInDays: number;
  /** Filled by the server; never trusted from the model. */
  nextReviewDate: string;
};

export type GradeAnalysisReportSummary = {
  id: string;
  title: string;
  model: string;
  locale: "en" | "zh";
  scopeCourseId: string | null;
  promptVersion: string;
  createdAt: string;
  preview: string;
  nextReviewDate: string | null;
  recommendationCount: number;
};

export type GradeAnalysisReport = GradeAnalysisReportSummary & {
  content: GradeAIAnalysis;
  snapshot: GradeAnalysisSnapshot;
};

export type GradePilotBootstrap = {
  assessments: GradeAssessment[];
  goals: UniversityGoal[];
  history: GradeHistoryEvent[];
  reports: GradeAnalysisReportSummary[];
};
