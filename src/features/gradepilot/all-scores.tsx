"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen, BrainCircuit, ChartNoAxesCombined, Layers, ListChecks, RefreshCw } from "lucide-react";
import { Loading } from "@/components/ui";
import { Metric } from "@/features/academics/shared";
import type {
  AssessmentCore, AssessmentCoreCourse, AssessmentCoreExcluded, AssessmentCoreRecord,
} from "@/lib/assessment-core";
import { useHub } from "@/lib/store";
import { SyncDialog } from "./sync-dialog";
import { useGradePilot } from "./provider";
import {
  Badge, EmptyPanel, dateLabel, formatPercent, formatPoints, sourceLabel, statusLabel,
  typeLabel, typeTone,
} from "./shared";

function exclusionLabel(t: (en: string, zh: string) => string, reason: AssessmentCoreExcluded["reason"]) {
  switch (reason) {
    case "synced_source": return t("Already in GradePilot", "已在 GradePilot");
    case "out_of_date": return t("GradePilot copy is out of date", "GradePilot 副本已过期");
    case "manual_match": return t("Matches a manual entry", "与手动录入匹配");
    case "duplicate": return t("Duplicate of a GradePilot record", "与 GradePilot 记录重复");
    default: return t("Ambiguous duplicate — needs review", "重复项目，需要检查");
  }
}

function Score({ record }: { record: AssessmentCoreRecord }) {
  if (record.status !== "graded" || record.score === null) return <span className="muted">—</span>;
  return <span className="gp-core-cell">
    <strong>{formatPercent(record.score / record.maxScore * 100)}</strong>
    <small>{formatPoints(record.score)} / {formatPoints(record.maxScore)}</small>
  </span>;
}

function CourseBlock({ course, timezone, locale, t, syncOpen }: {
  course: AssessmentCoreCourse;
  timezone: string;
  locale: string;
  t: (en: string, zh: string) => string;
  syncOpen: () => void;
}) {
  const unsynced = course.records.filter(record => !record.inGradePilot).length;
  const needsReview = course.excluded.filter(record => record.reason === "needs_review").length;
  return <section className="panel gp-core-course">
    <div className="between gp-core-course-head">
      <div>
        <div className="gp-course-kicker"><span className="gp-course-code">{course.course.code}</span></div>
        <h3>{course.course.name}</h3>
        <p>
          {t(`${course.records.length} recorded ${course.records.length === 1 ? "score" : "scores"}`,
            `${course.records.length} 条成绩记录`)}
          {unsynced > 0 && <> · <span className="gp-core-unsynced">{t(`${unsynced} not in GradePilot`, `${unsynced} 条未同步`)}</span></>}
          {needsReview > 0 && <> · <span className="gp-core-review">{t(`${needsReview} need review`, `${needsReview} 条需检查`)}</span></>}
        </p>
      </div>
      <div className="gp-core-course-scores">
        <div><small>{t("Unified", "整合")}</small><strong>{formatPercent(course.summary.currentGrade)}</strong></div>
        <div><small>GradePilot</small><strong>{formatPercent(course.gradePilotSummary.currentGrade)}</strong></div>
      </div>
    </div>

    {course.records.length ? <div className="gp-table-wrap">
      <table className="gp-table gp-core-table">
        <thead><tr>
          <th>{t("Assessment", "考核")}</th>
          <th>{t("Source", "来源")}</th>
          <th>{t("Date", "日期")}</th>
          <th>{t("Score", "分数")}</th>
          <th>{t("Weight", "权重")}</th>
          <th>{t("Placement", "位置")}</th>
        </tr></thead>
        <tbody>
          {course.records.map(record => <tr key={record.id}>
            <td>
              <div className="gp-core-name">
                <strong>{record.name}</strong>
                <Badge tone={typeTone(record.type)}>{typeLabel(t, record.type)}</Badge>
                {record.status !== "graded" && <Badge tone="muted">{statusLabel(t, record.status)}</Badge>}
              </div>
            </td>
            <td data-label={t("Source", "来源")}><Badge tone="blue">{sourceLabel(t, record.source)}</Badge></td>
            <td data-label={t("Date", "日期")} className="gp-core-date">{dateLabel(record.assessmentDate, timezone, locale)}</td>
            <td data-label={t("Score", "分数")}><Score record={record} /></td>
            <td data-label={t("Weight", "权重")} className="gp-core-weight">{formatPercent(record.weight)}</td>
            <td data-label={t("Placement", "位置")}>
              <Badge tone={record.inGradePilot ? "mint" : "peach"}>
                {record.inGradePilot ? t("In GradePilot", "已在 GradePilot") : t("Not synced", "未同步")}
              </Badge>
            </td>
          </tr>)}
        </tbody>
      </table>
    </div> : <p className="gp-note">{t("No recorded scores for this course yet. Add graded work in Assignments, Gradebook or GradePilot, or complete an AI mock exam.",
      "这门课还没有成绩记录。请在作业、成绩册或 GradePilot 中录入已评分内容，或完成一场 AI 模拟考。")}</p>}

    {!!course.excluded.length && <details className="gp-core-excluded">
      <summary>{t(`${course.excluded.length} source ${course.excluded.length === 1 ? "record is" : "records are"} not counted in the unified average`,
        `${course.excluded.length} 条来源记录未计入整合平均分`)}</summary>
      <div className="gp-core-excluded-list">
        {course.excluded.map(item => <div key={item.key} className="gp-core-excluded-row">
          <span>
            <strong>{item.name}</strong>
            <small>{typeLabel(t, item.type)} · {sourceLabel(t, item.source)}</small>
          </span>
          <Badge tone={item.reason === "needs_review" ? "peach" : "muted"}>{exclusionLabel(t, item.reason)}</Badge>
        </div>)}
      </div>
    </details>}
    {unsynced > 0 && <div className="gp-core-sync-prompt">
      <small>{t("Unsynced records are included in the unified view but are not saved in GradePilot yet.",
        "未同步记录会显示在整合视图中，但尚未保存到 GradePilot。")}</small>
      <button type="button" className="btn small" onClick={syncOpen}>
        <RefreshCw size={13} />{t("Sync scores", "同步成绩")}
      </button>
    </div>}
  </section>;
}

