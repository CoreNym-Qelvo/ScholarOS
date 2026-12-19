import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, LoaderCircle, Sparkles, type LucideIcon } from "lucide-react";
import Markdown from "react-markdown";
import { Field, Modal, Tip } from "@/components/ui";
import { useHub } from "@/lib/store";
import { querySchema, type Mode, type TutorQuery, type TutorResult } from "@/lib/tutor";
import type { Message, Note, Resource, State } from "@/lib/model";

const labels: Record<string, string> = {
  "General Tutor": "通用辅导", "Document Tutor": "文档问答", Explain: "内容讲解", Vocabulary: "词汇",
  Quiz: "练习题", Summary: "摘要", "Key points": "知识点", Flashcards: "复习卡片", "Review notes": "复习笔记",
  Reading: "阅读", "Writing feedback": "写作反馈", "Grammar correction": "语法纠错",
  "Vocabulary suggestions": "用词建议", "Sentence structure": "句式分析",
  "Beginner English": "基础英语", "Standard English": "标准英语", "Chinese Explanation": "中文讲解",
  Textbooks: "教材", "Lecture Notes": "课堂笔记", "Course Materials": "课程资料",
  Assignments: "作业", "Reference Documents": "参考资料", Other: "其他",
  "AI is not configured on this server.": "服务器尚未配置 AI。",
  "Enable AI in Settings to continue.": "请先在设置中启用 AI。",
  "Enable document sharing in AI Settings first.": "请先在 AI 设置中开启文档共享。",
  "No readable text found. Try a text-based file or an image.": "无法读取正文，请选择文字文档或图片。",
  "This document cannot be read. Try a shorter, unencrypted file.": "无法读取文档，请尝试较短的未加密文件。",
  "The AI provider could not process this request.": "AI 服务无法处理此请求。",
  "The AI service interrupted the response.": "AI 服务中断了回答，请重试。",
  "The AI service returned an incomplete response.": "AI 返回的回答不完整，请重试。",
  "The response was too long. Ask a shorter question.": "回答过长，请缩短问题后重试。",
  "The requested material or conversation is unavailable for this course.": "当前课程中没有可用的对应资料或对话。",
  "Select a document or note first.": "请先选择资料或笔记。",
  "AI is unavailable. Try again.": "AI 暂时不可用，请重试。",
};

export function useLabel() {
  const { t } = useHub();
  return (value: string) => t(value, Object.hasOwn(labels, value) ? labels[value] : value);
}

export function IconButton({ icon: Icon, label, onClick, active = false, disabled = false }: {
  icon: LucideIcon; label: string; onClick: () => void; active?: boolean; disabled?: boolean;
}) {
  return <Tip label={label}><button className={`icon-btn${active ? " learn-active" : ""}`} type="button"
    aria-label={label} disabled={disabled} onClick={onClick}>
    <Icon size={17} fill={active ? "currentColor" : "none"} />
  </button></Tip>;
}

export function Courses({ value, onChange, empty, disabled }: {
  value: string; onChange: (v: string) => void; empty?: string; disabled?: boolean;
}) {
  const { t, data } = useHub();
  return <select value={value} onChange={e => onChange(e.target.value)} disabled={disabled} aria-label={t("Course", "课程")}>
    <option value="">{empty ?? t("No course", "不关联课程")}</option>
    {data.courses.map(c => <option value={c.id} key={c.id}>{c.code} · {c.name}</option>)}
  </select>;
}

export function Options({ items }: { items: readonly string[] }) {
  const label = useLabel();
  return items.map(item => <option value={item} key={item}>{label(item)}</option>);
}

