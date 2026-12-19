"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import {
  ArrowUpRight, BookOpen, ChartColumn, ChartNoAxesCombined, ClipboardCheck, History as HistoryIcon, Sparkles, Target,
} from "lucide-react";
import { Metric } from "@/features/academics/shared";
import { useHub } from "@/lib/store";
import type { GradeHistoryEvent } from "@/lib/gradepilot";
import type { GradeAssessment } from "@/lib/gradepilot";
import {
  assessmentPercentage, buildGradeHistorySeries, calculateCourseGrade, compareCoursePhases, effectiveDate,
  summarizeGradePilot, trendDirectionFromChange,
} from "@/lib/gradepilot-engine";
import { useGradePilot } from "./provider";
import { GpChart, GpLegend, gpAxisProps, gpTooltipProps } from "./charts";
import {
  Badge, EmptyPanel, formatPercent, formatPoints, statusLabel, statusTone, toGradeCourse, trendLabel, trendTone,
  typeLabel, typeTone, dateLabel, dateTimeLabel,
} from "./shared";
import type { Translate } from "./shared";

const buckets = [
  { key: "90", min: 90, upper: 100.0001, en: "90–100", zh: "90–100" },
  { key: "80", min: 80, upper: 90, en: "80–89", zh: "80–89" },
  { key: "70", min: 70, upper: 80, en: "70–79", zh: "70–79" },
  { key: "60", min: 60, upper: 70, en: "60–69", zh: "60–69" },
  { key: "below", min: 0, upper: 60, en: "Below 60", zh: "60 以下" },
];

function eventLabel(t: Translate, event: GradeHistoryEvent["event"]) {
  switch (event) {
    case "created": return t("Assessment added", "新增考核");
    case "updated": return t("Assessment edited", "编辑考核");
    case "deleted": return t("Assessment deleted", "删除考核");
    case "synced": return t("Synced from OSSD Hub", "从 OSSD Hub 同步");
    default: return t("Synced copy updated", "更新已同步副本");
  }
}

function signedPoints(value: number) {
  return `${value > 0 ? "+" : ""}${formatPoints(value)}`;
}

function AIReportLinks({ reports }: { reports: Array<{ id: string; title: string; createdAt: string; preview: string; recommendationCount: number; model: string }> }) {
  const { t, data: state } = useHub();
  return <section className="panel stack gp-report-links">
    <div className="between"><div><h3>{t("AI report history", "AI 报告历史")}</h3>
      <p className="muted">{t("Every report keeps the data snapshot used to generate it.", "每份报告都保留生成时使用的数据快照。")}</p></div>
      <Link href="/gradepilot/analysis" className="view-link">{t("Open AI Grade Analysis", "打开 AI 成绩分析")}<ArrowUpRight size={15} /></Link></div>
    {reports.length
      ? reports.map(report => <Link key={report.id} href={`/gradepilot/analysis?report=${encodeURIComponent(report.id)}`} className="gp-report-link" prefetch={false}>
        <div><strong>{report.title}</strong><small>{dateTimeLabel(report.createdAt, state.profile.timezone, state.profile.locale)} · {report.model}</small></div>
        <span>{report.preview}</span>
      </Link>)
      : <p className="muted">{t("No AI reports yet. Generate one from AI Grade Analysis when you want an advisor-style review.", "还没有 AI 报告。可在 AI 成绩分析中生成一份学业顾问式报告。")}</p>}
  </section>;
}

