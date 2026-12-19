"use client";

import { useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, BookPlus, Check, ChevronDown, ListPlus, Search } from "lucide-react";
import { Field, Modal } from "@/components/ui";
import { courseCatalog, coursePathway, courseSubjects, lookupCourse, matchesCourse } from "@/lib/course-catalog";
import { codeKey, gradeLevels, semesterCourse } from "@/lib/model";
import { useHub } from "@/lib/store";
import { options, term } from "./academics/shared";
import { choiceDetails, choiceId, courseCodeIndex, courseOptions, creditSum, readCourseCodes, schoolOption, type Choice, type Option, type SemesterDraft } from "./semester-options";

const pageSize = 60;

export function SemesterPicker({ semester, draft, bulk, onBulkChange, onClose, onApply }: {
  semester: number;
  draft: SemesterDraft[];
  bulk: boolean;
  onBulkChange: (bulk: boolean) => void;
  onClose: () => void;
  onApply: (choices: Choice[]) => void;
}) {
  const { data, t } = useHub();
  const current = draft[semester];
  const [preferred, setPreferred] = useState(current.courses);
  const [codes, setCodes] = useState(() => current.courses.map(c => choiceDetails(data, c)?.code).join("\n"));
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("");
  const [subject, setSubject] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const { mine, templates, common, index } = useMemo(() => {
    const options = courseOptions(data, preferred);
    return { ...options, index: courseCodeIndex(options, preferred) };
  }, [data, preferred]);
  const otherTerms = new Map<string, number>();
  draft.forEach(({ courses }, i) => {
    if (i !== semester) for (const choice of courses) {
      const course = choiceDetails(data, choice);
      if (course) otherTerms.set(codeKey(course.code), i + 1);
    }
  });
  const lines = readCourseCodes(codes, index, otherTerms);
  const matched = lines.flatMap(row => row.option ? [row.option] : []);
  const selection = matched.map(c => c.choice);
  const selected = new Map(matched.map(c => [codeKey(c.code), choiceId(c.choice)]));
  const credits = creditSum(matched.map(c => c.credits));
  const invalid = lines.length !== matched.length;
  const unknown = lines.find(row => row.issue === "unknown")?.code;
  const query = codeKey(search);
  const matches = (c: Option) => {
    const entry = lookupCourse(c.code);
    return (!grade || (c.gradeLevel || entry?.gradeLevel) === grade) &&
      (!subject || (c.subject || entry?.subject) === subject) && matchesCourse(c,query);
  };
  const extra = new Map<string, Option>();
  for (const code of [...selected.keys(), query]) {
    const option = schoolOption(code, index);
    if (option) extra.set(code, option);
  }
  const results = bulk ? [] : [...extra.values(), ...common].filter(matches);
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

  function selectCourse(code: string, choice: Choice) {
    setPreferred([...selection, choice]);
    if (!lines.some(row => row.code === code)) setCodes([codes.trimEnd(), code].filter(Boolean).join("\n"));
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
    if (invalid) {
      selectCourse(code, result.data);
      setCustom(false);
      setError("");
      onBulkChange(true);
    } else onApply([...selection, result.data]);
  }

  const number = semester + 1;
  return <Modal title={custom ? t(`New course · Semester\u00a0${number}`,`新增课程 · 第 ${number} 学期`) :
    t(`Choose courses · Semester\u00a0${number}`,`选择课程 · 第 ${number} 学期`)} onClose={onClose} wide={!custom}>
    {custom ? <form className="stack semester-custom" onSubmit={addCustom} noValidate>
      <Field label={t("Course code","课程代码")}>
        <input name="code" autoFocus required maxLength={24} defaultValue={unknown ?? (lookupCourse(query) || /^[A-Z]{3}\d[A-Z]\w*$/.test(query) ? query : "")}/>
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
      <div className="tabs semester-mode" role="group" aria-label={t("Course entry method","选课方式")}>
        <button type="button" className={bulk ? "active" : ""} aria-pressed={bulk} onClick={()=>onBulkChange(true)}>
          <ListPlus size={16}/>{t("Enter codes","批量输入")}
        </button>
        <button type="button" className={!bulk ? "active" : ""} aria-pressed={!bulk} onClick={()=>onBulkChange(false)}>
          <Search size={15}/>{t("Search","逐个搜索")}
        </button>
      </div>
      {bulk ? <div className="semester-bulk">
        <label className="field">
          <span>{t("Course codes","课程代码")}</span>
          <textarea rows={8} autoCapitalize="characters" spellCheck={false} autoCorrect="off" aria-label={t("Course codes","课程代码")}
            aria-describedby="course-code-hint" aria-invalid={invalid} placeholder={"ENG4U\nMHF4U\nICS4U"}
            value={codes} onChange={event=>setCodes(event.target.value)}/>
          <small id="course-code-hint" className="muted">{t("Type or paste one code per line.","每行一个代码，按回车换行，也可以直接粘贴。")}</small>
        </label>
        <div className="semester-preview">
          <h3>{t("Course preview","课程预览")}</h3>
          {!lines.length && <p className="muted">{t("Course names and credits will appear here.","输入代码后，这里会显示课程名称和学分。")}</p>}
          <ul>{lines.map(({ line, code, option, issue, other }) =>
            <li key={line} data-invalid={!!issue}>
              <span><b>{code}</b> {option?.name ?? (issue === "other" ? t(`Already in semester ${other}`,`已在第 ${other} 学期`) :
                issue === "duplicate" ? t("Duplicate code","代码重复") :
                issue === "ambiguous" ? t("Use Search to choose a school.","请在逐个搜索中选择学校。") :
                t("Check the code or add a custom course.","请核对代码或添加自定义课程。"))}
                {option && lookupCourse(code) && <small>{t(...coursePathway(code))}</small>}
              </span>
              <small>{option ? t(`${option.credits} ${option.credits === 1 ? "credit" : "credits"}`,`${option.credits} 学分`) :
                t(`Line ${line}`,`第 ${line} 行`)}</small>
            </li>)}</ul>
        </div>
      </div> : <>
      <div className="semester-filters">
        <div className="semester-search">
          <Search size={16}/>
          <input type="search" aria-label={t("Search courses","搜索课程")} placeholder={t(`Search ${courseCatalog.length} codes or names`,`搜索 ${courseCatalog.length} 个代码或课程名称`)}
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
        {!groups.length && <div className="blank-state muted">{t("No matching courses","没有符合条件的课程")}
          {(grade || subject) && <button type="button" className="btn" onClick={()=>{setGrade("");setSubject("");resetList();}}>
            {t("Clear filters","清除筛选")}
          </button>}
        </div>}
        {groups.map(({title,rows,total})=><section key={title}>
          <h3 className="between">{title}<span>{total && total > rows.length ? t(`Showing ${rows.length} of ${total}`,`显示 ${rows.length} / ${total} 条`) : rows.length}</span></h3>
          {rows.map(c => {
            const code = codeKey(c.code);
            const id = choiceId(c.choice);
            const other = otherTerms.get(code);
            const checked = selected.get(code) === id;
            const blocked = !!other || (!checked && selected.has(code));
            const meta = [
              c.gradeLevel && (gradeLevels.some(g => g === c.gradeLevel) ? t(`Grade ${c.gradeLevel}`,`${c.gradeLevel} 年级`) : term(t,c.gradeLevel)),
              lookupCourse(code) && t(...coursePathway(code)),
              c.school, c.status && term(t,c.status),
            ].filter(Boolean).join(" · ");
            return <label className="semester-option" key={id} data-checked={checked} data-disabled={blocked}>
              <input type="checkbox" checked={checked} disabled={blocked} onChange={event=>{
                if (event.target.checked) selectCourse(code, c.choice);
                else setCodes(codes.split("\n").filter(line => codeKey(line) !== code).join("\n"));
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
      {invalid && <button type="button" className="semester-fix" onClick={()=>onBulkChange(true)}>
        {t("Review the highlighted lines in Enter codes.","请返回批量输入，检查标出的代码。")}
      </button>}
      </>}
      <div className="between semester-pick-actions">
        <button type="button" className="row" onClick={()=>setCustom(true)}><BookPlus size={17}/>{t("Custom course","自定义课程")}</button>
        <div className="row">
          <span aria-live="polite">{t("Selected","已选")} {credits}{current.target!=="" && ` / ${current.target}`} {t(Number(current.target || credits)===1 ? "credit" : "credits","学分")}</span>
          <button type="button" className="btn primary" disabled={invalid} onClick={()=>onApply(selection)}><Check size={16}/>{t("Done","确定")}</button>
        </div>
      </div>
    </div>}
  </Modal>;
}
