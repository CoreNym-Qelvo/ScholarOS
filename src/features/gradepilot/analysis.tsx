"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookOpen, ChartNoAxesCombined, CheckCheck, ClipboardCheck, Clock3, RefreshCw, Sparkles, Target,
} from "lucide-react";
import { Loading } from "@/components/ui";
import { useHub } from "@/lib/store";
import type {
  GradeAIRecommendation,
  GradeAnalysisReport,
  GradeAnalysisSnapshot,
  SnapshotAssessment,
  QuizConceptPerformance,
} from "@/lib/gradepilot";
import { useGradePilot } from "./provider";
import {
  Badge, EmptyPanel, formatPercent, goalStatusLabel, goalStatusTone, priorityLabel, priorityTone,
  trendLabel, trendTone, dateLabel, dateTimeLabel,
} from "./shared";

type ReportMaps = {
  assessments: Map<string, { assessment: SnapshotAssessment; courseCode: string; courseName: string }>;
  concepts: QuizConceptPerformance[];
  goals: Map<string, GradeAnalysisSnapshot["goals"][number]>;
  courses: Map<string, GradeAnalysisSnapshot["courses"][number]>;
};

function buildMaps(snapshot: GradeAnalysisSnapshot): ReportMaps {
  const assessments = new Map<string, { assessment: SnapshotAssessment; courseCode: string; courseName: string }>();
  const courses = new Map<string, GradeAnalysisSnapshot["courses"][number]>();
  for (const course of snapshot.courses ?? []) {
    courses.set(course.id, course);
    for (const assessment of course.assessments ?? []) {
      assessments.set(assessment.id, { assessment, courseCode: course.code, courseName: course.name });
    }
  }
  return {
    assessments,
    concepts: snapshot.learning?.quizConcepts ?? [],
    goals: new Map((snapshot.goals ?? []).map(item => [item.goal.id, item])),
    courses,
  };
}

function Evidence({ assessmentIds, conceptIds, courseId, maps }: {
  assessmentIds: string[]; conceptIds: string[]; courseId?: string | null; maps: ReportMaps;
}) {
  const { t } = useHub();
  const assessmentChips = assessmentIds.map(id => {
    const item = maps.assessments.get(id);
    if (!item) return null;
    const percentage = item.assessment.score !== null && item.assessment.maxScore > 0
      ? item.assessment.score / item.assessment.maxScore * 100 : null;
    return <span className="gp-citation" key={id} title={`${item.courseCode} · ${item.assessment.name}`}>
      {item.courseCode} · {item.assessment.name} · {percentage === null ? t("pending", "待评分") : formatPercent(percentage)}
    </span>;
  }).filter(Boolean);
  const conceptChips = conceptIds.map(id => {
    const item = maps.concepts.find(concept => concept.conceptId === id && (!courseId || concept.courseId === courseId)) ??
      maps.concepts.find(concept => concept.conceptId === id);
    if (!item) return null;
    const course = maps.courses.get(item.courseId);
    return <span className="gp-citation gp-citation-concept" key={`${item.courseId}:${id}`}
      title={`${course?.code ?? ""} · ${item.conceptTitle}${item.questions ? ` · ${formatPercent(item.averagePoints)} · ${item.questions} question(s)` : ""}`}>
      <BookOpen size={12} />{item.conceptTitle}{item.questions ? ` · ${formatPercent(item.averagePoints)}` : ""}
    </span>;
  }).filter(Boolean);
  if (!assessmentChips.length && !conceptChips.length) return null;
  return <div className="gp-citations" aria-label={t("Evidence from saved records", "来自已保存记录的依据")}>{assessmentChips}{conceptChips}</div>;
}

