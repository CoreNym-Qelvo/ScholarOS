"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, BookOpen, CalendarRange, Check, CircleCheck, Minus, Plus, Save, Target, X } from "lucide-react";
import { Tip } from "@/components/ui";
import { codeKey, semesterDraftSchema, semesterPlanInputSchema } from "@/lib/model";
import { useHub } from "@/lib/store";
import { choiceDetails, choiceId, creditSum, planDraft, type SemesterDraft } from "./semester-options";
import { SemesterPicker } from "./semester-picker";
import { SemesterGraduationPreview } from "./semester-graduation-preview";
import "./semester-planner.css";

type Setup = { disabled: boolean; onBack: () => void; onSaving: (value: boolean) => void };

function hasVariableCredits(course: SemesterDraft["courses"][number]) {
  return course.kind === "new" && (course.subject === "Dual Credits" || course.subject === "Transfer Courses");
}

export function SemesterPlanner({ setup }: { setup?: Setup }) {
  const { data, t, user, command, toast } = useHub();
  const [edits, setEdits] = useState<SemesterDraft[]>();
  const [picker, setPicker] = useState<number>();
  const [bulk, setBulk] = useState(!!setup);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const draftKey = setup ? `ossd:semester-draft:${user.id}` : "";
  const savedDraft = data.profile.semesterDraft;
  const draft = edits ?? savedDraft ?? planDraft(data.profile.semesterPlan);
  const disabled = saving || setup?.disabled;

  useEffect(() => {
    if (!draftKey) return;
    try {
      const stored = sessionStorage.getItem(draftKey);
      if (stored) setEdits(semesterDraftSchema.parse(JSON.parse(stored)));
    } catch { /* A missing or invalid draft falls back to the saved plan. */ }
  }, [draftKey]);

  function change(index: number, patch: Partial<SemesterDraft>) {
    const next = draft.map((s, i) => i === index ? { ...s, ...patch } : s);
    setEdits(next);
    if (draftKey) {
      try { sessionStorage.setItem(draftKey, JSON.stringify(next)); }
      catch { /* In-memory editing still works without browser storage. */ }
    }
  }

  const owned = new Set(data.courses.filter(c=>c.status!=="Dropped").map(c=>codeKey(c.code)));
  const rows = draft.map(({target,courses}) => {
    const value = target === "" ? NaN : Number(target);
    const valid = value >= 0 && value <= 30;
    const details = courses.map(choice => choiceDetails(data, choice));
    const credits = creditSum(details.map(c => c?.credits ?? 0));
    const gap = valid ? creditSum([value,-credits]) : 0;
    const stale = details.some(c=>!c) ? t("Remove the unavailable course.","请移除已失效的课程。")
      : details.some((c, i)=>c && courses[i].kind!=="existing" && owned.has(codeKey(c.code))) ?
        t("Remove the duplicate and choose it from My courses.","请移除重复课程，再从我的课程中选择。") : "";
    const error = !valid ? t("Enter a target from 0 to 30.","请填写 0 至 30 之间的目标学分。")
      : value > 0 && !courses.length ? t("Choose at least one course.","请至少选择一门课程。")
      : value === 0 && credits > 0 ? t("Remove these courses or raise your target. Only non-credit courses count as zero.","目标为 0 时只能选择非学分课程，请移除有学分的课程或提高目标。")
      : stale;
    const show = !!error && (showErrors || !!stale || (target !== "" && (!valid || value === 0)));
    return { target, courses, details, value, valid, credits, gap, error, show };
  });
  const targetTotal = creditSum(rows.map(row => row.valid ? row.value : 0));
  const selectedTotal = creditSum(rows.map(row => row.credits));
  const count = rows.reduce((n, row) => n + row.courses.length, 0);
  const creditText = (n: number) => t(`${n} ${n===1 ? "credit" : "credits"}`,`${n} 学分`);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const result = semesterPlanInputSchema.safeParse({
      semesters: rows.map(({value,courses})=>({targetCredits:value,courses})),
    });
    if (!result.success || rows.some(row=>row.error)) {
      setShowErrors(true);
      requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
      return;
    }
    await savePlan("semester-plan", result.data);
  }

  async function savePlan(endpoint: "semester-plan" | "semester-plan/draft", payload: object) {
    if (disabled) return;
    setSaving(true);
    setup?.onSaving(true);
    try {
      await command(endpoint, payload);
      if (setup) {
        try { sessionStorage.removeItem(draftKey); } catch { /* Storage may be disabled. */ }
        location.replace("/dashboard");
        return;
      }
      setEdits(undefined);
      setShowErrors(false);
      toast(endpoint.endsWith("/draft") ? t("Draft saved.","草稿已保存。") : t("Semester plan saved.","学期规划已保存。"));
    } catch { /* The workspace displays the server error. */ }
    setSaving(false);
    setup?.onSaving(false);
  }

  return <div className="semester-planner">
    {!setup && <h2>{savedDraft ? t("Continue your semester draft","继续编辑学期草稿") : t("Four-semester plan","四学期规划")}</h2>}
    <div className="between semester-intro">
      <p className="muted">{t("Plan your credits and courses for each semester. Enter 0 for an empty semester or non-credit courses only.",
        "为每个学期设定目标学分并选课。没有课程或只选非学分课程的学期填 0。")}</p>
      {!setup && data.profile.semesterPlan && <Link className="row" href="/courses?tab=semesters">
        {t("View plan","查看规划")}<ArrowRight size={15}/>
      </Link>}
    </div>
    <form ref={form} noValidate onSubmit={submit}>
      <fieldset className="semester-grid" disabled={disabled}>
        {rows.map(({target, courses, value, valid, details, gap, credits, error, show}, index) => {
          const number = index + 1;
          const label = t(`Semester ${number}`,`第 ${number} 学期`);
          const targetId = `semester-${number}-target`;
          const errorId = `semester-${number}-error`;
          const adjust = (delta: number) => change(index, {target:String(
            valid ? Math.max(0,Math.min(30,creditSum([value,delta]))) : delta < 0 ? 0 : 1,
          )});
          const less = t("Decrease target","减少目标学分");
          const more = t("Increase target","增加目标学分");
          return <section key={index} className="semester-item" aria-label={label}>
            <header className="between">
              <h3 className="row"><CalendarRange size={18}/>{label}</h3>
              <span className="row">
                {valid && !error && !gap && <CircleCheck size={16}/>}
                {t(`${creditText(credits)} selected`,`已选 ${creditText(credits)}`)}
              </span>
            </header>
            <div className="semester-body">
              <div className="between semester-target">
                <label htmlFor={targetId}>{t("Target credits","目标学分")}</label>
                <div className="credit-stepper">
                  <Tip label={less}><button type="button" className="icon-btn" aria-label={less} disabled={value===0} onClick={()=>adjust(-0.5)}><Minus size={16}/></button></Tip>
                  <input id={targetId} name={targetId} type="number" min={0} max={30} step={0.5} inputMode="decimal"
                    placeholder="0-30" required value={target} onChange={event=>change(index,{target:event.target.value})}
                    aria-invalid={show && (!valid || value===0)} aria-describedby={show ? errorId : undefined}/>
                  <Tip label={more}><button type="button" className="icon-btn" aria-label={more} disabled={value===30} onClick={()=>adjust(0.5)}><Plus size={16}/></button></Tip>
                </div>
              </div>
              {courses.length > 0 && <ul>
                {courses.map((item, i) => {
                  const c = details[i];
                  const remove = t(`Remove ${c?.code ?? "course"} from plan`,`从规划移除 ${c?.code ?? "课程"}`);
                  return <li key={choiceId(item)}>
                    <span>{c ? <><b>{c.code}</b> {c.name}</> : t("Course unavailable","课程已失效")}</span>
                    {item.kind === "new" && hasVariableCredits(item) ?
                      <select className="semester-course-credits" aria-label={t(`Credits for ${item.code}`,`${item.code} 学分`)}
                        value={item.credits} onChange={event=>change(index, {courses:courses.map((course,j) =>
                          i === j ? {...item,credits:Number(event.target.value)} : course)})}>
                        {[0.5,1,1.5,2,2.5,3,3.5,4].map(n=><option key={n} value={n}>{creditText(n)}</option>)}
                      </select> : <small>{c && creditText(c.credits)}</small>}
                    <Tip label={remove}><button type="button" className="icon-btn" aria-label={remove}
                      onClick={()=>change(index,{courses:courses.filter((_, j)=>i!==j)})}><X size={15}/></button></Tip>
                  </li>;
                })}
              </ul>}
              {courses.some(hasVariableCredits) && <small className="muted">{t(
                "Dual and transfer credits are estimates. Check your school’s values and adjust them here.",
                "双学分和衔接课程的学分为预估值，请按学校提供的学分调整。")}</small>}
              {show && <p className="semester-error" role="alert" id={errorId}>{error}</p>}
              <div className="between semester-choose">
                <small data-extra={gap<0}>
                  {!valid ? t("No target yet","尚未设定目标") : gap>0 ? t(`${creditText(gap)} short`,`还差 ${creditText(gap)}`) :
                    gap<0 ? t(`${creditText(-gap)} over`,`超出 ${creditText(-gap)}`) :
                    value===0 && !courses.length ? t("No courses","不选课") : t("Matches target","符合目标")}
                </small>
                <button type="button" className="btn" onClick={()=>setPicker(index)}
                  aria-invalid={show && valid && value>0} aria-describedby={show ? errorId : undefined}>
                  <BookOpen size={16}/>{t("Choose courses","选择课程")}
                </button>
              </div>
            </div>
          </section>;
        })}
      </fieldset>
      <div className="semester-totals" aria-live="polite">
        <span className="row"><Target size={17}/>{t("Total target","总目标")} <b>{creditText(targetTotal)}</b></span>
        <span className="row"><BookOpen size={17}/>{t("Selected","已选")} <b>{creditText(selectedTotal)}</b>
          <span className="muted">{t(`(${count} ${count===1?"course":"courses"})`,`（${count} 门课）`)}</span>
        </span>
      </div>
      <SemesterGraduationPreview draft={draft} setup={!!setup} disabled={disabled}/>
      <div className="between semester-submit">
        {setup ? <button type="button" className="row setup-skip" disabled={disabled} onClick={setup.onBack}>
          <ArrowLeft size={16}/>{t("Back","上一步")}
        </button> : <button type="button" className="row muted" disabled={disabled || !edits}
          onClick={()=>{setEdits(undefined);setShowErrors(false);}}>{t("Discard changes","放弃更改")}</button>}
        <div className="actions">
          <button className="btn" type="button" disabled={disabled || (!setup && !edits)}
            onClick={() => void savePlan("semester-plan/draft", { semesters: draft })}>
            <Save size={16}/>{setup ? t("Save draft and continue","保存草稿并继续") : t("Save draft","保存草稿")}
          </button>
          <button className="btn primary" type="submit" disabled={disabled}>
            <Check size={17}/>{saving ? t("Saving...","保存中…") : setup ? t("Finish setup","完成设置") : t("Save plan","保存规划")}
          </button>
        </div>
      </div>
    </form>
    {picker !== undefined && <SemesterPicker semester={picker} draft={draft} bulk={bulk} onBulkChange={setBulk} onClose={()=>setPicker(undefined)}
      onApply={courses=>{change(picker,{courses});setPicker(undefined);}}/>}
  </div>;
}
