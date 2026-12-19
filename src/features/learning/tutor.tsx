import { useEffect, useRef, useState } from "react";
import { MessageSquare, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { Empty, Field, PageHeader, Tip } from "@/components/ui";
import { useHub } from "@/lib/store";
import { profileSchema } from "@/lib/model";
import { modes, type Mode } from "@/lib/tutor";
import { AccessNotice, AiStatus, Citations, Courses, IconButton, Options, Prose, useAssistant } from "./common";

export default function Tutor() {
  const { t, data, remove, refresh, toast, aiAvailable } = useHub();
  const [course, setCourse] = useState("");
  const [conversation, setConversation] = useState("");
  const [source, setSource] = useState("");
  const [mode, setMode] = useState<Mode>("General Tutor");
  const [language, setLanguage] = useState(data.profile.aiLanguage);
  const [prompt, setPrompt] = useState("");
  const chat = useRef<HTMLDivElement>(null);
  const ai = useAssistant();
  const history = data.conversations.filter(c => c.courseId === course).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const messages = data.messages.filter(m => m.conversationId === conversation)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || Number(a.role === "assistant") - Number(b.role === "assistant"));
  const resources = data.resources.filter(r => r.courseId === course);
  const notes = data.notes.filter(n => n.courseId === course);
  const resourceId = resources.find(r => r.id === source)?.id;
  const noteId = notes.find(n => n.id === source)?.id;
  const canSubmit = aiAvailable && data.profile.aiEnabled && !ai.busy && !!prompt.trim()
    && (!source || data.profile.aiDocuments && !!(resourceId || noteId)) && (mode !== "Document Tutor" || !!source);
  useEffect(() => {
    if (chat.current) chat.current.scrollTop = chat.current.scrollHeight;
  }, [messages.length, conversation, ai.delta]);
  function changeConversation(id = "") {
    setConversation(id);
    const latest = data.messages.filter(m => m.conversationId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const material = [...notes, ...resources].find(item => item.id === latest?.materialId);
    setSource(data.profile.aiDocuments ? material?.id || "" : "");
    setPrompt("");
  }
  async function send() {
    if (!canSubmit) return;
    const result = await ai.ask({ mode, language, prompt, courseId: course, resourceId, noteId, conversationId: conversation });
    if (!result) return;
    try {
      await refresh();
      setConversation(result.conversationId);
      setPrompt("");
    } catch { toast(t("Saved. Refresh to load the conversation.", "已保存，请刷新后查看对话。")); }
  }
  return <>
    <PageHeader title={t("AI Tutor", "AI 导师")}>
      <button className="btn primary" type="button" disabled={ai.busy} onClick={() => changeConversation()}>
        <Plus size={16} />{t("New chat", "新建对话")}
      </button>
    </PageHeader>
    <div className="learn-chat">
      <aside className="stack">
        <Field label={t("Course", "课程")}>
          <Courses value={course} disabled={ai.busy} empty={t("General", "通用")} onChange={value => {
            setCourse(value);
            changeConversation();
          }} />
        </Field>
        <div className="learn-history">
          <strong>{t("Conversations", "对话记录")}</strong>
          {history.length ? history.map(c => <div key={c.id} className={`between${c.id === conversation ? " current" : ""}`}>
            <button type="button" className="learn-thread" title={c.title} disabled={ai.busy} onClick={() => changeConversation(c.id)}>
              <MessageSquare size={15} /><span>{c.title}</span>
            </button>
            <IconButton icon={Trash2} disabled={ai.busy} label={t("Delete conversation", "删除对话")} onClick={async () => {
              if (await remove("conversations", c.id) && c.id === conversation) changeConversation();
            }} />
          </div>) : <p className="muted">{t("No conversations yet", "暂无对话")}</p>}
        </div>
      </aside>
      <section className="panel stack">
        <div className="learn-tools">
          <select disabled={ai.busy} aria-label={t("Mode", "模式")} value={mode} onChange={e => setMode(e.target.value as Mode)}>
            <Options items={modes.slice(0, 9)} />
          </select>
          <select disabled={ai.busy} aria-label={t("Language", "解释语言")} value={language}
            onChange={e => setLanguage(e.target.value as typeof language)}>
            <Options items={profileSchema.shape.aiLanguage.removeDefault().options} />
          </select>
          <select disabled={ai.busy} aria-label={t("Source", "来源")} value={source} onChange={e => setSource(e.target.value)}>
            <option value="">{mode === "Document Tutor" ? t("Select material", "选择资料") : t("No source", "不引用资料")}</option>
            {!!resources.length && <optgroup label={t("Resources", "学习资料")}>
              {resources.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}
            </optgroup>}
            {!!notes.length && <optgroup label={t("Notes", "笔记")}>
              {notes.map(n => <option key={n.id} value={n.id}>{n.title}</option>)}
            </optgroup>}
          </select>
        </div>
        <div className="learn-transcript" ref={chat}>
          {!messages.length && !ai.busy && <Empty icon={Sparkles} title={t("What are you working on?", "你在学什么？")} />}
          {messages.map(m => <article key={m.id} className={`learn-message ${m.role}`}>
            <strong>{m.role === "assistant" ? t("AI Tutor", "AI 导师") : t("You", "你")}</strong>
            {m.role === "assistant" ? <Prose>{m.content}</Prose> : <div className="learn-original">{m.content}</div>}
            <Citations items={m.citations} />
            {!!m.tokens && <small className="muted learn-wrap">{m.model} · {t(`${m.tokens} ${m.tokens === 1 ? "token" : "tokens"}`, `${m.tokens} 个词元`)}</small>}
          </article>)}
          <AiStatus ai={ai} />
        </div>
        <AccessNotice documents={!!source || mode === "Document Tutor"} />
        <form className="learn-composer" onSubmit={e => { e.preventDefault(); void send(); }}>
          <textarea required rows={3} maxLength={16000} disabled={ai.busy} placeholder={t("Ask a question…", "提出问题…")}
            aria-label={t("Question", "问题")} value={prompt} onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }} />
          <Tip label={t("Send", "发送")}>
            <button className="btn primary" type="submit" disabled={!canSubmit} aria-label={t("Send", "发送")}>
              <Send size={17} />
            </button>
          </Tip>
        </form>
      </section>
    </div>
  </>;
}
