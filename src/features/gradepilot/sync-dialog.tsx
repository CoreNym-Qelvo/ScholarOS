"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { Loading, Modal } from "@/components/ui";
import type { GradeSyncPreview, SyncCandidate } from "@/lib/gradepilot";
import { useHub } from "@/lib/store";
import { useGradePilot } from "./provider";
import { Badge, dateLabel, formatPercent, sourceLabel, typeLabel, typeTone } from "./shared";

export function SyncDialog({ onClose }: { onClose: () => void }) {
  const { t, toast, data: state } = useHub();
  const { data, request, reload } = useGradePilot();
  const [preview, setPreview] = useState<GradeSyncPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [createKeys, setCreateKeys] = useState<Set<string>>(new Set());
  const [updateKeys, setUpdateKeys] = useState<Set<string>>(new Set());
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    request<GradeSyncPreview>("sync.preview", {}).then(result => {
      if (!active) return;
      setPreview(result);
      const ambiguous = new Set(result.candidates.flatMap(candidate => candidate.duplicateKeys));
      setCreateKeys(new Set(result.candidates.filter(candidate =>
        !candidate.existingSyncedId && !candidate.manualMatchId &&
        candidate.duplicateAssessmentIds.length === 0 && !ambiguous.has(candidate.key)).map(candidate => candidate.key)));
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : t("Unable to load sync items.", "无法加载同步项目。"));
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [attempt, request, t]);

  const groups = useMemo(() => {
    const result = new Map<string, { code: string; name: string; candidates: SyncCandidate[] }>();
    for (const candidate of preview?.candidates ?? []) {
      const group = result.get(candidate.courseId) ?? { code: candidate.courseCode, name: candidate.courseName, candidates: [] };
      group.candidates.push(candidate);
      result.set(candidate.courseId, group);
    }
    return [...result.values()];
  }, [preview]);

  const selectedKeys = useMemo(() => new Set([...createKeys, ...updateKeys]), [createKeys, updateKeys]);
  const selectedDuplicate = (preview?.candidates ?? []).some(candidate => selectedKeys.has(candidate.key) &&
    candidate.duplicateKeys.some(key => selectedKeys.has(key)));
  const weightTotals = useMemo(() => {
    const totals = new Map<string, number>();
    for (const group of groups) totals.set(group.code, 0);
    const weights = new Map(data.assessments.map(item => [item.id, item.weight]));
    const byCourse = new Map<string, number>();
    for (const assessment of data.assessments) byCourse.set(assessment.courseId, (byCourse.get(assessment.courseId) ?? 0) + assessment.weight);
    const candidatesByCourse = new Map<string, { code: string; total: number }>();
    for (const candidate of preview?.candidates ?? []) {
      const current = candidatesByCourse.get(candidate.courseId)?.total ?? byCourse.get(candidate.courseId) ?? 0;
      if (!candidatesByCourse.has(candidate.courseId)) candidatesByCourse.set(candidate.courseId, { code: candidate.courseCode, total: current });
    }
    for (const candidate of preview?.candidates ?? []) {
      const totalEntry = candidatesByCourse.get(candidate.courseId);
      if (!totalEntry) continue;
      if (createKeys.has(candidate.key)) totalEntry.total += candidate.weight;
      else if (updateKeys.has(candidate.key)) {
        totalEntry.total += candidate.weight - (weights.get(candidate.existingSyncedId as string) ?? candidate.weight);
      }
    }
    for (const entry of candidatesByCourse.values()) totals.set(entry.code, entry.total);
    return totals;
  }, [createKeys, data.assessments, groups, preview, updateKeys]);
  const overweightCourse = groups.find(group => (weightTotals.get(group.code) ?? 0) > 100 + 1e-9);
  const selectedCount = createKeys.size + updateKeys.size;
  const canApply = selectedCount > 0 && !busy && !selectedDuplicate && !overweightCourse;

  function toggle(candidate: SyncCandidate) {
    if (candidate.manualMatchId || (candidate.duplicateAssessmentIds.length > 0 && !candidate.existingSyncedId)) return;
    if (candidate.existingSyncedId) {
      if (!candidate.differsFromSynced) return;
      setUpdateKeys(previous => {
        const next = new Set(previous);
        if (next.has(candidate.key)) next.delete(candidate.key); else next.add(candidate.key);
        return next;
      });
      return;
    }
    setCreateKeys(previous => {
      const next = new Set(previous);
      if (next.has(candidate.key)) next.delete(candidate.key); else next.add(candidate.key);
      return next;
    });
  }

  async function apply() {
    if (!canApply) return;
    setBusy(true);
    setError("");
    try {
      const result = await request<{ created: number; updated: number }>("sync.apply", {
        createKeys: [...createKeys], updateKeys: [...updateKeys],
      });
      toast(t(`Synced ${result.created} new and updated ${result.updated} existing assessment(s).`, `已新增 ${result.created} 项并更新 ${result.updated} 项考核。`));
      await reload();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to sync items.", "无法同步项目。"));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={t("Sync from OSSD Hub", "从 OSSD Hub 同步")} onClose={onClose} wide>
    <div className="stack gp-sync">
      <p className="subtle">{t("Sync graded Assignments, Gradebook records, completed Quiz Center attempts and AI mock exams. Mock exams map to quiz, midterm or final. Manual GradePilot records are never overwritten. Select only the items you want; duplicates are skipped and source links are kept for traceability.",
        "可以同步已评分的作业、成绩册记录、已完成的 Quiz Center 测试和 AI 模拟考。模拟考会自动归类为小考、期中或期末。手动录入的 GradePilot 记录不会被覆盖。请只选择需要的内容；重复项会被跳过，并保留来源链接以便追溯。")}</p>
      {loading ? <div className="gp-sync-loading"><Loading /><span>{t("Checking available records…", "正在检查可同步的记录…")}</span></div>
        : error && !preview ? <div className="stack">
          <p className="acad-err" role="alert">{error}</p>
          <div className="actions"><button type="button" className="btn" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={15} />{t("Retry", "重试")}</button></div>
        </div>
        : !preview?.candidates.length ? <p className="subtle">{t("No completed graded assignments, Gradebook grades, Quiz Center attempts or AI mock exams are available to sync.", "没有可同步的已评分作业、成绩册成绩、Quiz Center 测试或 AI 模拟考记录。")}</p>
          : <>
            <div className="gp-sync-summary">
              <span>{t("Available", "可同步")} <strong>{preview.counts.available}</strong></span>
              <span>{t("Already synced", "已同步")} <strong>{preview.counts.alreadySynced}</strong></span>
              <span>{t("Out of date", "副本已过期")} <strong>{preview.counts.outOfDate}</strong></span>
              <span>{t("Manual matches", "手动记录匹配")} <strong>{preview.counts.manualMatches}</strong></span>
            </div>
            {groups.map(group => <section key={group.code} className="gp-sync-group">
              <h3>{group.code} · {group.name}</h3>
              <p className="subtle gp-sync-weight">{t("Selected weight total", "所选权重合计")} · <strong>{formatPercent(weightTotals.get(group.code) ?? 0)}</strong>{overweightCourse?.code === group.code && <span className="acad-warn"> · {t("over 100%", "超过 100%")}</span>}</p>
              <div className="gp-sync-list">
                {group.candidates.map(candidate => {
                  const existing = !!candidate.existingSyncedId;
                  const disabled = !!candidate.manualMatchId || (candidate.duplicateAssessmentIds.length > 0 && !existing) ||
                    (existing && !candidate.differsFromSynced) || busy;
                  const checked = createKeys.has(candidate.key) || updateKeys.has(candidate.key);
                  return <label key={candidate.key} className={`gp-sync-row${disabled ? " gp-sync-disabled" : ""}${checked ? " gp-sync-checked" : ""}`}>
                    <input type="checkbox" checked={checked} disabled={disabled} onChange={() => toggle(candidate)} />
                    <span className="gp-sync-body">
                      <span className="gp-sync-title">
                        <strong>{candidate.name}</strong>
                        <Badge tone={typeTone(candidate.type)}>{typeLabel(t, candidate.type)}</Badge>
                        <Badge tone="blue">{sourceLabel(t, candidate.source)}</Badge>
                        {existing && candidate.differsFromSynced && <Badge tone="peach">{t("Update synced copy", "更新已同步副本")}</Badge>}
                        {candidate.manualMatchId && <Badge tone="muted">{t("Matches a manual entry", "已有手动录入")}</Badge>}
                        {existing && !candidate.differsFromSynced && <Badge tone="mint">{t("Already synced", "已同步")}</Badge>}
                        {candidate.duplicateAssessmentIds.length > 0 && !existing && <Badge tone="red">{t("Matches an existing GradePilot record", "与现有 GradePilot 记录重复")}</Badge>}
                        {candidate.duplicateKeys.length > 0 && <Badge tone="peach">{t("Potential duplicate selection", "可能重复选择")}</Badge>}
                      </span>
                      <span className="gp-sync-meta">
                        {candidate.score}/{candidate.maxScore} · {formatPercent(candidate.percentage)} · {t("Weight", "权重")} {formatPercent(candidate.weight)} · {dateLabel(candidate.assessmentDate, state.profile.timezone, state.profile.locale)}
                      </span>
                    </span>
                  </label>;
                })}
              </div>
            </section>)}
            {selectedDuplicate && <p className="acad-err" role="alert">{t("Only one of the matching items can be selected.", "名称和日期相同的匹配项目中只能选择一项。")}</p>}
            {overweightCourse && <p className="acad-err" role="alert">{t(`The selected weights for ${overweightCourse.code} would exceed 100%. Deselect an item or adjust assessments first.`, `${overweightCourse.code} 的所选权重将超过 100%。请取消一项或先调整考核权重。`)}</p>}
            {error && <p className="acad-err" role="alert">{error}</p>}
          </>}
      {loading || !preview?.candidates.length ? null : <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>{t("Cancel", "取消")}</button>
        <button type="button" className="btn primary" disabled={!canApply} onClick={() => void apply()}>
          {busy ? <RefreshCw size={15} className="gp-spin" /> : <Check size={15} />}
          {busy ? t("Syncing…", "正在同步…") : t("Sync selected", "同步所选")}
        </button>
      </div>}
    </div>
  </Modal>;
}
