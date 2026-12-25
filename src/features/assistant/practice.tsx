import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft, BookOpenCheck, CalendarCheck, Check, ChevronLeft, ChevronRight, CircleCheck, CircleX,
  ClipboardList, Download, FileText, GraduationCap, History, LoaderCircle, RotateCcw, Search,
  Sparkles, Target, X,
} from "lucide-react";
import { Empty, Field } from "@/components/ui";
import type { Concept } from "@/lib/assistant";
import { clock, formatDate, today } from "@/lib/dates";
import { examTypeLabel, reportStudentName } from "@/lib/exam-report";
import { downloadExamReportPdf } from "@/lib/exam-report-pdf";
import {
  difficulties, examEligible, overdueDays, questionKinds, reviewPriority, studied,
  type ExamLevel, type ExamTerm, type GradedQuiz, type MarkedQuestion, type PracticeView,
  type QuestionKind, type Quiz,
} from "@/lib/practice";
import {usePreference} from "../preference";
import { useHub } from "@/lib/store";
import { Tabs } from "../academics/shared";
import { AccessNotice } from "../learning/common";
import { Busy, Citation, type CourseScope, useAIEnabled, useCourseRequest } from "./shared";
import { ExamCoach, ExamNav, ExamTypeFields } from "./exam";
import { AllCoursesReport } from "./report";
import "./practice.css";

type Props = CourseScope & { tab: "exam" | "quiz" | "mistakes" | "review"; concepts: Concept[]; practice: PracticeView };
type Actions = { run: (input: { action: string } & Record<string, unknown>) => void; busy: boolean };
type ReviewProps = Pick<Props, "concepts" | "practice" | "onSource"> & {
  start: (id?: string) => void;
  open: (id: string) => void;
  disabled: boolean;
};

function useQuizLabels() {
  const { t, data: { profile } } = useHub();
  const kind = {
    choice: t("Multiple choice", "选择题"), boolean: t("True or false", "判断题"),
    blank: t("Fill in the blank", "填空题"), short: t("Short answer", "简答题"),
  };
  const difficulty = { easy: t("Easy", "简单"), medium: t("Medium", "中等"), hard: t("Hard", "困难") };
  const title = (quiz: Quiz) => quiz.exam ? examTypeLabel(quiz.exam, profile.locale) : quiz.mode === "review" ? t("Review", "复习") :
    quiz.extension ? t("Extension practice", "拓展练习") : t("Quiz", "测试");
  const answer = (type: QuestionKind, value: string) => type !== "boolean" ? value :
    value === "True" ? t("True", "正确") : t("False", "错误");
  const date = (value: string) => formatDate(value, profile.timezone, profile.locale,
    value.length === 10 ? { dateStyle: "medium" } : { dateStyle: "medium", timeStyle: "short" });
  return { kind, difficulty, title, answer, date };
}

function TopicExam({courseId, run, busy}: Pick<Props,"courseId"> & Actions) {
  const {data, t, aiAvailable} = useHub();
  const course = data.courses.find(c => c.id === courseId);
  const {difficulty} = useQuizLabels();
  const [level, setLevel] = useState<ExamLevel>("quiz");
  const [term, setTerm] = useState<ExamTerm>("midterm");
  return <form className="exam-coach stack" onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!busy) run({
      action: "topic", topic: String(form.get("topic")).trim(), count: Number(form.get("count")),
      difficulty: form.get("difficulty"), level, term: level === "major" ? term : undefined,
    });
  }}>
    <div><h2>{t("Quick mock exam","快速模拟考试")}</h2>
      <p className="subtle">{t("Start with the course name or enter a topic. Only the topic goes to AI. Questions use general knowledge and may differ from your course.",
        "可直接按课程出卷，也可修改考试范围。只发送下方主题，无需上传资料或积累错题。AI 按通用知识出题，可能与课堂内容有差异。")}</p></div>
    <fieldset className="topic-fields" disabled={busy}>
      <Field label={t("Exam topic","考试范围")}><input required name="topic" maxLength={200} pattern=".*\S.*"
        defaultValue={[course?.code,course?.name].filter(Boolean).join(" · ").slice(0,200)}
        placeholder={t("Quadratic equations","例如：二次函数与方程")}/></Field>
      <Field label={t("Mock difficulty","模考难度")}><select name="difficulty" defaultValue="medium">
        {difficulties.map(d=><option key={d} value={d}>{difficulty[d]}</option>)}
      </select></Field>
      <Field label={t("Multiple choice count","选择题数")}><input type="number" name="count" min={1} max={10} required defaultValue={5}/></Field>
    </fieldset>
    <ExamTypeFields level={level} term={term} onLevel={setLevel} onTerm={setTerm} disabled={busy}/>
    <div className="practice-row">
      <button className="btn primary" disabled={busy || !aiAvailable || !data.profile.aiEnabled}><Sparkles size={16}/>
        {busy ? t("Preparing exam…","正在出卷…") : t("Start mock exam","开始模拟考试")}</button>
      <small className="subtle">{t("3 minutes per question · automatic grading","每题建议 3 分钟 · 交卷自动评分")}</small>
    </div>
  </form>;
}

