"use client";

import { useMemo, useRef, useState } from "react";
import { useForm, type UseFormReturn } from "react-hook-form";
import { usePathname, useRouter } from "next/navigation";
import { BookOpen, Check, Plus, Trash2 } from "lucide-react";
import { Empty, Field, Modal } from "@/components/ui";
import { courseCatalog, coursePathway, courseSubjects, lookupCourse, matchesCourse } from "@/lib/course-catalog";
import { addDays, localInput, today, toUTC } from "@/lib/dates";
import { assignmentStatuses, assignmentTypes, codeKey, courseColors as colors, courseStatuses, eventTypes, gradeLevels, schemas, studyDifficulties, type State } from "@/lib/model";
import { useHub } from "@/lib/store";
import { courseDefaults } from "./course-defaults";
import { options, percent } from "./shared";
import "./academics.css";

const collections = {
  course: "courses", courseTemplate: "courseTemplates", assignment: "assignments", grade: "grades", calendar: "calendar", plan: "plans",
} as const;
type Kind = keyof typeof collections;
type Fields = Record<string, string>;
type Form = UseFormReturn<Fields>;
type Translate = (en: string, zh: string) => string;

function defaults(data: State, kind: Kind, id?: string, courseId?: string, date?: string, templateId?: string) {
  const tz = data.profile.timezone;
  const day = date?.slice(0, 10) || today(tz);
  const time = date?.slice(11, 16);
  const start = `${day}T${time || "09:00"}`;
  const end = new Date(Date.parse(`${start}:00Z`) + 3600000).toISOString().slice(0, 16);
  const values: Fields = {
    courseId: courseId || (kind === "assignment" || kind === "grade" ? data.courses[0]?.id || "" : ""),
    credits: "1", status: "Not Started", color: colors[data.courses.length % colors.length],
    type:"Assignment", priority:"Medium", maxScore:"100", weight:"0", estimated:"false",
    dueDate: `${day}T${time || "23:59"}`, startAt: start, endAt: end,
  };
  if (kind === "course") values.status = "In Progress";
  if (!id && (kind === "course" || kind === "courseTemplate")) {
    const template = templateId ? data.courseTemplates.find(item => item.id === templateId) : undefined;
    Object.assign(values,courseDefaults(data.profile,template));
  }
  if (kind === "grade") values.status = "Graded";
  if (kind === "calendar") { values.type = "Personal Event"; values.allDay = "false"; }
  if (kind === "plan") values.type = "Study";
  const current = data[collections[kind]].find(item => item.id === id);
  if (current) {
    for (const [key, value] of Object.entries(current)) {
      values[key] = value == null ? "" : ["dueDate","startAt","endAt","submittedAt","gradedAt"].includes(key)
        ? localInput(String(value), tz) : String(value);
    }
    if ("allDay" in current && current.allDay) {
      values.allDay = "true";
      values.startAt = current.allDay.start;
      values.endAt = current.allDay.end;
    }
  }
  return values;
}

