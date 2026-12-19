import { useState } from "react";
import { FileText, MessageSquare, RefreshCw, Sparkles } from "lucide-react";
import type { Lesson, Passage, Turn } from "@/lib/assistant";
import type { Locale } from "@/lib/language";
import type { Resource } from "@/lib/model";
import { useHub } from "@/lib/store";
import { IconButton } from "../learning/common";
import type { ReadTarget } from "./materials";
import { Busy, Citation, Language, PassageReader, type CourseScope, useAIEnabled, useCourseRequest } from "./shared";
import { Conversation } from "./tutor";

function LessonDetails({ lesson, followUp, language }: { lesson: Lesson; followUp: (question: string) => void; language: Locale }) {
  const { t } = useHub();
  return <div className="assistant-lesson">
    <section>
      <h3>{t("Chinese translation", "逐句中文翻译")}</h3>
      {lesson.sentences.map((item, i) => <div key={i}>
        <p lang="en" className="muted learn-original">{item.english}</p>
        <p lang="zh">{item.chinese}</p>
      </div>)}
    </section>
    <section>
      <h3>{t("Key vocabulary", "重点词汇")}</h3>
      {lesson.vocabulary.map(({ word, meaning, context, example }, i) => <div key={i}>
        <div className="row">
          <strong lang="en">{word}</strong><span lang="zh">{meaning}</span>
          <IconButton icon={MessageSquare} label={t(`Ask about ${word}`, `追问 ${word}`)}
            onClick={() => followUp(language === "zh" ? `“${word}”在这段话里是什么意思？` : `What does "${word}" mean in this passage?`)} />
        </div>
        <p>{context}</p>
        {example && <p lang="en" className="muted">{example}</p>}
      </div>)}
    </section>
    <section>
      <h3>{t("Grammar explanation", "语法讲解")}</h3>
      <ul>{lesson.grammar.map((item, i) => <li key={i}>{item}</li>)}</ul>
    </section>
    <section>
      <h3>{t("Simple English explanation", "简单英语讲解")}</h3>
      <p lang="en">{lesson.simple}</p>
    </section>
    <section>
      <h3>{t("Understanding check", "理解检查")}</h3>
      <ol>{lesson.questions.map((item, i) => <li key={i}>{item}</li>)}</ol>
    </section>
  </div>;
}

type Selection = ReadTarget & { text: string };
type LanguageChoice = { language: Locale; onLanguage: (value: Locale) => void };

function Explain({ selection, language, onLanguage, turns, ...scope }: CourseScope & LanguageChoice & {
  selection: Selection; turns: Turn[];
}) {
  const { t } = useHub();
  const enabled = useAIEnabled();
  const request = useCourseRequest(scope.courseId);
  const [busy, setBusy] = useState(false);
  const [lessons, setLessons] = useState<Partial<Record<Locale, Lesson>>>({});
  const lesson = lessons[language];
  const thread = lesson ?? lessons.zh ?? lessons.en;
  const [error, setError] = useState("");
  const [suggested, setSuggested] = useState<{ text: string }>();
  const tooLong = selection.text.length > 1200;
  async function explain(next: Locale) {
    setBusy(true);
    setError("");
    try {
      const result = await request<Lesson>("beginner", { ...selection, language: next });
      setLessons(versions => ({ ...versions, [next]: result }));
    } catch (e) {
      if (e instanceof Error) setError(e.message);
    } finally { setBusy(false); }
  }
  return <>
    <div className="assistant-tutor-tools">
      <Language value={language} disabled={busy} onChange={next => {
        onLanguage(next);
        setError("");
        if (lesson && next !== language && !lessons[next] && enabled) void explain(next);
      }} />
      <button type="button" className="btn primary" onClick={() => void explain(language)} disabled={busy || !enabled || tooLong}>
        {lesson ? <><RefreshCw size={16} />{t("Regenerate", "重新生成")}</> :
          <><Sparkles size={16} />{t("Explain selection", "讲解所选内容")}</>}
      </button>
    </div>
    {busy && <Busy>{t("Preparing the explanation…", "正在生成讲解…")}</Busy>}
    {tooLong && <p className="assistant-warning">{t("Select up to 1,200 characters.", "请选择不超过 1200 字的内容。")}</p>}
    {error && <p role="alert" className="learn-error">{error}</p>}
    {lesson && <>
      <Citation source={lesson.source} onSource={scope.onSource} />
      <LessonDetails lesson={lesson} language={language} followUp={text => setSuggested({ text })} />
    </>}
    {thread && <>
      <h3>{t("Follow-up questions", "继续提问")}</h3>
      <Conversation {...scope} language={language} conceptId={thread.discussionId} turns={turns}
        source={selection} suggested={suggested} />
    </>}
  </>;
}

function Original({ target, passage, turns, ...scope }: CourseScope & LanguageChoice & {
  target: ReadTarget; passage: Passage; turns: Turn[];
}) {
  const { t } = useHub();
  const [sentence, setSentence] = useState(-1);
  const { text } = passage;
  const sentences = Array.from(new Intl.Segmenter("en", { granularity: "sentence" }).segment(text));
  const part = sentences[sentence];
  const selected = part?.segment.trim() || text;
  const start = part ? text.indexOf(selected, part.index) : 0;
  return <>
    <div className="assistant-original-head">
      <h3>{t("Original text", "教材原文")}</h3>
      <select aria-label={t("Text selection", "选取内容")} value={sentence} onChange={e => setSentence(Number(e.target.value))}>
        <option value={-1}>{t("Whole passage", "整段原文")}</option>
        {sentences.map(({ segment }, i) => <option key={i} value={i}>
          {t(`Sentence ${i + 1}`, `第 ${i + 1} 句`)} · {segment.slice(0, 50)}
        </option>)}
      </select>
    </div>
    <p className="learn-original assistant-passage" lang="en">{part ? <>
      {text.slice(0, start)}<mark>{selected}</mark>{text.slice(start + selected.length)}
    </> : text}</p>
    <Explain key={sentence} {...scope} turns={turns} selection={{ ...target, text: selected }} />
  </>;
}

export function Beginner({ files, turns, target, onChange, ...scope }: CourseScope & {
  files: Resource[]; turns: Turn[]; target?: ReadTarget; onChange: (target: ReadTarget) => void;
}) {
  const { t, data: { profile } } = useHub();
  const [language, setLanguage] = useState<Locale>(profile.aiLanguage === "Chinese Explanation" ? "zh" : profile.locale);
  const file = files.find(item => item.id === target?.resourceId) || files[0];
  const initial = target?.resourceId === file.id ? target.index : 0;
  return <section className="panel stack assistant-reader">
    <div className="row">
      <FileText size={17} className="muted" />
      <select aria-label={t("Source file", "来源文件")} value={file.id}
        onChange={e => onChange({ resourceId: e.target.value, index: 0 })}>
        {files.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
    </div>
    <PassageReader key={`${file.id}:${initial}`} courseId={scope.courseId} resourceId={file.id} initial={initial}>
      {(passage, index) => <Original key={index} {...scope} turns={turns} target={{ resourceId: file.id, index }}
        passage={passage} language={language} onLanguage={setLanguage} />}
    </PassageReader>
  </section>;
}
