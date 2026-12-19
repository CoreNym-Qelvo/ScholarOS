"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { BookOpen, Plus, RefreshCw } from "lucide-react";
import { EmptyPanel, Badge, WeightBar, formatPercent, riskLabel, toGradeCourse, weightStatusLabel, type GpTone } from "./shared";
import { useGradePilot } from "./provider";
import { useHub } from "@/lib/store";
import { summarizeGradePilot } from "@/lib/gradepilot-engine";
import { SyncDialog } from "./sync-dialog";

function statusTone(status: string): GpTone {
  return status === "Completed" ? "mint" : status === "In Progress" ? "lilac" : status === "Not Started" ? "blue" : "muted";
}

export function GradePilotCourses() {
  const { t, data: state, open } = useHub();
  const { data } = useGradePilot();
  const [syncOpen, setSyncOpen] = useState(false);
  const courses = useMemo(() => state.courses.filter(course => course.status !== "Dropped").map(toGradeCourse), [state.courses]);
  const overview = useMemo(() => summarizeGradePilot(courses, data.assessments), [courses, data.assessments]);

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("My Grades", "我的成绩")}</h2>
        <p className="muted">{t("Manage assessments, weights and course grading rules. Current grades use completed assessments only; pending work is never treated as zero.",
          "管理考核、权重和课程评分规则。当前成绩只使用已评分的考核；待评分内容绝不会按 0 分处理。")}</p>
      </div>
      <div className="actions">
        <Link href="/courses" className="btn">{t("Manage courses", "管理课程")}</Link>
        {!!overview.courses.length && <button type="button" className="btn" onClick={() => setSyncOpen(true)}><RefreshCw size={15} />{t("Sync from OSSD Hub", "从 OSSD Hub 同步")}</button>}
        {!!overview.courses.length && <button type="button" className="btn primary" onClick={() => open("course")}><Plus size={15} />{t("Add course", "添加课程")}</button>}
      </div>
    </div>

    {!overview.courses.length
      ? <EmptyPanel icon={BookOpen} title={t("No active courses yet", "还没有进行中的课程")}
        description={t("Add a course first. GradePilot assessments live inside your existing OSSD Hub courses.", "请先添加课程。GradePilot 的考核直接关联你现有的 OSSD Hub 课程。")}>
        <button type="button" className="btn primary" onClick={() => open("course")}><Plus size={15} />{t("Add your first course", "添加第一门课程")}</button>
      </EmptyPanel>
      : <>
        {!data.assessments.length && <p className="gp-note">{t("No GradePilot assessments yet. Open a course to add them, or sync completed records from Assignments, Gradebook and Quiz Center.",
          "还没有 GradePilot 考核。请打开课程添加，或从作业、成绩册和 Quiz Center 同步已完成记录。")}</p>}
        {!data.goals.length && <p className="gp-note">{t("Set a university goal to compare your grades with your own target. University Goals are student-entered and not official admission requirements.",
          "可以添加大学目标，用自己的目标分数对照成绩。大学目标由学生自行填写，并非官方录取要求。")}
          <Link href="/gradepilot/goals">{t("Set a goal", "设置目标")}</Link></p>}
        <div className="gp-course-grid">
          {overview.courses.map(({ course, summary, risk, riskReasons }) => {
            const target = course.targetGrade;
            const badge = summary.currentGrade === null
              ? { tone: "muted" as const, label: t("No graded work yet", "暂无已评分考核") }
              : risk ? {
                tone: riskReasons.includes("declining") ? "peach" as const : "red" as const,
                label: t("Needs attention", "需要关注"),
              } : target !== null && summary.currentGrade >= target - 1e-7
                ? { tone: "mint" as const, label: t("On target", "达到目标") }
                : target !== null ? { tone: "peach" as const, label: t("Below target", "低于目标") }
                  : { tone: "muted" as const, label: t("No target set", "未设目标") };
            return <Link key={course.id} href={`/gradepilot/courses/${course.id}`} className={`panel gp-course-card${risk ? " gp-course-risk" : ""}`}
              prefetch={false} aria-label={`${course.code} ${course.name}`}>
              <div className="between gp-course-card-head">
                <div>
                  <div className="row gp-course-kicker">
                    <span className="gp-course-code">{course.code}</span>
                    <Badge tone={statusTone(course.status)}>{weightStatusLabel(t, course.status)}</Badge>
                  </div>
                  <h3>{course.name}</h3>
                </div>
                <Badge tone={badge.tone} title={risk ? riskLabel(riskReasons, t) : undefined}>{badge.label}</Badge>
              </div>
              <div className="gp-card-metrics">
                <div><small>{t("Current grade", "当前成绩")}</small><strong>{formatPercent(summary.currentGrade)}</strong></div>
                <div><small>{t("Your target", "我的目标")}</small><strong>{target === null ? "–" : formatPercent(target)}</strong></div>
                <div><small>{t("Expected final", "预计最终成绩")}</small><strong>{formatPercent(summary.projection?.expected)}</strong></div>
              </div>
              <WeightBar summary={summary} label={t(`Graded ${formatPercent(summary.gradedWeight)}, pending and unassigned ${formatPercent(100 - summary.gradedWeight)}`, `已评分 ${formatPercent(summary.gradedWeight)}，待评分和未分配 ${formatPercent(100 - summary.gradedWeight)}`)} />
              <div className="between gp-course-card-foot">
                <small>{summary.totalCount
                  ? t(`${summary.gradedCount} graded · ${summary.pendingCount + summary.upcomingCount} pending or upcoming · ${formatPercent(summary.assignedWeight)} assigned`, `${summary.gradedCount} 项已评分 · ${summary.pendingCount + summary.upcomingCount} 项待评分或未完成 · 已分配 ${formatPercent(summary.assignedWeight)}`)
                  : t("No assessments yet", "还没有考核")}</small>
                {summary.unassignedWeight > 0.005 && <small>{t("Unassigned", "未分配")} {formatPercent(summary.unassignedWeight)}</small>}
              </div>
            </Link>;
          })}
        </div>
      </>}
    {syncOpen && <SyncDialog onClose={() => setSyncOpen(false)} />}
  </div>;
}
