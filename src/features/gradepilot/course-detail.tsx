"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  BookOpen, Calculator, ChartColumn, Check, ChartNoAxesCombined, Pencil, Plus, Target, Trash2,
} from "lucide-react";
import { Empty, Field } from "@/components/ui";
import { Back, Metric } from "@/features/academics/shared";
import { useHub } from "@/lib/store";
import {
  assessmentTypes,
  type AssessmentType,
  type GradeAssessment,
  type GradeHistoryEvent,
} from "@/lib/gradepilot";
import {
  assessmentPercentage,
  calculateCourseGrade,
  effectiveDate,
} from "@/lib/gradepilot-engine";
import { useGradePilot } from "./provider";
import { AssessmentForm } from "./assessment-form";
import {
  Badge, EmptyPanel, SourceBadge, WeightBar, WeightLegend, assessmentSnapshotLabel, dateLabel, dateTimeLabel,
  formatPercent, statusLabel, statusTone, typeLabel, typeTone, weightStatusLabel,
} from "./shared";
import type { Translate } from "./shared";

function eventLabel(t: Translate, event: GradeHistoryEvent["event"]) {
  switch (event) {
    case "created": return t("Assessment added", "新增考核");
    case "updated": return t("Assessment edited", "编辑考核");
    case "deleted": return t("Assessment deleted", "删除考核");
    case "synced": return t("Synced from OSSD Hub", "从 OSSD Hub 同步");
    default: return t("Synced copy updated", "更新已同步副本");
  }
}

function projectionHint(t: Translate, summary: ReturnType<typeof calculateCourseGrade>) {
  if (summary.projection?.complete) return t("All weight is graded; final grade is complete.", "全部权重已评分，最终成绩已确定。");
  if (summary.projection) return t("Expected scenario (program estimate), not a guarantee.", "预期情景（程序估算），并非保证。");
  switch (summary.projectionUnavailable) {
    case "no_graded_work": return t("Insufficient data: add at least one graded score.", "数据不足：请至少录入一项已评分成绩。");
    case "weights_exceed_100": return t("Fix assessment weights above 100% to restore projections.", "请先修复超过 100% 的权重。");
    default: return t("Insufficient Data — add assessments with weights to see a projection.", "数据不足 — 请添加带权重的考核后查看预测。");
  }
}