export function useAssistant() {
  const { t, user } = useHub();
  const label = useLabel();
  const [delta, setDelta] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const stop = () => active.current?.abort();
  useEffect(() => stop, []);

  async function ask(input: TutorQuery) {
    if (active.current) return;
    const parsed = querySchema.safeParse(input);
    if (!parsed.success) {
      setError(t("Check the question and selected material.", "请检查问题和所选资料。"));
      return;
    }
    const action = input.mode === "Summary" ? "summarize" : input.mode === "Quiz" ? "quiz" : "chat";
    const controller = new AbortController();
    active.current = controller;
    setDelta("");
    setError("");
    setBusy(true);
    try {
      const response = await fetch(`/api/ai/${action}`, {
        method: "POST", headers: { "content-type": "application/json", "X-OSSD-Workspace": user.id },
        body: JSON.stringify(parsed.data), signal: controller.signal,
      });
      if (response.status === 401) location.replace("/login");
      if (!response.ok) throw new Error((await response.json()).error);
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) throw new Error("AI is unavailable. Try again.");
        const lines = (buffer + value).split("\n");
        buffer = lines.pop()!;
        for (const line of lines) {
          if (!line) continue;
          const event = JSON.parse(line);
          if (event.error) throw new Error(event.error);
          if (event.result) return event.result as TutorResult;
          if (event.delta) setDelta(text => text + event.delta);
        }
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      const message = e instanceof Error ? e.message : "";
      setError(label(Object.hasOwn(labels, message) ? message : "AI is unavailable. Try again."));
    } finally {
      active.current = null;
      setBusy(false);
      setDelta("");
    }
  }
  return { ask, stop, error, busy, delta };
}

export function AccessNotice({ documents }: { documents?: boolean }) {
  const { t, data: { profile }, aiAvailable } = useHub();
  if (aiAvailable && profile.aiEnabled && (!documents || profile.aiDocuments)) return null;
  const reason = !aiAvailable ? t("AI is not configured on this server.", "服务器尚未配置 AI。")
    : !profile.aiEnabled ? t("AI is off.", "AI 已关闭。") : t("Document sharing is off.", "文档共享已关闭。");
  return <Link className="learn-consent" href="/settings?tab=ai">
    <Sparkles size={15} /><span><span>{reason}</span>{" "}<u>{t("Open AI settings", "打开 AI 设置")}</u></span>
  </Link>;
}

export function AiStatus({ ai }: { ai: ReturnType<typeof useAssistant> }) {
  const { t } = useHub();
  if (ai.error) return <p role="alert" className="learn-error">{ai.error}</p>;
  if (!ai.busy) return null;
  return <div className="stack" role="status" aria-label={t("Generating answer", "正在生成回答")}>
    {ai.delta && <div className="learn-prose">{ai.delta}</div>}
    <div className="between"><LoaderCircle size={17} className="learn-spin" />
      <button className="btn small" type="button" onClick={ai.stop}>{t("Stop", "停止")}</button></div>
  </div>;
}

export function Prose({ children }: { children: string }) {
  return <div className="learn-prose">
    <Markdown skipHtml components={{ img: () => null, a: ({ children }) => <>{children}</> }}>{children}</Markdown>
  </div>;
}

type Citation = Message["citations"][number];

function locationLabel(location: string, locale: string) {
  if (locale !== "zh") return location;
  const match = /^(Page|Paragraph|Slide|Image) (\d+)$/.exec(location);
  if (!match) return location;
  const [, kind, number] = match;
  if (kind === "Page") return `第 ${number} 页`;
  if (kind === "Paragraph") return `第 ${number} 段`;
  if (kind === "Slide") return `第 ${number} 张幻灯片`;
  return `图片 ${number}`;
}

function sourceExists(data: State, item: Citation) {
  return item.noteId ? data.notes.some(n => n.id === item.noteId) : data.resources.some(r => r.id === item.resourceId);
}

function sourceHref(item: Citation) {
  if (item.noteId) return `/notes#${item.noteId}`;
  const page = item.location.match(/^Page (\d+)$/)?.[1];
  return `/api/uploads/${item.resourceId}${page ? `#page=${page}` : ""}`;
}