export function GradePilotAllScores() {
  const { t, data: state, open } = useHub();
  const { data: pilot, request } = useGradePilot();
  const [core, setCore] = useState<AssessmentCore>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncOpen, setSyncOpen] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setCore(await request<AssessmentCore>("core.load", {}));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Unable to load all scores.", "无法加载全部成绩。"));
    } finally {
      setLoading(false);
    }
  }, [request, t]);
  useEffect(() => { void load(); }, [load, pilot.assessments]);
  const hasCourses = !!core?.courses.length;

  return <div className="stack gp-page gp-core-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("All scores", "全部成绩")}</h2>
        <p>{t("A read-only view of every recorded score from Assignments, Gradebook, GradePilot, Quiz Center and AI mock exams. Nothing here changes your records until you sync.",
          "以只读方式汇总作业、成绩册、GradePilot、测试中心和 AI 模拟考的所有成绩。这里的浏览不会修改任何记录，只有同步操作才会写入 GradePilot。")}</p>
      </div>
      <div className="actions">
        <Link href="/gradepilot/courses" className="btn">{t("Open My Grades", "打开我的成绩")}</Link>
        {hasCourses && <button type="button" className="btn primary" onClick={() => setSyncOpen(true)}>
          <RefreshCw size={15} />{t("Sync from OSSD Hub", "从 OSSD Hub 同步")}
        </button>}
      </div>
    </div>

    <p className="gp-note">{t("GradePilot records are the reference copy. Source records already represented there are not counted twice. Unambiguous unsynced records use their source weight; ambiguous duplicates are excluded until reviewed. Quiz Center and AI mock exam records start at 0% weight.",
      "GradePilot 记录是参照副本，已同步的来源记录不会重复计入。没有冲突但尚未同步的来源记录会按来源权重计入；有歧义的重复记录会先排除，等待检查。Quiz Center 和 AI 模拟考记录的初始权重为 0%。")}</p>

    {error && <div className="gp-banner gp-banner-error" role="alert">
      <span>{error}</span>
      <button type="button" className="btn small" onClick={() => void load()}>{t("Retry", "重试")}</button>
    </div>}
    {!core && loading && <div className="panel gp-loading"><Loading /></div>}
    {core && <>
      <div className="acad-metrics gp-metrics">
        <Metric label={t("Unified average", "整合平均分")} value={formatPercent(core.totals.unifiedAverage)} tone="mint" icon={Layers}
          hint={t("Includes unambiguous source records not yet saved in GradePilot.", "包含没有冲突、尚未保存到 GradePilot 的来源记录。")} />
        <Metric label="GradePilot" value={formatPercent(core.totals.gradePilotAverage)} tone="blue" icon={ChartNoAxesCombined}
          hint={t("The current GradePilot average for comparison.", "目前的 GradePilot 平均分，供对照。")} />
        <Metric label={t("Not in GradePilot", "未同步到 GradePilot")} value={core.totals.unsyncedRecords} tone="peach" icon={ListChecks}
          hint={t("Included in this view; sync to save them.", "已显示在此视图中；同步后才会保存。")} />
        <Metric label={t("AI mock exams", "AI 模拟考")} value={core.totals.mockExamRecords} tone="lilac" icon={BrainCircuit}
          hint={t("Classified as quiz, midterm or final.", "自动归类为小考、期中或期末。")} />
      </div>
      {core.totals.needsReview > 0 && <p className="gp-warning">
        {t(`${core.totals.needsReview} duplicate source ${core.totals.needsReview === 1 ? "record needs" : "records need"} review before counting toward the unified average.`,
          `${core.totals.needsReview} 条重复来源记录需要检查，检查前不会计入整合平均分。`)}
      </p>}
      {!core.courses.length
        ? <EmptyPanel icon={BookOpen} title={t("No active courses yet", "还没有进行中的课程")}
          description={t("Add a course first. Scores from all your course tools will appear here.", "请先添加课程，各课程工具中的成绩会汇总到这里。")}>
          <button type="button" className="btn primary" onClick={() => open("course")}>{t("Add a course", "添加课程")}</button>
        </EmptyPanel>
        : <div className="gp-core-course-list">
          {core.courses.map(course => <CourseBlock key={course.course.id} course={course} timezone={state.profile.timezone}
            locale={state.profile.locale} t={t} syncOpen={() => setSyncOpen(true)} />)}
        </div>}
      {loading && <div className="gp-core-loading" role="status"><Loading />{t("Updating…", "正在更新…")}</div>}
    </>}
    {syncOpen && <SyncDialog onClose={() => setSyncOpen(false)} />}
  </div>;
}
