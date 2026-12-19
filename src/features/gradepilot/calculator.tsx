"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { BookOpen, ChartColumn, ChartNoAxesCombined, Target } from "lucide-react";
import { Field } from "@/components/ui";
import { Metric } from "@/features/academics/shared";
import { useHub } from "@/lib/store";
import {
  calculateCourseGrade,
  calculateTargetGrade,
  assessmentPercentage,
  effectiveDate,
} from "@/lib/gradepilot-engine";
import type { FinalProjection, GradeSummary } from "@/lib/gradepilot";
import { useGradePilot } from "./provider";
import {
  Badge, EmptyPanel, WeightBar, WeightLegend, dateLabel, formatPercent, formatPoints, statusLabel, statusTone,
  typeLabel, typeTone,
} from "./shared";
import type { Translate } from "./shared";

function projectionUnavailableText(t: Translate, summary: GradeSummary) {
  switch (summary.projectionUnavailable) {
    case "no_graded_work":
      return t("Insufficient Data — add at least one graded assessment to estimate a final grade. Pending work is not counted as zero.",
        "数据不足 — 请至少录入一项已评分考核，才能估算最终成绩。待评分内容不会按 0 分计算。");
    case "weights_exceed_100":
      return t("Assessment weights exceed 100%. Projections are disabled until the weights are fixed.", "考核权重超过 100%。请先修复权重，预测功能才会恢复。");
    default:
      return t("Insufficient Data — add assessments with weights to see a projection.", "数据不足 — 请添加带权重的考核后查看预测。");
  }
}

function ScenarioCard({ label, value, description, tone }: { label: string; value: number | null; description: ReactNode; tone: "mint" | "blue" | "peach" }) {
  return <div className={`gp-scenario gp-scenario-${tone}`}>
    <small>{label}</small>
    <strong>{formatPercent(value)}</strong>
    <p>{description}</p>
  </div>;
}

function projectionAssumptions(t: Translate, projection: FinalProjection) {
  return {
    optimistic: t("Remaining work is estimated at the highest relevant observed result, plus the observed positive gap.",
      "后续考核按当前最高相关表现，再加上观察到的正向差距估算。"),
    expected: t("Each remaining assessment uses its type average (or the current grade when that type has no graded work), adjusted by half of the recent trend.",
      "每项剩余考核使用该类型的平均分（若该类型尚无已评分记录则使用当前成绩），再根据近期趋势调整一半。"),
    conservative: t("The expected estimate minus the largest observed negative gap (weakest recent result or weakest result in that type).",
      "在预期估算基础上减去观察到的最大负向差距（近期最低分或该类型最低分）。"),
  } as const;
}