function CourseFields({ form, template, autofill }: { form: Form; template: boolean; autofill: boolean }) {
  const { t, data } = useHub();
  const { register, watch, setValue } = form;
  const [current, code] = watch(["color", "code"]);
  const query = codeKey(code || "");
  const suggestions = useMemo(() => {
    const exact = lookupCourse(query);
    if (exact) return [exact];
    if (!query) return courseCatalog.slice(0, 60);
    return courseCatalog.filter(c => matchesCourse(c, query))
      .sort((a,b) => Number(b.code.startsWith(query)) - Number(a.code.startsWith(query))).slice(0, 60);
  }, [query]);
  const initial = useRef<Fields>({name:"", subject:"", gradeLevel:data.profile.currentGrade, credits:"1"});
  const previous = useRef(initial.current);
  function fillCourse(value: string) {
    if (!autofill) return;
    const entry = lookupCourse(value);
    const next = entry ? {
      name:entry.name, subject:entry.subject, gradeLevel:entry.gradeLevel, credits:String(entry.credits),
    } : initial.current;
    for (const key of ["name", "subject", "gradeLevel", "credits"] as const) {
      const old = form.getValues(key) || "";
      if (old === previous.current[key] && old !== next[key]) setValue(key, next[key]);
    }
    previous.current = next;
  }
  const schools = new Map<string, string>();
  for (const item of [...data.courses,...data.courseTemplates]) {
    if (item.school && (!schools.has(item.school) || item.schoolWebsite)) schools.set(item.school,item.schoolWebsite || "");
  }
  if (data.profile.schoolName) schools.set(data.profile.schoolName,data.profile.schoolWebsite);
  const previousSchool = useRef(form.getValues("school"));
  const initialWebsite = useRef(form.getValues("schoolWebsite"));
  return <>
    <Field label={t("Course code", "课程代码")}>
      <input {...register("code",{onChange:e=>fillCourse(e.target.value)})} list="acad-codes" autoFocus required maxLength={24} placeholder="ENG4U" />
      <datalist id="acad-codes">{suggestions.map(c => <option key={c.code} value={c.code}
        label={`${t(c.name, `${c.keywords.split(" ")[0]} · ${c.name}`)} · ${t(...coursePathway(c.code))}`}/>)}</datalist>
      {!query && <small className="muted">{t(`Search all ${courseCatalog.length} course codes.`,`可搜索全部 ${courseCatalog.length} 个课程代码。`)}</small>}
    </Field>
    <Field label={t("Course name", "课程名称")}><input {...register("name")} required maxLength={180} /></Field>
    <Field label={t("Subject", "学科")}>
      <select {...register("subject")}><option value="">{t("Select subject", "选择学科")}</option>{options(t, [...courseSubjects,"Other"])}</select>
    </Field>
    <Field label={t("Grade level", "年级")}>
      <select {...register("gradeLevel")}><option value="">{t("Unspecified", "未指定")}</option>
        {gradeLevels.map(n => <option key={n} value={n}>{t(`Grade ${n}`, `${n} 年级`)}</option>)}
        {options(t,["By level","Other"])}
      </select>
    </Field>
    <Field label={t("School", "学校")}>
      <input {...register("school",{onChange:e => {
        const school = e.target.value;
        if (school === previousSchool.current) return;
        const website = form.getValues("schoolWebsite");
        if (!website || website === initialWebsite.current) {
          initialWebsite.current = schools.get(school) || "";
          setValue("schoolWebsite",initialWebsite.current);
        }
        previousSchool.current = school;
      }})} required={template} maxLength={160} list="acad-schools"/>
      <datalist id="acad-schools">{Array.from(schools.keys(), school => <option key={school} value={school}/>)}</datalist>
    </Field>
    <Field label={t("School website","学校官网")}>
      <input {...register("schoolWebsite")} inputMode="url" placeholder="https://" maxLength={2048}/>
    </Field>
    <Field label={t("Credits", "学分")} full={template}><input {...register("credits")} type="number" min={0} max={30} step="any" required /></Field>
    {!template && <Field label={t("Target grade (%)", "目标成绩 (%)")}><input {...register("targetGrade")} type="number" min={0} max={100} step="any" /></Field>}
    <Field label={t("Start date", "开始日期")}><input {...register("startDate")} type="date" /></Field>
    <Field label={t("End date", "结束日期")}><input {...register("endDate")} type="date" /></Field>
    {!template && <>
      <Field label={t("Teacher", "任课老师")}><input {...register("teacher")} maxLength={160} /></Field>
      <Field label={t("Status", "状态")}><select {...register("status")}>{options(t, courseStatuses)}</select></Field>
      <div className="full acad-wrap">
        <div className="acad-hint">{t("Color", "颜色")}</div>
        <div className="acad-wrap acad-colors">
          {colors.map((color, i) => <button type="button" key={color} style={{ backgroundColor: color }}
            aria-pressed={color === current} onClick={() => setValue("color",color)}
            title={t(["Lilac","Mint","Peach","Sky","Rose","Lemon"][i], ["浅紫","薄荷","桃色","天蓝","玫瑰","柠黄"][i])}>
            {color === current && <Check size={14} />}
          </button>)}
        </div>
      </div>
    </>}
    <Field label={t("Course description","课程说明")} full><textarea {...register("description")} rows={2} maxLength={16000}/></Field>
    <Field label={t("Grading rules","评分规则")}><textarea {...register("gradingRules")} rows={3} maxLength={16000}/></Field>
    <Field label={t("Semester schedule","学期安排")}><textarea {...register("semesterSchedule")} rows={3} maxLength={16000}/></Field>
  </>;
}

function reserved(data: State, courseId: string, excludeId?: string) {
  return [...data.grades, ...data.assignments].reduce((sum, g) =>
    g.id !== excludeId && g.courseId === courseId ? sum + g.weight : sum, 0);
}

