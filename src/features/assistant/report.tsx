"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, FileDown, LoaderCircle, RefreshCw } from "lucide-react";
import { Empty, Modal } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import {
  examReportFilterLabel, examReportFilters, examTypeLabel, filterExamReports, reportStudentName, summarizeAttempts,
  summarizeExamReports, type CourseExamReport, type ExamReportFilter, type ExamReportResponse,
} from "@/lib/exam-report";
import { downloadAllCoursesReportPdf } from "@/lib/exam-report-pdf";
import { api, useHub } from "@/lib/store";
import { Busy } from "./shared";

function percent(value: number) {
  return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
}

export function AllCoursesReport({ onClose }: { onClose: () => void }) {
  const { t, user, data, toast } = useHub();
  const { profile } = data;
  const [reports, setReports] = useState<CourseExamReport[]>();
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<ExamReportFilter>("all");
  const [downloading, setDownloading] = useState(false);
  const load = useCallback(async () => {
    setReports(undefined);
    setError("");
    try {
      const result = await api<ExamReportResponse>("assistant/exam-reports", {}, "POST", user.id);
      setReports(result.courses);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Please retry.", "请重试。"));
    }
  }, [t, user.id]);
  useEffect(() => { void load(); }, [load]);
  const filtered = reports ? filterExamReports(reports, filter) : [];
  const summary = summarizeExamReports(filtered);

  async function download() {
    if (!reports || downloading || !summary.examCount) return;
    setDownloading(true);
    try {
      await downloadAllCoursesReportPdf({
        courses: reports, studentName: reportStudentName(profile), locale: profile.locale,
        timezone: profile.timezone, filter,
      });
      toast(t("All-subject report downloaded", "全科成绩单已下载"));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("Could not create the PDF.", "无法生成 PDF。"));
    } finally {
      setDownloading(false);
    }
  }

  return <Modal title={t("All-subject mock report", "全科模拟考试成绩单")} onClose={onClose} wide>
    <div className="stack report-modal">
      <div className="report-filters" role="group" aria-label={t("Exam filter", "考试筛选")}>
        {examReportFilters.map(value => <button type="button" key={value}
          className={filter === value ? "active" : ""} aria-pressed={filter === value}
          onClick={() => setFilter(value)}>
          {examReportFilterLabel(value, profile.locale)}
        </button>)}
      </div>
      {!reports && !error && <Busy>{t("Loading exam results…", "正在读取考试成绩…")}</Busy>}
      {error && <div className="actions">
        <p role="alert" className="learn-error">{error}</p>
        <button className="btn small" type="button" onClick={() => void load()}>
          <RefreshCw size={14} />{t("Retry", "重试")}
        </button>
      </div>}
      {reports && <>
        <div className="report-summary">
          <div><small>{t("Overall score", "综合得分")}</small><strong>{percent(summary.percent)}</strong></div>
          <div><small>{t("Total score", "总分")}</small><strong>{summary.earned} / {summary.possible}</strong></div>
          <div><small>{t("Courses with exams", "覆盖课程")}</small><strong>{summary.coveredCourses} / {summary.courseCount}</strong></div>
          <div><small>{t("Mock exams", "模拟考试")}</small><strong>{summary.examCount}</strong></div>
        </div>
        {!summary.examCount ? <Empty icon={FileDown} title={t("No graded mock exams yet", "暂无已批改的模拟考试")}
          description={t("Finish a mock exam first, then come back to build the all-subject report.",
            "先完成一场模拟考试，再回来生成全科成绩单。")} /> :
          <div className="report-course-list">
            {filtered.map(course => {
              const totals = summarizeAttempts(course.attempts);
              return <article key={course.courseId} className="report-course">
                <header>
                  <div>
                    <strong>{course.code} · {course.name}</strong>
                    <small>{t(`${totals.examCount} ${totals.examCount === 1 ? "exam" : "exams"}`,
                      `${totals.examCount} 场考试`)} · {t("Total","总分")} {totals.possible ? `${totals.earned} / ${totals.possible}` : "—"}</small>
                  </div>
                  <strong>{totals.possible ? percent(totals.percent) : "—"}</strong>
                </header>
                {!!course.attempts.length && <div className="report-attempts">
                  {course.attempts.map(attempt => <div key={attempt.id} className="report-attempt">
                    <span>
                      <strong>{examTypeLabel(attempt.exam, profile.locale)}</strong>
                      <small>{formatDate(attempt.submittedAt, profile.timezone, profile.locale,
                        { dateStyle: "medium" })}</small>
                    </span>
                    <span>
                      <strong>{percent(attempt.score)}</strong>
                      <small>{attempt.earned} / {attempt.possible} · {t(`${attempt.correct}/${attempt.questionCount} correct`,
                        `答对 ${attempt.correct}/${attempt.questionCount} 题`)}</small>
                    </span>
                  </div>)}
                </div>}
              </article>;
            })}
          </div>}
      </>}
      <div className="actions end">
        <button type="button" className="btn" onClick={onClose}>{t("Close", "关闭")}</button>
        <button type="button" className="btn primary" disabled={!reports || downloading || !summary.examCount}
          onClick={() => void download()}>
          {downloading ? <LoaderCircle size={15} className="learn-spin" /> : <Download size={15} />}
          {downloading ? t("Preparing PDF…", "正在生成 PDF…") : t("Download all-subject PDF", "下载全科成绩单 PDF")}
        </button>
      </div>
    </div>
  </Modal>;
}