function Generator({ concepts, courseId, run, busy, tab }: Pick<Props, "tab" | "concepts" | "courseId"> & Actions) {
  const { t } = useHub();
  const { kind, difficulty } = useQuizLabels();
  const enabled = useAIEnabled();
  const [chapterChoice, selectChapter] = useState("");
  const [conceptChoice, selectConcept] = useState("");
  const [kinds, selectKinds] = useState<QuestionKind[]>([...questionKinds]);
  const [level, setLevel] = useState<ExamLevel>("quiz");
  const [term, setTerm] = useState<ExamTerm>("midterm");
  const chapters = [...new Set(concepts.map(c => c.chapter).filter(Boolean))];
  const chapter = chapters.includes(chapterChoice) ? chapterChoice : "";
  const available = concepts.filter(c => !chapter || c.chapter === chapter);
  const conceptId = available.some(c => c.id === conceptChoice) ? conceptChoice : "";
  if (!concepts.length) return <Empty icon={BookOpenCheck} title={t("No studied concepts yet", "暂无可测试的已学知识点")}>
    <Link className="btn" href={`/ai-learning?course=${courseId}&tab=tree`}>
      <BookOpenCheck size={16} />{t("View knowledge tree", "查看知识树")}
    </Link>
  </Empty>;
  const total = conceptId ? 1 : available.length;
  return <form className="stack practice-generator" onSubmit={e => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    if (!busy && enabled && kinds.length) run({
      action: "generate", exam:tab==="exam", minutes:Number(form.get("minutes")), chapter: chapter || undefined, conceptId: conceptId || undefined, kinds,
      count: Number(form.get("count")), difficulty: form.get("difficulty"), extension: form.has("extension"),
      ...(tab === "exam" ? { level, term: level === "major" ? term : undefined } : {}),
    });
  }}>
    <div className="practice-row">
      <h2>{tab==="exam" ? t("Custom mock","自定义模考") : t("New quiz", "新建测试")}</h2>
      <span className="subtle">{t(`${total} available ${total === 1 ? "concept" : "concepts"}`, `可用知识点 ${total} 个`)}</span>
    </div>
    <fieldset className="practice-controls" disabled={busy}>
      <Field label={t("Chapter", "章节")}>
        <select value={chapter} onChange={e => { selectChapter(e.target.value); selectConcept(""); }}>
          <option value="">{t("All chapters", "全部章节")}</option>
          {chapters.map(name => <option key={name}>{name}</option>)}
        </select>
      </Field>
      <Field label={t("Knowledge point", "知识点")}>
        <select value={conceptId} onChange={e => selectConcept(e.target.value)}>
          <option value="">{tab==="exam"?t("All available concepts","全部可考知识点"):t("All studied concepts", "全部已学知识点")}</option>
          {available.map(c => <option key={c.id} value={c.id}>{c.title} · {c.source.title}</option>)}
        </select>
      </Field>
      <Field label={t("Difficulty", "难度")}>
        <select name="difficulty" defaultValue="medium">{difficulties.map(d => <option key={d} value={d}>{difficulty[d]}</option>)}</select>
      </Field>
      <Field label={t("Questions", "题目数量")}>
        <input name="count" type="number" defaultValue={tab==="exam"?10:5} min={1} max={10} required />
      </Field>
    </fieldset>
    {tab==="exam" && <div className="exam-setup">
      <ExamTypeFields level={level} term={term} onLevel={setLevel} onTerm={setTerm} disabled={busy}/>
      <Field label={t("Time reminder in minutes (0 for stopwatch)","计时提醒（分钟，0 为正计时）")}>
        <input type="number" name="minutes" required min={0} max={180} defaultValue={30} disabled={busy}/>
      </Field>
    </div>}
    <fieldset className="practice-checks" disabled={busy}>
      <legend className="subtle">{t("Question types", "题目类型")}</legend>
      {questionKinds.map(k => <label key={k} className="row">
        <input type="checkbox" checked={kinds.includes(k)}
          onChange={e => selectKinds(e.target.checked ? [...kinds, k] : kinds.filter(type => type !== k))} />
        {kind[k]}
      </label>)}
    </fieldset>
    {!kinds.length && <p role="alert" className="learn-error">{t("Choose at least one question type.", "至少选择一种题型。")}</p>}
    <div className="practice-row">
      <label className="row"><input type="checkbox" name="extension" disabled={busy} />
        {t("Allow extension questions beyond the material", "允许超出教材范围的拓展练习")}
      </label>
      <button className="btn primary" type="submit" disabled={!enabled || busy || !kinds.length}>
        <Sparkles size={16} />{tab==="exam"?t("Generate mock exam","生成模拟考试"):t("Generate quiz", "生成测试")}
      </button>
    </div>
  </form>;
}

