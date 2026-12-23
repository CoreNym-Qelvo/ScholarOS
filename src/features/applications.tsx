"use client";

import {useState} from "react";
import {useHub} from "@/lib/store";
import {gradeFor} from "@/lib/metrics";
import {programs,topSix} from "@/lib/admissions";
import {usePreference} from "./preference";

type Entry=typeof programs[number] & {id:string;stage:number;deadline:string;notes:string};

export default function Applications(){
  const {t,data,ask}=useHub();
  const [items,save]=usePreference<Entry[]>("applications",[]);
  const [search,filter]=useState("");
  const stages=[t("Shortlist","意向"),t("Preparing","准备中"),t("Submitted","已提交"),t("Offer","已录取"),t("Accepted","已接受"),t("Closed","已结束")];
  const marks=data.courses.filter(c=>c.status!=="Dropped").map(c=>({code:c.code,grade:gradeFor(data,c.id)}));
  function add(program:typeof programs[number]){
    save([{...program,id:crypto.randomUUID(),stage:0,deadline:"",notes:""},...items]);
  }
  return <div className="stack">
    <h1>{t("University applications","大学申请中心")}</h1>
    <section className="panel stack">
      <h2>{t("Ontario · Program shortlist","安省高中生 · 专业选择")}</h2>
      <input type="search" placeholder={t("Search programs","搜索学校或专业")} value={search} onChange={e=>filter(e.target.value)}/>
      <div className="row" style={{flexWrap:"wrap"}}>
        {programs.filter(p=>p.name.toLowerCase().includes(search.toLowerCase())).map(p=>
          <button className="btn" key={p.name} onClick={()=>add(p)}>＋ {p.name}</button>)}
        <button className="btn primary" onClick={()=>add({name:"",required:"",url:"",include:true})}>＋ {t("Custom program","自定义专业")}</button>
      </div>
      <p className="subtle">{t("Saved on this browser. Estimates use your highest Gradebook mark per 4U/M code. Check minimum marks, equivalents and supplements with each school.","申请记录保存在此浏览器。按成绩册每个 4U/M 代码的最高分估算。请向学校确认最低分、等效课程及补充材料。")}</p>
    </section>
    {items.map(item=>{
      const update=(change:Partial<Entry>)=>save(items.map(p=>p.id===item.id?{...p,...change}:p));
      const {average,six,missing}=topSix(marks,item.required,item.include);
      return <section key={item.id} className="panel stack">
        <div className="between"><h2>Top 6 · {average===null?"—":average.toFixed(1)+"%"}</h2>
          {item.url&&/^https:\/\//.test(item.url)&&<a target="_blank" rel="noreferrer" href={item.url}>{t("Admission requirements","录取要求")} ↗</a>}
        </div>
        <label>{t("University and program","大学和专业")}<input value={item.name} onChange={e=>update({name:e.target.value})}/></label>
        <label>{t("Prerequisites · separate alternatives with /","先修课程 · 可替代课程用 / 分隔")}<input value={item.required} onChange={e=>update({required:e.target.value})}/></label>
        <label><input type="checkbox" checked={item.include} onChange={e=>update({include:e.target.checked})}/> {t("Include prerequisites in Top 6","必修课计入 Top 6")}</label>
        <strong>{six.map(m=>m.code+" "+m.grade.toFixed(1)).join(" · ")||t("No eligible grades yet","暂无符合条件的成绩")}</strong>
        {!!missing.length&&<p>{t("Missing marks","缺少成绩")} · {missing.join(" · ")}</p>}
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:12}}>
          <label>{t("Progress","申请进度")}<select value={item.stage} onChange={e=>update({stage:Number(e.target.value)})}>{stages.map((s,i)=><option key={s} value={i}>{s}</option>)}</select></label>
          <label>{t("Deadline","截止日期")}<input type="date" value={item.deadline} onChange={e=>update({deadline:e.target.value})}/></label>
        </div>
        <label>{t("Supplementary requirements and next steps","补充要求和下一步")}<textarea value={item.notes} onChange={e=>update({notes:e.target.value})}/></label>
        <button className="btn" onClick={async()=>{if(await ask(t("Remove application?","移除申请？")))save(items.filter(p=>p.id!==item.id));}}>{t("Remove","移除")}</button>
      </section>;
    })}
  </div>;
}
