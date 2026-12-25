import Link from "next/link";
import { useState } from "react";
import { CalendarCheck2, CheckCheck, Clock3, Pencil, Plus, Target } from "lucide-react";
import { Empty, PageHeader } from "@/components/ui";
import { addDays, dayKey, duration, formatDate, today } from "@/lib/dates";
import { useHub } from "@/lib/store";
import { DateNav, Metric, percent, Progress, Tag } from "./shared";
import { weekSummary } from "./week";

export function Planner() {
  const { t, data, open, save } = useHub();
  const { timezone, locale, weeklyGoal } = data.profile;
  const now = today(timezone);
  const [selected, select] = useState(now);
  const [pending, setPending] = useState<Record<string,boolean>>({});
  const { days, byDay, byCourse, total, plans, completed } = weekSummary(data, selected);
  const completion = plans.length ? completed / plans.length * 100 : null;
  const day = (iso: string) => formatDate(iso,timezone,locale,{month:"short",day:"numeric"});
  const time = (iso: string) => formatDate(iso,timezone,locale,{hour:"2-digit",minute:"2-digit"});
  const courses = new Map(data.courses.map(c => [c.id,c]));
  async function toggle(id: string, checked: boolean) {
    setPending(current => ({...current,[id]:checked}));
    await save("plans",{id,status:checked ? "Completed" : "Not Started"}).catch(() => {});
    setPending(current => {
      const next = {...current};
      delete next[id];
      return next;
    });
  }
  return <div className="stack acad">
    <PageHeader title={t("Study Planner","学习计划")} subtitle={timezone}>
      <Link className="btn" href="/calendar?agent=plan">{t("Student Agent","学生 Agent")} ↗</Link>
      <button className="btn primary" onClick={() => open("plan",{date:selected})}>
        <Plus size={16}/>{t("Add plan","添加计划")}
      </button>
    </PageHeader>
    <div className="acad-toolbar">
      <h2>{day(days[0])} – {formatDate(days[6],timezone,locale)}</h2>
      <DateNav previous={() => select(addDays(selected,-7))} next={() => select(addDays(selected,7))} reset={() => select(now)}/>
    </div>
    <div className="acad-metrics">
      <Metric label={day(selected)} tone="peach" value={duration(byDay.get(selected) || 0,locale)} icon={Clock3}/>
      <Metric label={t("Weekly study","本周学习")} tone="mint" value={duration(total,locale)} icon={CalendarCheck2}/>
      <Metric label={t("Weekly goal","每周目标")} tone="lilac" value={duration(weeklyGoal*3600,locale)} icon={Target}/>
      <Metric label={t("Completion","计划完成率")} tone="blue" value={percent(completion)} icon={CheckCheck}/>
    </div>
    <div className="acad-week">
      {days.map(date => <button key={date} type="button" onClick={() => select(date)}
        className={date === selected ? "selected" : ""} aria-pressed={date === selected} aria-current={date === now ? "date" : undefined}>
        <small>{formatDate(date, timezone, locale,{weekday:"short"})}</small>
        <strong>{Number(date.slice(8))}</strong>
        <small>{duration(byDay.get(date) || 0,locale)}</small>
      </button>)}
    </div>
    <div className="acad-planner">
      <section className="panel stack">
        <div className="between">
          <h2>{t("Plans this week","本周计划")}</h2>
          <span className="muted">{completed} / {plans.length}</span>
        </div>
        {!plans.length ? <Empty icon={CalendarCheck2} title={t("No plans this week","本周暂无计划")}/> :
          <div className="acad-list">
            {plans.map(p => {
              const isDone = pending[p.id] ?? (p.status === "Completed");
              const course = courses.get(p.courseId);
              const startDay = dayKey(p.startAt,timezone);
              const endDay = dayKey(p.endAt,timezone);
              return <div className="acad-plan" key={p.id} id={p.id}>
                <input type="checkbox" aria-label={p.title} checked={isDone} disabled={pending[p.id] !== undefined}
                  onChange={e => void toggle(p.id,e.target.checked)}/>
                <div>
                  <div className="acad-wrap">
                    <strong style={{ textDecoration:isDone ? "line-through" : "none" }}>{p.title}</strong>
                    <Tag value={p.type} tone={p.type === "Review" ? "peach" : p.type === "Weekly Goal" ? "lilac" : "blue"}/>
                  </div>
                  {course && p.type==="Review" && <Link className="acad-link" href={"/ai-learning?tab=exam&course="+course.id}>{t("Start practice","开始练习")} ↗</Link>}
                  {p.sourceKey?.startsWith("assignment:") && data.assignments.some(a=>"assignment:"+a.id===p.sourceKey) &&
                    <Link className="acad-link" href={"/assignments/"+p.sourceKey.slice(11)}>{t("Open assignment","打开作业")} ↗</Link>}
                  {p.description && <p className="acad-pre">{p.description}</p>}
                  <div className={`acad-hint ${startDay <= selected && endDay >= selected ? "active-date" : ""}`}>
                    {course && <Link className="acad-link" href={`/courses/${course.id}`}>{course.code} · </Link>}
                    {day(p.startAt)} {time(p.startAt)} – {startDay !== endDay && day(p.endAt)} {time(p.endAt)}
                  </div>
                </div>
                <button className="icon-btn" title={t("Edit plan","编辑计划")} onClick={() => open("plan",{id:p.id})}><Pencil size={15}/></button>
              </div>;
            })}
          </div>}
      </section>
      <section className="panel stack">
        <h2>{t("Study by course","各科学习时长")}</h2>
        {byCourse.size ? Array.from(byCourse).sort((a,b) => b[1] - a[1]).map(([id,seconds]) => <div key={id}>
          <div className="between"><span>{courses.get(id)?.code || t("No course","未关联课程")}</span><span>{duration(seconds,locale)}</span></div>
          <Progress value={seconds * 100 / total} tone="lilac"/>
        </div>) : <p className="muted">{t("No study sessions this week","本周暂无学习记录")}</p>}
      </section>
    </div>
  </div>;
}