function Paper({ quiz, run, busy, draftKey }: { quiz: Quiz; draftKey: string } & Actions) {
  const { t, ask } = useHub();
  const { title, difficulty, kind, answer } = useQuizLabels();
  const enabled = useAIEnabled();
  const [draft,saveDraft]=usePreference<{quizId:string;responses:Record<string,string>}|null>(draftKey,null);
  const responses=draft?.quizId===quiz.id?draft.responses:{};
  const answered = quiz.questions.filter(q => responses[q.id]?.trim()).length;
  const needsAI = quiz.questions.some(q => q.kind === "short");
  const [current, setCurrent] = useState(0);
  const index = Math.min(current, quiz.questions.length - 1);
  const renderQuestion = (q: Quiz["questions"][number], i: number) => {
    const value = responses[q.id] || "";
    const update = (next: string) => saveDraft({quizId:quiz.id,responses:{...responses,[q.id]:next}});
    return <fieldset id={q.id} key={q.id} className={`practice-question${quiz.exam ? " exam-question" : ""}`} disabled={busy}>
      <legend><small>{i + 1} · {kind[q.kind]}</small><strong>{q.prompt}</strong></legend>
      {q.options.length ? <div className="practice-options">
        {q.options.map(option => <label key={option} className="row">
          <input type="radio" required name={q.id} checked={option === value} onChange={() => update(option)} />
          <span>{answer(q.kind, option)}</span>
        </label>)}
      </div> : q.kind === "short"
        ? <textarea required aria-label={q.prompt} rows={4} maxLength={2000} value={value} onChange={e => update(e.target.value)} />
        : <input required aria-label={q.prompt} maxLength={2000} value={value} onChange={e => update(e.target.value)} />}
    </fieldset>;
  };
  return <form className="stack practice-paper" onSubmit={e => {
    e.preventDefault();
    if (!busy && answered === quiz.questions.length) run({
      action: "submit", quizId: quiz.id, answers: quiz.questions.map(q => ({ id: q.id, answer: responses[q.id] })),
    });
  }}>
    <div className="practice-row">
      <h2>{title(quiz)} · {difficulty[quiz.difficulty]}</h2>
      <span className="subtle">{t(`${answered} / ${quiz.questions.length} answered`, `已答 ${answered} / ${quiz.questions.length} 题`)}</span>
    </div>
    <progress className="learn-progress" max={quiz.questions.length} value={answered} aria-label={t("Quiz progress", "答题进度")} />
    {quiz.exam && <ExamNav quiz={quiz} responses={responses} index={index} onIndex={setCurrent}/>}
    {quiz.exam ? renderQuestion(quiz.questions[index], index) : quiz.questions.map(renderQuestion)}
    {quiz.exam && quiz.questions.length > 1 && <div className="exam-pager">
      <button className="btn" type="button" disabled={busy || index === 0} onClick={() => setCurrent(Math.max(0, index - 1))}>
        <ChevronLeft size={16}/>{t("Previous question", "上一题")}
      </button>
      <span className="subtle">{t(`Question ${index + 1} of ${quiz.questions.length}`,
        `第 ${index + 1} / ${quiz.questions.length} 题`)}</span>
      <button className="btn" type="button" disabled={busy || index >= quiz.questions.length - 1}
        onClick={() => setCurrent(Math.min(quiz.questions.length - 1, index + 1))}>
        {t("Next question", "下一题")}<ChevronRight size={16}/>
      </button>
    </div>}
    <div className="practice-row">
      <button className="btn danger" type="button" disabled={busy} onClick={async () => {
        if (await ask(t("Discard this attempt and its answers?", "放弃此次测试和已填写的答案吗？"))) run({ action: "discard", quizId: quiz.id });
      }}><X size={15} />{t("Discard", "放弃测试")}</button>
      <button className="btn primary" type="submit" disabled={busy || answered !== quiz.questions.length || (needsAI && !enabled)}>
        <Check size={16} />{t("Submit answers", "提交答案")}
      </button>
    </div>
  </form>;
}

