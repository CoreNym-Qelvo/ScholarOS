import { useState } from "react";
import { z } from "zod";
import { BookOpen, Calculator, ChartNoAxesCombined, ClipboardCheck, Percent, Pencil, Plus, Target } from "lucide-react";
import { Empty, Field, PageHeader } from "@/components/ui";
import { useHub } from "@/lib/store";
import { completedWeight, gradeFor, gradeItems, requiredGrade } from "@/lib/metrics";
import type { Course } from "@/lib/model";
import { Metric, percent, Tag, term } from "./shared";

const percentInput = z.string().trim().min(1).transform(Number).pipe(z.number().min(0).max(100));
const calculatorInputs = z.object({ current:percentInput, weight:percentInput, target:percentInput });
const numberString = (value: number | null) => value === null ? "" : `${Math.round(value * 1e6) / 1e6}`;

function TargetCalculator({ grade, weight, target }: { grade: number | null; weight: number; target: number | null }) {
  const { t } = useHub();
  const [values, setValues] = useState({ current:numberString(grade ?? (weight === 0 ? 0 : null)), weight:numberString(weight), target:numberString(target) });
  const result = calculatorInputs.safeParse(values);
  const needed = result.success ? requiredGrade(result.data.current,result.data.weight,result.data.target) : null;
  const inputs = [
    ["current", t("Current grade (%)", "当前成绩 (%)")],
    ["weight", t("Graded weight (%)", "已评分权重 (%)")],
    ["target", t("Target grade (%)", "目标成绩 (%)")],
  ] as const;
  return <section className="panel stack">
    <h2 className="row"><Calculator size={18}/>{t("Target grade calculator","目标成绩计算器")}</h2>
    <div className="acad-calc">
      {inputs.map(([name, label]) => <Field key={name} label={label}>
        <input type="number" min={0} max={100} step="any" value={values[name]}
          onChange={e => setValues({...values, [name]:e.target.value})}/>
      </Field>)}
      <output aria-live="polite">
        <div className="acad-hint">{t("Required average","剩余项目所需均分")}</div>
        <strong className={needed !== null && needed > 100 ? "acad-warn" : ""}>{percent(needed)}</strong>
      </output>
    </div>
    {needed !== null && needed > 100 && <p className="acad-warn">{t("This target is out of reach with the remaining weight.","剩余权重不足以达到该目标。")}</p>}
    {result.success && needed === null && <p className="acad-hint">{t("All assessments have been graded.", "所有项目均已评分。")}</p>}
    {!result.success && result.error.issues.some(i => values[i.path[0] as keyof typeof values]) &&
      <p className="acad-warn">{t("Values must be between 0 and 100.","请输入 0 到 100 之间的数值。")}</p>}
  </section>;
}

function Assessments({ course }: { course: Course }) {
  const { t, data, open } = useHub();
  const items = gradeItems(data, course.id).sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const grade = gradeFor(data,course.id);
  const weight = completedWeight(data,course.id);
  const assigned = items.reduce((sum,g) => sum + g.weight,0);
  return <>
    <div className="acad-metrics">
      <Metric label={t("Current grade","当前成绩")} value={percent(grade)} tone="mint" icon={ChartNoAxesCombined}/>
      <Metric label={t("Graded weight","已评分权重")} value={percent(weight)} tone="lilac" icon={Percent}/>
      <Metric label={t("Assigned weight","已分配权重")} value={percent(assigned)} tone="blue" icon={ClipboardCheck}/>
      <Metric label={t("Target grade","目标成绩")} value={percent(course.targetGrade)} tone="peach" icon={Target}/>
    </div>
    <TargetCalculator key={`${course.id}:${grade}:${weight}:${course.targetGrade}`} grade={grade} weight={weight} target={course.targetGrade}/>
    {items.length === 0 ? <Empty icon={ClipboardCheck} title={t("No assessments yet","暂无评分项目")}/> :
      <section className="panel acad-table-wrap">
        <table className="acad-table">
          <thead><tr>
            <th>{t("Assessment","项目")}</th>
            <th>{t("Category","分类")}</th>
            <th>{t("Status","状态")}</th>
            <th>{t("Score","得分")}</th>
            <th>{t("Weight","权重")}</th>
            <th>{t("Contribution","加权得分")}</th>
            <th aria-label={t("Edit","编辑")}></th>
          </tr></thead>
          <tbody>{items.map(g => {
            const gradeItem = "category" in g;
            const graded = g.status === "Graded" && g.score !== null;
            const edit = () => open(gradeItem ? "grade" : "assignment",{id:g.id});
            return <tr key={g.id}>
              <td className="acad-title"><button className="acad-link" onClick={edit}>{g.title}</button></td>
              <td>{gradeItem ? term(t,g.category) || "\u2013" : term(t,g.type)}</td>
              <td><Tag value={graded ? g.estimated ? "Estimated" : "Official" : "Ungraded"}/></td>
              <td>{graded ? `${g.score} / ${g.maxScore}` : "\u2013"}</td>
              <td>{percent(g.weight)}</td>
              <td>{percent(graded ? g.score! / g.maxScore * g.weight : null)}</td>
              <td><button className="icon-btn" onClick={edit} title={t("Edit","编辑")}><Pencil size={15}/></button></td>
            </tr>;
          })}</tbody>
        </table>
      </section>}
  </>;
}

export function Gradebook({ courseId }: { courseId?: string }) {
  const { t, data, open } = useHub();
  const [selected, setSelected] = useState(courseId || "");
  const course = data.courses.find(c => c.id === selected) || data.courses[0];
  const add = <button className="btn primary" onClick={() => open("grade",{courseId:course?.id})}>
    <Plus size={16}/>{t("Add assessment","添加评分项目")}
  </button>;
  return <div className="acad stack">
    {!courseId && <PageHeader title={t("Gradebook","成绩簿")}>{course && add}</PageHeader>}
    {!course ? <>
      <Empty title={t("No courses yet","尚未添加课程")} icon={BookOpen}>
        <button className="btn primary" onClick={() => open("course")}><Plus size={16}/>{t("Add course","添加课程")}</button>
      </Empty>
      <TargetCalculator grade={null} weight={0} target={null}/>
    </> : <>
      <div className="acad-toolbar">
        {courseId ? <><h2>{t("Grades","成绩")}</h2>{add}</> :
          <select value={course.id} onChange={e => setSelected(e.target.value)} aria-label={t("Course","课程")}>
            {data.courses.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
          </select>}
      </div>
      <Assessments course={course}/>
    </>}
  </div>;
}
