import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen, CalendarClock, CalendarRange, ChartNoAxesCombined, ClipboardCheck, Clock3, CopyPlus, LibraryBig, Pencil,
  BrainCircuit, Import, Plus, School, Target, Trash2,
} from "lucide-react";
import { Empty, Loading, PageHeader } from "@/components/ui";
import { matchesCourse } from "@/lib/course-catalog";
import { useHub } from "@/lib/store";
import { duration, formatDate } from "@/lib/dates";
import { gradeFor, isDone } from "@/lib/metrics";
import { codeKey, courseStatuses, gradeLevels, type Course, type CourseTemplate } from "@/lib/model";
import { AcademicProfile, SchoolWebsite } from "./academic-profile";
import { Assignments, isOverdue } from "./assignments";
import { CompletedCourseImport } from "./course-import";
import { Gradebook } from "./grades";
import { semesterSummaries } from "./semesters";
import { Back, Metric, options, percent, Progress, SearchBox, Tabs, Tag, term } from "./shared";

const CourseNotes = dynamic(() => import("@/features/learning").then(m => m.CourseNotes), { loading:Loading });
const CourseResources = dynamic(() => import("@/features/learning").then(m => m.CourseResources), { loading:Loading });

function useSemesterLabel(id: string) {
  const { data, t } = useHub();
  const index = data.profile.semesterPlan?.findIndex(s => s.courseIds.includes(id)) ?? -1;
  return index < 0 ? "" : t(`Semester ${index + 1}`,`第 ${index + 1} 学期`);
}

function useCourseInfo(courseId: string) {
  const { data } = useHub();
  const grade = gradeFor(data, courseId);
  const assignments = data.assignments.filter(a => a.courseId === courseId);
  const pending = assignments.filter(a => !isDone(a)).sort((a,b) => Date.parse(a.dueDate)-Date.parse(b.dueDate));
  const done = assignments.length - pending.length;
  const sessions = data.sessions.filter(s => s.status === "Completed" && s.courseId === courseId)
    .sort((a,b) => Date.parse(b.startedAt)-Date.parse(a.startedAt));
  const studied = sessions.reduce((sum,s) => sum + s.durationSeconds, 0);
  return { grade, pending, sessions, studied, done, total:assignments.length };
}

function CourseCard({ course }: { course: Course }) {
  const { t, data, open } = useHub();
  const { grade, pending } = useCourseInfo(course.id);
  const next = pending[0];
  const href = `/courses/${course.id}`;
  const metadata = [course.school,useSemesterLabel(course.id)].filter(Boolean).join(" · ");
  return <article className="acad-course panel">
    <header className="between" style={{ backgroundColor:course.color }}>
      <Link href={href} className="row"><BookOpen size={19}/>{course.code}</Link>
      <button type="button" className="icon-btn" title={t("Edit course","编辑课程")} onClick={() => open("course",{id:course.id})}>
        <Pencil size={15}/>
      </button>
    </header>
    <div className="stack">
      <div className="acad-wrap">
        <div className="acad-course-heading">
          <h2><Link href={href} className="acad-link">{course.name}</Link></h2>
          {metadata && <p className="acad-hint">{metadata}</p>}
        </div>
        <Tag value={course.status}/>
      </div>
      <div>
        <div className="between">
          <div className="acad-hint">{t("Current grade","当前成绩")}</div>
          <div className="acad-hint">{t("Target","目标")}</div>
        </div>
        <div className="between"><strong>{percent(grade)}</strong><strong>{percent(course.targetGrade)}</strong></div>
        <Progress value={grade ?? 0}/>
      </div>
      <div className="acad-next">
        <CalendarClock size={16}/>
        {next ? <Link className="acad-link" href={`/assignments/${next.id}`}>
          <div>{next.title}</div>
          <small className={isOverdue(next) ? "acad-warn" : "muted"}>{formatDate(next.dueDate,data.profile.timezone,data.profile.locale)}</small>
        </Link> : <span className="muted">{t("No pending assignments","没有待完成作业")}</span>}
      </div>
    </div>
  </article>;
}

function SchoolFilter({ schools, value, onChange }: {
  schools: string[]; value: string; onChange: (value: string) => void;
}) {
  const { t } = useHub();
  return <select value={value} onChange={e => onChange(e.target.value)} aria-label={t("School","学校")}>
    <option value="">{t("All schools","全部学校")}</option>
    {schools.map(school => <option key={school} value={school}>{school}</option>)}
  </select>;
}