function Feedback({ question: q, onSource }: { question: MarkedQuestion; onSource: Props["onSource"] }) {
  const { t } = useHub();
  const { answer } = useQuizLabels();
  return <div className="practice-feedback">
    <dl>
      <div><dt>{t("Your answer", "你的答案")}</dt><dd>{answer(q.kind, q.response)}</dd></div>
      <div><dt>{t("Correct answer", "正确答案")}</dt><dd>{answer(q.kind, q.answer)}</dd></div>
      {q.kind === "short" && <div><dt>{t("AI grading rationale", "AI 评分依据")}</dt><dd>{q.feedback}</dd></div>}
      <div><dt>{q.points < 100 ? t("Why it was wrong", "错误原因") : t("Explanation", "答案解析")}</dt><dd>{q.explanation}</dd></div>
    </dl>
    {q.source ? <><blockquote>{q.evidence}</blockquote>
      <Citation source={{ ...q.source, quote: q.evidence }} onSource={onSource} /></> :
      <small className="subtle">{t("AI-generated topic question · verify the explanation with your course materials.","AI 主题出题 · 请结合教材核对解析。")}</small>}
  </div>;
}

function Results({ quiz, courseId, onSource, close, onAllReports }: {
  quiz: GradedQuiz; courseId: string; onSource: Props["onSource"]; close: () => void; onAllReports: () => void;
}) {
  const { t, data, toast } = useHub();
  const [pdfBusy, setPdfBusy] = useState(false);
  const { kind, date, title } = useQuizLabels();
  const course = data.courses.find(item => item.id === courseId);
  const correct = quiz.questions.filter(q => q.points === 100).length;
  const elapsed = Math.round((Date.parse(quiz.submittedAt)-Date.parse(quiz.createdAt))/1000);
  const groups = new Map<string,MarkedQuestion[]>();
  for (const q of quiz.questions) groups.set(q.conceptId,[...groups.get(q.conceptId) ?? [], q]);
  async function download() {
    if (pdfBusy) return;
    setPdfBusy(true);
    try {
      await downloadExamReportPdf({
        quiz, course: course ? { code: course.code, name: course.name } : null,
        studentName: reportStudentName(data.profile), locale: data.profile.locale, timezone: data.profile.timezone,
      });
      toast(t("Score report downloaded", "成绩单已下载"));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("Could not create the PDF.", "无法生成 PDF。"));
    } finally {
      setPdfBusy(false);
    }
  }
  return <section className="stack">
    <button className="practice-back" type="button" onClick={close}><ArrowLeft size={15} />{t("Back", "返回")}</button>
    <div className="practice-row">
      <div><h2>{title(quiz)} · {date(quiz.submittedAt)}</h2>
        <div className="subtle">{t(`${correct} / ${quiz.questions.length} correct`, `答对 ${correct} / ${quiz.questions.length} 题`)}</div>
      </div>
      <strong className="practice-score">{quiz.score}%</strong>
    </div>
    {quiz.exam && <div className="practice-row exam-result-actions">
      <button className="btn primary" type="button" disabled={pdfBusy} onClick={() => void download()}>
        {pdfBusy ? <LoaderCircle size={16} className="learn-spin"/> : <Download size={16}/>}
        {pdfBusy ? t("Preparing PDF…", "正在生成 PDF…") : t("Download report PDF", "下载成绩单 PDF")}
      </button>
      <button className="btn" type="button" onClick={onAllReports}>
        <FileText size={16}/>{t("All-subject report", "全科成绩单")}
      </button>
    </div>}
    {quiz.exam && <section className="exam-coach stack">
      <div className="practice-row"><h3>{t("Results by concept","知识点得分")}</h3>
        <small>{t("Elapsed","用时")} · {clock(elapsed)}{quiz.exam.minutes ? " / "+clock(quiz.exam.minutes*60) : ""}</small></div>
      {Array.from(groups,([id,items])=>{
        const score = Math.round(items.reduce((sum,q)=>sum+q.points,0)/items.length);
        return <div key={id} className="practice-row">
          <span>{items[0].conceptTitle} · {items.length} {t("questions","题")}</span>
          <b className={score===100?"practice-pass":"practice-miss"}>{score}%</b>
        </div>;
      })}
    </section>}
    <div>{quiz.questions.map((q, i) => <article key={q.id} className="practice-result">
      <div className="practice-row">
        <span className="subtle">{i + 1} · {kind[q.kind]} · {q.conceptTitle}</span>
        <strong className={`row ${q.points === 100 ? "practice-pass" : "practice-miss"}`}>
          {q.points === 100 ? <CircleCheck size={16} /> : <CircleX size={16} />}{q.points}/100
        </strong>
      </div>
      <h3>{q.prompt}</h3>
      <Feedback question={q} onSource={onSource} />
    </article>)}</div>
  </section>;
}