export function GradePilotHistory({ initialCourseId }: { initialCourseId?: string }) {
  const { t, data: state } = useHub();
  const { data } = useGradePilot();
  const activeCourses = useMemo(() => state.courses.filter(course => course.status !== "Dropped"), [state.courses]);
  const activeIds = useMemo(() => new Set(activeCourses.map(course => course.id)), [activeCourses]);
  const [courseId, setCourseId] = useState(() => initialCourseId && activeCourses.some(course => course.id === initialCourseId) ? initialCourseId : "all");
  const course = activeCourses.find(item => item.id === courseId);
  const timezone = state.profile.timezone;
  const locale = state.profile.locale;

  useEffect(() => {
    if (courseId !== "all" && !activeCourses.some(item => item.id === courseId)) setCourseId("all");
  }, [activeCourses, courseId]);

  const activeAssessments = useMemo(() => data.assessments.filter(item => activeIds.has(item.courseId)), [activeIds, data.assessments]);
  const selectedAssessments = useMemo(() => courseId === "all" ? activeAssessments : activeAssessments.filter(item => item.courseId === courseId), [activeAssessments, courseId]);
  const selectedCourses = useMemo(() => course ? [toGradeCourse(course)] : activeCourses.map(toGradeCourse), [activeCourses, course]);
  const overview = useMemo(() => summarizeGradePilot(selectedCourses, selectedAssessments), [selectedAssessments, selectedCourses]);
  const summary = useMemo(() => calculateCourseGrade(selectedAssessments, course?.targetGrade ?? null), [selectedAssessments, course?.targetGrade]);
  const graded = useMemo(() => selectedAssessments.filter(item => item.status === "graded" && item.score !== null), [selectedAssessments]);
  const byCourse = useMemo(() => new Map(state.courses.map(item => [item.id, item])), [state.courses]);
  const courseById = useMemo(() => new Map(activeCourses.map(item => [item.id, item])), [activeCourses]);
  const sortedResults = useMemo(() => [...selectedAssessments].sort((left, right) =>
    effectiveDate(right).localeCompare(effectiveDate(left)) || right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)), [selectedAssessments]);

  const series = useMemo(() => buildGradeHistorySeries(selectedAssessments), [selectedAssessments]);
  const timeline = useMemo(() => {
    if (course) {
      return series.map(point => ({
        label: dateLabel(point.date, timezone, locale, { month: "short", day: "numeric" }),
        name: point.name, course: course.code, percentage: point.percentage, cumulative: point.cumulativeGrade,
        weight: point.weight,
      }));
    }
    const chronological = graded
      .map(item => ({ item, date: effectiveDate(item), createdAt: item.createdAt }))
      .sort((left, right) => left.date.localeCompare(right.date) || left.createdAt.localeCompare(right.createdAt) || left.item.name.localeCompare(right.item.name) || left.item.id.localeCompare(right.item.id))
      .slice(-30);
    return chronological.map(({ item }) => ({
      label: dateLabel(effectiveDate(item), timezone, locale, { month: "short", day: "numeric" }),
      name: item.name, course: courseById.get(item.courseId)?.code ?? "", percentage: assessmentPercentage(item) ?? 0,
    }));
  }, [course, courseById, graded, locale, series, timezone]);
  const typeData = useMemo(() => summary.typePerformance
    .filter(item => item.gradedCount > 0 && item.average !== null)
    .map(item => ({ name: typeLabel(t, item.type), average: item.average, count: item.gradedCount, type: item.type })), [summary.typePerformance, t]);
  const distribution = useMemo(() => buckets.map(bucket => ({
    name: t(bucket.en, bucket.zh),
    count: graded.filter(item => {
      const percentage = assessmentPercentage(item) ?? 0;
      return percentage >= bucket.min && percentage < bucket.upper;
    }).length,
  })), [graded, t]);
  const phases = useMemo(() => compareCoursePhases(selectedAssessments), [selectedAssessments]);
  const changes = useMemo(() => data.history
    .filter(event => activeIds.has(event.courseId) && (courseId === "all" || event.courseId === courseId))
    .slice(0, 12), [activeIds, courseId, data.history]);
  const hasAnyAssessments = activeAssessments.length > 0;

  function choose(value: string) {
    setCourseId(value);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (value === "all") url.searchParams.delete("course"); else url.searchParams.set("course", value);
      window.history.replaceState(null, "", url.toString());
    }
  }

  const trend = trendDirectionFromChange(summary.trend.change);
  const activeGradeCount = activeCourses.filter(item => overview.courses.some(entry => entry.course.id === item.id && entry.summary.currentGrade !== null)).length;

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("Performance History", "成绩历史")}</h2>
        <p className="muted">{t("Review assessment results over time, compare assessment types and course phases, and reopen saved AI reports with their snapshots.",
          "按时间查看每次考核成绩、比较各类型考核和课程阶段表现，并重新打开带数据快照的 AI 报告。")}</p>
      </div>
      <div className="actions gp-history-controls">
        <label className="gp-select-label">{t("View", "查看")}
          <select value={courseId} onChange={event => choose(event.target.value)} aria-label={t("Filter performance history by course", "按课程筛选成绩历史")}>
            <option value="all">{t("All active courses", "全部在修课程")}</option>
            {activeCourses.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
          </select>
        </label>
        <Link href="/gradepilot/calculator" className="btn">{t("Open calculator", "打开计算器")}</Link>
      </div>
    </div>

    {!activeCourses.length
      ? <><EmptyPanel icon={BookOpen} title={t("No active courses yet", "还没有进行中的课程")}
        description={t("Add a course and assessments to build a performance history.", "请先添加课程和考核，以生成成绩历史。")}>
        <Link href="/gradepilot/courses" className="btn primary">{t("Open My Grades", "打开我的成绩")}</Link>
      </EmptyPanel><AIReportLinks reports={data.reports} /></>
      : !hasAnyAssessments
        ? <><EmptyPanel icon={HistoryIcon} title={t("No performance history yet", "还没有成绩历史")}
          description={t("Add assessments in My Grades or sync completed records. Historical results, charts and grade changes will appear here.",
            "请在我的成绩中添加考核或同步已完成记录。之后这里会显示历史成绩、图表和成绩变化。")}>
          <Link href="/gradepilot/courses" className="btn primary">{t("Go to My Grades", "前往我的成绩")}</Link>
        </EmptyPanel><AIReportLinks reports={data.reports} /></>
        : <>
          <div className="acad-metrics gp-metrics">
            {course ? <>
              <Metric label={t("Current grade", "当前成绩")} value={formatPercent(summary.currentGrade)} tone="mint" icon={ChartNoAxesCombined}
                hint={t("Program-calculated from this course", "由本课程成绩计算")} />
              <Metric label={t("Course target", "课程目标")} value={formatPercent(course.targetGrade)} tone="lilac" icon={Target}
                hint={t("Your own target", "你设置的目标")} />
              <Metric label={t("Recent trend", "近期趋势")} value={trendLabel(t, trend)} tone={trend === "declining" ? "red" : trend === "improving" ? "mint" : "blue"} icon={ChartColumn}
                hint={summary.trend.direction === "insufficient" ? t("Add more graded assessments", "需要更多已评分考核") : `${formatPercent(summary.trend.recentAverage)} − ${formatPercent(summary.trend.previousAverage)}`} />
              <Metric label={t("Graded assessments", "已评分考核")} value={summary.gradedCount} tone="peach" icon={ClipboardCheck}
                hint={t(`${summary.pendingCount + summary.upcomingCount} pending or upcoming`, `${summary.pendingCount + summary.upcomingCount} 项待评分或未完成`)} />
            </> : <>
              <Metric label={t("Overall Average", "总平均成绩")} value={formatPercent(overview.overallAverage)} tone="mint" icon={ChartNoAxesCombined}
                hint={t(`${activeGradeCount} course(s) with graded work`, `${activeGradeCount} 门课程有已评分成绩`)} />
              <Metric label={t("Courses with grades", "有成绩的课程")} value={`${overview.gradedCourseCount} / ${overview.activeCourseCount}`} tone="blue" icon={BookOpen}
                hint={t("Active courses", "在修课程")} />
              <Metric label={t("Courses at Risk", "需关注课程")} value={overview.coursesAtRisk} tone="peach" icon={ClipboardCheck}
                hint={t("Below target or declining", "低于目标或成绩下降")} />
              <Metric label={t("Graded assessments", "已评分考核")} value={graded.length} tone="lilac" icon={ChartColumn}
                hint={t(`${activeAssessments.length - graded.length} pending or upcoming`, `${activeAssessments.length - graded.length} 项待评分或未完成`)} />
            </>}
          </div>

          {course && !selectedAssessments.length && <p className="gp-note">{t("This course has no GradePilot assessments yet.", "本课程还没有 GradePilot 考核。")}
            <Link href={`/gradepilot/courses/${course.id}`}>{t("Add assessments", "添加考核")}</Link></p>}

          <div className="gp-chart-grid">
            <div className="gp-chart-span">
              <GpChart title={course ? t("Course grade over time", "课程成绩随时间变化") : t("Assessment score timeline", "考核成绩时间线")}
                note={course
                  ? t("Cumulative course grade and individual completed assessment scores, shown by assessment date. Pending work is excluded.", "按考核日期显示的累计课程成绩和每次已评分成绩；待评分考核不计入。")
                  : t(`Individual completed assessment scores across the selected courses.${graded.length > 30 ? " Showing the most recent 30." : ""}`, `所选课程的每次已评分成绩。${graded.length > 30 ? "仅显示最近 30 项。" : ""}`)}
                empty={!timeline.length} emptyTitle={t("No graded assessments yet", "还没有已评分考核")}>
                <ResponsiveContainer height={250} minWidth={0}>
                  {course ? <LineChart data={timeline} margin={{ top: 8, right: 12, bottom: 4, left: -10 }}>
                    <CartesianGrid stroke="var(--line)" vertical={false} />
                    <XAxis dataKey="label" {...gpAxisProps} interval="preserveStartEnd" />
                    <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
                    <Tooltip {...gpTooltipProps} labelFormatter={(_label, payload) => {
                      const item = payload?.[0]?.payload as (typeof timeline)[number] | undefined;
                      return item ? `${item.course} · ${item.name}` : "";
                    }} formatter={(value, name) => [formatPercent(Number(value)), String(name)]} />
                    <Line type="monotone" dataKey="cumulative" name={t("Cumulative grade", "累计成绩")} stroke="var(--mint)" strokeWidth={2} dot={{ r: 3, fill: "var(--mint)" }} isAnimationActive={false} />
                    <Line type="monotone" dataKey="percentage" name={t("Assessment score", "单次成绩")} stroke="var(--lilac)" strokeWidth={1.5} strokeDasharray="5 4" dot={{ r: 2.5, fill: "var(--lilac)" }} isAnimationActive={false} />
                  </LineChart>
                    : <LineChart data={timeline} margin={{ top: 8, right: 12, bottom: 4, left: -10 }}>
                      <CartesianGrid stroke="var(--line)" vertical={false} />
                      <XAxis dataKey="label" {...gpAxisProps} interval="preserveStartEnd" />
                      <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
                      <Tooltip {...gpTooltipProps} labelFormatter={(_label, payload) => {
                        const item = payload?.[0]?.payload as (typeof timeline)[number] | undefined;
                        return item ? `${item.course} · ${item.name}` : "";
                      }} formatter={(value, name) => [formatPercent(Number(value)), String(name)]} />
                      <Line type="monotone" dataKey="percentage" name={t("Assessment score", "单次成绩")} stroke="var(--blue)" strokeWidth={2} dot={{ r: 3, fill: "var(--blue)" }} isAnimationActive={false} />
                    </LineChart>}
                </ResponsiveContainer>
                {course && <GpLegend items={[{ label: t("Cumulative grade", "累计成绩"), color: "var(--mint)" }, { label: t("Assessment score", "单次成绩"), color: "var(--lilac)" }]} />}
              </GpChart>
            </div>

            <GpChart title={t("Assessment type performance", "各类型考核表现")}
              note={course ? t("Weighted average by assessment type for this course.", "本课程按考核类型计算的加权平均。") : t("Weighted average by assessment type across the selected courses.", "所选课程按考核类型计算的加权平均。")}
              empty={!typeData.length} emptyTitle={t("No graded assessment types yet", "还没有已评分的考核类型")}>
              <ResponsiveContainer height={225} minWidth={0}>
                <BarChart data={typeData} margin={{ top: 8, right: 8, bottom: 4, left: -10 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="name" {...gpAxisProps} />
                  <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
                  <Tooltip {...gpTooltipProps} formatter={(value, name) => [formatPercent(Number(value)), String(name)]} cursor={{ fill: "var(--hover)" }} />
                  <Bar dataKey="average" name={t("Average", "平均分")} fill="var(--lilac)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </GpChart>

            <GpChart title={t("Assessment score distribution", "考核成绩分布")} note={t("Counts of individual graded assessments by percentage range.", "按百分比区间统计已评分考核数量。")}
              empty={!graded.length} emptyTitle={t("No graded assessments yet", "还没有已评分考核")}>
              <ResponsiveContainer height={225} minWidth={0}>
                <BarChart data={distribution} margin={{ top: 8, right: 8, bottom: 4, left: -10 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="name" {...gpAxisProps} />
                  <YAxis allowDecimals={false} {...gpAxisProps} width={34} />
                  <Tooltip {...gpTooltipProps} formatter={(value) => [Number(value), t("Assessments", "考核数")]} cursor={{ fill: "var(--hover)" }} />
                  <Bar dataKey="count" name={t("Assessments", "考核数")} fill="var(--peach)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </GpChart>
          </div>

          <div className="gp-two-col">
            <section className="panel stack gp-phase-panel">
              <div className="between"><div><h3>{t("Earlier vs recent course phase", "较早与近期课程阶段对比")}</h3>
                <p className="muted">{course ? t("The graded assessments in this course, split chronologically into two halves.", "本课程已评分考核按时间分为前后两半。") : t("All graded assessments in the selected courses, split chronologically. Select one course for a clearer comparison.", "所选课程的全部已评分考核按时间分为前后两半。选择单门课程可获得更清晰的对比。")}</p></div></div>
              {phases.change === null
                ? <p className="muted">{t("At least two assessment dates with graded work are needed to compare phases.", "至少需要两个含已评分考核的日期才能比较阶段。")}</p>
                : <div className="gp-phase-grid">
                  <div><small>{t("Earlier half", "较早一半")}</small><strong>{formatPercent(phases.earlierAverage)}</strong><span>{t(`${phases.earlierCount} assessment(s)`, `${phases.earlierCount} 项考核`)}</span></div>
                  <div><small>{t("Recent half", "近期一半")}</small><strong>{formatPercent(phases.recentAverage)}</strong><span>{t(`${phases.recentCount} assessment(s)`, `${phases.recentCount} 项考核`)}</span></div>
                  <div><small>{t("Change", "变化")}</small><strong className={phases.change < 0 ? "acad-warn" : undefined}>{signedPoints(phases.change)} pts</strong><Badge tone={phases.change < 0 ? "red" : phases.change > 0 ? "mint" : "blue"}>{trendLabel(t, trendDirectionFromChange(phases.change))}</Badge></div>
                </div>}
            </section>

            <section className="panel stack">
              <div className="between"><div><h3>{t("Recent grade changes", "最近成绩变化")}</h3>
                <p className="muted">{t("Audit trail of additions, edits, deletions and sync updates.", "新增、编辑、删除和同步更新的历史记录。")}</p></div>
                <HistoryIcon size={17} /></div>
              {changes.length
                ? <ul className="gp-event-list">{changes.map(event => <li key={event.id}>
                  <div><strong>{eventLabel(t, event.event)}</strong> · {event.payload.assessment?.name ?? t("Assessment", "考核")}{event.payload.assessment && ` · ${event.payload.assessment.score === null ? statusLabel(t, event.payload.assessment.status) : `${event.payload.assessment.score}/${event.payload.assessment.maxScore}`}`}</div>
                  <small>{byCourse.get(event.courseId)?.code ?? t("Removed course", "已删除课程")} · {dateTimeLabel(event.createdAt, timezone, locale)}{event.payload.summary?.currentGrade != null && ` · ${t("course grade", "课程成绩")} ${formatPercent(event.payload.summary.currentGrade)}`}</small>
                </li>)}</ul>
                : <p className="muted">{t("No changes recorded for this selection yet.", "此筛选范围内还没有变更记录。")}</p>}
            </section>
          </div>

          <section className="panel stack">
            <div className="between"><div><h3>{t("Assessment results", "考核成绩")}</h3>
              <p className="muted">{t("Each completed or pending assessment in the current selection.", "当前筛选范围内的每项已评分或待评分考核。")}</p></div></div>
            <div className="gp-table-wrap"><table className="gp-table gp-results-table">
              <thead><tr>{!course && <th>{t("Course", "课程")}</th>}<th>{t("Assessment", "考核")}</th><th>{t("Type", "类型")}</th><th>{t("Date", "日期")}</th><th>{t("Score", "得分")}</th><th>{t("Percentage", "百分比")}</th><th>{t("Weight", "权重")}</th><th>{t("Status", "状态")}</th></tr></thead>
              <tbody>{sortedResults.map(item => <tr key={item.id}>
                {!course && <td>{byCourse.get(item.courseId)?.code ?? "–"}</td>}
                <td><strong>{item.name}</strong></td>
                <td><Badge tone={typeTone(item.type)}>{typeLabel(t, item.type)}</Badge></td>
                <td>{dateLabel(item.assessmentDate, timezone, locale)}</td>
                <td>{item.status === "graded" && item.score !== null ? `${item.score}/${item.maxScore}` : "–"}</td>
                <td>{formatPercent(assessmentPercentage(item))}</td>
                <td>{formatPercent(item.weight)}</td>
                <td><Badge tone={statusTone(item.status)}>{statusLabel(t, item.status)}</Badge></td>
              </tr>)}</tbody>
            </table></div>
          </section>

          <AIReportLinks reports={data.reports} />
        </>}
  </div>;
}
