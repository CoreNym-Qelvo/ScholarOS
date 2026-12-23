import {useSearchParams} from "next/navigation";
import { useState } from "react";
import { BookOpen, CheckCircle2, Circle, CircleDashed, MessageSquare, Search, TriangleAlert } from "lucide-react";
import { Empty } from "@/components/ui";
import { conceptStatuses, type Concept } from "@/lib/assistant";
import { useHub } from "@/lib/store";
import { Prose } from "../learning/common";
import { Citation, type CourseScope, useCourseRequest } from "./shared";

const stateIcons = { "Not Started": Circle, Learning: CircleDashed, Mastered: CheckCircle2 };

function groups(items: Concept[], key: "chapter" | "section") {
  const byTitle = new Map<string, Concept[]>();
  for (const item of items) {
    const title = item[key] || (key === "chapter" ? item.source.title : "");
    if (!byTitle.has(title)) byTitle.set(title, []);
    byTitle.get(title)!.push(item);
  }
  return Array.from(byTitle);
}

export function Tree({ courseId, concepts, onUpdate, onSource, onAsk, onRead }: CourseScope & {
  concepts: Concept[]; onAsk: (id: string) => void; onRead: (item: Concept["source"]) => void;
}) {
  const { t, toast } = useHub();
  const request = useCourseRequest(courseId);
  const [query, setQuery] = useState("");
  const params=useSearchParams();
  const [selected, setSelected] = useState(params.get("concept")??"");
  const [busy, setBusy] = useState(false);
  const kinds = {
    concept: t("Key concept", "核心知识点"), definition: t("Definition", "定义"), formula: t("Formula", "公式"),
    example: t("Example", "例题"), term: t("Term", "术语"),
  };
  const states = { "Not Started": t("Not started", "未开始"), Learning: t("Learning", "学习中"), Mastered: t("Mastered", "已掌握") };
  const search = query.trim().toLowerCase();
  const matched = search ? concepts.filter(item => [
    item.chapter, item.section, item.title, item.detail, item.source.title, kinds[item.kind],
  ].join(" ").toLowerCase().includes(search)) : concepts;
  const current = matched.find(item => item.id === selected) || matched[0];
  const related = current ? concepts.filter(item => current.related.includes(item.id)) : [];
  const mastered = concepts.filter(item => item.status === "Mastered").length;
  async function changeStatus(item: Concept, status: Concept["status"]) {
    if (busy || status === item.status) return;
    setBusy(true);
    try {
      await request("status", { conceptId: item.id, status });
      await onUpdate();
    } catch (error) {
      if (error instanceof Error) toast(error.message);
    } finally { setBusy(false); }
  }
  function nodes(items: Concept[]) {
    return items.map(item => {
      const Status = stateIcons[item.status];
      return <button key={item.id} type="button" className="assistant-node" onClick={() => setSelected(item.id)}
        aria-current={current.id === item.id} title={`${item.title} · ${states[item.status]}`}>
        <Status size={15} data-status={item.status} aria-label={states[item.status]} />
        <span>{item.title}</span>
        {item.incomplete && <TriangleAlert size={14} className="assistant-warning" aria-label={t("Incomplete", "内容不完整")} />}
      </button>;
    });
  }
  return <section className="panel assistant-split assistant-tree">
    <aside className="stack">
      <label className="learn-search"><Search size={16} />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)}
          aria-label={t("Search concepts", "搜索知识点")} placeholder={t("Search concepts", "搜索知识点")} />
      </label>
      <div className="assistant-branches" key={search}>
        {groups(matched, "chapter").map(([chapter, items]) => <details key={chapter} open>
          <summary>{chapter}<small className="muted">{items.length}</small></summary>
          <div>{groups(items, "section").map(([section, leaves]) => section ? <details key={section} open>
            <summary>{section}</summary>
            <div>{nodes(leaves)}</div>
          </details> : <div key="">{nodes(leaves)}</div>)}</div>
        </details>)}
      </div>
      <div className="assistant-mastery">
        <small className="muted">{t(`${mastered} / ${concepts.length} mastered`, `已掌握 ${mastered} / ${concepts.length}`)}</small>
        <progress max={concepts.length} value={mastered} className="learn-progress" aria-label={t("Mastery", "掌握进度")} />
      </div>
    </aside>
    {current ? <article key={current.id} className="stack assistant-concept">
      <div>
        <div className="subtle">{[current.chapter, current.section, kinds[current.kind]].filter(Boolean).join(" · ")}</div>
        <h2>{current.title}</h2>
      </div>
      <div className="tabs" role="group" aria-label={t("Learning status", "学习状态")}>
        {conceptStatuses.map(status => {
          const Icon = stateIcons[status];
          return <button key={status} type="button" aria-pressed={status === current.status}
            className={status === current.status ? "active" : ""} disabled={busy} onClick={() => void changeStatus(current, status)}>
            <Icon data-status={status} size={14} />{states[status]}
          </button>;
        })}
      </div>
      {current.incomplete && <div className="row assistant-warning"><TriangleAlert size={16} />
        {t("Incomplete source. Check the original text.", "资料内容不完整，请核对原文。")}
      </div>}
      <Prose>{current.detail}</Prose>
      <div className="assistant-evidence">
        <Citation source={current.source} onSource={onSource} />
        {current.source.quote && <blockquote className="learn-original">{current.source.quote}</blockquote>}
      </div>
      {!!related.length && <div>
        <h3>{t("Related concepts", "关联知识点")}</h3>
        <div className="actions">
          {related.map(item => <button key={item.id} type="button" className="learn-source"
            onClick={() => { setQuery(""); setSelected(item.id); }}>{item.title}</button>)}
        </div>
      </div>}
      <div className="actions">
        <button type="button" className="btn primary" onClick={() => onAsk(current.id)}>
          <MessageSquare size={16} />{t("Ask AI Tutor", "询问 AI 导师")}
        </button>
        <button type="button" className="btn" onClick={() => onRead(current.source)}>
          <BookOpen size={16} />{t("Beginner mode", "初学者模式")}
        </button>
      </div>
    </article> : <Empty title={t("No matching concepts", "未找到匹配的知识点")} />}
  </section>;
}