function AssessmentFields({ form, assignment }: { form: Form; assignment: boolean }) {
  const { t, data } = useHub();
  const { register, watch, setValue } = form;
  const [status, courseId, max, id, attachmentId] = watch(["status", "courseId", "maxScore", "id", "attachmentId"]);
  const remaining = Math.max(0, 100 - reserved(data,courseId,id));
  const graded = status === "Graded";
  return <>
    {assignment ? <>
      <Field label={t("Due date", "截止时间")}><input type="datetime-local" {...register("dueDate")} required /></Field>
      <Field label={t("Calendar visibility", "日历显示")}><select {...register("calendarHidden")}>
        <option value="false">{t("Show deadline", "显示截止时间")}</option>
        <option value="true">{t("Hide deadline", "隐藏截止时间")}</option>
      </select></Field>
      <Field label={t("Type", "类型")}><select {...register("type")}>{options(t, assignmentTypes)}</select></Field>
      <Field label={t("Priority", "优先级")}><select {...register("priority")}>{options(t, ["Low","Medium","High"])}</select></Field>
      <Field label={t("Study difficulty", "学习难度")}><select {...register("difficulty")}>
        <option value="">{t("Use priority", "按优先级估算")}</option>{options(t, studyDifficulties)}
      </select></Field>
      <Field label={t("Study time (minutes)", "预计学习时间（分钟）")}>
        <input type="number" min={15} max={1440} placeholder={t("Estimate automatically", "自动估算")} {...register("studyMinutes")}/>
      </Field>
    </> : <Field label={t("Category", "分类")}><input {...register("category")} maxLength={160} list="acad-categories" />
      <datalist id="acad-categories">{options(t, assignmentTypes)}</datalist>
    </Field>}
    <Field label={t("Status", "状态")}>
      <select {...register("status", { onChange: e => { if (e.target.value !== "Graded") setValue("score",""); } })}>
        {options(t, assignment ? assignmentStatuses : ["Ungraded", "Graded"])}
      </select>
    </Field>
    <Field label={t("Maximum score", "满分")}><input type="number" min={0} max={1e7} step="any" required {...register("maxScore")} /></Field>
    <Field label={t("Score", "得分")}>
      <input type="number" min={0} max={max} step="any" required={graded}
        {...register("score", { onChange:e => { if (e.target.value !== "") setValue("status", "Graded"); } })}/>
    </Field>
    <Field label={t(`Weight (%) · ${percent(remaining)} available`, `权重 (%) · 剩余 ${percent(remaining)}`)}>
      <input type="number" min={0} max={100} step="any" required {...register("weight")} />
    </Field>
    <Field label={t("Grade type", "成绩类型")}>
      <select {...register("estimated")}>
        <option value="false">{t("Official", "正式")}</option><option value="true">{t("Estimated", "预估")}</option>
      </select>
    </Field>
    {assignment && <>
      <Field label={t("Description", "描述")} full><textarea rows={2} {...register("description")} maxLength={16000}/></Field>
      <Field label={t("Teacher feedback", "教师反馈")} full><textarea {...register("feedback")} rows={2} maxLength={16000}/></Field>
      <Field label={t("Attachment", "附件")}>
        <select {...register("attachmentId")}>
          <option value="">{t("No attachment", "无附件")}</option>
          {data.resources.filter(r => !r.courseId || r.courseId === courseId || r.id === attachmentId)
            .map(r => <option value={r.id} key={r.id}>{r.title}</option>)}
        </select>
      </Field>
      <Field label={t("Upload file", "上传文件")}>
        <input name="attachment" type="file" accept=".pdf,.docx,.pptx,.txt,.md,.markdown,.jpg,.jpeg,.png,.webp"/>
      </Field>
    </>}
  </>;
}