function CourseOutline({ course }: { course: Course | CourseTemplate }) {
  const { t } = useHub();
  const fields = [
    [t("Course description","课程说明"),course.description],
    [t("Grading rules","评分规则"),course.gradingRules],
    [t("Semester schedule","学期安排"),course.semesterSchedule],
  ].filter(([,text]) => text?.trim());
  return fields.length ? <dl className="acad-outline">
    {fields.map(([label,text]) => <div key={label}><dt>{label}</dt><dd className="acad-pre">{text}</dd></div>)}
  </dl> : null;
}

function TemplateRow({ template }: { template: CourseTemplate }) {
  const { data, t, open, remove } = useHub();
  const { id, code, name, subject, gradeLevel, credits, school, schoolWebsite, startDate, endDate } = template;
  const date = (iso:string) => formatDate(iso,data.profile.timezone,data.profile.locale);
  const period = startDate && endDate ? `${date(startDate)} – ${date(endDate)}` :
    startDate ? t(`From ${date(startDate)}`,`${date(startDate)} 开始`) :
      endDate ? t(`Until ${date(endDate)}`,`${date(endDate)} 结束`) : "";
  const metadata = [
    term(t,subject), gradeLevels.some(g=>g===gradeLevel) ? t(`Grade ${gradeLevel}`,`${gradeLevel} 年级`) : term(t,gradeLevel),
    t(`${credits} ${credits === 1 ? "credit" : "credits"}`,`${credits} 学分`),period,
  ].filter(Boolean);
  return <article className="panel acad-template">
    <div className="acad-toolbar">
      <div className="acad-template-title">
        <div className="acad-wrap acad-hint"><School size={15}/><span>{school}</span><SchoolWebsite url={schoolWebsite}/></div>
        <h2>{code} · {name}</h2>
        <div className="acad-hint">{metadata.join(" · ")}</div>
      </div>
      <div className="actions">
        <button className="btn small" onClick={() => open("course",{templateId:id})}>
          <CopyPlus size={15}/>{t("Use template","使用模板")}
        </button>
        <button className="icon-btn" title={t("Edit template","编辑模板")} onClick={() => open("courseTemplate",{id})}>
          <Pencil size={15}/>
        </button>
        <button className="icon-btn" title={t("Delete template","删除模板")} onClick={() => void remove("courseTemplates",id,
          t(`Delete the ${code} template? Existing courses will stay unchanged.`,`确认删除 ${code} 模板？已有课程会保留原来的信息。`))}>
          <Trash2 size={15}/>
        </button>
      </div>
    </div>
    <CourseOutline course={template}/>
  </article>;
}

function CourseList({ templates }: { templates: boolean }) {
  const { t, data } = useHub();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [school, setSchool] = useState("");
  const all = templates ? data.courseTemplates : data.courses;
  const schools = Array.from(new Set(all.map(c => c.school).filter(Boolean))).sort();
  const selected = schools.includes(school) ? school : "";
  const query = search.trim().toLowerCase();
  const key = codeKey(query);
  const matches = (c: Course | CourseTemplate) => (!selected || c.school === selected) &&
    (matchesCourse(c,key) || [term(t,c.subject),c.description,"teacher" in c && c.teacher]
      .filter(Boolean).join(" ").toLowerCase().includes(query));
  const courses = templates ? [] : data.courses.filter(c => (!status || c.status === status) && matches(c));
  const library = templates ? data.courseTemplates.filter(matches).sort((a,b) =>
    a.school.localeCompare(b.school,data.profile.locale) || a.code.localeCompare(b.code,data.profile.locale)) : [];
  return <>
    <div className="acad-toolbar">
      <div className="acad-filter">
        <SearchBox value={search} onChange={setSearch} label={templates ? t("Search templates","搜索课程模板") : t("Search courses","搜索课程")}/>
        {!!schools.length && <SchoolFilter schools={schools} value={selected} onChange={setSchool}/>}
        {!templates && <select value={status} onChange={e => setStatus(e.target.value)} aria-label={t("Status","状态")}>
          <option value="">{t("All statuses","全部状态")}</option>
          {options(t,courseStatuses)}
        </select>}
      </div>
    </div>
    {templates ? library.length ? library.map(template => <TemplateRow key={template.id} template={template}/>) :
      <Empty icon={LibraryBig} title={all.length ? t("No matching templates","没有符合条件的课程模板") : t("No school templates yet","尚未添加学校课程模板")}/> :
      !courses.length ? <Empty icon={BookOpen} title={all.length ? t("No matching courses","没有符合条件的课程") : t("No courses yet","尚未添加课程")}/> :
      <div className="acad-courses">{courses.map(course => <CourseCard key={course.id} course={course}/>)}</div>}
  </>;
}