export function GradePilotCourseDetail({ courseId }: { courseId: string }) {
  const { t, data: state, save, ask, toast } = useHub();
  const { data, request, reload } = useGradePilot();
  const course = state.courses.find(item => item.id === courseId);
  const courseAssessments = useMemo(() => data.assessments.filter(item => item.courseId === courseId), [data.assessments, courseId]);
  const summary = useMemo(() => calculateCourseGrade(courseAssessments, course?.targetGrade ?? null), [courseAssessments, course?.targetGrade]);
  const [filter, setFilter] = useState<"all" | AssessmentType>("all");
  const [form, setForm] = useState<{ assessment?: GradeAssessment; reset: number } | null>(null);
  const [deletingId, setDeletingId] = useState("");
  const [targetInput, setTargetInput] = useState(course?.targetGrade !== null && course?.targetGrade !== undefined ? String(course.targetGrade) : "");
  const [rulesInput, setRulesInput] = useState(course?.gradingRules ?? "");
  const [settingsError, setSettingsError] = useState("");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const timezone = state.profile.timezone;
  const locale = state.profile.locale;

  useEffect(() => {
    setTargetInput(course?.targetGrade !== null && course?.targetGrade !== undefined ? String(course.targetGrade) : "");
    setRulesInput(course?.gradingRules ?? "");
    setSettingsError("");
  }, [course?.id, course?.targetGrade, course?.gradingRules]);

  useEffect(() => { setFilter("all"); }, [courseId]);

  const sortedAssessments = useMemo(() => [...courseAssessments].sort((left, right) =>
    effectiveDate(right).localeCompare(effectiveDate(left)) ||
    right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id)), [courseAssessments]);
  const filtered = filter === "all" ? sortedAssessments : sortedAssessments.filter(item => item.type === filter);
  const history = useMemo(() => data.history.filter(event => event.courseId === courseId).slice(0, 8), [courseId, data.history]);
  const typeChoices = useMemo(() => assessmentTypes.filter(type => courseAssessments.some(item => item.type === type)), [courseAssessments]);
  useEffect(() => {
    if (filter !== "all" && !typeChoices.includes(filter)) setFilter("all");
  }, [filter, typeChoices]);

  if (!course) {
    return <EmptyPanel icon={BookOpen} title={t("Course not found", "找不到该课程")}
      description={t("It may have been deleted or belong to another workspace.", "该课程可能已被删除，或属于其他工作区。")}>
      <Link href="/gradepilot/courses" className="btn">{t("Back to My Grades", "返回我的成绩")}</Link>
    </EmptyPanel>;
  }

  async function removeAssessment(assessment: GradeAssessment) {
    const confirmed = await ask(t(`Delete "${assessment.name}" from this course? This also removes it from GradePilot calculations.`,
      `确定要从本课程删除“${assessment.name}”吗？它也会从 GradePilot 计算中移除。`));
    if (!confirmed) return;
    setDeletingId(assessment.id);
    try {
      await request("assessment.delete", { id: assessment.id });
      toast(t("Assessment deleted.", "考核已删除。"));
      await reload();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("Unable to delete the assessment.", "无法删除考核。"));
    } finally { setDeletingId(""); }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!course || settingsBusy) return;
    setSettingsError("");
    const target = targetInput.trim() === "" ? null : Number(targetInput);
    if (target !== null && (!Number.isFinite(target) || target < 0 || target > 100)) {
      setSettingsError(t("Enter a target between 0 and 100, or leave it blank.", "请输入 0 到 100 之间的目标，或留空。"));
      return;
    }
    setSettingsBusy(true);
    try {
      await save("courses", { id: course.id, targetGrade: target, gradingRules: rulesInput });
      toast(t("Course grading rules saved.", "课程评分规则已保存。"));
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : t("Unable to save the course rules.", "无法保存课程规则。"));
    } finally { setSettingsBusy(false); }
  }

  const weightLabel = t(`Graded ${formatPercent(summary.gradedWeight)}, pending and unassigned ${formatPercent(Math.max(0, 100 - summary.gradedWeight))}`, `已评分 ${formatPercent(summary.gradedWeight)}，待评分和未分配 ${formatPercent(Math.max(0, 100 - summary.gradedWeight))}`);
  return <div className="stack gp-page">
    <Back href="/gradepilot/courses">{t("All grades", "全部成绩")}</Back>
    <div className="between gp-course-head">
      <div>
        <div className="row gp-course-kicker">
          <span className="gp-course-code">{course.code}</span>
          <Badge tone={course.status === "Completed" ? "mint" : course.status === "In Progress" ? "lilac" : "muted"}>{weightStatusLabel(t, course.status)}</Badge>
        </div>
        <h2>{course.name}</h2>
        <p className="muted">{t("Assessments are attached to this existing course. Their weights are percentages of the final course grade.",
          "考核直接关联此现有课程，各项权重为课程最终成绩的百分比。")}</p>
      </div>
      <div className="actions">
        <Link href={`/gradepilot/calculator?course=${course.id}`} className="btn" prefetch={false}><Calculator size={15} />{t("Open calculator", "打开计算器")}</Link>
        <button type="button" className="btn primary" onClick={() => setForm({ assessment: undefined, reset: Date.now() })}><Plus size={15} />{t("Add assessment", "添加考核")}</button>
      </div>
    </div>

    <div className="acad-metrics gp-metrics">
      <Metric label={t("Current grade", "当前成绩")} value={formatPercent(summary.currentGrade)} tone="mint" icon={ChartNoAxesCombined}
        hint={t(`${summary.gradedCount} graded assessment(s) · ${formatPercent(summary.gradedWeight)} weight`, `${summary.gradedCount} 项已评分 · 权重 ${formatPercent(summary.gradedWeight)}`)} />
      <Metric label={t("Course target", "课程目标")} value={course.targetGrade === null ? "–" : formatPercent(course.targetGrade)} tone="lilac" icon={Target}
        hint={course.targetGrade === null ? t("Set your own target in the rules panel.", "可在评分规则面板中设置自己的目标。")
          : summary.target?.requiredScore != null
            ? t(`${formatPercent(summary.target.requiredScore)} needed on remaining work.`, `后续还需平均达到 ${formatPercent(summary.target.requiredScore)}。`)
            : t("Your own target for this course.", "你为本课程设置的目标。")} />
      <Metric label={t("Expected final", "预计最终成绩")} value={formatPercent(summary.projection?.expected)} tone="blue" icon={ChartColumn}
        hint={projectionHint(t, summary)} />
      <Metric label={t("Remaining weight", "剩余权重")} value={formatPercent(summary.remainingWeight)} tone="peach" icon={BookOpen}
        hint={t(`Pending/upcoming ${formatPercent(summary.pendingWeight)} · Unassigned ${formatPercent(summary.unassignedWeight)}`, `待评分/未完成 ${formatPercent(summary.pendingWeight)} · 未分配 ${formatPercent(summary.unassignedWeight)}`)} />
    </div>

    <div className="gp-two-col">
      <section className="panel stack gp-weight-panel">
        <div className="between"><h3>{t("Weight distribution", "权重分布")}</h3><small>{t("Assigned", "已分配")} {formatPercent(summary.assignedWeight)}</small></div>
        <WeightBar summary={summary} label={weightLabel} />
        <WeightLegend summary={summary} />
        {summary.overAllocatedWeight > 0.005 && <p className="gp-warning" role="alert">{t("Assessment weights exceed 100%. Current grade still normalises completed work, but final projections and target calculations are disabled until weights are fixed.",
          "考核权重合计超过 100%。当前成绩仍按已评分权重归一化，但在修复权重之前，最终预测和目标计算会被停用。")}</p>}
        {summary.overAllocatedWeight <= 0.005 && summary.unassignedWeight > 0.005 && <p className="gp-note">{t(`${formatPercent(summary.unassignedWeight)} of the final grade weight is not assigned to any assessment yet. It remains visible and is used in target scenarios as future work.`,
          `最终成绩中有 ${formatPercent(summary.unassignedWeight)} 尚未分配给任何考核。它会明确显示，并在目标情景中作为后续考核权重处理。`)}</p>}
        {summary.pendingWeight > 0.005 && <p className="gp-note">{t("Pending and upcoming assessments are included in remaining weight only. They are not counted as zero and do not lower the current grade.",
          "待评分和未完成考核只会计入剩余权重，不会按 0 分计算，也不会拉低当前成绩。")}</p>}
        {!summary.hasAssessments && <p className="muted">{t("No assessments yet. Add the first one to calculate a current grade.", "还没有考核。添加第一项后即可计算当前成绩。")}</p>}
      </section>

      <section className="panel stack gp-rules-panel">
        <div><h3>{t("Course grading rules", "课程评分规则")}</h3>
          <p className="muted">{t("These values are stored on the existing course record and remain available to My Courses and Gradebook.", "这些内容保存在现有课程记录中，我的课程和成绩册仍可继续使用。")}</p></div>
        <form className="stack" onSubmit={saveSettings} noValidate>
          <div className="form-grid">
            <Field label={t("Target grade (%)", "目标成绩（%）")}>
              <input type="number" inputMode="decimal" min={0} max={100} step="any" value={targetInput}
                onChange={event => setTargetInput(event.target.value)} placeholder={t("No target", "未设置")} />
            </Field>
            <Field label={t("Assessment model", "考核模式")}>
              <div className="gp-rule-summary">
                <strong>{t("Weighted assessments", "加权考核")}</strong>
                <small>{t("Each assessment has its own weight.", "每项考核单独设置权重。")}</small>
              </div>
            </Field>
          </div>
          <Field label={t("Grading rules", "评分规则")} full>
            <textarea value={rulesInput} maxLength={16000} rows={4}
              onChange={event => setRulesInput(event.target.value)}
              placeholder={t("e.g. Tests 70%, final exam 30%, drop lowest quiz", "例如：考试 70%，期末 30%，最低一次测验不计入")} />
          </Field>
          {settingsError && <p className="acad-err" role="alert">{settingsError}</p>}
          <div className="actions"><button type="submit" className="btn primary" disabled={settingsBusy}><Check size={15} />{settingsBusy ? t("Saving…", "正在保存…") : t("Save rules", "保存规则")}</button></div>
        </form>
      </section>
    </div>

    <section className="panel stack gp-assessments-panel">
      <div className="between gp-toolbar">
        <div><h3>{t("Assessments", "考核")}</h3>
          <p className="muted">{t("Scores use the student's chosen maximum; decimals are supported.", "成绩按自定满分计算，支持小数。")}</p></div>
        <div className="actions gp-toolbar-actions">
          {!!typeChoices.length && <select value={filter} onChange={event => setFilter(event.target.value as "all" | AssessmentType)}
            aria-label={t("Filter by assessment type", "按考核类型筛选")}>
            <option value="all">{t("All types", "全部类型")}</option>
            {typeChoices.map(type => <option key={type} value={type}>{typeLabel(t, type)}</option>)}
          </select>}
          <button type="button" className="btn" onClick={() => setForm({ assessment: undefined, reset: Date.now() })}><Plus size={15} />{t("Add assessment", "添加考核")}</button>
        </div>
      </div>
      {courseAssessments.length === 0
        ? <Empty icon={BookOpen} title={t("No assessments yet", "还没有考核")}
          description={t("Add an assessment to start calculating the current grade. Weights can total less than 100%; unassigned weight is shown explicitly.",
            "添加考核后即可开始计算当前成绩。权重合计可以低于 100%，未分配权重会在页面中明确显示。")}>
          <button type="button" className="btn primary" onClick={() => setForm({ assessment: undefined, reset: Date.now() })}><Plus size={15} />{t("Add first assessment", "添加第一项考核")}</button>
        </Empty>
        : filtered.length === 0
          ? <p className="muted">{t("No assessments of this type.", "没有此类型的考核。")}</p>
          : <div className="gp-assessment-list">
            {filtered.map(assessment => {
              const percentage = assessmentPercentage(assessment);
              return <article key={assessment.id} className="gp-assessment-row">
                <div className="gp-assessment-main">
                  <div className="gp-assessment-title">
                    <strong>{assessment.name}</strong>
                    <Badge tone={typeTone(assessment.type)}>{typeLabel(t, assessment.type)}</Badge>
                    <Badge tone={statusTone(assessment.status)}>{statusLabel(t, assessment.status)}</Badge>
                  </div>
                  {assessment.notes && <small>{assessment.notes}</small>}
                </div>
                <div className="gp-assessment-cell"><small>{t("Score", "得分")}</small><span>{assessment.status === "graded" ? `${assessment.score}/${assessment.maxScore}` : "–"}</span></div>
                <div className="gp-assessment-cell"><small>{t("Percentage", "百分比")}</small><span>{formatPercent(percentage)}</span></div>
                <div className="gp-assessment-cell"><small>{t("Weight", "权重")}</small><span>{formatPercent(assessment.weight)}</span></div>
                <div className="gp-assessment-cell"><small>{t("Date", "日期")}</small><span>{dateLabel(assessment.assessmentDate, timezone, locale)}</span></div>
                <div className="gp-assessment-cell"><small>{t("Source", "来源")}</small><SourceBadge assessment={assessment} /></div>
                <div className="actions gp-assessment-actions">
                  <button type="button" className="icon-btn" aria-label={t(`Edit ${assessment.name}`, `编辑 ${assessment.name}`)}
                    title={t("Edit", "编辑")} onClick={() => setForm({ assessment, reset: Date.now() })}><Pencil size={15} /></button>
                  <button type="button" className="icon-btn" aria-label={t(`Delete ${assessment.name}`, `删除 ${assessment.name}`)}
                    title={t("Delete", "删除")} disabled={deletingId === assessment.id} onClick={() => void removeAssessment(assessment)}><Trash2 size={15} /></button>
                </div>
              </article>;
            })}
          </div>}
    </section>

    {!!history.length && <section className="panel stack">
      <div className="between"><h3>{t("Recent changes", "最近变更")}</h3><small>{t("Assessment history for this course", "本课程的考核历史")}</small></div>
      <ul className="gp-event-list">
        {history.map(event => <li key={event.id}>
          <div><strong>{eventLabel(t, event.event)}</strong> · {event.payload.assessment?.name ?? t("Assessment", "考核")}</div>
          <small>{dateTimeLabel(event.createdAt, timezone, locale)}{event.payload.assessment && ` · ${assessmentSnapshotLabel(event.payload.assessment)}`}</small>
        </li>)}
      </ul>
    </section>}

    {form && <AssessmentForm key={form.reset} courseId={course.id} assessments={courseAssessments} assessment={form.assessment}
      onClose={() => setForm(null)} onSaved={async () => { setForm(null); await reload(); }} />}
  </div>;
}
