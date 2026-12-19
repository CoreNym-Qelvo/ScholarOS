import { useEffect, useRef, useState } from "react";
import { BookOpen, MessageSquare, Send, Trash2 } from "lucide-react";
import { Empty, Tip } from "@/components/ui";
import type { Concept, Turn } from "@/lib/assistant";
import type { Locale } from "@/lib/language";
import { useHub } from "@/lib/store";
import { IconButton, Prose } from "../learning/common";
import { Busy, Citation, Language, type CourseScope, useAIEnabled, useCourseRequest } from "./shared";

function Exchange({ turn, onSource }: { turn: Turn; onSource: CourseScope["onSource"] }) {
  const { t } = useHub();
  return <article className="assistant-exchange">
    <div className="learn-message user">
      <strong>{t("You", "你")}</strong>
      <div className="learn-original">{turn.question}</div>
    </div>
    <div className="learn-message assistant">
      <strong>{t("AI Tutor", "AI 导师")}</strong>
      {!turn.sources.length && <span className="assistant-warning">
        {t("No supporting passage found in the course materials.", "当前课程资料中未找到相关依据。")}
      </span>}
      <Prose>{turn.answer}</Prose>
      {!!turn.sources.length && <div className="assistant-evidence">
        {turn.sources.map((source, i) => <Citation key={i} number={i + 1} source={source} onSource={onSource} />)}
      </div>}
      {turn.additional && <div className="assistant-extra">
        <h3>{t("Additional explanation", "补充解释")}</h3>
        <Prose>{turn.additional}</Prose>
      </div>}
    </div>
  </article>;
}

type ConversationProps = CourseScope & {
  language: Locale;
  conceptId: string;
  turns: Turn[];
  source?: { resourceId: string; index: number; text: string };
  suggested?: { text: string };
};

export function Conversation({ courseId, language, conceptId, turns, source, suggested, onSource, onUpdate }: ConversationProps) {
  const { t, ask } = useHub();
  const request = useCourseRequest(courseId);
  const enabled = useAIEnabled();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"ask" | "clear">();
  const [error, setError] = useState("");
  const [replies, setReplies] = useState<Turn[]>([]);
  const transcript = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stored = turns.filter(turn => turn.conceptId === conceptId);
  const history = [...stored, ...replies.filter(reply => !stored.some(turn => turn.id === reply.id))];
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [history.length, busy]);
  useEffect(() => {
    if (!suggested) return;
    setQuestion(suggested.text);
    input.current?.focus();
  }, [suggested]);
  async function submit() {
    if (!enabled || busy || !question.trim()) return;
    setError("");
    setBusy("ask");
    try {
      // Passage threads are identified by their source on the server; conceptId stays a real concept id.
      const reply = await request<Turn>("ask", {
        conceptId: source ? "" : conceptId, language, question: question.trim(), source,
      });
      setReplies(prev => prev.some(turn => turn.id === reply.id) ? prev : [...prev, reply]);
      setQuestion("");
      await onUpdate();
    } catch (e) {
      if (e instanceof Error) setError(e.message);
    } finally { setBusy(undefined); }
  }
  async function clear() {
    if (!await ask(t("Delete all messages for this topic?", "删除当前话题的全部对话吗？"))) return;
    setBusy("clear");
    setError("");
    try {
      await request("clear", { conceptId });
      setReplies([]);
      await onUpdate();
    } catch (e) {
      if (e instanceof Error) setError(e.message);
    } finally { setBusy(undefined); }
  }
  const placeholder = source ? t("Ask about a word or sentence…", "针对单词或句子继续提问…") :
    conceptId ? t("Ask about this concept…", "针对该知识点提问…") : t("Ask about your course materials…", "针对课程资料提问…");
  return <>
    {(!source || history.length > 0 || busy) && <div ref={transcript}
      className={source ? "assistant-followups" : "learn-transcript assistant-transcript"} aria-live="polite">
      {!history.length && !busy && <Empty icon={MessageSquare}
        title={conceptId ? t("Questions about this concept", "知识点问答") : t("Course discussion", "课程问答")} />}
      {history.map(turn => <Exchange key={turn.id} turn={turn} onSource={onSource} />)}
      {busy === "ask" && <div className="stack">
        {question && <div className="learn-original">{question}</div>}
        <Busy>{t("Checking the course materials…", "正在查阅课程资料…")}</Busy>
      </div>}
    </div>}
    {error && <p role="alert" className="learn-error">{error}</p>}
    <form className="learn-composer" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <textarea ref={input} required rows={3} maxLength={4000} disabled={!!busy} placeholder={placeholder}
        aria-label={t("Question", "问题")} value={question} onChange={e => setQuestion(e.target.value)}
        onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }} />
      <Tip label={t("Send", "发送")}>
        <button type="submit" className="btn primary" disabled={!enabled || !!busy || !question.trim()}
          aria-label={t("Send", "发送")}><Send size={17} /></button>
      </Tip>
    </form>
    {!source && history.length > 0 && <div className="actions">
      <IconButton label={t("Clear conversation", "清空对话")} icon={Trash2} disabled={!!busy} onClick={() => void clear()} />
    </div>}
  </>;
}

export function Tutor({ concepts, turns, topic, setTopic, ...scope }: CourseScope & {
  concepts: Concept[]; turns: Turn[]; topic: string; setTopic: (id: string) => void;
}) {
  const { t, data: { profile } } = useHub();
  const [language, setLanguage] = useState<Locale>(profile.aiLanguage === "Chinese Explanation" ? "zh" : profile.locale);
  const selected = concepts.find(item => item.id === topic);
  return <section className="panel stack">
    <div className="assistant-tutor-tools">
      <div className="row">
        <BookOpen size={17} className="muted" />
        <select aria-label={t("Topic", "话题")} value={selected?.id || ""} onChange={e => setTopic(e.target.value)}>
          <option value="">{t("All course materials", "全部课程资料")}</option>
          {concepts.map(item => <option key={item.id} value={item.id}>
            {[item.chapter, item.section, item.title].filter(Boolean).join(" · ")}
          </option>)}
        </select>
      </div>
      <Language value={language} onChange={setLanguage} />
    </div>
    {selected && <Citation source={selected.source} onSource={scope.onSource} />}
    <Conversation key={selected?.id || "course"} {...scope} turns={turns} language={language} conceptId={selected?.id || ""} />
  </section>;
}
