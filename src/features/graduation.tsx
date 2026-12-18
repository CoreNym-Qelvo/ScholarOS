"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { BookOpen, CalendarRange, CheckCheck, ClipboardList, ExternalLink, GraduationCap, Pencil, Plus, Target } from "lucide-react";
import { Empty, Field, Loading, Modal, PageHeader } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import { schemas } from "@/lib/model";
import { AcademicProfile } from "./academics/academic-profile";
import { audit, creditStatus, type Requirement, type Rule } from "./academics/requirements";
import { semesterSummaries } from "./academics/semesters";
import { Metric, options, Progress, Tag, term } from "./academics/shared";
import "./academics/academics.css";

const number = (n: number) => +n.toFixed(4);

function EditRequirement({ row, ruleId, assigned, close }: {
  row: Requirement; ruleId: string; assigned: Map<string,string>; close: () => void;
}) {
  const { data, t, save, remove } = useHub();
  const [ids,setIds] = useState(row.courses.map(c => c.id));
  const [needsReview,setNeedsReview] = useState(row.status === "Needs Verification");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const selected = data.courses.filter(c => ids.includes(c.id));
  const earned = selected.reduce((n,c)=>n+(c.status === "Completed" ? c.credits : 0),0);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const result = schemas.graduation.safeParse({
      ruleId, requirementKey:row.name, courseIds:ids, notes:fields.get("notes"), verified:fields.has("verified"),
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
  return <Modal title={row.name} onClose={close}>
    <form className="stack" onSubmit={submit}>
      {row.required === null ? <Field label={t("Status","状态")}>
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
  const { mandatory, electives, other, assignments, compulsory, completed, remaining } = audit(data,rule);
  const mandatoryCredits = rule.groups.reduce((n,g) => n+g.credits,0);
  const semesters = semesterSummaries(data.profile.semesterPlan,data.courses);
  const planned = number(semesters.reduce((sum,term) => sum + term.targetCredits,0));
  const earned = number(semesters.reduce((sum,term) => sum + term.completed,0));
  function checklist(items: Requirement[]) {
    return <div className="acad-list">{items.map(row => <div key={row.name} className="acad-requirement">
      <div>
        <button className="acad-link" onClick={() => edit(row)}>{row.name}</button>
        <div className="acad-hint">
          {row.courses.length > 0 && row.courses.map(c=>c.code).join(", ")}
          {row.record?.verified && <span className="acad-verified"><CheckCheck size={14}/>{t("Checked","已核实")}</span>}
        </div>
        {row.record?.notes && <p className="acad-hint acad-pre">{row.record.notes}</p>}
      </div>
      {row.required !== null && <div className="acad-requirement-bar">
        <span>{number(row.earned)} / {row.required}</span>
        <Progress value={row.earned*100/row.required}/>
      </div>}
      <Tag value={row.status}/>
      <button title={t(`Edit ${row.name}`,`编辑 ${row.name}`)} className="icon-btn" onClick={() => edit(row)}><Pencil size={15}/></button>
    </div>)}</div>;
  }
  return <div className="acad stack">
    <PageHeader title={t("Graduation Tracker","毕业进度")}>
      <select value={rule.id} aria-label={t("Graduation pathway","毕业路径")}
        onChange={e => void update({ruleId:e.target.value}).catch(() => {})}>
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
      <Metric label={t("Credits earned","已获学分")} tone="mint" value={`${number(completed)} / ${rule.requiredCredits}`} icon={GraduationCap}/>
      <Metric label={t("Compulsory","必修学分")} tone="blue" value={`${number(compulsory)} / ${mandatoryCredits}`} icon={BookOpen}/>
      <Metric label={t("Electives","选修学分")} tone="lilac" value={`${number(electives.earned)} / ${rule.electives}`} icon={ClipboardList}/>
      <Metric label={t("Credits left","待修学分")} tone="peach" value={number(Math.max(0,rule.requiredCredits-completed))} icon={Target}/>
    </div>
    <div className="between acad-hint">
      <span>{t("Credits applied to requirements","已计入毕业要求的学分")}</span>
      <strong>{number(rule.requiredCredits - remaining)} / {rule.requiredCredits}</strong>
    </div>
    <Progress value={(rule.requiredCredits - remaining)*100/rule.requiredCredits}/>
    <p className="acad-hint">{t("Personal progress only. Confirm your pathway and graduation eligibility with your school.",
      "仅用于个人进度管理。请与学校核实适用路径和毕业资格。")}</p>
    <section className="panel stack">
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
    {editing && <EditRequirement row={editing} ruleId={rule.id} assigned={assignments} close={() => edit(null)}/>}
  </div>;
}