function SnapshotSummary({ snapshot }: { snapshot: GradeAnalysisSnapshot }) {
  const { t } = useHub();
  return <div className="gp-snapshot-grid">
    <div><small>{t("Program-calculated snapshot", "程序计算的快照")}</small><strong>{formatPercent(snapshot.overall?.overallAverage)}</strong><span>{t("Current average", "当前平均成绩")}</span></div>
    <div><small>{t("Course target average", "课程目标平均分")}</small><strong>{formatPercent(snapshot.overall?.targetAverage)}</strong><span>{t("Average of course targets", "课程目标平均值")}</span></div>
    <div><small>{t("Expected scenario", "预期情景")}</small><strong>{formatPercent(snapshot.overall?.predictedAverage)}</strong><span>{t("Average", "平均成绩")}</span></div>
    <div><small>{t("Courses at risk", "需关注课程")}</small><strong>{snapshot.overall?.coursesAtRisk ?? "–"}</strong><span>{t("Below target or declining", "低于目标或成绩下降")}</span></div>
  </div>;
}

function ProgramTrend({ snapshotCourse, t }: { snapshotCourse: GradeAnalysisSnapshot["courses"][number] | undefined; t: (en: string, zh: string) => string }) {
  if (!snapshotCourse) return null;
  const direction = snapshotCourse.summary.trend.direction;
  const trend = direction === "up" ? "improving" : direction === "down" ? "declining" : direction === "stable" ? "stable" : "insufficient";
  return <p className="subtle gp-program-trend">{t("Program snapshot", "程序快照")} · {t("current", "当前")} {formatPercent(snapshotCourse.summary.currentGrade)} · {t("expected final", "预计最终")} {formatPercent(snapshotCourse.summary.projection?.expected)} · {t("trend", "趋势")} {trendLabel(t, trend)}</p>;
}

