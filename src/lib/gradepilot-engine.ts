import {
  assessmentTypes,
  type AssessmentStatus,
  type AssessmentType,
  type CourseEvaluation,
  type FinalProjection,
  type GoalCourseImpact,
  type GoalGapResult,
  type GoalGapStatus,
  type GradeAssessment,
  type GradeAIPriority,
  type GradeCourse,
  type GradeHistoryPoint,
  type GradeOverviewSummary,
  type GradeSummary,
  type PerformanceTrend,
  type PhaseComparison,
  type PredictionUnavailableReason,
  type ProjectionItem,
  type RequiredFutureStatus,
  type RiskReason,
  type TargetResult,
  type TargetStatus,
  type TrendInfo,
  type TypePerformance,
  type UniversityGoal,
} from "./gradepilot";

const EPSILON = 1e-9;

export const clamp = (value: number, min = 0, max = 100) => Math.min(max, Math.max(min, value));
export const roundScore = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
};

type WeightedItem = { percentage: number; weight: number };

function safeWeight(value: number) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function average(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/** Weighted average; falls back to a simple mean if every item has zero weight. */
function weightedAverage(items: WeightedItem[]) {
  if (!items.length) return null;
  const totalWeight = items.reduce((sum, item) => sum + safeWeight(item.weight), 0);
  if (totalWeight > EPSILON) {
    return items.reduce((sum, item) => sum + item.percentage * safeWeight(item.weight), 0) / totalWeight;
  }
  return items.reduce((sum, item) => sum + item.percentage, 0) / items.length;
}

export function isGradedAssessment(a: Pick<GradeAssessment, "status" | "score">) {
  return a.status === "graded" && a.score !== null && Number.isFinite(a.score);
}

export function assessmentPercentage(a: Pick<GradeAssessment, "status" | "score" | "maxScore">) {
  if (!isGradedAssessment(a) || !Number.isFinite(a.maxScore) || a.maxScore <= 0) return null;
  return clamp((a.score as number) / a.maxScore * 100);
}

export function effectiveDate(a: Pick<GradeAssessment, "assessmentDate" | "createdAt">) {
  return a.assessmentDate || (a.createdAt ? a.createdAt.slice(0, 10) : "");
}

function chronological<T extends Pick<GradeAssessment, "assessmentDate" | "createdAt" | "id" | "name">>(assessments: T[]) {
  return [...assessments].sort((a, b) =>
    effectiveDate(a).localeCompare(effectiveDate(b)) ||
    a.createdAt.localeCompare(b.createdAt) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id));
}

/** Group chronological assessments by their effective date, preserving order within a date. */
function byAssessmentDate(gradedChronological: GradeAssessment[]) {
  const groups: GradeAssessment[][] = [];
  let lastDate = "";
  for (const item of gradedChronological) {
    const date = effectiveDate(item);
    if (!groups.length || date !== lastDate) {
      groups.push([item]);
      lastDate = date;
    } else {
      groups[groups.length - 1].push(item);
    }
  }
  return groups;
}

/**
 * Use date-level windows for trends. Multiple assessments recorded on the same
 * date are one evidence period; their internal order must never decide whether
 * the student is "improving" or "declining".
 */
function recentWindows(gradedChronological: GradeAssessment[]) {
  const groups = byAssessmentDate(gradedChronological);
  if (groups.length <= 1) return { recent: gradedChronological, previous: [] as GradeAssessment[] };
  if (groups.length === 2) return { recent: groups[1], previous: groups[0] };
  if (groups.length === 3) return { recent: [...groups[1], ...groups[2]], previous: groups[0] };
  return { recent: groups.slice(-3).flat(), previous: groups.slice(0, -3).flat() };
}

type BaseAnalysis = {
  assessments: GradeAssessment[];
  graded: GradeAssessment[];
  ungraded: GradeAssessment[];
  gradedWeight: number;
  pendingWeight: number;
  assignedWeight: number;
  unassignedWeight: number;
  overAllocatedWeight: number;
  remainingWeight: number;
  currentGrade: number | null;
  currentContribution: number;
  gradedCount: number;
  pendingCount: number;
  upcomingCount: number;
  typePerformance: TypePerformance[];
  trend: TrendInfo;
  recentBest: number | null;
  recentWorst: number | null;
  maxPossibleFinal: number | null;
  minPossibleFinal: number | null;
};

