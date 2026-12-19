"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, BookPlus, Check, ChevronDown, Search } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import { catalogByCode, coursePathway, courseSubjects, matchesCourse } from "@/lib/course-catalog";
import { codeKey, gradeLevels, semesterCourse } from "@/lib/model";
import { useHub } from "@/lib/store";
import { options, term } from "./academics/shared";
import { choiceDetails, choiceId, courseOptions, creditSum, type Choice, type Option, type SemesterDraft } from "./semester-options";

const pageSize = 60;

export function SemesterPicker({ semester, draft, onClose, onApply }: {
  semester: number;
  draft: SemesterDraft[];
  onClose: () => void;
  onApply: (choices: Choice[]) => void;
}) {
  const { data, t } = useHub();
  const current = draft[semester];
  const [selection, setSelection] = useState(current.courses);
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const { mine, templates, common } = useMemo(() => courseOptions(data, selection), [data, selection]);
  const otherTerms = new Map<string, number>();
  draft.forEach(({ courses }, i) => {
    if (i !== semester) for (const choice of courses) {
      const course = choiceDetails(data, choice);
      if (course) otherTerms.set(codeKey(course.code), i + 1);
    }
  });
  const selected = new Map<string, string>();
  const credits = creditSum(selection.map(choice => {
    const course = choiceDetails(data, choice);
    if (!course) return 0;
    selected.set(codeKey(course.code), choiceId(choice));
    return course.credits;
  }));
  const query = codeKey(search);
  const matches = (c: Option) => {
    const entry = catalogByCode.get(codeKey(c.code));
    return (!grade || (c.gradeLevel || entry?.gradeLevel) === grade) &&
      (!subject || (c.subject || entry?.subject) === subject) && matchesCourse(c,query);
  };
  const results = common.filter(matches);
  const visible = results.filter((c, i) => i < limit || selected.has(codeKey(c.code)));
  const groups = [
    { title:t("My courses","我的课程"), rows:mine.filter(matches) },
    { title:t("School templates","学校课程模板"), rows:templates.filter(matches) },
    { title:t("OSSD courses","OSSD 课程"), rows:visible, total:results.length },
  ].filter(group => group.rows.length);

  function resetList() {
    setLimit(pageSize);
    list.current?.scrollTo(0,0);
  }

  function addCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const code = codeKey(String(fields.get("code")));
    const result = semesterCourse.safeParse({
      kind: "new", code, name: fields.get("name"), gradeLevel: fields.get("gradeLevel"),
      credits: fields.get("credits") ? Number(fields.get("credits")) : null,
    });
    if (!result.success) return setError(t("Check the code, course name and credits (0 to 30).","请填写课程代码、名称和学分（0 至 30）。"));
    if (otherTerms.has(code) || selected.has(code)) {
      return setError(t("This course is already in your plan.","这门课程已加入规划。"));
    }
    if (mine.some(c => codeKey(c.code) === code)) {
      return setError(t("This code is in My courses. Select the existing course.","该代码已存在，请从我的课程中选择。"));
    }
    onApply([...selection, result.data]);
  }

  const number = semester + 1;
  return <Modal title={custom ? t(`New course · Semester\u00a0${number}`,`新增课程 · 第 ${number} 学期`) :
    t(`Choose courses · Semester\u00a0${number}`,`选择课程 · 第 ${number} 学期`)} onClose={onClose} wide={!custom}>
    {custom ? <form className="stack semester-custom" onSubmit={addCustom} noValidate>
      <Field label={t("Course code","课程代码")}>
        <input name="code" autoFocus required maxLength={24} defaultValue={catalogByCode.has(query) || /^[A-Z]{3}\d[A-Z]\w*$/.test(query) ? query : ""}/>
      </Field>
      <Field label={t("Course name","课程名称")}><input name="name" required maxLength={180}/></Field>
      <div className="form-grid">
        <Field label={t("Credits","学分")}>
          <input type="number" name="credits" min={0} max={30} step={0.5} inputMode="decimal" required defaultValue={1}/>
        </Field>
        <Field label={t("Grade","年级")}>
          <select name="gradeLevel" defaultValue={grade || data.profile.currentGrade}>
            <option value="">{t("Unspecified","未指定")}</option>
            {gradeLevels.map(g => <option key={g} value={g}>{t(`Grade ${g}`,`${g} 年级`)}</option>)}
            {options(t,["By level"])}
          </select>
        </Field>
      </div>
      {error && <p className="profile-error" role="alert">{error}</p>}
      <div className="between">
        <button type="button" className="row muted" onClick={()=>{setCustom(false); setError("");}}>
          <ArrowLeft size={16}/>{t("Back","返回")}
        </button>
        <button className="btn primary"><Check size={16}/>{t("Add to semester","加入本学期")}</button>
      </div>
    </form> : <div className="semester-picker">
      <div className="semester-filters">
        <div className="semester-search">
          <Search size={16}/>
          <input type="search" aria-label={t("Search courses","搜索课程")} placeholder={t("Course code or name","课程代码或名称")}
            value={search} onChange={event=>{setSearch(event.target.value);resetList();}}/>
        </div>
        <select aria-label={t("Filter by grade","按年级筛选")} value={grade}
          onChange={event=>{setGrade(event.target.value);resetList();}}>
          <option value="">{t("All grades","全部年级")}</option>
          {gradeLevels.map(g => <option key={g} value={g}>{t(`Grade ${g}`,`${g} 年级`)}</option>)}
          {options(t,["By level"])}
        </select>
        <select aria-label={t("Filter by subject","按学科筛选")} value={subject}
          onChange={event=>{setSubject(event.target.value);resetList();}}>
          <option value="">{t("All subjects","全部学科")}</option>
          {options(t,courseSubjects)}
        </select>
      </div>
      <div className="semester-pick-list" ref={list}>
        {!groups.length && <p className="blank-state muted">{t("No matching courses","没有符合条件的课程")}</p>}
        {groups.map(({title,rows,total})=><section key={title}>
          <h3 className="between">{title}<span>{total ?? rows.length}</span></h3>
          {rows.map(c => {
            const code = codeKey(c.code);
            const id = choiceId(c.choice);
            const other = otherTerms.get(code);
            const checked = selected.get(code) === id;
            const blocked = !!other || (!checked && selected.has(code));
            const meta = [
              c.gradeLevel && (gradeLevels.some(g => g === c.gradeLevel) ? t(`Grade ${c.gradeLevel}`,`${c.gradeLevel} 年级`) : term(t,c.gradeLevel)),
              catalogByCode.has(code) && t(...coursePathway(code)),
              c.school, c.status && term(t,c.status),
            ].filter(Boolean).join(" · ");
            return <label className="semester-option" key={id} data-checked={checked} data-disabled={blocked}>
              <input type="checkbox" checked={checked} disabled={blocked} onChange={event=>{
                setSelection(event.target.checked ? [...selection,c.choice] : selection.filter(item=>choiceId(item)!==id));
              }}/>
              <span><b>{c.code}</b> {c.name}{meta && <small>{meta}</small>}</span>
              <small>{other ? t(`Semester ${other}`,`第 ${other} 学期`) : blocked ? t("Selected","已选") :
                t(`${c.credits} ${c.credits===1 ? "credit" : "credits"}`,`${c.credits} 学分`)}</small>
            </label>;
          })}
          {total !== undefined && total > rows.length && <button type="button" className="btn semester-more"
            onClick={()=>setLimit(n=>n+pageSize)}>
            <ChevronDown size={16}/>{t("Show more courses","显示更多课程")}
          </button>}
        </section>)}
      </div>
      <div className="between semester-pick-actions">
        <button type="button" className="row" onClick={()=>setCustom(true)}><BookPlus size={17}/>{t("Custom course","自定义课程")}</button>
        <div className="row">
          <span aria-live="polite">{t("Selected","已选")} {credits}{current.target!=="" && ` / ${current.target}`} {t("credits","学分")}</span>
          <button type="button" className="btn primary" onClick={()=>onApply(selection)}><Check size={16}/>{t("Done","确定")}</button>
        </div>
      </div>
    </div>}
  </Modal>;
}
