"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Bell, BookOpen, CalendarRange, CheckCheck, ClipboardList, ExternalLink, GraduationCap, Pencil, Plus, Target } from "lucide-react";
import { Empty, Field, Loading, Modal, PageHeader } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import { schemas } from "@/lib/model";
import { addDays, formatDate, today } from "@/lib/dates";
import { literacyMethods, trackedGraduationRequirements } from "@/lib/graduation-policy";
import { AcademicProfile } from "./academics/academic-profile";
import { creditStatus, type Requirement, type Rule } from "./academics/requirements";
import { graduationCenter, graduationLabels } from "./academics/graduation-center";
import { GraduationAdvisor } from "./academics/graduation-advisor";
import { Metric, options, Progress, Tag, term } from "./academics/shared";
import "./academics/academics.css";

const number = (n: number) => +n.toFixed(4);

function EditRequirement({ row, rule, assigned, close }: {
  row: Requirement; rule: Rule; assigned: Map<string,string>; close: () => void;
}) {
  const { data, t, save, remove } = useHub();
  const [ids,setIds] = useState(row.courses.map(c => c.id));
  const [needsReview,setNeedsReview] = useState(row.status === "Needs Verification");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const selected = data.courses.filter(c => ids.includes(c.id));
  const earned = selected.reduce((n,c)=>n+(c.status === "Completed" ? c.credits : 0),0);
  const tracked = trackedGraduationRequirements(rule);
  const community = tracked.community?.requirement === row.name ? tracked.community : undefined;
  const literacy = tracked.literacy?.requirement === row.name;
  const online = tracked.online?.requirement === row.name ? tracked.online : undefined;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const amount = (key: string) => fields.get(key) ? Number(fields.get(key)) : null;
    const result = schemas.graduation.safeParse({
      ruleId:rule.id, requirementKey:row.name, courseIds:ids, notes:fields.get("notes"), verified:fields.has("verified"),
      communityHours:community ? amount("communityHours") : undefined,
      literacyMethod:literacy ? fields.get("literacyMethod") || null : undefined,
      onlineCredits:online ? amount("onlineCredits") : undefined,
      onlineOptOut:online ? fields.has("onlineOptOut") : undefined,
      status:row.required === null ? fields.get("status") : needsReview ? "Needs Verification" : creditStatus(selected,row.required),
    });
    if (!result.success) return setError(t(result.error.issues[0].message,"请检查课程和毕业要求。"));
    setBusy(true);
    try {
      await save("graduation",{...result.data,id:row.record?.id});
      close();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={t(row.name, graduationLabels[row.name] ?? row.name)} onClose={close}>
    <form className="stack" onSubmit={submit}>
      {community && <Field label={t("Approved community involvement hours", "学校认可的社区服务时数")}>
        <input name="communityHours" type="number" min={0} max={10000} step="any"
          defaultValue={row.record?.communityHours ?? ""} />
      </Field>}
      {literacy && <Field label={t("Literacy route", "读写能力完成方式")}>
        <select name="literacyMethod" defaultValue={row.record?.literacyMethod ?? (!row.record && row.status === "Completed" ? "OLC4O" : "")}>
          <option value="">{t("Select a route", "选择方式")}</option>
          {literacyMethods.map(method => <option key={method} value={method}>
            {method === "School-approved alternative" ? t(method, "学校认可的其他方式") : method}
          </option>)}
        </select>
      </Field>}
      {online && <>
        <Field label={t("Approved online learning credits", "学校认可的在线学习学分")}>
          <input name="onlineCredits" type="number" min={0} max={30} step="any"
            defaultValue={row.record?.onlineCredits ?? ""} />
        </Field>
        <label className="row"><input name="onlineOptOut" type="checkbox" defaultChecked={row.record?.onlineOptOut}/>
          {t("School has recorded an opt-out or exemption", "学校已登记退出或豁免")}
        </label>
      </>}
      {row.required === null ? <Field label={community || online ? t("School verification or recorded status","学校核实或已有状态") : t("Status","状态")}>
        <select name="status" defaultValue={row.status} onChange={e => setNeedsReview(e.target.value === "Needs Verification")}>
          {options(t,["Not Started","In Progress","Completed","Needs Verification"])}
        </select>
      </Field> : <>
        <div className="between"><strong>{t("Courses","课程")}</strong>
          <span>{number(earned)} / {row.required} {t("credits","学分")}</span>
        </div>
        <div className="acad-mapping">
          {data.courses.length ? data.courses.map(c => {
            const group = assigned.get(c.id);
            const blocked = !!group && group !== row.name;
            return <label key={c.id} className="row">
              <input type="checkbox" checked={ids.includes(c.id)} disabled={blocked}
                onChange={e => setIds(e.target.checked ? [...ids,c.id] : ids.filter(id => id !== c.id))}/>
              <span>{c.code} · {c.name}
                <small className="muted">{[c.school,blocked ? group : `${term(t,c.status)} · ${c.credits} ${t("credits","学分")}`].filter(Boolean).join(" · ")}</small>
              </span>
            </label>;
          }) : <p className="muted">{t("No courses yet","暂无课程")}</p>}
        </div>
        <label className="row">
          <input type="checkbox" checked={needsReview} onChange={e => setNeedsReview(e.target.checked)}/>
          {t("Needs verification","待核实")}
        </label>
      </>}
      <label className="row">
        <input type="checkbox" name="verified" defaultChecked={row.record?.verified} disabled={needsReview}/>
        {t("Checked with my school","已与学校核对")}
      </label>
      <Field label={t("Notes","备注")}>
        <textarea name="notes" defaultValue={row.record?.notes} maxLength={16000} rows={3}/>
      </Field>
      {error && <p role="alert" className="acad-warn">{error}</p>}
      <div className="actions">
        {row.record && <button type="button" className="btn danger" disabled={busy} onClick={async () => {
          if (await remove("graduation",row.record!.id)) close();
        }}>{t("Reset","重置")}</button>}
        <button type="button" className="btn" disabled={busy} onClick={close}>{t("Cancel","取消")}</button>
        <button className="btn primary" disabled={busy}>{t("Save changes","保存修改")}</button>
      </div>
    </form>
  </Modal>;
}

export default function Graduation() {
  const { t,user } = useHub();
  const [rules,setRules] = useState<Rule[] | null>(null);
  const [retry,setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    api<Rule[]>("graduation/rules",undefined,"GET",user.id).then(items => { if (active) setRules(items); })
      .catch(() => { if (active) setRules([]); });
    return () => { active = false; };
  },[retry,user.id]);
  if (!rules) return <Loading/>;
  if (!rules.length) return <Empty title={t("Graduation rules are unavailable.","无法获取毕业规则。")}>
    <button className="btn" onClick={() => { setRules(null); setRetry(n => n+1); }}>{t("Retry","重试")}</button>
  </Empty>;
  return <GraduationTracker rules={rules}/>;
}

