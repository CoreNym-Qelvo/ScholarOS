import { useCallback, useEffect, useState, type ReactNode } from "react";
import { BookOpen, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import type { Passage, Source } from "@/lib/assistant";
import type { Locale } from "@/lib/language";
import { api, useHub } from "@/lib/store";
import { IconButton } from "../learning/common";

export type CourseScope = {
  courseId: string;
  onUpdate: () => Promise<void>;
  onSource: (source: Source) => void;
};

export function useCourseRequest(courseId: string) {
  const { user } = useHub();
  return useCallback(<T,>(action: string, params: object = {}) =>
    api<T>(`assistant/${action}`, { ...params, courseId }, "POST", user.id), [courseId, user.id]);
}

export function useAIEnabled() {
  const { data: { profile }, aiAvailable } = useHub();
  return aiAvailable && profile.aiEnabled && profile.aiDocuments;
}

export function Language({ value, onChange, disabled }: {
  value: Locale; onChange: (locale: Locale) => void; disabled?: boolean;
}) {
  const { t } = useHub();
  return <div className="tabs assistant-language" role="group" aria-label={t("Explanation language", "讲解语言")}>
    {(["zh", "en"] as const).map(lang => <button key={lang} type="button" lang={lang} disabled={disabled}
      className={value === lang ? "active" : ""} aria-pressed={value === lang} onClick={() => onChange(lang)}>
      {lang === "zh" ? "中文" : "English"}
    </button>)}
  </div>;
}

export function Busy({ children }: { children: ReactNode }) {
  return <div className="row subtle" role="status"><LoaderCircle className="learn-spin" size={16} />{children}</div>;
}

export function locationText(source: string, locale: Locale) {
  if (locale !== "zh") return source;
  return source.replace(/\b(Page|Slide|Paragraph|Image|Line) (\d+)\b/g, (_, unit: string, n: string) =>
    unit === "Page" ? `第 ${n} 页` : unit === "Paragraph" ? `第 ${n} 段` : unit === "Line" ? `第 ${n} 行` :
      unit === "Slide" ? `第 ${n} 张幻灯片` : `图片 ${n}`);
}

export function Citation({ source, onSource, number }: {
  source: Source; onSource: CourseScope["onSource"]; number?: number;
}) {
  const { data, t } = useHub();
  const file = data.resources.find(item => item.id === source.resourceId);
  const label = [file?.title || source.title, source.chapter, locationText(source.location, data.profile.locale)]
    .filter(Boolean).join(" · ");
  if (!file) return <small className="muted">{label} · {t("Source unavailable", "来源不可用")}</small>;
  return <button type="button" className="assistant-citation" onClick={() => onSource(source)}>
    {number ? `[${number}]` : <BookOpen size={15} />}<span>{label}</span>
  </button>;
}

export function PassageReader({ courseId, resourceId, initial, children }: {
  courseId: string; resourceId: string; initial: number; children: (passage: Passage, index: number) => ReactNode;
}) {
  const { data, t } = useHub();
  const request = useCourseRequest(courseId);
  const [passages, setPassages] = useState<Passage[]>();
  const [index, setIndex] = useState(initial);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    request<Passage[]>("preview", { resourceId }).then(rows => {
      if (active) setPassages(rows);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [request, resourceId, attempt]);
  if (error) return <div className="actions">
    <p className="learn-error" role="alert">{error}</p>
    <button className="btn small" type="button" onClick={() => { setError(""); setAttempt(n => n + 1); }}>
      <RefreshCw size={14} />{t("Retry", "重试")}
    </button>
  </div>;
  if (!passages) return <Busy>{t("Loading text…", "正在读取原文…")}</Busy>;
  if (!passages.length) return <p className="muted">{t("No extracted text yet.", "尚未提取到原文。")}</p>;
  const passage = passages[index];
  return <>
    <div className="row assistant-pagination">
      <IconButton icon={ChevronLeft} disabled={index <= 0 || !passage} label={t("Previous passage", "上一段")}
        onClick={() => setIndex(n => n - 1)} />
      <select aria-label={t("Passage", "段落")} value={passage ? index : ""} onChange={e => setIndex(Number(e.target.value))}>
        {!passage && <option value="" disabled>{t("Source changed", "来源已更新")}</option>}
        {passages.map((item, i) => <option key={i} value={i}>
          {i + 1} / {passages.length} · {locationText(item.source, data.profile.locale)} · {item.text.slice(0, 48)}
        </option>)}
      </select>
      <IconButton icon={ChevronRight} disabled={index >= passages.length - 1 || !passage} label={t("Next passage", "下一段")}
        onClick={() => setIndex(n => n + 1)} />
    </div>
    {passage ? children(passage, index) : <p role="alert" className="learn-error">
      {t("The original passage is no longer available.", "原引用段落已不可用。")}
    </p>}
  </>;
}