function ScheduleFields({ form, plan }: { form: Form; plan: boolean }) {
  const { t } = useHub();
  const { register, watch, setValue } = form;
  const allDay = !plan && watch("allDay") === "true";
  return <>
    <Field label={t("Type","类型")} full={!plan}>
      <select {...register("type", {onChange:e => {
        if (!plan || !watch("startAt")) return;
        const day = watch("startAt").slice(0,10);
        if (e.target.value === "Weekly Goal") setValue("endAt", `${addDays(day,6)}T23:59`);
      }})}>
        {options(t, plan ? ["Study", "Review", "Weekly Goal"] : eventTypes)}
      </select>
    </Field>
    {plan && <Field label={t("Status", "状态")}><select {...register("status")}>{options(t,["Not Started","Completed"])}</select></Field>}
    {!plan && <label className="row"><input type="checkbox" checked={allDay} onChange={e => {
      const start = watch("startAt").slice(0,10), end = watch("endAt").slice(0,10);
      if (!start || !end) return;
      setValue("allDay", e.target.checked ? "true" : "false");
      setValue("startAt", e.target.checked ? start : `${start}T09:00`);
      setValue("endAt", e.target.checked ? end > start ? end : addDays(start,1) : `${end}T10:00`);
    }}/>{t("All day", "全天")}</label>}
    <Field label={t("Starts", "开始")}>
      <input type={allDay ? "date" : "datetime-local"} required {...register("startAt")} value={watch("startAt")}/>
    </Field>
    <Field label={allDay ? t("End date (exclusive)", "结束日期（不含当天）") : t("Ends", "结束")}>
      <input type={allDay ? "date" : "datetime-local"} required {...register("endAt")} value={watch("endAt")} min={watch("startAt")} />
    </Field>
    <Field label={plan ? t("Study objective", "学习目标") : t("Description", "描述")} full>
      <textarea rows={3} {...register("description")} maxLength={16000}/>
    </Field>
  </>;
}

function parseForm(kind: Kind, fields: Fields, data: State, t: Translate) {
  const values: Record<string, unknown> = {...fields};
  const tz = data.profile.timezone;
  for (const key of ["targetGrade","score","credits","maxScore","weight"]) {
    values[key] = fields[key] ? Number(fields[key]) : null;
  }
  values.estimated = fields.estimated === "true";
  if (kind === "assignment") {
    values.difficulty = fields.difficulty || null;
    values.studyMinutes = fields.studyMinutes ? Number(fields.studyMinutes) : null;
    values.calendarHidden = fields.calendarHidden === "true";
  }
  const allDay = kind === "calendar" && fields.allDay === "true";
  if (kind === "calendar") values.allDay = allDay ? { start:fields.startAt, end:fields.endAt } : null;
  delete values.completedAt;
  const times = kind === "calendar" || kind === "plan" ? ["startAt", "endAt"]
    : kind === "assignment" ? ["dueDate"] : [];
  for (const key of times) {
    const time = allDay && fields[key] ? `${fields[key]}T00:00` : fields[key];
    values[key] = time ? toUTC(time,tz) : null;
    if (time && !allDay && localInput(String(values[key]),tz) !== time) throw new Error(t("Invalid local time.", "当前时区内的时间无效。"));
  }
  if (kind === "assignment" || kind === "grade") {
    if (reserved(data, fields.courseId, fields.id) + Number(values.weight) > 100.0000001) {
      throw new Error(t("The total weight for this course exceeds 100%.","这门课程的总权重超过 100%。"));
    }
    if (fields.status !== "Graded") values.score = null;
    delete values.submittedAt;
    delete values.gradedAt;
  }
  const parsed = schemas[collections[kind]].safeParse(values);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    if (field === "schoolWebsite") throw new Error(t(
      "Enter a valid school website starting with http:// or https://.","请输入以 http:// 或 https:// 开头的有效学校官网地址。"));
    if (field === "school") throw new Error(t("Enter the school name.","请填写学校名称。"));
    if (field === "name") throw new Error(t("Enter the course name.","请填写课程名称。"));
    if (field === "code") throw new Error(t("Enter the course code.","请填写课程代码。"));
    if (field === "title") throw new Error(t("Enter a title.","请填写标题。"));
    if (field === "startDate" || field === "endDate" || (!field && (kind === "course" || kind === "courseTemplate"))) {
      throw new Error(t("The end date cannot be before the start date.","结束日期不能早于开始日期。"));
    }
    if (field === "maxScore" || field === "score" || (!field && (kind === "grade" || kind === "assignment"))) {
      throw new Error(t("Check the score and maximum.","请检查得分和满分。"));
    }
    throw new Error(t(issue.message,field ? "请检查填写的内容。" : "结束时间必须晚于开始时间。"));
  }
  return parsed.data;
}