function analyzeBase(assessments: GradeAssessment[]): BaseAnalysis {
  const graded = assessments.filter(isGradedAssessment);
  const ungraded = assessments.filter(a => !isGradedAssessment(a));
  const pendingCount = ungraded.filter(a => a.status === "pending").length;
  const upcomingCount = ungraded.filter(a => a.status === "upcoming").length;

  const gradedWeight = graded.reduce((sum, a) => sum + safeWeight(a.weight), 0);
  const pendingWeight = ungraded.reduce((sum, a) => sum + safeWeight(a.weight), 0);
  const assignedWeight = gradedWeight + pendingWeight;
  const unassignedWeight = assignedWeight <= 100 ? Math.max(0, 100 - assignedWeight) : 0;
  const overAllocatedWeight = Math.max(0, assignedWeight - 100);
  const remainingWeight = Math.max(0, 100 - gradedWeight);
  const currentGrade = gradedWeight > EPSILON
    ? weightedAverage(graded.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight })))
    : null;
  const currentContribution = currentGrade === null ? 0 : currentGrade * gradedWeight / 100;

  const byType = new Map<AssessmentType, GradeAssessment[]>();
  for (const item of assessments) {
    const list = byType.get(item.type) ?? [];
    list.push(item);
    byType.set(item.type, list);
  }
  const typePerformance: TypePerformance[] = assessmentTypes
    .filter(type => byType.has(type))
    .map(type => {
      const items = byType.get(type) as GradeAssessment[];
      const typeGraded = items.filter(isGradedAssessment);
      const percentages = typeGraded.map(a => assessmentPercentage(a) as number);
      const typeGradedWeight = typeGraded.reduce((sum, a) => sum + safeWeight(a.weight), 0);
      return {
        type,
        count: items.length,
        gradedCount: typeGraded.length,
        pendingCount: items.length - typeGraded.length,
        totalWeight: items.reduce((sum, a) => sum + safeWeight(a.weight), 0),
        gradedWeight: typeGradedWeight,
        average: weightedAverage(typeGraded.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight }))),
        best: percentages.length ? Math.max(...percentages) : null,
        worst: percentages.length ? Math.min(...percentages) : null,
      };
    });

  const ordered = chronological(graded);
  const { recent, previous } = recentWindows(ordered);
  const recentAverage = weightedAverage(recent.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight })));
  const previousAverage = weightedAverage(previous.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight })));
  const change = recentAverage !== null && previousAverage !== null ? recentAverage - previousAverage : 0;
  const direction: TrendInfo["direction"] = recentAverage === null || previousAverage === null
    ? "insufficient"
    : change >= 0.5 ? "up" : change <= -0.5 ? "down" : "stable";
  const recentPercentages = recent.map(a => assessmentPercentage(a) as number).filter(Number.isFinite);
  const recentBest = recentPercentages.length ? Math.max(...recentPercentages) : null;
  const recentWorst = recentPercentages.length ? Math.min(...recentPercentages) : null;

  const validRange = assessments.length > 0 && overAllocatedWeight <= EPSILON;
  const maxPossibleFinal = validRange ? clamp(currentContribution + remainingWeight) : null;
  const minPossibleFinal = validRange ? clamp(currentContribution) : null;

  return {
    assessments,
    graded,
    ungraded,
    gradedWeight,
    pendingWeight,
    assignedWeight,
    unassignedWeight,
    overAllocatedWeight,
    remainingWeight,
    currentGrade,
    currentContribution,
    gradedCount: graded.length,
    pendingCount,
    upcomingCount,
    typePerformance,
    trend: { recentAverage, previousAverage, change, direction, window: recent.length },
    recentBest,
    recentWorst,
    maxPossibleFinal,
    minPossibleFinal,
  };
}

