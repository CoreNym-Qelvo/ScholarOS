"use client";

import { useMemo } from "react";
import Link from "next/link";
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { BookOpen, ChartColumn, ChartNoAxesCombined, ClipboardCheck, Plus, Sparkles, Target, Trophy } from "lucide-react";
import { Metric } from "@/features/academics/shared";
import { useHub } from "@/lib/store";
import { assessmentPercentage, effectiveDate, summarizeGradePilot } from "@/lib/gradepilot-engine";
import { useGradePilot } from "./provider";
import { GpChart, GpLegend, gpAxisProps, gpTooltipProps } from "./charts";
import {
  Badge, EmptyPanel, formatPercent, riskLabel, toGradeCourse, dateLabel,
} from "./shared";

const distributionBuckets = [
  { key: "90", min: 90, en: "90–100", zh: "90–100" },
  { key: "80", min: 80, en: "80–89", zh: "80–89" },
  { key: "70", min: 70, en: "70–79", zh: "70–79" },
  { key: "60", min: 60, en: "60–69", zh: "60–69" },
  { key: "below", min: 0, en: "Below 60", zh: "60 以下" },
];

export function GradePilotOverview() {
  const { t, data: state, open } = useHub();
  const { data } = useGradePilot();
  const courseInputs = useMemo(() => state.courses.map(toGradeCourse), [state.courses]);
  const activeCourses = useMemo(() => state.courses.filter(course => course.status !== "Dropped"), [state.courses]);
  const activeIds = useMemo(() => new Set(activeCourses.map(course => course.id)), [activeCourses]);
  const overview = useMemo(() => summarizeGradePilot(courseInputs, data.assessments), [courseInputs, data.assessments]);
  const gradedCourses = overview.courses.filter(item => item.summary.currentGrade !== null);
  const byId = useMemo(() => new Map(state.courses.map(course => [course.id, course])), [state.courses]);

  const comparison = gradedCourses.map(item => ({
    name: item.course.code || item.course.name,
    current: item.summary.currentGrade,
    target: item.course.targetGrade,
  }));
  const prediction = gradedCourses
    .filter(item => item.summary.projection)
    .map(item => ({ name: item.course.code || item.course.name, current: item.summary.currentGrade, expected: item.summary.projection?.expected }));
  const recent = useMemo(() => {
    const items = data.assessments
      .filter(assessment => activeIds.has(assessment.courseId) && assessment.status === "graded" && assessment.score !== null)
      .map(assessment => ({
        id: assessment.id, courseId: assessment.courseId, name: assessment.name, type: assessment.type,
        date: effectiveDate(assessment), createdAt: assessment.createdAt,
        percentage: assessmentPercentage(assessment) ?? 0,
      }))
      .sort((left, right) => left.date.localeCompare(right.date) || left.createdAt.localeCompare(right.createdAt) || left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    return items.slice(-12).map(item => ({
      ...item,
      label: dateLabel(item.date, state.profile.timezone, state.profile.locale, { month: "short", day: "numeric" }),
      course: byId.get(item.courseId)?.code ?? "",
    }));
  }, [activeIds, byId, data.assessments, state.profile.locale, state.profile.timezone]);
  const distribution = distributionBuckets.map((bucket, index, buckets) => {
    const upper = index === 0 ? 100.0001 : buckets[index - 1].min;
    return {
      name: t(bucket.en, bucket.zh),
      count: gradedCourses.filter(item => (item.summary.currentGrade as number) >= bucket.min && (item.summary.currentGrade as number) < upper).length,
    };
  });
  const risks = overview.courses.filter(item => item.risk);
  const highest = overview.highest ? overview.highest.grade : null;
  const lowest = overview.lowest ? overview.lowest.grade : null;

  if (!activeCourses.length) {
    return <EmptyPanel icon={BookOpen} title={t("No active courses yet", "还没有进行中的课程")}
      description={t("Add a course in OSSD Hub, then record or sync assessments here. GradePilot reuses your existing courses and assignments.",
        "请先在 OSSD Hub 中添加课程，然后在这里录入或同步考核。GradePilot 会复用现有课程和作业。")}>
      <button type="button" className="btn primary" onClick={() => open("course")}><Plus size={15} />{t("Add a course", "添加课程")}</button>
    </EmptyPanel>;
  }

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("Overview", "总览")}</h2>
        <p className="muted">{t("Current averages include completed assessments only. Pending, upcoming and unassigned weight are shown separately and are never treated as zero.",
          "当前平均成绩只包含已评分考核。待评分、未完成和未分配权重会单独显示，绝不会按 0 分处理。")}</p>
      </div>
      <div className="actions">
        <Link href="/gradepilot/calculator" className="btn">{t("Grade calculator", "成绩计算器")}</Link>
        <Link href="/gradepilot/courses" className="btn primary">{t("Open My Grades", "打开我的成绩")}</Link>
      </div>
    </div>

    {!gradedCourses.length && <p className="gp-note">{t("No graded GradePilot assessments yet. Add or sync assessments to populate averages, predictions and charts.",
      "还没有已评分的 GradePilot 考核。请添加或同步考核，以生成平均成绩、预测和图表。")}
      <Link href="/gradepilot/courses">{t("Go to My Grades", "前往我的成绩")}</Link></p>}

    <div className="acad-metrics gp-metrics">
      <Metric label={t("Overall Average", "总平均成绩")} value={formatPercent(overview.overallAverage)} tone="mint" icon={ChartNoAxesCombined}
        hint={t(`Average of ${overview.gradedCourseCount} course grade(s) with completed work`, `${overview.gradedCourseCount} 门有已评分成绩的课程的平均值`)} />
      <Metric label={t("Highest Grade", "最高成绩")} value={formatPercent(highest)} tone="blue" icon={Trophy}
        hint={overview.highest ? byId.get(overview.highest.courseId)?.code : t("No graded work yet", "暂无已评分成绩")} />
      <Metric label={t("Lowest Grade", "最低成绩")} value={formatPercent(lowest)} tone="peach" icon={ChartColumn}
        hint={overview.lowest ? byId.get(overview.lowest.courseId)?.code : t("No graded work yet", "暂无已评分成绩")} />
      <Metric label={t("Target Average", "目标平均分")} value={formatPercent(overview.targetAverage)} tone="lilac" icon={Target}
        hint={overview.targetAverage === null ? t("Set course targets in My Grades", "可在我的成绩中设置课程目标") : t("Average of your course target grades", "你为各课程设置的目标成绩平均值")} />
      <Metric label={t("Courses at Risk", "需关注课程")} value={overview.gradedCourseCount ? overview.coursesAtRisk : "–"} tone="peach" icon={ClipboardCheck}
        hint={t("Below target or declining", "低于目标或成绩下降")} />
      <Metric label={t("Predicted Average", "预计平均成绩")} value={formatPercent(overview.predictedAverage)} tone="blue" icon={Sparkles}
        hint={t("Expected scenario (program estimate)", "预期情景（程序估算）")} />
    </div>

    <div className="gp-chart-grid">
      <GpChart title={t("Current grade vs target", "当前成绩与目标对比")}
        note={t("Courses with completed work; bars use each course's target grade.", "仅包含有已评分成绩的课程；目标柱为各课程目标成绩。")}
        empty={!comparison.length} emptyTitle={t("No graded courses yet", "还没有已评分课程")}>
        <ResponsiveContainer height={240} minWidth={0}>
          <BarChart data={comparison} margin={{ top: 8, right: 8, bottom: 4, left: -10 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" {...gpAxisProps} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
            <Tooltip {...gpTooltipProps} formatter={(value, name) => [formatPercent(Number(value)), String(name)]} cursor={{ fill: "var(--hover)" }} />
            <Bar dataKey="current" name={t("Current", "当前")} fill="var(--mint)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="target" name={t("Target", "目标")} fill="var(--lilac)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
        <GpLegend items={[{ label: t("Current", "当前"), color: "var(--mint)" }, { label: t("Target", "目标"), color: "var(--lilac)" }]} />
      </GpChart>

      <GpChart title={t("Current vs predicted final", "当前成绩与预计最终成绩")}
        note={t("Expected scenario, based on completed work and remaining weight.", "预期情景，根据已评分成绩和剩余权重估算。")}
        empty={!prediction.length} emptyTitle={t("Not enough data for predictions", "数据不足，暂时无法预测")}>
        <ResponsiveContainer height={240} minWidth={0}>
          <BarChart data={prediction} margin={{ top: 8, right: 8, bottom: 4, left: -10 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" {...gpAxisProps} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
            <Tooltip {...gpTooltipProps} formatter={(value, name) => [formatPercent(Number(value)), String(name)]} cursor={{ fill: "var(--hover)" }} />
            <Bar dataKey="current" name={t("Current", "当前")} fill="var(--mint)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="expected" name={t("Expected final", "预计最终成绩")} fill="var(--blue)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
        <GpLegend items={[{ label: t("Current", "当前"), color: "var(--mint)" }, { label: t("Expected final", "预计最终成绩"), color: "var(--blue)" }]} />
      </GpChart>

      <GpChart title={t("Recent grade trend", "最近成绩变化趋势")}
        note={t("Individual completed assessment scores, newest last.", "最近已评分考核的单次成绩，按时间排序。")}
        empty={!recent.length} emptyTitle={t("No graded assessments yet", "还没有已评分考核")}>
        <ResponsiveContainer height={240} minWidth={0}>
          <LineChart data={recent} margin={{ top: 8, right: 12, bottom: 4, left: -10 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="label" {...gpAxisProps} interval="preserveStartEnd" />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} {...gpAxisProps} width={34} />
            <Tooltip {...gpTooltipProps}
              labelFormatter={(label, payload) => {
                const item = payload?.[0]?.payload as (typeof recent)[number] | undefined;
                return item ? `${item.course} · ${item.name}` : String(label);
              }}
              formatter={(value) => [formatPercent(Number(value)), t("Score", "成绩")]} />
            <Line type="monotone" dataKey="percentage" stroke="var(--blue)" strokeWidth={2} dot={{ r: 3, fill: "var(--blue)" }}
              activeDot={{ r: 5 }} isAnimationActive={false} name={t("Score", "成绩")} />
          </LineChart>
        </ResponsiveContainer>
      </GpChart>

      <GpChart title={t("Grade distribution", "成绩分布")} note={t("Current course grades by range.", "按分数区间统计当前课程成绩。")}
        empty={!gradedCourses.length} emptyTitle={t("No course grades to distribute", "还没有课程成绩可供分布")}>
        <ResponsiveContainer height={240} minWidth={0}>
          <BarChart data={distribution} margin={{ top: 8, right: 8, bottom: 4, left: -10 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="name" {...gpAxisProps} />
            <YAxis allowDecimals={false} {...gpAxisProps} width={34} />
            <Tooltip {...gpTooltipProps} formatter={(value) => [Number(value), t("Courses", "课程数")]} cursor={{ fill: "var(--hover)" }} />
            <Bar dataKey="count" name={t("Courses", "课程数")} fill="var(--peach)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </GpChart>
    </div>

    <section className="panel stack gp-risk-panel">
      <div className="between">
        <div><h3>{t("Courses needing attention", "需要关注的课程")}</h3>
          <p className="muted">{t("Based on your course targets and recent trends. These are prompts to review, not official warnings.", "根据你的课程目标和近期趋势判断，供你复查，并非官方警告。")}</p></div>
        {overview.gradedCourseCount > 0 && <Badge tone={risks.length ? "peach" : "mint"}>{risks.length ? t(`${risks.length} course(s)`, `${risks.length} 门课程`) : t("None", "无")}</Badge>}
      </div>
      {!overview.gradedCourseCount
        ? <p className="muted">{t("Add graded assessments to see courses that fall below target or are declining.", "录入已评分考核后，这里会显示低于目标或成绩下降的课程。")}</p>
        : risks.length
          ? <div className="gp-risk-list">
            {risks.map(({ course, summary, riskReasons }) => {
              const from = byId.get(course.id);
              return <Link key={course.id} href={`/gradepilot/courses/${course.id}`} className="gp-risk-row" prefetch={false}>
                <div className="gp-risk-main">
                  <strong>{course.code} · {course.name}</strong>
                  <small>{riskLabel(riskReasons, t)}</small>
                </div>
                <div className="gp-risk-values">
                  <span><small>{t("Current", "当前")}</small><strong>{formatPercent(summary.currentGrade)}</strong></span>
                  <span><small>{t("Target", "目标")}</small><strong>{formatPercent(course.targetGrade ?? from?.targetGrade)}</strong></span>
                  <span><small>{t("Expected", "预计")}</small><strong>{formatPercent(summary.projection?.expected)}</strong></span>
                </div>
              </Link>;
            })}
          </div>
          : <p className="gp-ok">{t("No courses currently fall below their targets or show a clear recent decline.", "目前没有课程低于目标或出现明显下降趋势。")}</p>}
    </section>
    <p className="gp-disclaimer">{t("Current grades use completed assessments only. Scenario projections are program-calculated estimates, not guarantees. University goals are student-entered and are not official admission requirements.",
      "当前成绩只基于已评分考核。情景预测是程序估算，并非保证。大学目标由学生自行填写，并非官方录取要求。")}
      <Link href="/assignments">{t("Open Assignments", "打开作业")}</Link> · <Link href="/gradebook">{t("Open Gradebook", "打开成绩册")}</Link></p>
  </div>;
}
