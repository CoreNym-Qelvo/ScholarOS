"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BookOpen, ChartNoAxesCombined, RefreshCw, Sparkles, Target } from "lucide-react";
import { Loading } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import {
  compareCoursePhases, goalGap, summarizeGradePilot, trendDirectionFromChange,
} from "@/lib/gradepilot-engine";
import type { GradePilotBootstrap } from "@/lib/gradepilot";
import {
  Badge, formatPercent, formatPoints, goalStatusLabel, goalStatusTone, riskLabel, toGradeCourse, trendLabel,
} from "./shared";
import "../academics/academics.css";
import "./gradepilot.css";

export function GradePilotDashboard() {
  const { t, data: state, user } = useHub();
  const [bootstrap, setBootstrap] = useState<GradePilotBootstrap | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!state.courses.length) return;
    let active = true;
    setError("");
    api<GradePilotBootstrap>("gradepilot/load", {}, "POST", user.id).then(result => {
      if (active) setBootstrap(result);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : t("Unable to load GradePilot.", "无法加载 GradePilot。"));
    });
    return () => { active = false; };
  }, [attempt, state.courses, t, user.id]);

  const courses = useMemo(() => state.courses.filter(course => course.status !== "Dropped").map(toGradeCourse), [state.courses]);
  const activeIds = useMemo(() => new Set(courses.map(course => course.id)), [courses]);
  const assessments = useMemo(() => (bootstrap?.assessments ?? []).filter(item => activeIds.has(item.courseId)), [activeIds, bootstrap?.assessments]);
  const overview = useMemo(() => summarizeGradePilot(courses, assessments), [assessments, courses]);
  const phase = useMemo(() => compareCoursePhases(assessments), [assessments]);
  const goalResults = useMemo(() => (bootstrap?.goals ?? []).map(goal => ({ goal, gap: goalGap(goal, courses, assessments) })), [assessments, bootstrap?.goals, courses]);
  const primaryGoal = goalResults.find(item => item.gap.currentAverage !== null) ?? goalResults[0];
  const trend = phase.change === null ? null : trendDirectionFromChange(phase.change);
  const risks = overview.courses.filter(item => item.risk).slice(0, 2);

  if (!state.courses.length) return null;

  return <section className="panel stack gp-dash" aria-busy={!bootstrap && !error}>
    <div className="between">
      <h2 className="row"><Target size={19} />GradePilot</h2>
      <Link href="/gradepilot" className="view-link">{t("Open GradePilot", "打开 GradePilot")}<ArrowUpRight size={15} /></Link>
    </div>
    {error
      ? <div className="actions gp-dash-error"><p role="alert" className="muted">{error}</p>
        <button type="button" className="btn small" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14} />{t("Retry", "重试")}</button></div>
      : !bootstrap
        ? <div className="subtle gp-dash-loading"><Loading /><span>{t("Loading grade summary…", "正在加载成绩概览…")}</span></div>
        : !overview.gradedCourseCount
          ? <p className="subtle gp-dash-note">{t("No graded GradePilot assessments yet.", "还没有已评分的 GradePilot 考核。")}
            {" "}<Link href="/gradepilot/courses">{t("Add or sync grades", "添加或同步成绩")}</Link></p>
          : <>
            <div className="gp-dash-stats">
              <Link href="/gradepilot">
                <small>{t("Overall average", "总平均成绩")}</small><strong>{formatPercent(overview.overallAverage)}</strong>
              </Link>
              <Link href="/gradepilot/courses">
                <small>{t("Courses at risk", "需关注课程")}</small><strong>{overview.coursesAtRisk}</strong>
              </Link>
              <Link href="/gradepilot/calculator">
                <small>{t("Expected average", "预计平均成绩")}</small><strong>{formatPercent(overview.predictedAverage)}</strong>
              </Link>
              <Link href="/gradepilot/goals">
                <small>{t("Target average", "目标平均分")}</small><strong>{formatPercent(overview.targetAverage)}</strong>
              </Link>
              <div>
                <small>{t("Recent trend", "近期趋势")}</small>
                <strong className={trend === "declining" ? "acad-warn" : undefined}>{trend ? trendLabel(t, trend) : "–"}</strong>
              </div>
            </div>
            {primaryGoal && <div className="gp-dash-goal">
              <div className="between">
                <span>{primaryGoal.goal.universityName} · {primaryGoal.goal.program}</span>
                <strong>{formatPercent(primaryGoal.gap.currentAverage)} / {formatPercent(primaryGoal.goal.targetAverage)}</strong>
              </div>
              <progress value={Math.max(0, Math.min(100, (primaryGoal.gap.currentAverage ?? 0) / Math.max(1, primaryGoal.goal.targetAverage) * 100))} max={100}
                aria-label={t("Progress toward your own university target", "向你的大学目标推进情况")} />
              <div className="between">
                <Badge tone={goalStatusTone(primaryGoal.gap.status)}>{goalStatusLabel(t, primaryGoal.gap.status)}</Badge>
                <small className="subtle">{t("Your own goal · not an official admission requirement", "你自行设定的目标 · 非官方录取要求")}</small>
              </div>
            </div>}
            {risks.length > 0 && <div className="gp-dash-risks">
              <h3>{t("Courses to review", "需要复查的课程")}</h3>
              {risks.map(({ course, summary, riskReasons }) => <Link key={course.id} href={`/gradepilot/courses/${course.id}`} className="gp-dash-risk" prefetch={false}>
                <span><strong>{course.code}</strong> <small>{riskLabel(riskReasons, t)}</small></span>
                <span>{formatPercent(summary.currentGrade)}{course.targetGrade !== null && <small> / {formatPercent(course.targetGrade)}</small>}</span>
              </Link>)}
            </div>}
            {phase.change !== null && <p className="subtle gp-dash-note"><ChartNoAxesCombined size={14} />{t("Recent assessments are", "最近考核相对较早阶段")} {formatPercent(phase.recentAverage)} {t("versus", "对比")} {formatPercent(phase.earlierAverage)} ({phase.change > 0 ? "+" : ""}{formatPoints(phase.change)} {t("pts", "分")}{phase.change > 0 ? "" : ""}).</p>}
            <div className="row gp-dash-links">
              {risks[0] && <Link href={"/calendar?agent=plan&course="+risks[0].course.id} className="btn small">{t("Plan study","安排学习")} · {risks[0].course.code}</Link>}
              <Link href="/gradepilot/calculator" className="btn small"><Sparkles size={14} />{t("Open calculator", "打开计算器")}</Link>
              <Link href="/gradepilot/courses" className="btn small"><BookOpen size={14} />{t("My Grades", "我的成绩")}</Link>
            </div>
          </>}
  </section>;
}