function targetFromBase(base: BaseAnalysis, target: number): TargetResult {
  const hasAssessments = base.assessments.length > 0;
  const hasGradedWork = base.gradedCount > 0 && base.gradedWeight > EPSILON;
  const invalidTarget = !Number.isFinite(target) || target < 0 || target > 100;
  if (invalidTarget) {
    return {
      target, requiredScore: null, status: "invalid", reason: "invalid_target",
      gradedWeight: base.gradedWeight, remainingWeight: base.remainingWeight,
      currentGrade: base.currentGrade, currentContribution: base.currentContribution,
      maxPossibleFinal: base.maxPossibleFinal, minPossibleFinal: base.minPossibleFinal,
      hasAssessments, hasGradedWork,
    };
  }
  if (base.overAllocatedWeight > EPSILON) {
    return {
      target, requiredScore: null, status: "invalid", reason: "weights_exceed_100",
      gradedWeight: base.gradedWeight, remainingWeight: base.remainingWeight,
      currentGrade: base.currentGrade, currentContribution: base.currentContribution,
      maxPossibleFinal: null, minPossibleFinal: null,
      hasAssessments, hasGradedWork,
    };
  }
  if (base.remainingWeight <= EPSILON) {
    const met = base.currentGrade !== null && base.currentContribution >= target - EPSILON;
    return {
      target,
      requiredScore: met ? 0 : null,
      status: met ? "secured" : "unreachable",
      reason: met ? null : "no_remaining_work",
      gradedWeight: base.gradedWeight,
      remainingWeight: 0,
      currentGrade: base.currentGrade,
      currentContribution: base.currentContribution,
      maxPossibleFinal: base.maxPossibleFinal,
      minPossibleFinal: base.minPossibleFinal,
      hasAssessments,
      hasGradedWork,
    };
  }
  const requiredScore = (target - base.currentContribution) / base.remainingWeight * 100;
  let status: TargetStatus;
  let reason: TargetResult["reason"] = null;
  if (requiredScore <= EPSILON) {
    status = "secured";
    reason = "target_already_secured";
  } else if (requiredScore > 100 + 1e-7) {
    status = "unreachable";
  } else {
    status = "achievable";
  }
  return {
    target,
    requiredScore: status === "secured" ? 0 : requiredScore,
    status,
    reason,
    gradedWeight: base.gradedWeight,
    remainingWeight: base.remainingWeight,
    currentGrade: base.currentGrade,
    currentContribution: base.currentContribution,
    maxPossibleFinal: base.maxPossibleFinal,
    minPossibleFinal: base.minPossibleFinal,
    hasAssessments,
    hasGradedWork,
  };
}

/** Scenario rates for one remaining item's type (or unassigned weight when type is null). */
function scenarioRates(base: BaseAnalysis, type: AssessmentType | null) {
  const current = base.currentGrade as number; // only called when graded evidence exists
  const stats = type ? base.typePerformance.find(item => item.type === type) : undefined;
  const anchor = stats?.average ?? current;
  const trend = base.trend.change;
  const expected = clamp(anchor + 0.5 * trend);
  const typeBest = stats?.best ?? anchor;
  const typeWorst = stats?.worst ?? anchor;
  const recentBestGap = base.recentBest !== null ? base.recentBest - current : 0;
  const recentWorstGap = base.recentWorst !== null ? current - base.recentWorst : 0;
  const upside = Math.max(0, typeBest - anchor, recentBestGap);
  const downside = Math.max(0, anchor - typeWorst, recentWorstGap);
  return {
    expected,
    optimistic: clamp(expected + upside),
    conservative: clamp(expected - downside),
  };
}

function project(base: BaseAnalysis): FinalProjection | null {
  if (base.overAllocatedWeight > EPSILON) return null;
  if (base.assessments.length === 0) return null;
  if (base.gradedCount === 0 || base.gradedWeight <= EPSILON || base.currentGrade === null) return null;

  const assumptions = {
    optimistic: "Each remaining item is estimated at the expected rate plus the largest observed positive gap (best recent result or best result in that type).",
    expected: "Each remaining item uses the average for its assessment type, or the current grade when that type has no graded evidence, adjusted by half of the recent trend.",
    conservative: "Each remaining item uses the expected rate minus the largest observed negative gap (weakest recent result or weakest result in that type).",
  };
  const items: ProjectionItem[] = [];
  const remaining = base.remainingWeight;
  if (remaining <= EPSILON) {
    const value = clamp(base.currentGrade);
    return { optimistic: value, expected: value, conservative: value, remainingWeight: 0, complete: true, assumptions, items };
  }
  for (const item of base.ungraded) {
    const weight = safeWeight(item.weight);
    if (weight <= EPSILON) continue;
    const rates = scenarioRates(base, item.type);
    items.push({ assessmentId: item.id, name: item.name, type: item.type, weight, ...rates });
  }
  if (base.unassignedWeight > EPSILON) {
    const rates = scenarioRates(base, null);
    items.push({ assessmentId: null, name: "Unassigned weight", type: null, weight: base.unassignedWeight, ...rates });
  }
  const total = (scenario: "optimistic" | "expected" | "conservative") =>
    clamp(base.currentContribution + items.reduce((sum, item) => sum + item[scenario] * item.weight / 100, 0));
  return {
    optimistic: total("optimistic"),
    expected: total("expected"),
    conservative: total("conservative"),
    remainingWeight: remaining,
    complete: false,
    assumptions,
    items,
  };
}

