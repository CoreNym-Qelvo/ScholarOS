"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen, BookOpenCheck, CalendarCheck, ClipboardList, Files, FolderOpen, Languages,
  ListTree, MessageSquare, Plus, RefreshCw,
} from "lucide-react";
import { Empty, Loading, PageHeader } from "@/components/ui";
import type { AssistantView } from "@/lib/assistant";
import { useHub } from "@/lib/store";
import { AccessNotice } from "../learning/common";
import { Beginner } from "./beginner";
import { Materials, Preview, type PreviewTarget, type ReadTarget } from "./materials";
import { Practice } from "./practice";
import { useCourseRequest } from "./shared";
import { Tree } from "./tree";
import { Tutor } from "./tutor";
import "../learning/learning.css";
import "./assistant.css";

const tabs = [
  ["materials", Files, "Course materials", "课程资料"],
  ["tree", ListTree, "Knowledge tree", "知识树"],
  ["tutor", MessageSquare, "AI Tutor", "AI 导师"],
  ["beginner", Languages, "Beginner mode", "初学者模式"],
  ["exam", BookOpenCheck, "Exam prep", "考试备考"],
  ["quiz", ClipboardList, "Quiz center", "测试中心"],
  ["mistakes", BookOpenCheck, "Mistake book", "错题本"],
  ["review", CalendarCheck, "Smart review", "智能复习"],
] as const;
type Tab = typeof tabs[number][0];

function navigate(courseId: string, tab: Tab) {
  const params = new URLSearchParams({ course: courseId, tab });
  window.history.replaceState(null, "", `/ai-learning?${params}`);
}

function Workspace({ courseId, tab }: { courseId: string; tab: Tab }) {
  const { data, t } = useHub();
  const conceptId = useSearchParams().get("concept");
  const request = useCourseRequest(courseId);
  const [view, setView] = useState<AssistantView>();
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<PreviewTarget>();
  const [topic, setTopic] = useState("");
  const [target, setTarget] = useState<ReadTarget>();
  const generation = useRef(0);
  const navigation = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await request<AssistantView>("load");
      if (current !== generation.current) return;
      setView(result);
      setError("");
    } catch (e) {
      if (current === generation.current && e instanceof Error) setError(e.message);
    }
  }, [request]);
  useEffect(() => {
    void load();
    window.addEventListener("focus", load);
    return () => {
      generation.current++;
      window.removeEventListener("focus", load);
    };
  }, [load]);
  useEffect(() => {
    const nav = navigation.current;
    const active = nav?.querySelector<HTMLElement>(".active");
    if (nav && active && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    }
  }, [tab]);
  const files = data.resources.filter(file => file.courseId === courseId);
  const readable = new Set(view?.materials.filter(item => item.count > 0).map(item => item.resourceId));
  const extracted = files.filter(file => readable.has(file.id));
  const previewFile = files.find(file => file.id === preview?.resourceId);
  const scope = { courseId, onSource: setPreview, onUpdate: load };
  function read(source: ReadTarget) {
    setPreview(undefined);
    setTarget({ resourceId: source.resourceId, index: source.index });
    navigate(courseId, "beginner");
  }
  const noContent = <section className="panel">
    <Empty icon={tab === "tree" ? ListTree : BookOpen}
      title={tab === "tree" ? t("No concepts yet", "暂无知识点") : t("No readable passages yet", "暂无可阅读的原文")}>
      <button type="button" className="btn" onClick={() => navigate(courseId, "materials")}>
        <FolderOpen size={16} />{t("View materials", "查看资料")}
      </button>
    </Empty>
  </section>;
  return <>
    <nav ref={navigation} className="tabs assistant-tabs" aria-label={t("AI Learning", "AI 学习")}>
      {tabs.map(([key, Icon, en, zh]) => <button type="button" key={key} className={tab === key ? "active" : ""}
        aria-current={tab === key ? "page" : undefined} onClick={() => navigate(courseId, key)}>
        <Icon size={15} />{t(en, zh)}
      </button>)}
    </nav>
    {(tab === "materials" || tab === "tree" || tab === "tutor" || tab === "beginner") && <AccessNotice documents />}
    {error && <div className="actions">
      <p role="alert" className="learn-error">{error}</p>
      <button type="button" className="btn small" onClick={() => void load()}><RefreshCw size={15} />{t("Retry", "重试")}</button>
    </div>}
    {!view && !error && <Loading />}
    {view && <>
      <div hidden={tab !== "materials"}>
        <Materials courseId={courseId} files={files} materials={view.materials} onUpdate={load} onPreview={setPreview} />
      </div>
      {tab === "tree" && (view.concepts.length ?
        <Tree key={conceptId} {...scope} concepts={view.concepts} onRead={read} onAsk={id => { setTopic(id); navigate(courseId, "tutor"); }} /> :
        noContent)}
      {tab === "tutor" && (extracted.length || view.turns.length ?
        <Tutor {...scope} concepts={view.concepts} turns={view.turns} topic={topic} setTopic={setTopic} /> : noContent)}
      {tab === "beginner" && (extracted.length ?
        <Beginner {...scope} files={extracted} turns={view.turns} target={target} onChange={setTarget} /> : noContent)}
      {(tab === "exam" || tab === "quiz" || tab === "mistakes" || tab === "review") &&
        <Practice key={tab} {...scope} tab={tab} concepts={view.concepts} practice={view.practice} />}
      {preview && previewFile && <Preview key={`${preview.resourceId}:${preview.index}`} target={preview}
        file={previewFile} material={view.materials.find(item => item.resourceId === previewFile.id)}
        onClose={() => setPreview(undefined)} onRead={read} />}
    </>}
  </>;
}

export function Assistant() {
  const { data: { courses }, t, open } = useHub();
  const params = useSearchParams();
  const selected = params.get("course");
  const course = selected ? courses.find(item => item.id === selected) :
    courses.find(item => item.status === "In Progress") || courses[0];
  const tab = tabs.find(([key]) => key === params.get("tab"))?.[0] ?? "materials";
  return <div className="stack assistant-workspace">
    <PageHeader title={t("AI Learning Assistant", "AI 智能学习助手")}>
      {!!courses.length && <select aria-label={t("Course", "课程")} value={course?.id ?? ""}
        onChange={e => navigate(e.target.value, tab)}>
        {!course && <option value="" disabled>{t("Select a course", "选择课程")}</option>}
        {courses.map(item => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
      </select>}
    </PageHeader>
    {course ? <Workspace key={course.id} courseId={course.id} tab={tab} /> :
      <Empty icon={BookOpen} title={courses.length ? t("Course unavailable", "课程不可用") : t("No courses yet", "暂无课程")}>
        <button type="button" className="btn primary" onClick={() => open("course")}>
          <Plus size={16} />{t("Add course", "添加课程")}
        </button>
      </Empty>}
  </div>;
}
