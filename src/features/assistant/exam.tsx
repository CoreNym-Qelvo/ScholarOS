import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { Clock3, Sparkles } from "lucide-react";
import { useHub } from "@/lib/store";
import { clock, dayKey, today } from "@/lib/dates";
import {
  examLevels, examPlan, examTerms, type ExamLevel, type ExamTerm, type PracticeView, type Quiz,
} from "@/lib/practice";
import type { Concept } from "@/lib/assistant";

export function ExamTypeFields({level, term, onLevel, onTerm, disabled}: {
  level: ExamLevel; term: ExamTerm; onLevel: (level: ExamLevel) => void; onTerm: (term: ExamTerm) => void; disabled?: boolean;
}) {
  const {t} = useHub();
  const id = useId();
  return <div className="exam-type-fields">
    <fieldset className="exam-choice" disabled={disabled}>
      <legend>{t("Exam level","考试级别")}</legend>
      <div className="exam-choice-options">
        {examLevels.map(value => <label key={value} className={level === value ? "selected" : ""}>
          <input type="radio" name={`${id}-level`} value={value} checked={level === value}
            onChange={() => onLevel(value)} />
          <span>{value === "major" ? t("Major exam","大考") : t("Quiz","小考")}</span>
        </label>)}
      </div>
    </fieldset>
    {level === "major" && <fieldset className="exam-choice" disabled={disabled}>
      <legend>{t("Exam period","考试阶段")}</legend>
      <div className="exam-choice-options">
        {examTerms.map(value => <label key={value} className={term === value ? "selected" : ""}>
          <input type="radio" name={`${id}-term`} value={value} checked={term === value}
            onChange={() => onTerm(value)} />
          <span>{value === "midterm" ? t("Midterm","期中") : t("Final","期末")}</span>
        </label>)}
      </div>
    </fieldset>}
  </div>;
}

export function ExamCoach({courseId, concepts, practice, disabled, start}: {
  courseId: string; concepts: Concept[]; practice: PracticeView; disabled: boolean;
  start: (level: ExamLevel, term?: ExamTerm) => void;
}) {
  const {data,t} = useHub();
  const [level, setLevel] = useState<ExamLevel>("quiz");
  const [term, setTerm] = useState<ExamTerm>("midterm");
  const zone = data.profile.timezone;
  const day = today(zone);
  const plan = examPlan(concepts, practice, day);
  const exams = practice.history.filter(q => q.exam);
  const next = [
    ...data.calendar.filter(e=>e.courseId===courseId && ["Exam","Quiz"].includes(e.type) &&
      (e.allDay ? e.allDay.start>=day : Date.parse(e.startAt)>Date.now()))
      .map(e=>({title:e.title,day:e.allDay?.start ?? dayKey(e.startAt,zone)})),
    ...data.assignments.filter(a=>a.courseId===courseId && ["Exam","Quiz"].includes(a.type) &&
      !["Submitted","Graded"].includes(a.status) && Date.parse(a.dueDate)>Date.now())
      .map(a=>({title:a.title,day:dayKey(a.dueDate,zone)})),
  ].sort((a,b)=>a.day.localeCompare(b.day))[0];
  const label = {
    repair: t("Retest missed concepts","错题变式复测"),
    diagnose: t("Check coverage","知识覆盖诊断"),
    challenge: t("Apply what you know","综合应用挑战"),
  }[plan.phase];
  if (!plan.total) return null;
  return <section className="exam-coach stack">
    <div className="practice-row"><strong>{t("AI mock exam","AI 模拟考试")}</strong>
      <Link href={"/calendar?agent=exam&course="+courseId}>{t("Schedule preparation","安排备考")} ↗</Link>
      <Link href="/calendar">{next ? next.title+" · "+next.day : t("View calendar","查看日历")} ↗</Link>
    </div>
    <div className="exam-metrics">
      <div>{t("Concepts tested","已测知识点")}<b>{plan.tested} / {plan.total}</b></div>
      <div>{t("Last mock","上次模考")}<b>{exams.length ? exams[0].score+"%" : "—"}</b></div>
      <div>{t("Best mock","最佳模考")}<b>{exams.length ? Math.max(...exams.map(q => q.score))+"%" : "—"}</b></div>
    </div>
    <div><h3>{label} · {plan.focus.length} {t("questions","题")} · {t(plan.difficulty, {easy:"简单",medium:"中等",hard:"困难"}[plan.difficulty])}</h3>
      <p className="subtle">{plan.phase === "repair" ? t("New questions target the most recent mistakes on each topic.","针对各知识点最近一次失分重新出题。") :
        plan.phase === "diagnose" ? t("Due reviews first, then untested concepts.","先做已到期的复习，再检查未测知识点。") :
        t("Use familiar concepts in new situations.","用新情境检验知识迁移能力。")}</p></div>
    <div className="exam-tags">{plan.focus.map(({topic}) => <span key={topic.id}>{topic.title}</span>)}</div>
    <ExamTypeFields level={level} term={term} onLevel={setLevel} onTerm={setTerm} disabled={disabled}/>
    <div className="practice-row">
      <button className="btn primary" type="button" disabled={disabled}
        onClick={() => start(level, level === "major" ? term : undefined)}>
        <Sparkles size={16}/>{t("Start adaptive mock","开始自适应模考")}</button>
      <span className="subtle">{t("Suggested time","建议用时")} · {plan.focus.length * 3} min</span>
    </div>
  </section>;
}

export function ExamNav({quiz, responses, index, onIndex}: {
  quiz: Quiz; responses: Record<string,string>; index: number; onIndex: (index: number) => void;
}) {
  const {t} = useHub();
  const [now,setNow] = useState(Date.now);
  const [flags,setFlags] = useState<string[]>([]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()),1000);
    return () => window.clearInterval(timer);
  },[]);
  const elapsed = Math.max(0, Math.floor((now-Date.parse(quiz.createdAt))/1000));
  const budget = (quiz.exam?.minutes ?? 0)*60;
  const over = budget > 0 && elapsed >= budget;
  return <div className="exam-nav">
    <div className="practice-row">
      <strong className={over ? "practice-miss row" : "row"}><Clock3 size={16}/>
        {over ? t("Over time · continue or submit when ready","已超时，可继续作答") : budget ? t("Remaining","剩余") : t("Elapsed","已用时")}
        {clock(budget ? Math.abs(budget-elapsed) : elapsed)}</strong>
      <small>{t(`Question ${index + 1} of ${quiz.questions.length} · use ☆ to flag for this session`,
        `第 ${index + 1} / ${quiz.questions.length} 题 · 点 ☆ 临时标记`)}</small>
    </div>
    <div className="exam-tags">{quiz.questions.map((q,i) => <span key={q.id}
      className={[i === index ? "current" : "", responses[q.id]?.trim() ? "answered" : ""].filter(Boolean).join(" ")}>
      <button type="button" aria-label={t(`Question ${i + 1}`, `第 ${i + 1} 题`)}
        aria-current={i === index ? "step" : undefined} onClick={() => onIndex(i)}>{i+1}</button>
      <button type="button" aria-label={t("Flag question","标记题目")+" "+(i+1)} aria-pressed={flags.includes(q.id)}
        onClick={() => setFlags(flags.includes(q.id) ? flags.filter(id => id!==q.id) : [...flags,q.id])}>{flags.includes(q.id)?"★":"☆"}</button>
    </span>)}</div>
  </div>;
}