function ReportView({ report, timezone, locale }: { report: GradeAnalysisReport; timezone: string; locale: string }) {
  const { t } = useHub();
  const maps = useMemo(() => buildMaps(report.snapshot), [report.snapshot]);
  const content = report.content;
  const snapshot = report.snapshot;
  const snapshotCourses = snapshot.courses ?? [];

  return <article className="panel stack gp-report">
    <header className="between gp-report-head">
      <div><div className="row gp-report-title"><h3>{report.title}</h3><Badge tone="lilac">{t("AI narrative", "AI 分析")}</Badge></div>
        <p className="muted">{dateTimeLabel(report.createdAt, timezone, locale)} · {report.model} · {report.locale === "zh" ? t("Chinese", "中文") : t("English", "英文")}</p></div>
    </header>
    <p className="gp-ai-disclaimer">{t("The AI analyzes a saved snapshot of your GradePilot data. It can write advice, but it cannot change grades, weights, targets or any other record. Its narrative is interpretative and may be incomplete.",
      "AI 只分析已保存的 GradePilot 数据快照，只能提供分析建议，不能修改成绩、权重、目标或任何其他记录。其分析属于解释性内容，可能不完整。")}</p>
    <div>
      <h3>{t("Program-calculated snapshot used in this report", "本报告使用的程序计算快照")}</h3>
      <p className="subtle">{t("These deterministic values were stored with the report. They are separate from the AI's interpretation below.", "这些确定性数值与报告一同保存，与下方的 AI 解读相互独立。")}</p>
      <SnapshotSummary snapshot={snapshot} />
    </div>

    <section>
      <h3>{t("Overall performance", "整体表现")}</h3>
      <p className="gp-report-text">{content.overallPerformance}</p>
    </section>

    <section>
      <h3>{t("Course-by-course analysis", "逐课程分析")}</h3>
      <div className="gp-ai-courses">
        {(content.courseAnalyses ?? []).map((analysis, index) => {
          const course = snapshotCourses.find(item => item.id === analysis.courseId);
          return <div className="gp-ai-card" key={`${analysis.courseId}-${index}`}>
            <div className="between"><strong>{course ? `${course.code} · ${course.name}` : t("Course", "课程")}</strong>
              <Badge tone={trendTone(analysis.trend)}>{trendLabel(t, analysis.trend)}</Badge></div>
            <p className="gp-report-text">{analysis.analysis}</p>
            <Evidence assessmentIds={analysis.assessmentIds} conceptIds={[]} maps={maps} />
            <ProgramTrend snapshotCourse={course} t={t} />
          </div>;
        })}
        {!(content.courseAnalyses ?? []).length && <p className="muted">{t("The AI did not return a course analysis.", "AI 未返回逐课程分析。")}</p>}
      </div>
    </section>

    <div className="gp-ai-two-col">
      <section>
        <h3 className="row"><CheckCheck size={16} />{t("Strengths", "优势")}</h3>
        {(content.strengths ?? []).length ? (content.strengths ?? []).map((item, index) => <div className="gp-ai-note" key={`${item.title}-${index}`}>
          <strong>{item.title}</strong>
          <p className="gp-report-text">{item.evidence}</p>
          <Evidence assessmentIds={item.assessmentIds} conceptIds={item.conceptIds} courseId={item.courseId} maps={maps} />
        </div>) : <p className="muted">{t("No strengths reported.", "未报告明显优势。")}</p>}
      </section>
      <section>
        <h3 className="row"><Target size={16} />{t("Areas to improve", "待提升方面")}</h3>
        {(content.weaknesses ?? []).length ? (content.weaknesses ?? []).map((item, index) => <div className="gp-ai-note gp-ai-note-weak" key={`${item.title}-${index}`}>
          <strong>{item.title}</strong>
          <p className="gp-report-text">{item.evidence}</p>
          <Evidence assessmentIds={item.assessmentIds} conceptIds={item.conceptIds} courseId={item.courseId} maps={maps} />
        </div>) : <p className="muted">{t("No specific weaknesses were flagged.", "未标记具体薄弱点。")}</p>}
      </section>
    </div>

    {(content.gradeTrends ?? []).length > 0 && <section>
      <h3 className="row"><ChartNoAxesCombined size={16} />{t("AI-observed grade trends", "AI 观察到的成绩趋势")}</h3>
      <div className="gp-ai-list">{(content.gradeTrends ?? []).map((item, index) => <div key={`${item.description}-${index}`} className="gp-ai-note">
        <p className="gp-report-text">{item.description}</p>
        <Evidence assessmentIds={item.assessmentIds} conceptIds={[]} maps={maps} />
      </div>)}</div>
    </section>}

    {(content.universityGoalGap ?? []).length > 0 && <section>
      <h3 className="row"><Target size={16} />{t("University goal gap", "大学目标差距")}</h3>
      <div className="gp-ai-list">{(content.universityGoalGap ?? []).map((item, index) => {
        const stored = maps.goals.get(item.goalId);
        return <div className="gp-ai-note" key={`${item.goalId}-${index}`}>
          <div className="between"><strong>{stored ? `${stored.goal.universityName} · ${stored.goal.program}` : t("University goal", "大学目标")}</strong>
            {stored && <Badge tone={goalStatusTone(stored.gap.status)}>{goalStatusLabel(t, stored.gap.status)}</Badge>}</div>
          <p className="gp-report-text">{item.description}</p>
          <Evidence assessmentIds={item.assessmentIds} conceptIds={[]} maps={maps} />
          {stored && <small className="gp-program-trend">{t("Program snapshot", "程序快照")} · {t("your target", "你的目标")} {formatPercent(stored.goal.targetAverage)} · {t("current average", "当前平均")} {formatPercent(stored.gap.currentAverage)} · {t("expected final", "预计最终")} {formatPercent(stored.gap.expectedFinalAverage)}</small>}
        </div>;
      })}</div>
    </section>}

    <section>
      <h3 className="row"><ClipboardCheck size={16} />{t("Recommendations", "建议")}</h3>
      <div className="gp-ai-recs">
        {(content.recommendations ?? []).map((recommendation, index) => <Recommendation key={`${recommendation.title}-${index}`}
          recommendation={recommendation} maps={maps} snapshot={snapshot} timezone={timezone} locale={locale} />)}
      </div>
    </section>

    {(content.dataGaps ?? []).length > 0 && <section>
      <h3>{t("Data gaps noted by the AI", "AI 指出的数据缺口")}</h3>
      <ul className="gp-gap-list">{content.dataGaps.map((gap, index) => <li key={`${gap}-${index}`}>{gap}</li>)}</ul>
    </section>}

    <div className="between gp-next-review">
      <div className="row"><Clock3 size={16} /><strong>{t("Suggested next review", "建议下次复查")}</strong></div>
      <span>{dateLabel(content.nextReviewDate, timezone, locale)}</span>
    </div>

    <details className="gp-details">
      <summary>{t("Saved data snapshot and notes", "保存的数据快照与备注")}</summary>
      <p className="muted">{t("Generated from real records at", "生成所用真实记录时间")} {dateTimeLabel(snapshot.generatedAt, timezone, locale)}</p>
      <p className="subtle">{t("Courses in snapshot", "快照中的课程")} · {snapshotCourses.length} · {t("assessments", "考核")} · {snapshotCourses.reduce((count, course) => count + course.assessments.length, 0)}</p>
      <p className="subtle">{t("Quiz Center and AI Learning data included", "包含 Quiz Center 与 AI Learning 数据")} · {snapshot.learning?.included ? t("yes", "是") : t("no", "否")}</p>
      {(snapshot.dataGaps ?? []).length > 0 && <ul className="gp-gap-list">{snapshot.dataGaps.map((gap, index) => <li key={`${gap}-${index}`}>{gap}</li>)}</ul>}
    </details>

    <p className="gp-disclaimer">{t("AI narratives can be incomplete or wrong. The program-calculated snapshot and live calculators are the source of record. University goals are student-entered and are not official admission requirements. AI cannot modify grades.",
      "AI 分析可能不完整或有误。程序计算的快照和实时计算器才是成绩依据。大学目标由学生自行填写，并非官方录取要求。AI 不能修改成绩。")}</p>
  </article>;
}

