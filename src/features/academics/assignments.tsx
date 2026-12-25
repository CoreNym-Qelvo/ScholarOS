import Link from "next/link";
import { useState } from "react";
import {
  ArrowDownWideNarrow, ArrowUpWideNarrow, CalendarDays, Check, ClipboardList, Columns3,
  Download, GripVertical, List, Pencil, Plus, RotateCcw,
} from "lucide-react";
import { Empty, PageHeader } from "@/components/ui";
import { useHub } from "@/lib/store";
import { formatDate } from "@/lib/dates";
import { isDone } from "@/lib/metrics";
import { assignmentStatuses, type Assignment } from "@/lib/model";
import { AcademicCalendar } from "./calendar";
import { Back, CourseFilter, options, percent, SearchBox, Tabs, Tag, term } from "./shared";

const dateFormat: Intl.DateTimeFormatOptions = { day:"numeric", month:"short", year:"numeric", hour:"numeric", minute:"2-digit" };
export const isOverdue = (item: Assignment) => !isDone(item) && Date.parse(item.dueDate) < Date.now();
const byDueDate = (a: Assignment, b: Assignment) => Date.parse(a.dueDate) - Date.parse(b.dueDate);
function classroomStateLabel(state: string, t: (en: string, zh: string) => string) {
  switch (state) {
    case "TURNED_IN": return t("Turned in", "已提交");
    case "RETURNED": return t("Returned", "已批改");
    case "CREATED": return t("Draft", "草稿");
    case "RECLAIMED_BY_STUDENT": return t("Reclaimed", "已取回");
    default: return t("Not started", "未开始");
  }
}
function classroomSummary(item: Assignment, t: (en: string, zh: string) => string) {
  if (!item.classroom) return "";
  const grade = item.classroom.assignedGrade;
  const max = item.classroom.maxPoints;
  return [classroomStateLabel(item.classroom.state, t),
    ...(grade != null ? [`${grade}${max != null ? "/" + max : ""}`] : []),
    ...(item.classroom.late ? [t("Late", "迟交")] : [])].join(" · ");
}
function ClassroomHint({ item }: { item: Assignment }) {
  const { t } = useHub();
  if (!item.classroom) return null;
  return <div className="acad-hint">{t("Google Classroom", "Google 课堂")} · {classroomSummary(item, t)}</div>;
}

function useChangeStatus() {
  const { t, save, open, ask } = useHub();
  return async (item: Assignment, status: string) => {
    if (status === "Graded" && item.score === null) {
      open("score",{id:item.id});
      return;
    }
    if (item.score !== null && status !== "Graded" && !await ask(t(
      "Changing the status will clear the recorded score. Continue?", "更改状态将清除已录入的分数，继续吗？"
    ))) return;
    await save("assignments", { id:item.id, status }).catch(() => {});
  };
}

function StatusPicker({ item }: { item: Assignment }) {
  const { t } = useHub();
  const changeStatus = useChangeStatus();
  const [busy, setBusy] = useState(false);
  async function change(status: string) {
    setBusy(true);
    try {
      await changeStatus(item,status);
    } finally {
      setBusy(false);
    }
  }
  return <div className="acad-status">
    <Tag value={isOverdue(item) ? "Overdue" : item.status}/>
    <select value={item.status} aria-label={t(`Status: ${item.title}`,`状态：${item.title}`)} disabled={busy}
      onChange={e => change(e.target.value)}>{options(t,assignmentStatuses)}</select>
  </div>;
}

function EditButton({ item }: { item: Assignment }) {
  const { t, open } = useHub();
  return <button type="button" title={t("Edit assignment", "编辑作业")} className="icon-btn"
    onClick={() => open("assignment",{id:item.id})}><Pencil size={15}/></button>;
}