function AcademicForm({ kind, id, date, courseId, templateId }: {
  kind: Kind; id?: string; date?: string; courseId?: string; templateId?: string;
}) {
  const { t, data, open, close, save, remove, upload, dialog } = useHub();
  const router = useRouter();
  const pathname = usePathname();
  const values = defaults(data, kind, id, courseId, date, templateId);
  if (dialog?.kind === "score") values.status = "Graded";
  const form = useForm<Fields>({ defaultValues: values });
  const formRef = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const busy = form.formState.isSubmitting || deleting;
  const assessment = kind === "grade" || kind === "assignment";
  const collection = collections[kind];
  const title = {
    course: id ? t("Edit course","编辑课程") : t("Add course","添加课程"),
    courseTemplate: id ? t("Edit template","编辑模板") : t("Add template","添加模板"),
    assignment: id ? t("Edit assignment","编辑作业") : t("Add assignment","添加作业"),
    grade: id ? t("Edit assessment","编辑评分项目") : t("Add assessment","添加评分项目"),
    calendar: id ? t("Edit event","编辑日程") : t("Add event","添加日程"),
    plan: id ? t("Edit plan","编辑计划") : t("Add plan","添加计划"),
  }[kind];
  async function onSave(fields: Fields) {
    setError("");
    try {
      const values = parseForm(kind,fields,data,t);
      const file = formRef.current?.querySelector<HTMLInputElement>('input[name="attachment"]')?.files?.[0];
      if (file && "attachmentId" in values) {
        setProgress(0);
        const resource = await upload(file,{ courseId:fields.courseId, title:file.name, category:"Assignments" },setProgress);
        values.attachmentId = resource.id;
        form.setValue("attachmentId",resource.id);
        const input = formRef.current?.querySelector<HTMLInputElement>('input[name="attachment"]');
        if (input) input.value = "";
      }
      await save(collection, { ...values, id });
      close();
      if (kind === "course" && templateId && pathname === "/courses") router.replace("/courses");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Unable to save.", "无法保存。"));
    } finally {
      setProgress(null);
    }
  }
  async function onDelete() {
    if (!id) return;
    setDeleting(true);
    try {
      const msg = kind === "course" ? t("Delete this course and all its assignments and grades? Other records will be unlinked.",
        "删除课程及其全部作业和成绩？其他记录将解除与该课程的关联。") : kind === "courseTemplate" ?
        t("Delete this template? Existing courses will stay unchanged.","确认删除此模板？已有课程会保留原来的信息。") : undefined;
      if (await remove(collection,id,msg)) {
        close();
        if (pathname === `/${collection}/${id}`) router.replace(`/${collection}`);
      }
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setDeleting(false);
    }
  }
  return <Modal title={title} wide onClose={() => { if (!busy) close(); }}>
    {assessment && !data.courses.length ? <Empty title={t("Add a course first","请先添加课程")} icon={BookOpen}>
      <button className="btn primary" onClick={() => open("course")}><Plus size={16}/>{t("Add course","添加课程")}</button>
    </Empty> : <form className="acad-form stack" onSubmit={form.handleSubmit(onSave)} ref={formRef}>
      <div className="form-grid">
        {kind === "course" || kind === "courseTemplate" ? <CourseFields form={form} template={kind === "courseTemplate"} autofill={!id && !templateId}/> : <>
          <Field label={kind === "grade" ? t("Assessment name", "项目名称") : t("Title", "标题")}>
            <input {...form.register("title")} autoFocus required maxLength={180} />
          </Field>
          <Field label={t("Course","课程")}>
            <select {...form.register("courseId")} required={assessment}>
              {!assessment && <option value="">{t("No course","不关联课程")}</option>}
              {data.courses.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </Field>
          {assessment ? <AssessmentFields form={form} assignment={kind === "assignment"} />
            : <ScheduleFields form={form} plan={kind === "plan"} />}
        </>}
      </div>
      {progress !== null && <progress value={progress} max={100}/>}
      {error && <p className="acad-err" role="alert">{error}</p>}
      <div className="actions">
        {id && <button type="button" className="icon-btn acad-delete" disabled={busy} title={t("Delete","删除")} onClick={onDelete}><Trash2 size={16}/></button>}
        <button type="button" className="btn" disabled={busy} onClick={close}>{t("Cancel","取消")}</button>
        <button className="btn primary" type="submit" disabled={busy}>{busy ? t("Saving...","保存中...") : id ? t("Save changes","保存修改") : title}</button>
      </div>
    </form>}
  </Modal>;
}

export function AcademicDialogs() {
  const { dialog } = useHub();
  if (dialog?.kind === "score") return <AcademicForm key={`score-${dialog.id}`} kind="assignment" id={dialog.id}/>;
  if (!dialog || !Object.hasOwn(collections, dialog.kind)) return null;
  return <AcademicForm key={`${dialog.kind}-${dialog.id}-${dialog.templateId}`} {...dialog} kind={dialog.kind as Kind}/>;
}