function Attempts({ quizzes, open }: { quizzes: GradedQuiz[]; open: ReviewProps["open"] }) {
  const { t } = useHub();
  const { date, title, difficulty } = useQuizLabels();
  if (!quizzes.length) return <Empty title={t("No attempts yet", "暂无答题记录")} icon={History} />;
  return <div>{quizzes.map(quiz => <button key={quiz.id} type="button" className="practice-attempt" onClick={() => open(quiz.id)}>
    <span><strong>{[...new Set(quiz.questions.map(q => q.conceptTitle))].join(" · ")}</strong>
      <small>{title(quiz)} · {difficulty[quiz.difficulty]} · {date(quiz.submittedAt)}</small>
    </span>
    <strong>{quiz.score}%</strong><ChevronRight size={16} />
  </button>)}</div>;
}

function Mistakes({ practice, concepts, start, onSource, disabled }: ReviewProps) {
  const { t } = useHub();
  const { date } = useQuizLabels();
  const [query, search] = useState("");
  const [filter, setFilter] = useState("");
  const schedules = new Map(practice.reviews.map(r => [r.conceptId, r]));
  const available = new Set(concepts.map(c => c.id));
  const mistakes = practice.history.flatMap(quiz => quiz.questions.filter(q => q.points < 100).map(q => ({
    question: q, when: quiz.submittedAt, extension: quiz.extension, schedule: schedules.get(q.conceptId),
  })));
  const visible = mistakes.filter(({ question, schedule }) =>
    (!filter || (filter === "mastered") === !!schedule?.mastered) &&
    [question.conceptTitle, question.prompt, question.source?.title].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  if (!mistakes.length) return <Empty icon={CircleCheck} title={t("No mistakes recorded", "暂无错题")} />;
  return <div className="stack">
    <div className="learn-tools">
      <label className="learn-search"><Search size={16} />
        <input type="search" value={query} onChange={e => search(e.target.value)}
          placeholder={t("Search mistakes", "搜索错题")} aria-label={t("Search mistakes", "搜索错题")} />
      </label>
      <select value={filter} aria-label={t("Review status", "复习状态")} onChange={e => setFilter(e.target.value)}>
        <option value="">{t("All mistakes", "全部错题")}</option>
        <option value="pending">{t("To review", "待复习")}</option>
        <option value="mastered">{t("Mastered", "已掌握")}</option>
      </select>
    </div>
    {!visible.length ? <Empty icon={Search} title={t("No matches", "没有匹配的错题")} /> :
      <div>{visible.map(({ question: q, when, extension, schedule }) => <article className="practice-result" key={q.id}>
        <div className="practice-row">
          <span className="subtle">{q.conceptTitle} · {date(when)}{extension && ` · ${t("Extension", "拓展练习")}`}</span>
          <span className={schedule?.mastered ? "practice-pass" : "practice-miss"}>
            {!q.source ? t("Topic exam","主题模考") : !available.has(q.conceptId) ? t("Unavailable", "已失效") : schedule?.mastered ? t("Mastered", "已掌握") : t("To review", "待复习")}
          </span>
        </div>
        <h3>{q.prompt}</h3>
        <Feedback question={q} onSource={onSource} />
        {available.has(q.conceptId) && <div className="practice-row">
          <small className="muted">{schedule && `${t("Next review", "下次复习")} · ${date(schedule.nextReview)}`}</small>
          <button type="button" className="btn small" disabled={disabled} onClick={() => start(q.conceptId)}>
            <RotateCcw size={14} />{t("Practice concept", "练习知识点")}
          </button>
        </div>}
      </article>)}</div>}
  </div>;
}

function Review({ practice, concepts, start, open, onSource, disabled }: ReviewProps) {
  const { data: { profile }, t } = useHub();
  const { date } = useQuizLabels();
  const [day, setDay] = useState(() => today(profile.timezone));
  const [view, selectView] = useState("today");
  useEffect(() => {
    setDay(today(profile.timezone));
    const timer = setInterval(() => setDay(today(profile.timezone)), 60000);
    return () => clearInterval(timer);
  }, [profile.timezone]);
  const schedules = new Map(practice.reviews.map(r => [r.conceptId, r]));
  const ordered = concepts.map(c => ({ concept: c, schedule: schedules.get(c.id) }))
    .sort((a, b) => (b.schedule ? reviewPriority(b.schedule, day) : 0) - (a.schedule ? reviewPriority(a.schedule, day) : 0));
  const due = ordered.filter(({ schedule }) => schedule && schedule.nextReview <= day);
  const weak = ordered.filter(({ schedule, concept }) => schedule?.mistakes && concept.status !== "Mastered");
  const mastered = ordered.filter(({ concept }) => concept.status === "Mastered");
  const next = ordered.map(row => row.schedule?.nextReview).filter(d => d && d > day).sort()[0];
  const visible = view === "today" ? due : view === "weak" ? weak : mastered;
  const emptyLabel = view === "today" ? t("No reviews due today", "今日暂无待复习内容")
    : view === "weak" ? t("No weak concepts yet", "暂无薄弱知识点") : t("No mastered concepts yet", "暂无已掌握的知识点");
  return <section className="stack">
    <Tabs active={view} onSelect={selectView} items={[
      ["today", t(`Today's review (${due.length})`, `今日复习 (${due.length})`), CalendarCheck],
      ["weak", t("Weak concepts", "薄弱知识点"), Target],
      ["history", t("Review history", "复习历史"), History],
      ["mastered", t("Mastered concepts", "已掌握知识点"), GraduationCap],
    ]} />
    {view === "history" ? <Attempts quizzes={practice.history.filter(q => q.mode === "review")} open={open} /> :
      !visible.length ? <Empty icon={CalendarCheck} title={emptyLabel}
        description={view === "today" && next ? `${t("Next review", "下次复习")} · ${date(next)}` : undefined} /> : <>
        {view === "today" && <div className="practice-row">
          <strong>{date(day)}</strong>
          <button className="btn primary" disabled={disabled} onClick={() => start()}>
            <BookOpenCheck size={16} />{t("Start review", "开始复习")} ({Math.min(due.length, 10)})
          </button>
        </div>}
        <div>{visible.map(({ concept, schedule }) => {
          const late = schedule ? overdueDays(schedule, day) : 0;
          return <article key={concept.id} className="practice-row practice-schedule">
            <div>
              <h3>{concept.title}</h3>
              <Citation source={concept.source} onSource={onSource} />
              {schedule && <div className="subtle">
                {t(`${schedule.correct}/${schedule.total} correct · ${schedule.streak} in a row`,
                  `答对 ${schedule.correct}/${schedule.total} 题 · 连续答对 ${schedule.streak} 次`)}
              </div>}
            </div>
            <div className="actions">
              {schedule && <small className={late ? "practice-miss" : "muted"}>
                {late ? t(`${late} days overdue`, `已逾期 ${late} 天`) : date(schedule.nextReview)}
              </small>}
              <button className="btn small" disabled={disabled} onClick={() => start(concept.id)}>
                <RotateCcw size={14} />{t("Review", "复习")}
              </button>
            </div>
          </article>;
        })}</div>
      </>}
  </section>;
}

export function Practice({ tab, courseId, concepts, practice, onSource, onUpdate }: Props) {
  const { t } = useHub();
  const enabled = useAIEnabled();
  const request = useCourseRequest(courseId);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [opened, open] = useState("");
  const [taking, setTaking] = useState(false);
  const [history, setHistory] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const { active } = practice;
  const draftKey = `practice:${courseId}`;
  const [,clearDraft]=usePreference(draftKey,null);
  const result = practice.history.find(quiz => quiz.id === opened);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if ((result || taking) && container.current && container.current.getBoundingClientRect().top < 70) {
      container.current.scrollIntoView({ block: "start" });
    }
  }, [active?.id, draftKey, result?.id, taking]);
  async function run(input: { action: string } & Record<string, unknown>) {
    if (busy) return;
    setError("");
    setBusy(input.action);
    try {
      await request("practice", { input });
      if(input.action==="discard"||input.action==="submit")clearDraft(null);
      await onUpdate();
      open(input.action === "submit" && active ? active.id : "");
      setTaking(input.action === "generate" || input.action === "review");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Please retry.", "请重试。"));
    } finally { setBusy(""); }
  }
  const available = concepts.filter(tab==="exam" ? examEligible : studied);
  const reviewProps = {
    practice, concepts: available, open, onSource, disabled: !!busy || !enabled || !!active,
    start: (conceptId?: string) => void run({ action: "review", conceptId }),
  };
  const message = busy === "submit" ? t("Grading answers…", "正在评分…") : busy === "discard"
    ? t("Discarding attempt…", "正在放弃测试…") : t("Generating questions…", "正在生成题目…");
  const coach = <ExamCoach courseId={courseId} concepts={concepts} practice={practice} disabled={reviewProps.disabled}
    start={(level: ExamLevel, term?: ExamTerm) => void run({action:"generate", adaptive:true, level, term})}/>;
  const topicForm = <TopicExam courseId={courseId} run={run} busy={!!busy}/>;
  const paper = active && (tab==="exam" || tab === "quiz" || taking);
  return <div className="stack practice" aria-busy={!!busy} ref={container}>
    {!enabled && <AccessNotice documents={tab!=="exam" && active?.exam?.phase!=="topic"} />}
    {busy && <Busy>{message}</Busy>}
    {error && <p role="alert" className="learn-error">{error}</p>}
    {active && !paper && <div className="practice-row">
      <span className="subtle">{t("Quiz in progress", "有一份测试正在进行中")}</span>
      <button type="button" className="btn small" onClick={() => { setTaking(true); open(""); }}>
        <ClipboardList size={15} />{t("Continue quiz", "继续答题")}
      </button>
    </div>}
    {result ? <><Results quiz={result} courseId={courseId} onSource={onSource} close={() => open("")}
      onAllReports={() => setReportOpen(true)} />{result.exam && enabled && !active && coach}</> :
      active && paper ? <>
        {tab !== "quiz" && tab!=="exam" && <button type="button" className="practice-back" onClick={() => setTaking(false)}>
          <ArrowLeft size={15} />{t("Back", "返回")}
        </button>}
        <Paper key={active.id} quiz={active} draftKey={draftKey} run={run} busy={!!busy} />
      </> : tab === "review" ? <Review {...reviewProps} /> : tab === "mistakes" ? <Mistakes {...reviewProps} /> : <>
        {tab==="exam" && !history && <>
          {available.length && enabled ? <>{coach}<details className="topic-option">
            <summary>{t("Take a mock on a different topic","按其他主题快速出卷")}</summary>{topicForm}
          </details></> : topicForm}
          {!available.length && <Link className="subtle" href={"/ai-learning?tab=materials&course="+courseId}>
            {t("Prefer a paper based on your materials? Upload and analyze a file.","想按教材出卷？上传并分析课程资料")} ↗</Link>}
          {!!available.length && !enabled && <Link className="subtle" href="/settings?tab=ai">
            {t("Enable AI and document sharing for course-based mocks.","如需使用教材模考，请开启 AI 和资料共享。")} ↗</Link>}
        </>}
        {tab === "exam" && <ReportCenter onOpen={() => setReportOpen(true)} />}
        <Tabs active={history ? "history" : "new"} onSelect={value => setHistory(value === "history")} items={[
          ["new", t("Quiz settings", "测试设置"), ClipboardList],
          ["history", t("Quiz history", "测试历史"), History],
        ]} />
        {history ? <Attempts quizzes={tab==="exam" ? practice.history.filter(q=>q.exam) : practice.history} open={open} /> :
          (tab!=="exam" || (available.length>0 && enabled)) && <Generator tab={tab} concepts={available} courseId={courseId} run={run} busy={!!busy} />}
        {tab==="exam" && !history && !!available.length && enabled && <Outline topics={available} practice={practice}/>}
      </>}
    {reportOpen && <AllCoursesReport onClose={() => setReportOpen(false)} />}
  </div>;
}

