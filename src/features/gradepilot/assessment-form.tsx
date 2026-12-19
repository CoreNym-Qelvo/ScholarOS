"use client";

import { useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import { today } from "@/lib/dates";
import type { AssessmentSource, AssessmentStatus, AssessmentType, GradeAssessment } from "@/lib/gradepilot";
import { useHub } from "@/lib/store";
import { useGradePilot } from "./provider";
import { formatPercent, sourceLabel, statusLabel, typeLabel } from "./shared";
import type { Translate } from "./shared";

function typeOptions(t: Translate) {
  return [
    "assignment", "quiz", "test", "midterm", "final", "project", "presentation", "other",
  ].map(value => ({ value: value as AssessmentType, label: typeLabel(t, value as AssessmentType) }));
}

function statusOptions(t: Translate) {
  return [
    { value: "graded" as AssessmentStatus, label: statusLabel(t, "graded") },
    { value: "pending" as AssessmentStatus, label: statusLabel(t, "pending") },
    { value: "upcoming" as AssessmentStatus, label: statusLabel(t, "upcoming") },
  ];
}

export function AssessmentForm({ courseId, assessments, assessment, onClose, onSaved }: {
  courseId: string;
  assessments: GradeAssessment[];
  assessment?: GradeAssessment;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { t, toast, data } = useHub();
  const { request } = useGradePilot();
  const timezone = data.profile.timezone;
  const [name, setName] = useState(assessment?.name ?? "");
  const [type, setType] = useState<AssessmentType>(assessment?.type ?? "assignment");
  const [status, setStatus] = useState<AssessmentStatus>(assessment?.status ?? "graded");
  const [score, setScore] = useState(assessment?.score !== null && assessment?.score !== undefined ? String(assessment.score) : "");
  const [maxScore, setMaxScore] = useState(String(assessment?.maxScore ?? 100));
  const [weight, setWeight] = useState(String(assessment?.weight ?? 0));
  const [assessmentDate, setAssessmentDate] = useState(assessment?.assessmentDate || today(timezone));
  const [notes, setNotes] = useState(assessment?.notes ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const baseWeight = assessments
    .filter(item => item.id !== assessment?.id)
    .reduce((sum, item) => sum + item.weight, 0);
  const weightNumber = Number(weight);
  const maxNumber = Number(maxScore);
  const scoreNumber = Number(score);
  const projectedWeight = baseWeight + (Number.isFinite(weightNumber) ? weightNumber : 0);
  const overLimit = Number.isFinite(weightNumber) && projectedWeight > 100 + 1e-9;
  const percentage = status === "graded" && score !== "" && Number.isFinite(scoreNumber) && maxNumber > 0
    ? scoreNumber / maxNumber * 100 : null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const trimmed = name.trim();
    if (!trimmed) { setError(t("Enter an assessment name.", "请输入考核名称。")); return; }
    if (!Number.isFinite(maxNumber) || maxNumber <= 0 || maxNumber > 10_000_000) {
      setError(t("Enter a maximum score greater than 0.", "请输入大于 0 的满分。")); return;
    }
    if (!Number.isFinite(weightNumber) || weightNumber < 0 || weightNumber > 100) {
      setError(t("Weight must be between 0 and 100.", "权重必须在 0 到 100 之间。")); return;
    }
    if (overLimit) {
      setError(t("Total assessment weight would exceed 100%.", "评分项目总权重不能超过 100%。")); return;
    }
    if (status === "graded") {
      if (score === "" || !Number.isFinite(scoreNumber) || scoreNumber < 0 || scoreNumber > maxNumber) {
        setError(t("Enter a score between 0 and the maximum score.", "请输入 0 到满分之间的成绩。")); return;
      }
    }
    setBusy(true);
    try {
      await request("assessment.save", {
        ...(assessment ? { id: assessment.id } : {}),
        courseId,
        name: trimmed,
        type,
        status,
        score: status === "graded" ? scoreNumber : null,
        maxScore: maxNumber,
        weight: weightNumber,
        assessmentDate,
        notes,
      });
      toast(t("Assessment saved.", "考核已保存。"));
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to save the assessment.", "无法保存考核。"));
    } finally {
      setBusy(false);
    }
  }

  const source: AssessmentSource | null = assessment?.source ?? null;
  return <Modal title={assessment ? t("Edit assessment", "编辑考核") : t("Add assessment", "添加考核")} onClose={onClose} wide>
    <form className="stack gp-form" onSubmit={submit} noValidate>
      <Field label={t("Assessment name", "考核名称")} full>
        <input value={name} onChange={event => setName(event.target.value)} maxLength={180} required autoFocus
          placeholder={t("e.g. Unit 3 test", "例如：第三单元测试")} />
      </Field>
      <div className="form-grid">
        <Field label={t("Type", "类型")}>
          <select value={type} onChange={event => setType(event.target.value as AssessmentType)}>
            {typeOptions(t).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </Field>
        <Field label={t("Status", "状态")}>
          <select value={status} onChange={event => setStatus(event.target.value as AssessmentStatus)}>
            {statusOptions(t).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-grid gp-assessment-fields">
        <Field label={t("Score", "得分")}>
          <input type="number" inputMode="decimal" min={0} max={maxNumber || undefined} step="any" value={score}
            disabled={status !== "graded"} onChange={event => setScore(event.target.value)}
            placeholder={status === "graded" ? undefined : t("No score yet", "暂无成绩")} />
        </Field>
        <Field label={t("Maximum score", "满分")}>
          <input type="number" inputMode="decimal" min="0.01" step="any" value={maxScore} required
            onChange={event => setMaxScore(event.target.value)} />
        </Field>
        <Field label={t("Weight (%)", "权重（%）")}>
          <input type="number" inputMode="decimal" min={0} max={100} step="any" value={weight} required
            onChange={event => setWeight(event.target.value)} />
        </Field>
        <Field label={t("Date", "日期")}>
          <input type="date" value={assessmentDate} onChange={event => setAssessmentDate(event.target.value)} />
        </Field>
      </div>
      <div className={`gp-weight-preview${overLimit ? " gp-warn" : ""}`}>
        <div className="between">
          <span>{t("Weight without this assessment", "不含此考核的权重")} · {formatPercent(baseWeight)}</span>
          <strong>{t("Total after saving", "保存后总权重")} · {formatPercent(projectedWeight)}</strong>
        </div>
        <div className="gp-weight-preview-note">
          {overLimit
            ? t("This would exceed 100%. Reduce this weight or another assessment's weight first.", "总权重将超过 100%。请先降低此考核或其他考核的权重。")
            : projectedWeight < 99.999
              ? t(`${formatPercent(Math.max(0, 100 - projectedWeight))} will remain unassigned. That is shown explicitly in calculations.`, `尚有 ${formatPercent(Math.max(0, 100 - projectedWeight))} 权重未分配，计算时会明确显示。`)
              : t("Weights total 100%.", "权重合计正好为 100%。")}
        </div>
      </div>
      {status === "graded" && percentage !== null && <p className="subtle">{t("Score percentage", "成绩百分比")} · <strong>{formatPercent(percentage)}</strong></p>}
      {status !== "graded" && <p className="subtle">{t("Pending and upcoming assessments remain in the remaining weight and are never counted as zero.", "待评分和未完成的考核会计入剩余权重，绝不会按 0 分计算。")}</p>}
      <Field label={t("Notes", "备注")} full>
        <textarea value={notes} maxLength={4000} onChange={event => setNotes(event.target.value)}
          placeholder={t("Optional: topics covered, feedback, or reminders", "可选：涵盖内容、反馈或提醒")} />
      </Field>
      {source && source !== "manual" && <p className="subtle">{t(`Synced from ${sourceLabel(t, source)}. Editing this copy does not change the source record; a later sync only updates it if you explicitly select it.`, `同步自${sourceLabel(t, source)}。编辑此副本不会修改原记录；之后的同步只有在你明确选择时才会更新它。`)}</p>}
      {error && <p className="acad-err" role="alert">{error}</p>}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{t("Cancel", "取消")}</button>
        <button type="submit" className="btn primary" disabled={busy}><Check size={15} />{busy ? t("Saving…", "正在保存…") : t("Save assessment", "保存考核")}</button>
      </div>
    </form>
  </Modal>;
}