/**
 * Compute the current course grade, remaining weights, deterministic final-grade
 * scenarios and (optionally) the target result. Pending/upcoming assessments are
 * never treated as zero. When weights total more than 100%, projections and
 * target calculations are disabled while the graded-work average remains visible.
 */
export function calculateCourseGrade(assessments: GradeAssessment[], targetGrade: number | null = null): GradeSummary {
  const base = analyzeBase(assessments);
  const projectionUnavailable: PredictionUnavailableReason | null =
    base.overAllocatedWeight > EPSILON ? "weights_exceed_100"
      : base.assessments.length === 0 ? "no_assessments"
        : base.gradedCount === 0 || base.gradedWeight <= EPSILON ? "no_graded_work"
          : null;
  const projection = projectionUnavailable ? null : project(base);
  return {
    currentGrade: base.currentGrade,
    gradedWeight: base.gradedWeight,
    pendingWeight: base.pendingWeight,
    assignedWeight: base.assignedWeight,
    unassignedWeight: base.unassignedWeight,
    overAllocatedWeight: base.overAllocatedWeight,
    remainingWeight: base.remainingWeight,
    gradedCount: base.gradedCount,
    pendingCount: base.pendingCount,
    upcomingCount: base.upcomingCount,
    totalCount: base.assessments.length,
    currentContribution: base.currentContribution,
    projection,
    projectionUnavailable,
    target: targetGrade !== null && Number.isFinite(targetGrade) ? targetFromBase(base, targetGrade) : null,
    typePerformance: base.typePerformance,
    trend: base.trend,
    minPossibleFinal: base.minPossibleFinal,
    maxPossibleFinal: base.maxPossibleFinal,
    hasAssessments: base.assessments.length > 0,
  };
}

/** Pure target-score calculation used by the calculator and target panel. */
export function calculateTargetGrade(assessments: GradeAssessment[], target: number): TargetResult {
  return targetFromBase(analyzeBase(assessments), target);
}

/* ---------------------------------- history ------------------------------------ */

/** Cumulative current-grade trajectory as graded assessments are added chronologically. */
export function buildGradeHistorySeries(assessments: GradeAssessment[]): GradeHistoryPoint[] {
  const graded = chronological(assessments.filter(isGradedAssessment));
  let weightedPoints = 0;
  let weight = 0;
  const result: GradeHistoryPoint[] = [];
  for (const item of graded) {
    const itemWeight = safeWeight(item.weight);
    const percentage = assessmentPercentage(item) as number;
    if (itemWeight > EPSILON) {
      weightedPoints += percentage * itemWeight;
      weight += itemWeight;
    }
    if (weight > EPSILON) {
      result.push({
        assessmentId: item.id,
        name: item.name,
        type: item.type,
        date: effectiveDate(item),
        percentage,
        cumulativeGrade: weightedPoints / weight,
        weight: itemWeight,
      });
    }
  }
  return result;
}

/** Compare the earlier and recent halves of graded work. Requires at least two assessment dates. */
export function compareCoursePhases(assessments: GradeAssessment[]): PhaseComparison {
  const graded = chronological(assessments.filter(isGradedAssessment));
  const groups = byAssessmentDate(graded);
  if (groups.length < 2) return { earlierAverage: null, recentAverage: null, change: null, earlierCount: graded.length, recentCount: 0 };
  const split = Math.floor(groups.length / 2);
  const earlier = groups.slice(0, split).flat();
  const recent = groups.slice(split).flat();
  const earlierAverage = weightedAverage(earlier.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight })));
  const recentAverage = weightedAverage(recent.map(a => ({ percentage: assessmentPercentage(a) as number, weight: a.weight })));
  return {
    earlierAverage,
    recentAverage,
    change: earlierAverage !== null && recentAverage !== null ? recentAverage - earlierAverage : null,
    earlierCount: earlier.length,
    recentCount: recent.length,
  };
}