function SemesterPlan() {
  const { data,t } = useHub();
  const semesters = semesterSummaries(data.profile.semesterPlan,data.courses);
  if (!semesters.length) return <Empty icon={CalendarRange} title={t("No semester plan yet","尚未制定学期规划")}>
    <Link className="btn primary" href="/settings?tab=semesters"><Plus size={16}/>
      {data.profile.semesterDraft ? t("Continue semester draft","继续学期草稿") : t("Plan semesters","开始规划")}
    </Link>
  </Empty>;
  const tones = ["mint","lilac","blue","peach"] as const;
  return <div className="grid2 acad-semesters">
    {semesters.map(({semester,targetCredits,courses,selected,completed},i) =>
      <section key={semester} className="panel stack">
        <h2>{t(`Semester ${semester}`,`第 ${semester} 学期`)}</h2>
        <dl className="acad-data">
          <div><dt>{t("Target credits","目标学分")}</dt><dd>{targetCredits}</dd></div>
          <div><dt>{t("Selected credits","已选学分")}</dt><dd>{selected}</dd></div>
          <div><dt>{t("Completed credits","已完成学分")}</dt><dd>{completed}</dd></div>
        </dl>
        <Progress value={targetCredits > 0 ? completed*100/targetCredits : 0} tone={tones[i]}/>
        {courses.length ? <div className="acad-list">{courses.map(c =>
          <Link key={c.id} className="between acad-link" href={`/courses/${c.id}?from=semesters`}>
            <div>
              <strong>{c.code}</strong> · {c.name}
              <div className="acad-hint">{t(`${c.credits} ${c.credits === 1 ? "credit" : "credits"}`,`${c.credits} 学分`)}</div>
            </div>
            <Tag value={c.status}/>
          </Link>)}</div> : <p className="acad-hint">{t("No courses selected","暂未选课")}</p>}
      </section>)}
  </div>;
}

export function Courses() {
  const { t, data, open } = useHub();
  const [importOpen, setImportOpen] = useState(false);
  const router = useRouter();
  const tab = useSearchParams().get("tab");
  const current = tab === "templates" || tab === "semesters" ? tab : "courses";
  const templates = current === "templates";
  return <div className="acad stack acad-catalog">
    <PageHeader title={t("My Courses","我的课程")} subtitle={data.profile.semester}>
      {current === "courses" && <button className="btn" onClick={() => setImportOpen(true)}>
        <Import size={16}/>{t("Import completed courses","导入已修课程")}
      </button>}
      {current === "semesters" ? data.profile.semesterPlan && <Link className="btn primary" href="/settings?tab=semesters">
        <Pencil size={16}/>{t("Edit plan","编辑规划")}
      </Link> : <button className="btn primary" onClick={() => open(templates ? "courseTemplate" : "course")}>
        <Plus size={16}/>{templates ? t("Add template","添加模板") : t("Add course","添加课程")}
      </button>}
    </PageHeader>
    <AcademicProfile/>
    <Tabs items={[
      ["courses",t("Courses","课程"),BookOpen], ["semesters",t("Semester plan","学期规划"),CalendarRange],
      ["templates",t("School templates","学校课程模板"),LibraryBig],
    ]} active={current} onSelect={tab => router.replace(tab === "courses" ? "/courses" : `/courses?tab=${tab}`,{scroll:false})}/>
    {current === "semesters" ? <SemesterPlan/> : <CourseList templates={templates} key={current}/>}
    {importOpen && <CompletedCourseImport onClose={() => setImportOpen(false)}/>}
  </div>;
}