function GraduationTracker({rules}: {rules: Rule[]}) {
  const { data,t,update } = useHub();
  const [editing,edit] = useState<Requirement | null>(null);
  const rule = rules.find(r => r.id === data.profile.ruleId) || rules[0];
  const overview = graduationCenter(data, rule);
  const { current, semesters, creditGaps, otherGaps, other, assignments } = overview;
  const mandatory = overview.creditRows.slice(0, -1);
  const electives = overview.creditRows.at(-1)!;
  const compulsory = mandatory.reduce((sum,row) => sum + row.earned,0);
  const tracked = trackedGraduationRequirements(rule);
  const label = (name: string) => t(name, graduationLabels[name] ?? name);
  const expected = data.profile.expectedGraduation;
  const day = today(data.profile.timezone);
  const date = (value: string) => formatDate(value,data.profile.timezone,data.profile.locale,{dateStyle:"long"});
  const pathwayConfirmed = data.profile.ruleId === rule.id;
  function detail(row: Requirement) {
    if (row.name === tracked.community?.requirement && (row.record?.communityHours != null || row.status === "Not Started")) {
      const hours = row.record?.communityHours ?? 0;
      return t(`${hours} / ${tracked.community.hours} hours`, `${hours} / ${tracked.community.hours} 小时`);
    }
    if (row.name === tracked.online?.requirement) {
      if (row.record?.onlineOptOut) return t("Opt-out or exemption recorded", "已登记退出或豁免");
      if (row.record?.onlineCredits != null || row.status === "Not Started") {
        const credits = row.record?.onlineCredits ?? 0;
        return t(`${credits} / ${tracked.online.credits} credits`, `${credits} / ${tracked.online.credits} 学分`);
      }
    }
    if (row.name === tracked.literacy?.requirement) {
      const method = row.record?.literacyMethod ?? (!row.record && row.status === "Completed" ? "OLC4O" : "");
      return method === "School-approved alternative" ? t(method, "学校认可的其他方式") : method;
    }
    return "";
  }
  const mandatoryCredits = rule.groups.reduce((n,g) => n+g.credits,0);
  const planned = number(semesters.reduce((sum,term) => sum + term.targetCredits,0));
  const earned = number(semesters.reduce((sum,term) => sum + term.completed,0));
  function checklist(items: Requirement[]) {
    return <div className="acad-list">{items.map(row => <div key={row.name} className="acad-requirement">
      <div>
        <button className="acad-link" disabled={!pathwayConfirmed} onClick={() => edit(row)}>{label(row.name)}</button>
        <div className="acad-hint">
          {detail(row)}
          {row.courses.length > 0 && row.courses.map(c=>c.code).join(", ")}
          {row.record?.verified && <span className="acad-verified"><CheckCheck size={14}/>{t("Checked","已核实")}</span>}
        </div>
        {row.record?.notes && <p className="acad-hint acad-pre">{row.record.notes}</p>}
      </div>
      {row.required !== null && <div className="acad-requirement-bar">
        <span>{number(row.earned)} / {row.required}</span>
        <Progress value={row.earned*100/row.required}/>
      </div>}
      <Tag value={row.required === null || row.status === "Needs Verification" ? row.status
        : row.earned >= row.required ? "Completed" : row.earned > 0 || row.status === "In Progress" ? "In Progress" : "Not Started"}/>
      <button title={t(`Edit ${row.name}`,`编辑 ${label(row.name)}`)} className="icon-btn"
        disabled={!pathwayConfirmed} onClick={() => edit(row)}><Pencil size={15}/></button>
    </div>)}</div>;
  }
  return <div className="acad stack">
    <PageHeader title={t("Graduation Center","毕业管理中心")}>
      <select value={pathwayConfirmed ? rule.id : ""} aria-label={t("Graduation pathway","毕业路径")}
        onChange={e => { edit(null); void update({ruleId:e.target.value}).catch(() => {}); }}>
        {!pathwayConfirmed && <option value="" disabled>{t("Choose your Grade 9 entry cohort","请选择 9 年级入学届别")}</option>}
        {rules.map(r=><option key={r.id} value={r.id}>{r.pathway}</option>)}
      </select>
    </PageHeader>
    <AcademicProfile graduation/>
    <div className="acad-toolbar acad-graduation-plan">
      <div className="acad-wrap">
        <Link href="/courses?tab=semesters" className="row acad-link">
          <CalendarRange size={17}/>{t("Personal semester plan","个人学期规划")}
        </Link>
        {semesters.length > 0 && <span className="acad-hint">
          {t(`${earned} / ${planned} planned credits completed`,`已完成 ${earned} / ${planned} 目标学分`)}
        </span>}
      </div>
      <Link className="btn small" href="/settings?tab=semesters">
        {semesters.length ? <><Pencil size={14}/>{t("Edit plan","编辑规划")}</> : <><Plus size={14}/>{t("Plan semesters","开始规划")}</>}
      </Link>
    </div>
    <div className="acad-toolbar acad-hint">
      <span>{rule.jurisdiction} · {rule.version} · {rule.effectiveFrom}{rule.effectiveTo ? ` – ${rule.effectiveTo}` : ""}</span>
      <a className="row acad-link" target="_blank" rel="noopener noreferrer" href={rule.source}>
        {t("Official requirements","官方要求")}<ExternalLink size={14}/>
      </a>
    </div>
    <div className="acad-metrics">
      <Metric label={t("Credits earned","已获学分")} tone="mint" value={`${number(current.earned)} / ${rule.requiredCredits}`} icon={GraduationCap}/>
      <Metric label={t("Compulsory","必修学分")} tone="blue" value={`${number(compulsory)} / ${mandatoryCredits}`} icon={BookOpen}/>
      <Metric label={t("Electives","选修学分")} tone="lilac" value={`${number(electives.earned)} / ${rule.electives}`} icon={ClipboardList}/>
      <Metric label={t("Credits still needed","仍缺学分")} tone="peach" value={number(current.remaining)} icon={Target}/>
    </div>
    <div className="between acad-hint">
      <span>{t("Credits applied to requirements","已计入毕业要求的学分")}</span>
      <strong>{number(compulsory + electives.earned)} / {rule.requiredCredits}</strong>
    </div>
    <Progress value={(compulsory + electives.earned)*100/rule.requiredCredits}/>
    <section className="panel stack" aria-label={t("Graduation check","毕业条件检查")}>
      <h2 className="row"><Bell size={18}/>{t("Graduation check","毕业条件检查")}</h2>
      {!expected && <div className="between acad-toolbar">
        <p>{t("No expected graduation date set","尚未设定预计毕业日期")}</p>
        <Link className="btn small" href="/settings?tab=academic">{t("Set expected date","设置预计时间")}</Link>
      </div>}
      {overview.estimatedCourseEnd && <p className="muted">{t(
        `The last course needed in your saved plan ends on ${date(overview.estimatedCourseEnd)}.`,
        `已保存规划中的课程预计最晚在 ${date(overview.estimatedCourseEnd)} 完成。`)}</p>}
      {!pathwayConfirmed && <p className="acad-warn">{t("Select the year you entered Grade 9 to confirm the applicable rules.",
        "请选择你开始读 9 年级的届别，确认适用的毕业规则。")}</p>}
      {expected && !overview.ready && expected <= addDays(day,30) && <p className="acad-warn">{expected < day
        ? t("Your target date has passed and some requirements are still open.", "预计日期已过，仍有毕业条件待完成。")
        : t("Your target date is within 30 days and some requirements are still open.", "距离预计毕业日期不到 30 天，仍有毕业条件待完成。")}</p>}
      {pathwayConfirmed && overview.ready ? <p>{t("Your records cover the tracked requirements. Confirm your graduation with your school.",
        "当前记录已覆盖所追踪的要求，请向学校确认毕业资格。")}</p> : <>
        {!!(creditGaps.length || current.remaining) && <p>{t(
          `${number(current.remaining)} credits still needed across ${creditGaps.length} credit requirements to check.`,
          `仍缺 ${number(current.remaining)} 学分，有 ${creditGaps.length} 项学分要求待检查。`)} <a className="acad-link" href="#graduation-credits">
            {t("View credit requirements","查看学分要求")}</a></p>}
        {!!otherGaps.length && <div className="actions">{otherGaps.map(row => <button key={row.name} className="btn small" disabled={!pathwayConfirmed} onClick={() => edit(row)}>
          {label(row.name)}<Pencil size={13}/>
        </button>)}</div>}
      </>}
      {!!current.review.length && <p className="muted">{t("Check the placement of these courses with your school","请与学校核实以下课程的学分归属")} · {current.review.join(", ")}</p>}
      <p className="acad-hint">{t("Course placements are estimates unless confirmed with your school.",
        "课程归类为规划估算，请以学校确认的毕业记录为准。")}</p>
    </section>
    <GraduationAdvisor key={rule.id} pathwayConfirmed={pathwayConfirmed}/>
    <section className="panel stack" id="graduation-credits">
      <h2>{t("Compulsory credits","必修学分")}</h2>
      {checklist(mandatory)}
    </section>
    <section className="panel stack">
      <h2>{t("Elective credits","选修学分")}</h2>
      {checklist([electives])}
    </section>
    <section className="panel stack">
      <h2>{t("Other requirements","其他毕业要求")}</h2>
      {checklist(other)}
    </section>
    {editing && <EditRequirement row={editing} rule={rule} assigned={assignments} close={() => edit(null)}/>}
  </div>;
}