function Recommendation({ recommendation, maps, snapshot, timezone, locale }: {
  recommendation: GradeAIRecommendation; maps: ReportMaps; snapshot: GradeAnalysisSnapshot; timezone: string; locale: string;
}) {
  const { t } = useHub();
  const course = recommendation.courseId ? maps.courses.get(recommendation.courseId) : undefined;
  return <div className="gp-ai-recommendation">
    <div className="between">
      <div><div className="row"><Badge tone={priorityTone(recommendation.priority)}>{priorityLabel(t, recommendation.priority)}</Badge>
        {course && <small>{course.code} · {course.name}</small>}</div><h4>{recommendation.title}</h4></div>
      <Badge tone="muted">{t("Due", "建议完成")} · {dateLabel(recommendation.dueDate, timezone, locale)}</Badge>
    </div>
    <dl className="gp-recommendation-details">
      <div><dt>{t("Problem", "问题")}</dt><dd className="gp-report-text">{recommendation.problem}</dd></div>
      <div><dt>{t("Evidence", "依据")}</dt><dd className="gp-report-text">{recommendation.evidence}</dd></div>
      <div><dt>{t("Action", "行动")}</dt><dd className="gp-report-text">{recommendation.action}</dd></div>
    </dl>
    <Evidence assessmentIds={recommendation.assessmentIds} conceptIds={recommendation.conceptIds} courseId={recommendation.courseId} maps={maps} />
    {!snapshot.learning?.included && <p className="subtle">{t("Quiz Center and AI Learning concept data were not included because document sharing is off.", "由于文档共享已关闭，本报告未包含 Quiz Center 与 AI Learning 知识点数据。")}</p>}
  </div>;
}

