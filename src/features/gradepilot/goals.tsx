"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Check, GraduationCap, Pencil, Plus, Target, Trash2 } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import { useHub } from "@/lib/store";
import { goalGap } from "@/lib/gradepilot-engine";
import type { Course } from "@/lib/model";
import type { UniversityGoal } from "@/lib/gradepilot";
import { useGradePilot } from "./provider";
import {
  Badge, EmptyPanel, formatPercent, formatPoints, gapText, goalCoursesText, goalStatusLabel, goalStatusTone,
  requiredFutureText, toGradeCourse,
} from "./shared";

function GoalForm({ goal, courses, onClose, onSaved }: {
  goal?: UniversityGoal; courses: Course[]; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const { t, toast } = useHub();
  const { request } = useGradePilot();
  const activeCourses = courses.filter(course => course.status !== "Dropped");
  const [universityName, setUniversityName] = useState(goal?.universityName ?? "");
  const [program, setProgram] = useState(goal?.program ?? "");
  const [targetAverage, setTargetAverage] = useState(goal ? String(goal.targetAverage) : "");
  const [applicationYear, setApplicationYear] = useState(goal?.applicationYear ? String(goal.applicationYear) : "");
  const [notes, setNotes] = useState(goal?.notes ?? "");
  const [selectedCourses, setSelectedCourses] = useState<Set<string>>(new Set((goal?.targetCourseIds ?? []).filter(id => activeCourses.some(course => course.id === id))));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function toggleCourse(id: string) {
    setSelectedCourses(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const target = Number(targetAverage);
    const year = applicationYear.trim() === "" ? null : Number(applicationYear);
    if (!universityName.trim() || !program.trim()) {
      setError(t("Enter the university and program you are aiming for.", "请输入目标大学和专业/项目。")); return;
    }
    if (targetAverage.trim() === "" || !Number.isFinite(target) || target < 0 || target > 100) {
      setError(t("Enter a target average between 0 and 100.", "请输入 0 到 100 之间的目标平均分。")); return;
    }
    if (year !== null && (!Number.isInteger(year) || year < 2000 || year > 2100)) {
      setError(t("Enter an application year between 2000 and 2100, or leave it blank.", "请输入 2000 到 2100 之间的申请年份，或留空。")); return;
    }
    setBusy(true);
    try {
      await request("goal.save", {
        ...(goal ? { id: goal.id } : {}),
        universityName: universityName.trim(), program: program.trim(), targetAverage: target,
        targetCourseIds: [...selectedCourses], applicationYear: year, notes,
      });
      toast(t("University goal saved.", "大学目标已保存。"));
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to save the goal.", "无法保存目标。"));
    } finally { setBusy(false); }
  }

  return <Modal title={goal ? t("Edit university goal", "编辑大学目标") : t("Add university goal", "添加大学目标")} onClose={onClose} wide>
    <form className="stack gp-form" onSubmit={submit} noValidate>
      <p className="gp-consent"><Target size={16} /><span>{t("This is your own goal for comparison. It is not an official admission requirement and does not guarantee admission.",
        "这是你自行设定、用于对照的目标，并非官方录取要求，也不保证录取。")}</span></p>
      <div className="form-grid">
        <Field label={t("University", "大学")}>
          <input value={universityName} onChange={event => setUniversityName(event.target.value)} maxLength={160} required autoFocus
            placeholder={t("e.g. Example University", "例如：示例大学")} />
        </Field>
        <Field label={t("Program / major", "专业 / 项目")}>
          <input value={program} onChange={event => setProgram(event.target.value)} maxLength={160} required
            placeholder={t("e.g. Computer Science", "例如：计算机科学")} />
        </Field>
      </div>
      <div className="form-grid">
        <Field label={t("Target average (%)", "目标平均分（%）")}>
          <input type="number" inputMode="decimal" min={0} max={100} step="any" value={targetAverage} required
            onChange={event => setTargetAverage(event.target.value)} placeholder={t("e.g. 90", "例如 90")} />
        </Field>
        <Field label={t("Application year", "申请年份")}>
          <input type="number" inputMode="numeric" min={2000} max={2100} step={1} value={applicationYear}
            onChange={event => setApplicationYear(event.target.value)} placeholder={t("Optional", "可选")} />
        </Field>
      </div>
      <div className="field full">
        <span>{t("Target courses (optional)", "目标课程（可选）")}</span>
        <div className="gp-course-checks" role="group" aria-label={t("Target courses", "目标课程")}>
          {activeCourses.length ? activeCourses.map(course => <label key={course.id} className="gp-course-check">
            <input type="checkbox" checked={selectedCourses.has(course.id)} onChange={() => toggleCourse(course.id)} />
            <span><strong>{course.code}</strong> {course.name}</span>
          </label>) : <span className="muted">{t("No active courses yet. You can still save the goal and add courses later.", "还没有在修课程。你仍可先保存目标，稍后再添加课程。")}</span>}
        </div>
      </div>
      <p className="subtle">{selectedCourses.size === 0
        ? t("All active courses will be included while no target courses are selected.", "未选择目标课程时，将使用全部在修课程进行分析。")
        : t(`${selectedCourses.size} target course(s) selected.`, `已选择 ${selectedCourses.size} 门目标课程。`)}</p>
      <Field label={t("Notes", "备注")} full>
        <textarea value={notes} maxLength={4000} onChange={event => setNotes(event.target.value)}
          placeholder={t("Optional: prerequisites, portfolio notes or questions to check", "可选：先修要求、作品集备注或待确认事项")} />
      </Field>
      {error && <p className="acad-err" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{t("Cancel", "取消")}</button>
        <button type="submit" className="btn primary" disabled={busy}><Check size={15} />{busy ? t("Saving…", "正在保存…") : t("Save goal", "保存目标")}</button>
      </div>
    </form>
  </Modal>;
}

export function GradePilotGoals() {
  const { t, data: state, ask, toast } = useHub();
  const { data, request, reload } = useGradePilot();
  const [form, setForm] = useState<{ goal?: UniversityGoal; reset: number } | null>(null);
  const [deletingId, setDeletingId] = useState("");
  const gradeCourses = useMemo(() => state.courses.map(toGradeCourse), [state.courses]);
  const results = useMemo(() => data.goals.map(goal => ({ goal, gap: goalGap(goal, gradeCourses, data.assessments) })), [data.assessments, data.goals, gradeCourses]);
  const courseById = useMemo(() => new Map(state.courses.map(course => [course.id, course])), [state.courses]);

  async function remove(goal: UniversityGoal) {
    if (!await ask(t(`Delete the goal for ${goal.universityName} ${goal.program}? This removes the goal and its current gap analysis.`, `确定删除“${goal.universityName} ${goal.program}”的目标吗？该目标及当前差距分析将被删除。`))) return;
    setDeletingId(goal.id);
    try {
      await request("goal.delete", { id: goal.id });
      toast(t("University goal deleted.", "大学目标已删除。"));
      await reload();
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("Unable to delete the goal.", "无法删除目标。"));
    } finally { setDeletingId(""); }
  }

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("University Goals", "大学目标")}</h2>
        <p className="muted">{t("Set your own target averages, then compare them with real current, expected and maximum possible grades.",
          "设置自己的目标平均分，再与真实的当前成绩、预计最终成绩和最高可能成绩进行对比。")}</p>
      </div>
      <button type="button" className="btn primary" onClick={() => setForm({ goal: undefined, reset: Date.now() })}><Plus size={15} />{t("Add goal", "添加目标")}</button>
    </div>
    <p className="gp-consent"><Target size={16} /><span>{t("University names, programs and target averages below are entered by you. They are student goals, not official admission requirements, and GradePilot does not guarantee admission.",
      "下方的大学、专业和目标平均分均由你填写，是学生个人目标，并非官方录取要求；GradePilot 也不保证录取。")}</span></p>

    {!results.length
      ? <EmptyPanel icon={GraduationCap} title={t("No university goals yet", "还没有大学目标")}
        description={t("Add a university and program with your own target average to see gaps, required future averages and per-course impact.",
          "添加大学、专业和你自己的目标平均分，即可查看差距、后续所需平均成绩及每门课程的影响。")}>
        <button type="button" className="btn primary" onClick={() => setForm({ goal: undefined, reset: Date.now() })}><Plus size={15} />{t("Add your first goal", "添加第一个目标")}</button>
      </EmptyPanel>
      : <div className="stack">
        {results.map(({ goal, gap }) => {
          const targeted = gap.missingCourseIds.length > 0;
          return <section key={goal.id} className="panel stack gp-goal-card">
            <div className="between gp-goal-head">
              <div>
                <div className="row gp-goal-title"><h3>{goal.universityName}</h3><Badge tone={goalStatusTone(gap.status)}>{goalStatusLabel(t, gap.status)}</Badge></div>
                <p className="muted">{goal.program}{goal.applicationYear ? ` · ${t("Application year", "申请年份")} ${goal.applicationYear}` : ""}</p>
              </div>
              <div className="actions">
                <button type="button" className="icon-btn" aria-label={t("Edit goal", "编辑目标")} title={t("Edit", "编辑")}
                  onClick={() => setForm({ goal, reset: Date.now() })}><Pencil size={15} /></button>
                <button type="button" className="icon-btn" aria-label={t("Delete goal", "删除目标")} title={t("Delete", "删除")}
                  disabled={deletingId === goal.id} onClick={() => void remove(goal)}><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="gp-goal-stats">
              <div className="gp-goal-target-stat"><small>{t("Your target average", "你的目标平均分")}</small><strong>{formatPercent(gap.targetAverage)}</strong><span>{t("Student-entered goal", "学生自行填写的目标")}</span></div>
              <div><small>{t("Current average", "当前平均分")}</small><strong>{formatPercent(gap.currentAverage)}</strong><span>{gapText(t, gap.gap)}</span></div>
              <div><small>{t("Expected final average", "预计最终平均分")}</small><strong>{formatPercent(gap.expectedFinalAverage)}</strong><span>{gap.expectedGap === null ? t("No projection", "暂无预测") : gapText(t, gap.expectedGap)}</span></div>
              <div><small>{t("Maximum possible average", "最高可能平均分")}</small><strong>{formatPercent(gap.maxPossibleAverage)}</strong><span>{gap.maxGap === null ? t("No projection", "暂无预测") : gapText(t, gap.maxGap)}</span></div>
            </div>
            <div className="gp-goal-needed"><strong>{t("What remaining work requires", "后续成绩要求")}</strong><p>{requiredFutureText(t, gap)}</p></div>
            {targeted && <p className="gp-note">{t("Some target courses are no longer active, so they are excluded from this gap analysis. Edit the goal to update its target courses.",
              "部分目标课程已不再处于在修状态，因此未计入本次差距分析。可编辑目标以更新目标课程。")}</p>}
            <p className="subtle">{t("Target courses", "目标课程")} · {goalCoursesText(t, goal, state.courses)}</p>
            {gap.courseImpacts.length > 0
              ? <div className="gp-table-wrap"><table className="gp-table gp-impact-table">
                <thead><tr><th>{t("Course", "课程")}</th><th>{t("Current", "当前")}</th><th>{t("Expected final", "预计最终")}</th><th>{t("Maximum possible", "最高可能")}</th><th>{t("Remaining weight", "剩余权重")}</th><th>{t("Possible boost to your average", "对平均分的潜在提升")}</th></tr></thead>
                <tbody>{gap.courseImpacts.map(impact => <tr key={impact.courseId}>
                  <td><strong>{impact.code}</strong> {impact.name}</td>
                  <td>{formatPercent(impact.currentGrade)}</td>
                  <td>{formatPercent(impact.expectedFinal)}</td>
                  <td>{formatPercent(impact.maxPossibleFinal)}</td>
                  <td>{formatPercent(impact.remainingWeight)}</td>
                  <td>{impact.potentialGainOverall > 0.005 ? `+${formatPoints(impact.potentialGainOverall)} ${t("pts", "分")}` : "–"}</td>
                </tr>)}</tbody>
              </table></div>
              : <p className="muted">{t("No course with graded GradePilot data is currently in this goal's target scope.", "当前目标课程范围内没有包含已评分 GradePilot 数据的课程。")}</p>}
            {gap.noDataCourseIds.length > 0 && <p className="subtle">{t("No graded GradePilot data yet", "尚无已评分 GradePilot 数据")} · {gap.noDataCourseIds.map(id => courseById.get(id)?.code ?? id).join(" · ")}</p>}
            {gap.courseImpacts.length > 0 && <p className="subtle">{t("Each included course counts equally in this average. Upside shows the average-point gain if a course's remaining work reaches 100% instead of the Expected scenario.",
              "该平均分中每门计入课程权重相同。潜在提升表示某课程剩余考核全部满分（相对于预期情景）时，可提高的整体平均分。")}</p>}
            {goal.notes && <p className="gp-goal-notes">{goal.notes}</p>}
          </section>;
        })}
      </div>}
    {form && <GoalForm key={form.reset} goal={form.goal} courses={state.courses} onClose={() => setForm(null)}
      onSaved={async () => { setForm(null); await reload(); }} />}
  </div>;
}
