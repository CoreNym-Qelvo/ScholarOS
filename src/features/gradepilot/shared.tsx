"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ChartColumn, type LucideIcon } from "lucide-react";
import { Empty } from "@/components/ui";
import type { Course, State } from "@/lib/model";
import type {
  AssessmentSource,
  AssessmentStatus,
  AssessmentType,
  GradeCourse,
  GradeSummary,
  GradeAIPriority,
  GoalGapResult,
  GoalGapStatus,
  PerformanceTrend,
  RiskReason,
  UniversityGoal,
} from "@/lib/gradepilot";
import { useHub } from "@/lib/store";

export type Translate = (en: string, zh: string) => string;
export type GpTone = "mint" | "peach" | "blue" | "lilac" | "red" | "muted";

export function toGradeCourse(course: Course): GradeCourse {
  return {
    id: course.id, code: course.code, name: course.name, credits: course.credits, status: course.status,
    targetGrade: course.targetGrade, gradingRules: course.gradingRules ?? "", color: course.color,
    gradeLevel: course.gradeLevel,
  };
}

export function dateLabel(value: string, timezone: string, locale: string, options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "–";
  const date = value.length === 10 ? new Date(`${value}T12:00:00Z`) : new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", { ...options, timeZone: value.length === 10 ? "UTC" : timezone }).format(date);
}