export function Citations({ items }: { items: Message["citations"] }) {
  const { t, open, data } = useHub();
  if (!items.length) return null;
  return <div className="learn-tools">
    {items.map((item, i) => {
      const label = `[${i + 1}] ${item.title} · ${locationLabel(item.location, data.profile.locale)}`;
      if (!sourceExists(data, item)) return <span className="learn-meta learn-wrap" key={i}>
        {label} · {t("Source unavailable", "来源已不可用")}
      </span>;
      return item.noteId ?
        <button type="button" key={i} className="learn-source" title={t("Open note", "打开笔记")}
          onClick={() => open("note", { id: item.noteId })}>{label}</button> :
        <a key={i} target="_blank" rel="noopener noreferrer" className="learn-source"
          href={sourceHref(item)}>{label}</a>;
    })}
  </div>;
}

export function AssistantDialog({ item, onClose }: { item: Resource | Note; onClose: () => void }) {
  const { t, data, save, toast, aiAvailable } = useHub();
  const { profile } = data;
  const label = useLabel();
  const ai = useAssistant();
  const [mode, setMode] = useState<Mode>("Summary");
  const [answer, setAnswer] = useState<TutorResult>();
  const [saving, setSaving] = useState(false);
  const note = "content" in item;
  const canSave = !!answer?.citations.length && answer.citations.every(c => sourceExists(data, c));
  async function generate() {
    setAnswer(undefined);
    setAnswer(await ai.ask({
      mode, courseId: item.courseId, ...(note ? { noteId: item.id } : { resourceId: item.id }),
      prompt: `Create ${mode.toLowerCase()} from the provided material.`, persist: false,
    }));
  }
  async function store() {
    if (!answer || !canSave || saving) return;
    setSaving(true);
    try {
      const sources = answer.citations.map((c, i) => {
        const title = c.title.replace(/\s+/g, " ").replace(/[\\[\]`*_<>]/g, "\\$&");
        return `[${i + 1}] [${title} · ${locationLabel(c.location, profile.locale)}](${sourceHref(c)})`;
      }).join("\n\n");
      await save("notes", {
        title: `${label(mode)} · ${item.title}`.slice(0, 180), courseId: item.courseId,
        chapter: note ? item.chapter : "", parentId: note ? item.id : "", tags: item.tags,
        content: [answer.content, sources].filter(Boolean).join("\n\n---\n\n"),
      });
      toast(t("Saved as a new note", "已另存为新笔记"));
      onClose();
    } catch { setSaving(false); }
  }
  return <Modal title={t("Study with AI", "AI 辅导")} onClose={onClose} wide>
    <div className="stack">
      <strong className="learn-wrap">{item.title}</strong>
      <AccessNotice documents />
      <Field label={t("Activity", "学习活动")}>
        <select value={mode} disabled={ai.busy || saving} onChange={e => { setMode(e.target.value as Mode); setAnswer(undefined); }}>
          <Options items={["Summary", "Key points", "Vocabulary", "Quiz", "Review notes", "Flashcards"]} />
        </select>
      </Field>
      <AiStatus ai={ai} />
      {answer && <><Prose>{answer.content}</Prose><Citations items={answer.citations} /></>}
      <div className="actions">
        <button type="button" className={`btn${answer ? "" : " primary"}`} onClick={generate}
          disabled={!aiAvailable || !profile.aiEnabled || !profile.aiDocuments || ai.busy || saving}>
          <Sparkles size={16} />{answer ? t("Regenerate", "重新生成") : t("Generate", "生成")}
        </button>
        {canSave && <button type="button" className="btn primary" disabled={saving} onClick={store}>
          <BookOpen size={16} />{t("Save as new note", "另存为新笔记")}
        </button>}
      </div>
    </div>
  </Modal>;
}

export function FormActions({ busy, children }: { busy: boolean; children: ReactNode }) {
  const { t, close } = useHub();
  return <div className="actions">
    <button type="button" className="btn" disabled={busy} onClick={close}>{t("Cancel", "取消")}</button>
    <button type="submit" className="btn primary" disabled={busy}>
      {busy && <LoaderCircle size={15} className="learn-spin" />}{children}
    </button>
  </div>;
}