export function GradePilotCalculator({ initialCourseId }: { initialCourseId?: string }) {
  const { t, data: state } = useHub();
  const { data } = useGradePilot();
  const activeCourses = useMemo(() => state.courses.filter(course => course.status !== "Dropped"), [state.courses]);
  const [selectedId, setSelectedId] = useState(() => {
    const requested = initialCourseId ? activeCourses.find(course => course.id === initialCourseId) : undefined;
    return requested?.id ?? activeCourses[0]?.id ?? "";
  });
  const selectedCourse = activeCourses.find(course => course.id === selectedId);
  const assessments = useMemo(() => data.assessments.filter(item => item.courseId === selectedId), [data.assessments, selectedId]);
  const summary = useMemo(() => calculateCourseGrade(assessments, selectedCourse?.targetGrade ?? null), [assessments, selectedCourse?.targetGrade]);
  const [targetInput, setTargetInput] = useState(selectedCourse?.targetGrade !== null && selectedCourse?.targetGrade !== undefined ? String(selectedCourse.targetGrade) : "");
  const timezone = state.profile.timezone;
  const locale = state.profile.locale;

  useEffect(() => {
    if (activeCourses.length && !activeCourses.some(course => course.id === selectedId)) setSelectedId(activeCourses[0].id);
  }, [activeCourses, selectedId]);

  useEffect(() => {
    setTargetInput(selectedCourse?.targetGrade !== null && selectedCourse?.targetGrade !== undefined ? String(selectedCourse.targetGrade) : "");
  }, [selectedCourse?.id, selectedCourse?.targetGrade]);

  const graded = useMemo(() => assessments
    .filter(item => item.status === "graded" && item.score !== null)
    .sort((left, right) => effectiveDate(left).localeCompare(effectiveDate(right)) || left.createdAt.localeCompare(right.createdAt)), [assessments]);
  const remaining = useMemo(() => assessments
    .filter(item => item.status !== "graded" || item.score === null)
    .sort((left, right) => effectiveDate(left).localeCompare(effectiveDate(right)) || left.createdAt.localeCompare(right.createdAt)), [assessments]);
  const parsedTarget = targetInput.trim() === "" ? null : Number(targetInput);
  const targetIsValid = parsedTarget !== null && Number.isFinite(parsedTarget) && parsedTarget >= 0 && parsedTarget <= 100;
  const targetResult = targetIsValid && summary.hasAssessments ? calculateTargetGrade(assessments, parsedTarget as number) : null;
  const projection = summary.projection;
  const projectionText = projectionUnavailableText(t, summary);

  function pickCourse(id: string) {
    setSelectedId(id);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("course", id);
      window.history.replaceState(null, "", url.toString());
    }
  }

  if (!activeCourses.length) {
    return <EmptyPanel icon={BookOpen} title={t("No active courses yet", "还没有进行中的课程")}
      description={t("Add a course and at least one assessment to use the grade calculator.", "请先添加课程和至少一项考核，再使用成绩计算器。")}>
      <Link href="/gradepilot/courses" className="btn primary">{t("Open My Grades", "打开我的成绩")}</Link>
    </EmptyPanel>;
  }

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("Grade Calculator", "成绩计算器")}</h2>
        <p className="muted">{t("See the current weighted average, every prediction assumption, the remaining weight and the score you would need to reach your own target.",
          "查看当前加权平均、每项预测假设、剩余权重，以及达到你设定的目标所需的后续平均成绩。")}</p>
      </div>
      <div className="actions gp-calculator-picker">
        <label className="gp-select-label">{t("Course", "课程")}
          <select value={selectedId} onChange={event => pickCourse(event.target.value)} aria-label={t("Choose a course", "选择课程")}>
            {activeCourses.map(course => <option key={course.id} value={course.id}>{course.code} · {course.name}</option>)}
          </select>
        </label>
        {selectedCourse && <Link href={`/gradepilot/courses/${selectedCourse.id}`} className="btn">{t("Edit assessments", "编辑考核")}</Link>}
      </div>
    </div>

    {!selectedCourse ? <EmptyPanel icon={BookOpen} title={t("Choose a course", "请选择课程")} /> : <>
      <div className="acad-metrics gp-metrics">
        <Metric label={t("Current grade", "当前成绩")} value={formatPercent(summary.currentGrade)} tone="mint" icon={ChartNoAxesCombined}
          hint={t(`${summary.gradedCount} graded assessment(s), weighted by ${formatPercent(summary.gradedWeight)}`, `${summary.gradedCount} 项已评分，权重 ${formatPercent(summary.gradedWeight)}`)} />
        <Metric label={t("Weight graded", "已评分权重")} value={formatPercent(summary.gradedWeight)} tone="lilac" icon={ChartColumn}
          hint={t("Completed assessments only", "仅已评分考核")} />
        <Metric label={t("Remaining weight", "剩余权重")} value={formatPercent(summary.remainingWeight)} tone="peach" icon={BookOpen}
          hint={t(`Pending/upcoming ${formatPercent(summary.pendingWeight)} · Unassigned ${formatPercent(summary.unassignedWeight)}`, `待评分/未完成 ${formatPercent(summary.pendingWeight)} · 未分配 ${formatPercent(summary.unassignedWeight)}`)} />
        <Metric label={t("Expected final", "预计最终成绩")} value={formatPercent(projection?.expected)} tone="blue" icon={Target}
          hint={projection?.complete ? t("All weight is graded", "全部权重已评分") : t("Expected scenario, not a guarantee", "预期情景，并非保证")} />
      </div>

      {!summary.hasAssessments && <p className="gp-note">{t("This course has no GradePilot assessments yet. Add assessment weights in My Grades to use this calculator.",
        "本课程还没有 GradePilot 考核。请先在我的成绩中添加考核权重，再使用此计算器。")}
        <Link href={`/gradepilot/courses/${selectedCourse.id}`}>{t("Add assessments", "添加考核")}</Link></p>}

      <>
        <div className="gp-two-col">
          <section className="panel stack gp-calc-panel">
            <div className="between"><h3>{t("Current grade calculation", "当前成绩计算")}</h3><Badge tone="mint">{formatPercent(summary.currentGrade)}</Badge></div>
            <p className="muted">{t("Current grade = Σ(score % × weight) ÷ graded weight. Pending and upcoming work is excluded until it has a score.",
              "当前成绩 = Σ（得分百分比 × 权重）÷ 已评分权重。待评分和未完成考核在有成绩前不计入。")}</p>
            {graded.length ? <>
              <div className="gp-calc-list">
                {graded.map(item => {
                  const percentage = assessmentPercentage(item);
                  return <div className="gp-calc-row" key={item.id}>
                    <div><strong>{item.name}</strong><small>{typeLabel(t, item.type)} · {formatPercent(item.weight)} {t("weight", "权重")}</small></div>
                    <span>{item.score}/{item.maxScore}</span>
                    <span>{formatPercent(percentage)}</span>
                    <strong>{formatPoints((percentage ?? 0) * item.weight / 100)} {t("pts", "分")}</strong>
                  </div>;
                })}
              </div>
              <p className="subtle">{t(`Graded weight ${formatPercent(summary.gradedWeight)} · current contribution ${formatPoints(summary.currentContribution)} of 100 points`,
                `已评分权重 ${formatPercent(summary.gradedWeight)} · 当前已获得 ${formatPoints(summary.currentContribution)} 分（满分 100 分）`)}</p>
            </> : <p className="muted">{t("No graded assessments yet. Add a score to see the current weighted average.", "还没有已评分考核。录入成绩后会显示当前加权平均。")}</p>}
          </section>

          <section className="panel stack gp-calc-panel">
            <div className="between"><h3>{t("Remaining weight", "剩余权重")}</h3><small>{formatPercent(summary.remainingWeight)}</small></div>
            <WeightBar summary={summary} label={t("Graded, pending and unassigned weight", "已评分、待评分和未分配权重")} />
            <WeightLegend summary={summary} />
            {summary.overAllocatedWeight > 0.005 && <p className="gp-warning" role="alert">{t("Weights exceed 100%. Fix the assessment weights before using projections or the target calculator.", "权重合计超过 100%。请先修复考核权重，再使用预测或目标计算器。")}</p>}
            {summary.overAllocatedWeight <= 0.005 && summary.unassignedWeight > 0.005 && <p className="gp-note">{t(`${formatPercent(summary.unassignedWeight)} is not assigned to any assessment. It is included in projections and target calculations as future work.`,
              `${formatPercent(summary.unassignedWeight)} 尚未分配给任何考核。在预测和目标计算中会把它作为后续权重处理。`)}</p>}
            {summary.pendingWeight > 0.005 && <p className="gp-note">{t(`${formatPercent(summary.pendingWeight)} is pending or upcoming. It is counted as remaining weight, not as zero.`, `${formatPercent(summary.pendingWeight)} 为待评分或未完成考核，计入剩余权重，而不按 0 分计算。`)}</p>}
            <div className="gp-remaining-list">
              {remaining.map(item => <div className="gp-remaining-row" key={item.id}>
                <div><strong>{item.name}</strong><small>{typeLabel(t, item.type)} · {dateLabel(item.assessmentDate, timezone, locale)}</small></div>
                <Badge tone={statusTone(item.status)}>{statusLabel(t, item.status)}</Badge>
                <span>{formatPercent(item.weight)}</span>
              </div>)}
              {summary.unassignedWeight > 0.005 && <div className="gp-remaining-row">
                <div><strong>{t("Unassigned weight", "未分配权重")}</strong><small>{t("No assessment yet", "尚未创建考核")}</small></div>
                <Badge tone="muted">{t("Unassigned", "未分配")}</Badge>
                <span>{formatPercent(summary.unassignedWeight)}</span>
              </div>}
              {!remaining.length && summary.unassignedWeight <= 0.005 && <p className="muted">{t("All assessment weight is graded. There is no remaining weight.", "所有考核权重均已评分，没有剩余权重。")}</p>}
            </div>
          </section>
        </div>

        <section className="panel stack gp-scenario-panel">
          <div className="between"><div><h3>{t("Final grade prediction", "最终成绩预测")}</h3>
            <p className="muted">{t("Program-calculated scenario estimates with explicit assumptions. They are not guarantees and never use AI.", "带有明确假设的程序情景估算，并非保证，也不使用 AI。")}</p></div>
            {projection?.complete && <Badge tone="mint">{t("Course complete", "课程已全部评分")}</Badge>}</div>
          {!projection
            ? <div className="gp-insufficient"><strong>{t("Insufficient Data", "数据不足")}</strong><p>{projectionText}</p></div>
            : <>
              <div className="gp-scenarios">
                <ScenarioCard label={t("Optimistic", "乐观")} value={projection.optimistic} tone="mint" description={projectionAssumptions(t, projection).optimistic} />
                <ScenarioCard label={t("Expected", "预期")} value={projection.expected} tone="blue" description={projectionAssumptions(t, projection).expected} />
                <ScenarioCard label={t("Conservative", "保守")} value={projection.conservative} tone="peach" description={projectionAssumptions(t, projection).conservative} />
              </div>
              <p className="subtle">{projection.complete
                ? t("All assessment weight is graded, so all three scenarios equal the final grade.", "所有考核权重均已评分，因此三种情景都等于最终成绩。")
                : t(`Projected using ${formatPercent(projection.remainingWeight)} remaining weight (pending, upcoming and unassigned combined).`, `按 ${formatPercent(projection.remainingWeight)} 剩余权重（待评分、未完成和未分配合计）进行预测。`)}</p>
              <details className="gp-details">
                <summary>{t("How scenarios and remaining items are estimated", "情景和剩余项目的估算方式")}</summary>
                <p className="muted">{t("These are rule-based estimates. The current grade uses only completed assessments. Type averages and the recent trend are taken from your completed assessments; observed positive and negative gaps determine the optimistic and conservative cases.",
                  "这些是基于规则的估算。当前成绩只使用已评分考核；类型平均分和近期趋势来自已评分考核；乐观和保守情景根据观察到的正向和负向差距调整。")}</p>
                {!!projection.items.length && <div className="gp-table-wrap"><table className="gp-table">
                  <thead><tr><th>{t("Remaining item", "剩余项目")}</th><th>{t("Type", "类型")}</th><th>{t("Weight", "权重")}</th><th>{t("Optimistic", "乐观")}</th><th>{t("Expected", "预期")}</th><th>{t("Conservative", "保守")}</th></tr></thead>
                  <tbody>{projection.items.map((item, index) => <tr key={`${item.assessmentId ?? "unassigned"}-${index}`}>
                    <td>{item.assessmentId ? item.name : t("Unassigned weight", "未分配权重")}</td>
                    <td>{item.type ? typeLabel(t, item.type) : "–"}</td>
                    <td>{formatPercent(item.weight)}</td>
                    <td>{formatPercent(item.optimistic)}</td>
                    <td>{formatPercent(item.expected)}</td>
                    <td>{formatPercent(item.conservative)}</td>
                  </tr>)}</tbody>
                </table></div>}
              </details>
            </>}
        </section>

        <section className="panel stack gp-target-panel">
          <div className="between"><div><h3>{t("Target score calculator", "目标成绩计算器")}</h3>
            <p className="muted">{t("Enter your own target. The calculator uses current contribution and remaining weight; weights are percentages on a 0–100 scale.",
              "输入你自己的目标。计算器使用当前成绩贡献和剩余权重；权重采用 0–100% 的百分比刻度。")}</p></div>
            {selectedCourse && selectedCourse.targetGrade !== null && <Badge tone="lilac">{t("Course target", "课程目标")} · {formatPercent(selectedCourse.targetGrade)}</Badge>}</div>
          <div className="gp-target-grid">
            <div className="stack">
              <Field label={t("Target grade (%)", "目标成绩（%）")}>
                <input type="number" inputMode="decimal" min={0} max={100} step="any" value={targetInput}
                  onChange={event => setTargetInput(event.target.value)} placeholder={t("e.g. 90", "例如 90")} />
              </Field>
              <div className="gp-formula">
                <strong>{t("Required remaining average", "所需后续平均成绩")}</strong>
                <p>{t("(Target − current contribution) ÷ remaining weight × 100", "（目标 − 当前成绩贡献）÷ 剩余权重 × 100")}</p>
              </div>
              {!summary.hasAssessments && <p className="muted">{t("Add assessment weights first; the target calculator needs remaining weight to calculate a requirement.", "请先添加考核权重；目标计算器需要剩余权重才能计算要求。")}</p>}
              {targetInput.trim() !== "" && !targetIsValid && <p className="acad-err" role="alert">{t("Enter a target between 0 and 100.", "请输入 0 到 100 之间的目标。")}</p>}
            </div>
            <div className="gp-target-result" aria-live="polite">
              {targetInput.trim() === ""
                ? <p className="muted">{t("Enter a target to see what you need on the remaining work.", "输入目标后即可查看后续考核需要达到的成绩。")}</p>
                : !targetIsValid
                  ? <p className="muted">{t("The target must be between 0 and 100.", "目标必须在 0 到 100 之间。")}</p>
                  : !targetResult
                    ? <p className="muted">{t("Add assessments to use the target calculator.", "添加考核后即可使用目标计算器。")}</p>
                    : targetResult.status === "invalid" && targetResult.reason === "weights_exceed_100"
                      ? <p className="gp-warning">{t("Weights exceed 100%, so this target cannot be calculated. Fix the assessment weights first.", "权重超过 100%，无法计算该目标。请先修复考核权重。")}</p>
                      : targetResult.remainingWeight <= 1e-9
                        ? targetResult.currentGrade === null
                          ? <p className="muted">{t("No graded or remaining weight is available for this target.", "该目标没有可用的已评分或剩余权重。")}</p>
                          : <div className="stack">
                            <strong>{targetResult.currentGrade >= targetResult.target - 1e-9 ? t("Target secured", "目标已锁定") : t("Target not reachable", "目标无法达成")}</strong>
                            <p>{targetResult.currentGrade >= targetResult.target - 1e-9
                              ? t(`There is no remaining weight. Your final grade of ${formatPercent(targetResult.currentGrade)} already meets this target.`, `已经没有剩余权重。你的最终成绩 ${formatPercent(targetResult.currentGrade)} 已达到该目标。`)
                              : t(`There is no remaining weight and the highest possible final grade is ${formatPercent(targetResult.currentGrade)}.`, `已经没有剩余权重，最高可能的最终成绩为 ${formatPercent(targetResult.currentGrade)}。`)}</p>
                          </div>
                        : targetResult.status === "secured"
                          ? <div className="stack">
                            <strong>{t("Target already secured", "目标已锁定")}</strong>
                            <p>{t(`Your current contribution of ${formatPoints(targetResult.currentContribution)} of 100 points already meets the target. Scoring 0% on the remaining ${formatPercent(targetResult.remainingWeight)} would still give ${formatPercent(targetResult.currentContribution)}.`,
                              `你当前已获得 ${formatPoints(targetResult.currentContribution)} 分（满分 100 分），已经达到目标。即使剩余 ${formatPercent(targetResult.remainingWeight)} 全部得 0 分，最终仍有 ${formatPercent(targetResult.currentContribution)}。`)}</p>
                          </div>
                          : <div className="stack">
                            <div className="gp-target-answer">
                              <small>{t("Average needed on remaining work", "后续平均成绩需要达到")}</small>
                              <strong className={targetResult.status === "unreachable" ? "acad-warn" : undefined}>{formatPercent(targetResult.requiredScore)}</strong>
                            </div>
                            <p>{targetResult.status === "unreachable"
                              ? t(`Required score is above 100%. The highest possible final grade with ${formatPercent(targetResult.remainingWeight)} remaining weight is ${formatPercent(targetResult.maxPossibleFinal)}.`,
                                `所需成绩超过 100%。在剩余权重 ${formatPercent(targetResult.remainingWeight)} 的情况下，最高可能最终成绩为 ${formatPercent(targetResult.maxPossibleFinal)}。`)
                              : t(`You would need to average ${formatPercent(targetResult.requiredScore)} on the remaining ${formatPercent(targetResult.remainingWeight)}. Your highest possible final grade is ${formatPercent(targetResult.maxPossibleFinal)}.`,
                                `你需要在剩余 ${formatPercent(targetResult.remainingWeight)} 的权重中平均取得 ${formatPercent(targetResult.requiredScore)}。最高可能最终成绩为 ${formatPercent(targetResult.maxPossibleFinal)}。`)}</p>
                            {!targetResult.hasGradedWork && <p className="muted">{t("No completed assessments yet; this is the average required on all remaining work.", "还没有已评分考核；这是对所有剩余考核要求的平均成绩。")}</p>}
                            {targetResult.gradedWeight < 100 && <p className="subtle">{t(`Current contribution to the 100-point final grade: ${formatPoints(targetResult.currentContribution)} from ${formatPercent(targetResult.gradedWeight)} graded weight.`, `当前对最终 100 分成绩的贡献为 ${formatPoints(targetResult.currentContribution)} 分，来自 ${formatPercent(targetResult.gradedWeight)} 的已评分权重。`)}</p>}
                          </div>}
            </div>
          </div>
        </section>
      </>
    </>}
  </div>;
}