function Overview({ course }: { course: Course }) {
  const { t, data } = useHub();
  const { grade, done, total, studied, pending } = useCourseInfo(course.id);
  const date = (day: string) => day ? formatDate(day, data.profile.timezone,data.profile.locale) : "";
  const fields = [
    [t("Subject","学科"),term(t,course.subject)], [t("Grade level","年级"),term(t,course.gradeLevel)],
    [t("Credits","学分"),course.credits], [t("Teacher","教师"),course.teacher],
    [t("School","学校"),course.school], [t("Start date","开始日期"),date(course.startDate)], [t("End date","结束日期"),date(course.endDate)],
  ];
  return <>
    <div className="acad-metrics">
      <Metric label={t("Current grade","当前成绩")} value={percent(grade)} tone="mint" icon={ChartNoAxesCombined}/>
      <Metric label={t("Target grade","目标成绩")} value={percent(course.targetGrade)} tone="lilac" icon={Target}/>
      <Metric label={t("Assignments done","已完成作业")} value={`${done} / ${total}`} tone="peach" icon={ClipboardCheck}/>
      <Metric label={t("Study time","学习时间")} value={duration(studied,data.profile.locale)} tone="blue" icon={Clock3}/>
    </div>
    <section className="panel stack">
      <div className="between"><h2>{t("Course details","课程信息")}</h2><Tag value={course.status}/></div>
      <dl className="acad-data">
        {fields.map(([label,value]) => <div key={label}><dt>{label}</dt><dd>{value === "" ? "\u2013" : value}</dd></div>)}
        {course.schoolWebsite && <div>
          <dt>{t("School website","学校官网")}</dt>
          <dd><a className="acad-link" href={course.schoolWebsite} target="_blank" rel="noopener noreferrer">{course.schoolWebsite}</a></dd>
        </div>}
      </dl>
      <CourseOutline course={course}/>
    </section>
    <section className="panel stack">
      <h2>{t("Pending assignments","待完成作业")}</h2>
      {!pending.length ? <p className="muted">{t("No pending assignments","没有待完成作业")}</p> :
        <div className="acad-list">{pending.map(a => <Link href={`/assignments/${a.id}`} key={a.id} className="between acad-link">
          <div>{a.title}</div><small className={isOverdue(a) ? "acad-warn" : "muted"}>{date(a.dueDate)}</small>
        </Link>)}</div>}
    </section>
  </>;
}

function StudyHistory({ courseId }: { courseId: string }) {
  const { t, data } = useHub();
  const { sessions, studied } = useCourseInfo(courseId);
  return <section className="panel stack">
    <div className="between">
      <h2>{t("Study history","学习历史")}</h2>
      <span className="row"><Clock3 size={16}/>{duration(studied,data.profile.locale)}</span>
    </div>
    {sessions.length === 0 ? <Empty icon={Clock3} title={t("No study sessions yet","暂无学习记录")}/> :
      <div className="acad-list">{sessions.map(s => <Link key={s.id} href={`/study#${s.id}`} className="between acad-link">
        <div>
          <strong>{s.notes || (s.manual ? t("Manual entry","手动补录") : t("Study session","学习记录"))}</strong>
          <div className="acad-hint">{formatDate(s.startedAt,data.profile.timezone,data.profile.locale,{dateStyle:"medium",timeStyle:"short"})}</div>
        </div>
        <span>{duration(s.durationSeconds,data.profile.locale)}</span>
      </Link>)}</div>}
  </section>;
}

export function CourseDetail({ id }: { id: string }) {
  const { t, open, data } = useHub();
  const [tab, setTab] = useState("overview");
  const fromPlan = useSearchParams().get("from") === "semesters";
  const semester = useSemesterLabel(id);
  const course = data.courses.find(c => c.id === id);
  const back = fromPlan ? <Back href="/courses?tab=semesters">{t("Semester plan","学期规划")}</Back> :
    <Back href="/courses">{t("My Courses","我的课程")}</Back>;
  if (!course) return <div className="stack">{back}<Empty title={t("Course not found","找不到该课程")}/></div>;
  return <div className="acad stack">
    {back}
    <PageHeader title={course.name} subtitle={[course.code,semester].filter(Boolean).join(" · ")}>
      <Link className="btn" href={"/ai-learning?tab=exam&course="+course.id}>{t("Mock exam","模拟考试")}</Link>
      <Link className="btn" href={`/ai-learning?course=${course.id}`}><BrainCircuit size={16}/>{t("AI Learning","AI 学习")}</Link>
      <button className="btn" onClick={() => open("course",{id})}><Pencil size={15}/>{t("Edit course","编辑课程")}</button>
    </PageHeader>
    <Tabs active={tab} onSelect={setTab} items={[
      ["overview",t("Overview","概览")], ["assignments",t("Assignments","作业")], ["resources",t("Resources","资料")],
      ["grades",t("Grades","成绩")], ["notes",t("Notes","笔记")], ["history",t("Study history","学习历史")],
    ]}/>
    {tab === "overview" && <Overview course={course}/>}
    {tab === "assignments" && <Assignments courseId={id}/>}
    {tab === "resources" && <CourseResources courseId={id}/>}
    {tab === "grades" && <Gradebook courseId={id}/>}
    {tab === "notes" && <CourseNotes courseId={id}/>}
    {tab === "history" && <StudyHistory courseId={id}/>}
  </div>;
}