function ReportCenter({onOpen}:{onOpen:()=>void}) {
  const {t}=useHub();
  return <section className="report-center">
    <span className="report-center-icon"><FileText size={19}/></span>
    <div className="report-center-copy">
      <strong>{t("Mock exam reports","模考成绩单")}</strong>
      <small>{t("Download an all-subject PDF with every course's total and each exam score.",
        "下载包含所有课程总分与每场考试成绩的全科成绩单 PDF。")}</small>
    </div>
    <button type="button" className="btn" onClick={onOpen}>
      <Download size={15}/>{t("All-subject report","全科成绩单")}
    </button>
  </section>;
}

function Outline({topics,practice}:{topics:Concept[];practice:PracticeView}){
  const {t,data}=useHub();
  const day=today(data.profile.timezone);
  const ranked=practice.reviews.map(r=>({...r,topic:topics.find(c=>c.id===r.conceptId)}))
    .filter(r=>r.topic&&r.mistakes&&reviewPriority(r,day)>0)
    .sort((a,b)=>reviewPriority(b,day)-reviewPriority(a,day));
  const chapters=new Set(topics.map(c=>c.chapter));
  return <section className="panel stack">
    <h2>{t("Exam outline","备考大纲")}</h2>
    <p>{t("Likely weak points based on errors and review intervals","根据错题与复习间隔预估的薄弱点")}</p>
    {ranked.slice(0,5).map(r=><strong key={r.conceptId}>{r.topic?.title} · {t("Errors","错题")} {r.mistakes}/{r.total}</strong>)}
    {!ranked.length&&<small>{t("No high-risk topics identified yet.","暂未识别出高风险知识点。")}</small>}
    {[...chapters].map(chapter=><details key={chapter}>
      <summary style={{cursor:"pointer"}}>{chapter||t("Other concepts","其他知识点")}</summary>
      {topics.filter(c=>c.chapter===chapter).map(c=><p key={c.id}><b>{c.title}</b> · {c.detail}</p>)}
    </details>)}
    <p className="subtle">{t("Mock exams prioritize weak topics among available concepts. Results are saved in quiz history.","模拟考试从可考知识点中优先抽取薄弱项，成绩存入测试历史。")}</p>
  </section>;
}