export function GradePilotAnalysis({ initialReportId }: { initialReportId?: string }) {
  const { t, data: state, aiAvailable, toast } = useHub();
  const { data, request, reload } = useGradePilot();
  const profile = state.profile;
  const aiAllowed = aiAvailable && profile.aiEnabled && profile.aiGrades;
  const documentsShared = profile.aiDocuments;
  const activeIds = useMemo(() => new Set(state.courses.filter(course => course.status !== "Dropped").map(course => course.id)), [state.courses]);
  const hasGraded = data.assessments.some(item => activeIds.has(item.courseId) && item.status === "graded" && item.score !== null);
  const [selectedId, setSelectedId] = useState(() => {
    if (initialReportId && data.reports.some(report => report.id === initialReportId)) return initialReportId;
    return data.reports[0]?.id ?? "";
  });
  const [report, setReport] = useState<GradeAnalysisReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const timezone = state.profile.timezone;
  const locale = state.profile.locale;

  useEffect(() => {
    if (!selectedId) { setReport(null); setLoadingReport(false); setLoadError(""); return; }
    if (report?.id === selectedId) return;
    let active = true;
    setLoadingReport(true);
    setLoadError("");
    request<GradeAnalysisReport>("analysis.report", { id: selectedId }).then(result => {
      if (active) setReport(result);
    }).catch(cause => {
      if (active) setLoadError(cause instanceof Error ? cause.message : t("Unable to load the report.", "无法加载报告。"));
    }).finally(() => { if (active) setLoadingReport(false); });
    return () => { active = false; };
  }, [attempt, report?.id, request, selectedId, t]);

  async function generate() {
    if (!aiAllowed || generating) return;
    setGenerating(true);
    setActionError("");
    try {
      const result = await request<GradeAnalysisReport>("analysis.generate", {});
      setReport(result);
      setSelectedId(result.id);
      await reload();
      toast(t("AI grade analysis completed.", "AI 成绩分析已完成。"));
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : t("Unable to generate the analysis.", "无法生成分析。"));
    } finally { setGenerating(false); }
  }

  const notice = !aiAvailable
    ? t("AI is not configured on this server.", "服务器尚未配置 AI。")
    : !profile.aiEnabled
      ? t("AI is off in Settings.", "设置中的 AI 未启用。")
      : !profile.aiGrades
        ? t("Grades are not shared with the AI provider.", "尚未允许 AI 读取 GradePilot 成绩。")
        : "";
  const generateDisabled = !aiAllowed || !hasGraded || generating;

  return <div className="stack gp-page">
    <div className="between gp-section-head">
      <div>
        <h2>{t("AI Grade Analysis", "AI 成绩分析")}</h2>
        <p className="muted">{t("Generate an AI academic advisor report from real GradePilot records, Quiz Center attempts and AI Learning concept mastery. The AI only analyzes; GradePilot never lets it change grades.",
          "基于真实 GradePilot 记录、Quiz Center 测试和 AI Learning 知识点掌握情况生成 AI 学业顾问报告。AI 只做分析，GradePilot 不会让它修改成绩。")}</p>
      </div>
      <div className="actions">
        {aiAllowed && !hasGraded && <small className="muted gp-generate-blocked">{t("Add at least one graded assessment first.", "请先至少录入一项已评分考核。")}</small>}
        <button type="button" className="btn primary" onClick={() => void generate()} disabled={generateDisabled}
          title={!aiAllowed ? notice : !hasGraded ? t("Add at least one graded assessment first.", "请先至少录入一项已评分考核。") : undefined}>
          {generating ? <RefreshCw size={15} className="gp-spin" /> : <Sparkles size={15} />}
          {generating ? t("Analyzing…", "正在分析…") : t("Generate analysis", "生成分析")}
        </button>
      </div>
    </div>

    {!aiAllowed && <div className="gp-ai-notice" role="status">
      <Sparkles size={16} /><span>{notice} <Link href="/settings?tab=ai">{t("Open AI settings", "打开 AI 设置")}</Link></span>
    </div>}
    {aiAllowed && !documentsShared && <p className="gp-note">{t("Document sharing is off, so this analysis will use grades and goals only. Quiz Center and AI Learning concept data will be omitted.",
      "文档共享已关闭，因此本次分析只使用成绩和目标，不会包含 Quiz Center 与 AI Learning 知识点数据。")}
      <Link href="/settings?tab=ai">{t("Review AI settings", "查看 AI 设置")}</Link></p>}
    {actionError && <div className="gp-banner gp-banner-error" role="alert"><span>{actionError}</span></div>}

    <div className="gp-analysis-layout">
      <div className="stack gp-analysis-main">
        {loadError && <div className="panel gp-banner gp-banner-error" role="alert"><span>{loadError}</span>
          <button type="button" className="btn small" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14} />{t("Retry", "重试")}</button></div>}
        {generating && (!report || report.id !== selectedId) && <div className="panel gp-ai-loading"><Loading /><p className="muted">{t("Reading your GradePilot snapshot and asking the AI advisor…", "正在读取你的 GradePilot 快照并请求 AI 学业顾问分析…")}</p></div>}
        {generating && report && report.id === selectedId && <div className="panel gp-ai-loading gp-ai-loading-compact"><Loading /><p className="muted">{t("Generating a new report. Your current report stays visible until the new one is ready.", "正在生成新报告；完成后会替换当前显示的报告。")}</p></div>}
        {!generating && selectedId && (!report || report.id !== selectedId) && !loadError && <div className="panel gp-ai-loading"><Loading /><p className="muted">{t("Loading report…", "正在加载报告…")}</p></div>}
        {report && report.id === selectedId && <ReportView report={report} timezone={timezone} locale={locale} />}
        {!selectedId && !generating && !report && <EmptyPanel icon={Sparkles} title={t("No AI analysis yet", "还没有 AI 分析")}
          description={aiAllowed
            ? t("Generate a report to get course-by-course observations, weaknesses, recommendations and a saved data snapshot.",
              "生成报告后，可查看逐课程观察、薄弱点、建议和已保存的数据快照。")
            : t("Enable AI grade analysis in Settings, then generate a report here.", "请在设置中允许 AI 成绩分析，然后在此生成报告。")}>
          {aiAllowed && hasGraded && <button type="button" className="btn primary" onClick={() => void generate()}><Sparkles size={15} />{t("Generate analysis", "生成分析")}</button>}
        </EmptyPanel>}
      </div>
      <aside className="stack gp-analysis-history">
        <div className="panel stack">
          <h3>{t("Report history", "报告历史")}</h3>
          {data.reports.length
            ? data.reports.map(item => <button type="button" key={item.id} className={`gp-report-item${selectedId === item.id ? " active" : ""}`}
              aria-pressed={selectedId === item.id} onClick={() => { setSelectedId(item.id); setActionError(""); }}>
              <strong>{item.title}</strong>
              <small>{dateTimeLabel(item.createdAt, timezone, locale)} · {item.model}</small>
              {item.preview && <span>{item.preview}</span>}
            </button>)
            : <p className="muted">{t("Generated reports will be saved here with their data snapshots.", "生成的报告会连同数据快照保存在这里。")}</p>}
        </div>
        <div className="panel stack">
          <h3>{t("What the AI receives", "AI 会收到什么")}</h3>
          <p className="muted">{t("After you enable AI grade sharing, the report uses your assessment records, weights, program-calculated scenarios, goals and — only when document sharing is on — Quiz Center and AI Learning concept data.",
            "启用 AI 成绩共享后，报告会使用你的考核记录、权重、程序计算情景和目标；只有开启文档共享时，才会包含 Quiz Center 与 AI Learning 知识点数据。")}</p>
          <p className="subtle">{t("It does not receive your password, account email or other workspaces' data.", "它不会收到你的密码、账号邮箱或其他工作区的数据。")}</p>
        </div>
      </aside>
    </div>
  </div>;
}