export function dateTimeLabel(value: string, timezone: string, locale: string) {
  return dateLabel(value, timezone, locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function formatPercent(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return `${Number(rounded.toFixed(digits))}%`;
}

export function formatPoints(value: number | null | undefined, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return `${Number(rounded.toFixed(digits))}`;
}

export function typeLabel(t: Translate, type: AssessmentType) {
  switch (type) {
    case "assignment": return t("Assignment", "作业");
    case "quiz": return t("Quiz", "测验");
    case "test": return t("Test", "考试");
    case "midterm": return t("Midterm", "期中考试");
    case "final": return t("Final exam", "期末考试");
    case "project": return t("Project", "项目");
    case "presentation": return t("Presentation", "演示");
    default: return t("Other", "其他");
  }
}

export function statusLabel(t: Translate, status: AssessmentStatus) {
  switch (status) {
    case "graded": return t("Graded", "已评分");
    case "pending": return t("Awaiting grade", "待评分");
    default: return t("Not completed", "未完成");
  }
}

export function statusTone(status: AssessmentStatus): GpTone {
  return status === "graded" ? "mint" : status === "pending" ? "peach" : "blue";
}

export function typeTone(type: AssessmentType): GpTone {
  switch (type) {
    case "quiz": return "lilac";
    case "test": return "peach";
    case "midterm": return "blue";
    case "final": return "red";
    case "project": return "mint";
    case "presentation": return "mint";
    case "assignment": return "mint";
    default: return "muted";
  }
}

export function sourceLabel(t: Translate, source: AssessmentSource) {
  switch (source) {
    case "manual": return t("Manual entry", "手动录入");
    case "assignment": return t("Assignments", "作业模块");
    case "grade": return t("Gradebook", "成绩册");
    case "mock_exam": return t("AI mock exam", "AI 模拟考");
    default: return t("Quiz Center", "测试中心");
  }
}

export function priorityLabel(t: Translate, priority: GradeAIPriority) {
  switch (priority) {
    case "high": return t("High priority", "高优先");
    case "medium": return t("Medium priority", "中优先");
    default: return t("Low priority", "低优先");
  }
}

export function priorityTone(priority: GradeAIPriority): GpTone {
  return priority === "high" ? "red" : priority === "medium" ? "peach" : "mint";
}

export function trendLabel(t: Translate, trend: PerformanceTrend) {
  switch (trend) {
    case "improving": return t("Improving", "上升");
    case "declining": return t("Declining", "下降");
    case "stable": return t("Stable", "稳定");
    default: return t("Not enough evidence", "数据不足");
  }
}

export function trendTone(trend: PerformanceTrend): GpTone {
  return trend === "improving" ? "mint" : trend === "declining" ? "red" : trend === "stable" ? "blue" : "muted";
}

export function goalStatusLabel(t: Translate, status: GoalGapStatus) {
  switch (status) {
    case "met": return t("Target met so far", "目前达到目标");
    case "on_track": return t("On track (Expected)", "预计可达成");
    case "at_risk": return t("Needs improvement", "需要提升");
    case "unreachable": return t("Not reachable with current weights", "按当前权重无法达成");
    default: return t("No graded data", "暂无已评分数据");
  }
}

export function goalStatusTone(status: GoalGapStatus): GpTone {
  return status === "met" ? "mint" : status === "on_track" ? "blue" : status === "at_risk" ? "peach" : status === "unreachable" ? "red" : "muted";
}

export function requiredFutureText(t: Translate, gap: GoalGapResult) {
  if (gap.status === "insufficient_data" || gap.currentAverage === null) {
    return t("Add graded assessments for these target courses to see what future work is required.", "请先为目标课程录入已评分考核，再查看后续成绩要求。");
  }
  if (gap.requiredFutureStatus === "unavailable") {
    return t("A projection is unavailable until the weight setup for these courses is fixed.", "在修复这些课程的权重设置之前，无法计算后续成绩要求。");
  }
  if (gap.requiredFutureStatus === "unreachable") {
    return gap.requiredFutureAverage !== null && gap.requiredFutureAverage > 100
      ? t(`Even 100% on remaining work is not enough; the uniform remaining-work average would need to be ${formatPercent(gap.requiredFutureAverage)}.`,
        `即使后续全部满分也不够；后续统一平均成绩需要达到 ${formatPercent(gap.requiredFutureAverage)}。`)
      : t("There is no remaining weight, so this target is no longer reachable.", "已经没有剩余权重，因此无法再达到该目标。");
  }
  if (gap.requiredFutureStatus === "secured") {
    return t("Your current contribution already secures this target; 0% on all remaining work would still meet it.",
      "你当前的成绩贡献已经锁定该目标；后续全部得 0 分仍可达到。");
  }
  return t(`You need to average ${formatPercent(gap.requiredFutureAverage)} across remaining weighted work in these courses.`,
    `这些课程的后续剩余权重需要平均达到 ${formatPercent(gap.requiredFutureAverage)}。`);
}

export function gapText(t: Translate, gap: number | null) {
  if (gap === null) return t("No current average yet", "暂无当前平均成绩");
  if (Math.abs(gap) < 0.05) return t("Right at your target", "正好达到目标");
  return gap > 0
    ? t(`${formatPoints(gap)} pts below your target`, `低于目标 ${formatPoints(gap)} 分`)
    : t(`${formatPoints(Math.abs(gap))} pts above your target`, `高于目标 ${formatPoints(Math.abs(gap))} 分`);
}

export function riskReasonLabel(t: Translate, reason: RiskReason) {
  switch (reason) {
    case "below_target": return t("Current grade is below the course target.", "当前成绩低于本课程目标。");
    case "expected_below_target": return t("Expected final is below the course target.", "预计最终成绩低于本课程目标。");
    default: return t("Recent assessment results are declining.", "最近考核成绩有所下降。");
  }
}

export function weightStatusLabel(t: Translate, value: string) {
  return value === "In Progress" ? t("In progress", "进行中") : value === "Completed" ? t("Completed", "已完成")
    : value === "Not Started" ? t("Not started", "未开始") : value === "Dropped" ? t("Dropped", "已退课") : value;
}

export function goalCoursesText(t: Translate, goal: UniversityGoal, courses: Course[]) {
  const byId = new Map(courses.map(course => [course.id, course]));
  const names = goal.targetCourseIds.map(id => byId.get(id)).filter((course): course is Course => !!course)
    .map(course => course.code || course.name);
  return names.length ? names.join(" · ") : t("All active courses", "全部在修课程");
}

export function Badge({ tone = "muted", children, title }: { tone?: GpTone; children: ReactNode; title?: string }) {
  return <span className={`gp-badge gp-${tone}`} title={title}>{children}</span>;
}

export function EmptyPanel({ title, description, children, icon: Icon = ChartColumn }: {
  title: ReactNode; description?: ReactNode; children?: ReactNode;
  icon?: LucideIcon;
}) {
  return <div className="panel gp-empty"><Empty title={title} description={description} icon={Icon}>{children}</Empty></div>;
}

export function WeightBar({ summary, label }: {
  summary: Pick<GradeSummary, "gradedWeight" | "pendingWeight" | "unassignedWeight" | "overAllocatedWeight">;
  label: string;
}) {
  const raw = [
    { key: "graded", amount: summary.gradedWeight },
    { key: "pending", amount: summary.pendingWeight },
    { key: "unassigned", amount: summary.unassignedWeight },
  ].filter(part => part.amount > 0.005);
  const total = raw.reduce((sum, part) => sum + part.amount, 0);
  const scale = total > 0 ? 100 / total : 0;
  return <div className="gp-weightbar" role="img" aria-label={label}>
    {raw.map(part => <span key={part.key} className={`gp-weight-${part.key}`} style={{ width: `${part.amount * scale}%` }} />)}
  </div>;
}

export function WeightLegend({ summary }: {
  summary: Pick<GradeSummary, "gradedWeight" | "pendingWeight" | "unassignedWeight" | "overAllocatedWeight">;
}) {
  const { t } = useHub();
  return <div className="gp-weight-legend">
    <span><i className="graded" />{t("Graded", "已评分")} <strong>{formatPercent(summary.gradedWeight)}</strong></span>
    <span><i className="pending" />{t("Pending / upcoming", "待评分 / 未完成")} <strong>{formatPercent(summary.pendingWeight)}</strong></span>
    <span><i className="unassigned" />{t("Unassigned", "尚未分配")} <strong>{formatPercent(summary.unassignedWeight)}</strong></span>
    {summary.overAllocatedWeight > 0.005 && <span className="gp-over"><i className="over" />{t("Over-allocated", "超出")} <strong>{formatPercent(summary.overAllocatedWeight)}</strong></span>}
  </div>;
}

export function SourceBadge({ assessment }: { assessment: { source: AssessmentSource; sourceId: string | null; courseId: string } }) {
  const { t } = useHub();
  const label = sourceLabel(t, assessment.source);
  if (assessment.source === "manual" || !assessment.sourceId) return <Badge tone="muted">{label}</Badge>;
  const href = assessment.source === "assignment" ? `/assignments/${assessment.sourceId}`
    : assessment.source === "grade" ? `/gradebook`
      : `/ai-learning?course=${encodeURIComponent(assessment.courseId)}&tab=quiz`;
  return <Link href={href} className="gp-source" title={t(`Synced from ${label}`, `同步自${label}`)}>
    <Badge tone="blue">{label}</Badge>
  </Link>;
}

export function riskLabel(reasons: RiskReason[], t: Translate) {
  return reasons.map(reason => riskReasonLabel(t, reason)).join(" ");
}

export function assessmentSnapshotLabel(item: { name: string; score: number | null; maxScore: number; weight: number }) {
  return item.score === null ? item.name : `${item.name} · ${item.score}/${item.maxScore} · ${formatPercent(item.weight)}`;
}

export function courseListForGoals(courses: Course[]) {
  return courses.filter(course => course.status !== "Dropped");
}

export function courseDisplayName(course: { code?: string; name: string }) {
  return course.code ? `${course.code} · ${course.name}` : course.name;
}

export function hasCurrentData(state: State, assessments: { courseId: string; status: string; score: number | null }[]) {
  const active = new Set(state.courses.filter(course => course.status !== "Dropped").map(course => course.id));
  return assessments.some(item => active.has(item.courseId) && item.status === "graded" && item.score !== null);
}