function AssignmentList({ items, single }: { items: Assignment[]; single: boolean }) {
  const { data, t } = useHub();
  const courseCodes = new Map(data.courses.map(c => [c.id, c.code]));
  return <div className="panel acad-table-wrap">
    <table className="acad-table acad-assignments">
      <thead><tr>
        <th>{t("Assignment", "作业")}</th>
        {!single && <th>{t("Course", "课程")}</th>}
        <th>{t("Due date", "截止时间")}</th>
        <th>{t("Priority", "优先级")}</th>
        <th>{t("Status", "状态")}</th>
        <th>{t("Score", "得分")}</th>
        <th aria-label={t("Edit", "编辑")}></th>
      </tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td className="acad-title">
          <Link className="acad-link" href={`/assignments/${item.id}`}>{item.title}</Link>
          <div className="acad-hint">{term(t,item.type)}</div>
          <ClassroomHint item={item}/>
        </td>
        {!single && <td><Link className="acad-link" href={`/courses/${item.courseId}`}>{courseCodes.get(item.courseId)}</Link></td>}
        <td className={isOverdue(item) ? "acad-warn" : ""}>
          {formatDate(item.dueDate,data.profile.timezone,data.profile.locale,dateFormat)}
        </td>
        <td><Tag value={item.priority}/></td>
        <td><StatusPicker item={item}/></td>
        <td>{item.score == null ? "\u2013" : `${item.score}/${item.maxScore}`}</td>
        <td><EditButton item={item}/></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Kanban({ items }: { items: Assignment[] }) {
  const { t, data } = useHub();
  const changeStatus = useChangeStatus();
  const [over, setOver] = useState("");
  function drop(id: string, status: Assignment["status"]) {
    setOver("");
    const item = items.find(a => a.id === id);
    if (!item || item.status === status) return;
    void changeStatus(item,status);
  }
  return <div className="acad-kanban">
    {assignmentStatuses.map(status => {
      const column = items.filter(a => a.status === status);
      return <section key={status} className={over === status ? "drop-target" : ""}
        onDrop={e => { e.preventDefault(); drop(e.dataTransfer.getData("text/plain"), status); }}
        onDragOver={e => { e.preventDefault(); setOver(status); }}>
        <div className="between"><h3>{term(t,status)}</h3><span className="muted">{column.length}</span></div>
        {column.map(item => <article key={item.id} draggable onDragEnd={() => setOver("")}
          onDragStart={e => {e.dataTransfer.setData("text/plain",item.id); e.dataTransfer.effectAllowed = "move";}}>
          <div className="between">
            <div className="row muted"><GripVertical size={14}/>{data.courses.find(c => c.id === item.courseId)?.code}</div>
            <EditButton item={item}/>
          </div>
          <Link className="acad-link" href={`/assignments/${item.id}`}>{item.title}</Link>
          <div className={isOverdue(item) ? "acad-warn" : "muted"}>
            {formatDate(item.dueDate,data.profile.timezone,data.profile.locale,dateFormat)}
          </div>
          <div className="acad-wrap"><Tag value={item.priority}/><StatusPicker item={item}/></div>
        </article>)}
      </section>;
    })}
  </div>;
}

export function Assignments({ courseId }: { courseId?: string }) {
  const { t, data, open } = useHub();
  const [course, setCourse] = useState(courseId || "");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [desc, setDesc] = useState(false);
  const [view, setView] = useState("list");
  const items = data.assignments.filter(a =>
    (!course || a.courseId === course) && (!status || (status === "Overdue" ? isOverdue(a) : a.status === status)) &&
    `${a.title} ${a.type} ${a.description}`.toLowerCase().includes(search.trim().toLowerCase())
  ).sort((a,b) => byDueDate(a,b) * (desc ? -1 : 1));
  const action = <button className="btn primary" onClick={() => open("assignment",{courseId:course})}>
    <Plus size={16}/>{t("Add assignment","添加作业")}
  </button>;
  const sortLabel = desc ? t("Latest first","最晚优先") : t("Earliest first","最早优先");
  return <div className="acad stack">
    {!courseId && <PageHeader title={t("Assignments","作业")}>{action}</PageHeader>}
    <div className="acad-toolbar">
      <div className="acad-filter">
        <SearchBox value={search} onChange={setSearch} label={t("Search assignments","搜索作业")}/>
        {!courseId && <CourseFilter value={course} onChange={setCourse}/>}
        <select value={status} onChange={e => setStatus(e.target.value)} aria-label={t("Status","状态")}>
          <option value="">{t("All statuses","全部状态")}</option>
          {options(t,[...assignmentStatuses,"Overdue"])}
        </select>
        {view !== "calendar" && <button className="icon-btn" aria-label={sortLabel} title={sortLabel} onClick={() => setDesc(!desc)}>
          {desc ? <ArrowDownWideNarrow size={18}/> : <ArrowUpWideNarrow size={18}/>}
        </button>}
      </div>
      <Tabs active={view} onSelect={setView} items={[
        ["list",t("List","列表"),List], ["board",t("Board","看板"),Columns3], ["calendar",t("Calendar","日历"),CalendarDays],
      ]}/>
      {courseId && action}
    </div>
    {view === "calendar" ? <AcademicCalendar courseId={course} assignments={items}/> :
      !items.length ? <Empty icon={ClipboardList} title={data.assignments.length ? t("No matching assignments","没有符合条件的作业") : t("No assignments yet","暂无作业")}/> :
      view === "board" ? <Kanban items={items}/> : <AssignmentList items={items} single={!!courseId}/>}
  </div>;
}

export function AssignmentDetail({ id }: { id: string }) {
  const { t, open, data, save } = useHub();
  const item = data.assignments.find(a => a.id === id);
  const back = <Back href="/assignments">{t("Assignments","作业")}</Back>;
  if (!item) return <div className="stack">{back}<Empty title={t("Assignment not found","找不到这项作业")}/></div>;
  const course = data.courses.find(c => c.id === item.courseId);
  const file = data.resources.find(r => r.id === item.attachmentId);
  const date = (iso: string) => formatDate(iso,data.profile.timezone,data.profile.locale,dateFormat);
  return <div className="acad stack">
    {back}
    <PageHeader title={item.title} subtitle={term(t,item.type)}>
      {["Exam","Quiz"].includes(item.type) && <Link className="btn" href={"/ai-learning?tab=exam&course="+item.courseId}>{t("Mock exam","模拟考试")}</Link>}
      <Link className="btn" href={"/calendar?agent=work&course="+item.courseId}>{t("Plan coursework","安排课程作业")}</Link>
      <button className="btn" onClick={() => open("assignment",{id})}><Pencil size={15}/>{t("Edit","编辑")}</button>
      {item.status !== "Graded" && <button className="btn primary" onClick={() =>
        void save("assignments",{id,status:isDone(item) ? "In Progress" : "Submitted"}).catch(() => {})}>
        {isDone(item) ? <RotateCcw size={16}/> : <Check size={16}/>}
        {isDone(item) ? t("Reopen", "重新打开") : t("Mark submitted", "标记已提交")}
      </button>}
    </PageHeader>
    <div className="panel stack">
      <div className="acad-wrap"><StatusPicker item={item}/><Tag value={item.priority}/></div>
      <dl className="acad-data">
        <div><dt>{t("Course","课程")}</dt><dd><Link className="acad-link" href={`/courses/${item.courseId}`}>{course?.code} · {course?.name}</Link></dd></div>
        <div><dt>{t("Due","截止时间")}</dt><dd className={isOverdue(item) ? "acad-warn" : ""}>{date(item.dueDate)}</dd></div>
        <div><dt>{t("Submitted at","提交时间")}</dt><dd>{item.submittedAt ? date(item.submittedAt) : "\u2013"}</dd></div>
        <div><dt>{t("Score","得分")}</dt><dd>{item.score ?? "\u2013"} / {item.maxScore} {item.estimated && <Tag value="Estimated"/>}</dd></div>
        <div><dt>{t("Weight","权重")}</dt><dd>{percent(item.weight)}</dd></div>
        {item.classroom && <>
          <div><dt>{t("Classroom submission","课堂提交")}</dt><dd>{classroomStateLabel(item.classroom.state, t)}{item.classroom.late ? ` · ${t("Late","迟交")}` : ""}</dd></div>
          <div><dt>{t("Classroom grade","课堂成绩")}</dt><dd>{item.classroom.assignedGrade == null
            ? t("Not graded","尚未给分")
            : `${item.classroom.assignedGrade}${item.classroom.maxPoints != null ? ` / ${item.classroom.maxPoints}` : ""}`}</dd></div>
        </>}
      </dl>
    </div>
    <section className="panel stack">
      <h2>{t("Description","描述")}</h2>
      <p className="acad-pre">{item.description || t("No description","暂无描述")}</p>
      {file && <a href={`/api/uploads/${file.id}`} className="row acad-link" download><Download size={16}/>{file.title}</a>}
    </section>
    <section className="panel stack">
      <h2>{t("Teacher feedback","教师反馈")}</h2>
      <p className="acad-pre">{item.feedback || t("No feedback yet","暂无反馈")}</p>
    </section>
  </div>;
}