/* ----------------------------------- goals ------------------------------------- */

function mean(values: number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

/**
 * Compare a student's own university target with the program-calculated grades of
 * the selected courses. Targets are never interpreted as admission requirements.
 */
export function goalGap(
  goal: Pick<UniversityGoal, "id" | "targetAverage" | "targetCourseIds">,
  courses: GradeCourse[],
  assessments: GradeAssessment[],
): GoalGapResult {
  const target = goal.targetAverage;
  const active = courses.filter(course => course.status !== "Dropped");
  const byId = new Map(active.map(course => [course.id, course]));
  const requested = [...new Set(goal.targetCourseIds)];
  const missingCourseIds = requested.filter(id => !byId.has(id));
  const scope = requested.length ? requested.map(id => byId.get(id)).filter((course): course is GradeCourse => !!course) : active;
  const evaluations = scope.map(course => ({ course, summary: calculateCourseGrade(assessments.filter(a => a.courseId === course.id), course.targetGrade) }));
  const included = evaluations.filter(entry => entry.summary.currentGrade !== null);
  const noDataCourseIds = evaluations.filter(entry => entry.summary.currentGrade === null).map(entry => entry.course.id);
  const unavailableProjectionCourseIds = included.filter(entry => entry.summary.overAllocatedWeight > EPSILON).map(entry => entry.course.id);
  const validIncluded = included.filter(entry => entry.summary.overAllocatedWeight <= EPSILON);
  const currentAverage = mean(included.map(entry => entry.summary.currentGrade as number));
  const expectedAverage = mean(validIncluded.map(entry => entry.summary.projection?.expected).filter((value): value is number => typeof value === "number"));
  const maxPossibleAverage = mean(validIncluded.map(entry => entry.summary.maxPossibleFinal).filter((value): value is number => typeof value === "number"));
  const gap = currentAverage === null ? null : target - currentAverage;
  const expectedGap = expectedAverage === null ? null : target - expectedAverage;
  const maxGap = maxPossibleAverage === null ? null : target - maxPossibleAverage;

  let requiredFutureAverage: number | null = null;
  let requiredFutureStatus: RequiredFutureStatus = "unavailable";
  if (included.length > 0) {
    const n = validIncluded.length;
    const sumContributions = validIncluded.reduce((sum, entry) => sum + entry.summary.currentContribution, 0);
    const sumRemaining = validIncluded.reduce((sum, entry) => sum + entry.summary.remainingWeight, 0);
    if (n > 0 && unavailableProjectionCourseIds.length === 0) {
      if (sumRemaining <= EPSILON) {
        if (currentAverage !== null && currentAverage >= target - EPSILON) {
          requiredFutureStatus = "secured";
          requiredFutureAverage = 0;
        } else {
          requiredFutureStatus = "unreachable";
        }
      } else {
        const required = (target * n - sumContributions) / sumRemaining * 100;
        if (required <= EPSILON) {
          requiredFutureStatus = "secured";
          requiredFutureAverage = 0;
        } else if (required > 100 + 1e-7) {
          requiredFutureStatus = "unreachable";
          requiredFutureAverage = required;
        } else {
          requiredFutureStatus = "achievable";
          requiredFutureAverage = required;
        }
      }
    }
  }

  let status: GoalGapStatus;
  if (included.length === 0 || currentAverage === null) status = "insufficient_data";
  else if (currentAverage >= target - EPSILON) status = "met";
  else if (unavailableProjectionCourseIds.length > 0 && validIncluded.length === 0) status = "insufficient_data";
  else if (requiredFutureStatus === "unreachable" || (maxPossibleAverage !== null && maxPossibleAverage < target - EPSILON)) status = "unreachable";
  else if (expectedAverage !== null && expectedAverage >= target - EPSILON) status = "on_track";
  else status = "at_risk";

  const impactCount = validIncluded.length || 1;
  const courseImpacts: GoalCourseImpact[] = included.map(entry => {
    const summary = entry.summary;
    const currentGrade = summary.currentGrade as number;
    const expectedFinal = summary.projection?.expected ?? currentGrade;
    const maxPossibleFinal = summary.maxPossibleFinal ?? currentGrade;
    return {
      courseId: entry.course.id,
      code: entry.course.code,
      name: entry.course.name,
      currentGrade,
      expectedFinal,
      maxPossibleFinal,
      remainingWeight: summary.remainingWeight,
      currentContribution: summary.currentContribution,
      potentialGainOverall: Math.max(0, maxPossibleFinal - expectedFinal) / impactCount,
    };
  });

  return {
    goalId: goal.id,
    targetAverage: target,
    currentAverage,
    expectedFinalAverage: expectedAverage,
    maxPossibleAverage,
    gap,
    expectedGap,
    maxGap,
    requiredFutureAverage,
    requiredFutureStatus,
    status,
    includedCourseIds: included.map(entry => entry.course.id),
    noDataCourseIds,
    missingCourseIds,
    unavailableProjectionCourseIds,
    courseImpacts,
  };
}

/* -------------------------------- overview/risk -------------------------------- */

/** A course needs attention if it is below its target, projected below target, or clearly declining. */
export function evaluateCourse(course: GradeCourse, assessments: GradeAssessment[]): CourseEvaluation {
  const summary = calculateCourseGrade(assessments, course.targetGrade);
  const reasons: RiskReason[] = [];
  if (course.status !== "Dropped" && summary.currentGrade !== null) {
    if (course.targetGrade !== null) {
      if (summary.currentGrade < course.targetGrade - 1e-7) reasons.push("below_target");
      if (summary.projection && summary.projection.expected < course.targetGrade - 1e-7) reasons.push("expected_below_target");
    }
    if (summary.trend.direction === "down" && summary.trend.change <= -3) reasons.push("declining");
  }
  return { course, summary, risk: reasons.length > 0, riskReasons: reasons };
}

export function summarizeGradePilot(courses: GradeCourse[], assessments: GradeAssessment[]): GradeOverviewSummary {
  const active = courses.filter(course => course.status !== "Dropped");
  const evaluations = active.map(course => evaluateCourse(course, assessments.filter(a => a.courseId === course.id)));
  const graded = evaluations.filter(entry => entry.summary.currentGrade !== null);
  const grades = graded.map(entry => ({ courseId: entry.course.id, grade: entry.summary.currentGrade as number }));
  const highest = grades.length ? grades.reduce((best, item) => item.grade > best.grade ? item : best) : null;
  const lowest = grades.length ? grades.reduce((worst, item) => item.grade < worst.grade ? item : worst) : null;
  const targetAverage = mean(active.map(course => course.targetGrade).filter((value): value is number => value !== null));
  const predictedAverage = mean(graded.map(entry => entry.summary.projection?.expected).filter((value): value is number => typeof value === "number"));
  return {
    courses: evaluations,
    overallAverage: mean(grades.map(item => item.grade)),
    highest,
    lowest,
    targetAverage,
    predictedAverage,
    coursesAtRisk: evaluations.filter(entry => entry.risk).length,
    activeCourseCount: active.length,
    gradedCourseCount: graded.length,
  };
}

/* ------------------------------------ misc ------------------------------------- */

export function inferAssessmentType(value: string): AssessmentType {
  const text = value.normalize("NFKC").trim().toLowerCase();
  if (/\bmid[\s-]?term\b/.test(text)) return "midterm";
  if (/\bfinal\b/.test(text)) return "final";
  if (/\bquiz(?:zes)?\b/.test(text)) return "quiz";
  if (/\b(?:test|exam(?:ination)?)\b/.test(text)) return "test";
  if (/\bpresentation\b/.test(text)) return "presentation";
  if (/\bproject\b/.test(text)) return "project";
  if (/\b(?:assignment|homework|essay|reading|worksheet|lab|portfolio|paper)\b/.test(text)) return "assignment";
  return "other";
}

export function normalizeAssessmentName(value: string) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function trendDirectionFromChange(change: number): PerformanceTrend {
  return change >= 0.5 ? "improving" : change <= -0.5 ? "declining" : "stable";
}

export function priorityWeight(priority: GradeAIPriority) {
  return priority === "high" ? 3 : priority === "medium" ? 2 : 1;
}

export { assessmentTypes };
