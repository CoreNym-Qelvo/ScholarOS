"use client";

import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";
import { Maximize2, Minimize2, Pause, Play, Plus, Square, Timer, Trash2 } from "lucide-react";
import { Empty, Field, Modal, PageHeader, Tip } from "@/components/ui";
import { clock, dayKey, duration, formatDate, localInput, today, toUTC } from "@/lib/dates";
import { elapsed } from "@/lib/metrics";
import { useHub } from "@/lib/store";
import type { Session } from "@/lib/model";
import "./personal.css";

const entrySchema=z.object({
  start:z.iso.datetime({local:true,precision:-1}),
  end:z.iso.datetime({local:true,precision:-1}),
  notes:z.string().max(16000),
});

function CourseSelector({id,set,disabled=false}:{id:string;set:(id:string)=>void;disabled?:boolean}){
  const {data,t}=useHub();
  return <Field label={t("Course","课程")}><select value={id} disabled={disabled} onChange={e=>set(e.target.value)}>
    <option value="">{t("Independent study","自主学习")}</option>
    {data.courses.map(c=><option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}</select></Field>;
}
function Manual({close}:{close:()=>void}){
  const {data:{profile:p},t,ask,command,toast}=useHub();
  const [courseId,setCourse]=useState("");
  const [busy,setBusy]=useState(false);
  const local=(offset=0)=>localInput(new Date(Date.now()-offset).toISOString(),p.timezone);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const values=entrySchema.safeParse(Object.fromEntries(new FormData(event.currentTarget)));
    const invalid=t("Choose a valid past time range.","请选择有效的历史时间范围。");
    if(!values.success)return toast(invalid);
    const {start,end,notes}=values.data;
    const startedAt=toUTC(start,p.timezone);
    const endedAt=toUTC(end,p.timezone);
    const diff=Date.parse(endedAt)-Date.parse(startedAt);
    if(diff<=0 || Date.parse(endedAt)>Date.now() || localInput(startedAt,p.timezone)!==start || localInput(endedAt,p.timezone)!==end)return toast(invalid);
    const confirmed=diff>28800000;
    if(confirmed && !await ask(t("Record more than eight hours?","确认记录超过八小时的学习时长吗？")))return;
    setBusy(true);
    try{await command("study/manual",{courseId,startedAt,endedAt,notes,confirmed});close();}
    catch{setBusy(false);}
  }
  return <Modal title={t("Manual entry","手动补录")} onClose={close}><form onSubmit={submit} className="stack">
    <CourseSelector id={courseId} set={setCourse}/>
    <Field label={t("Start time","开始时间")}><input name="start" type="datetime-local" required max={local()} defaultValue={local(1800000)}/></Field>
    <Field label={t("End time","结束时间")}><input name="end" type="datetime-local" required max={local()} defaultValue={local()}/></Field>
    <Field label={t("Notes","备注")}><textarea name="notes" maxLength={16000}/></Field>
    <button className="btn primary" disabled={busy}>{t("Save session","保存学习记录")}</button>
  </form></Modal>;
}
function Tracker({active}:{active?:Session}){
  const {command,t,ask,toast,remove}=useHub();
  const [course,setCourse]=useState(active?.courseId||"");
  const [notes,setNotes]=useState(active?.notes||"");
  const [now,setNow]=useState(0);
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    setNow(Date.now());
    if(active?.status!=="Running") return;
    const id=setInterval(()=>setNow(Date.now()),500);
    return ()=>clearInterval(id);
  },[active?.status]);
  const seconds=active?elapsed(active,now):0;
  const paused=active?.status==="Paused";
  async function act(action:string){
    const confirmed=action==="finish" && seconds>=8*3600;
    if(confirmed&&!await ask(t("This session is over eight hours. Save it?","本次学习超过八小时，确认保存吗？")))return;
    setBusy(true);
    try{
      await command(`study/${action}`,{id:active?.id,courseId:course,notes,confirmed});
      if(action==="finish")toast(t("Study session saved.","学习记录已保存。"));
    }catch{/* The workspace displays the server error. */}finally{setBusy(false);}
  }
  return <div className="panel focus-timer stack">
    <div className="timer-body">
      <div className="row"><Timer size={18}/>{!active?t("Ready to study","准备学习"):paused?t("Paused","已暂停"):t("Currently studying","正在学习")}</div>
      <output aria-label={t("Elapsed study time","本次学习时长")} aria-live="off">{clock(seconds)}</output>
      <div className="actions">
        {active?<><button className="btn" disabled={busy || !now} onClick={()=>act(paused?"resume":"pause")}>
          {paused?<Play size={16}/>:<Pause size={16}/>}{paused?t("Resume","继续"):t("Pause","暂停")}</button>
          <button className="btn primary" disabled={busy || !now || !seconds} onClick={()=>act("finish")}><Square size={15} fill="currentColor"/>{t("Finish","结束")}</button>
          <Tip label={t("Discard session","放弃本次学习")}><button className="icon-btn" aria-label={t("Discard session","放弃本次学习")} disabled={busy} onClick={()=>remove("sessions",active.id,t("Discard this unfinished session?","放弃本次未完成的学习吗？"))}><Trash2 size={17}/></button></Tip></>
        :<button className="btn primary" disabled={busy || !now} onClick={()=>act("start")}><Play size={16} fill="currentColor"/>{t("Start studying","开始学习")}</button>}
      </div>
    </div>
    <div className="stack timer-fields">
      <CourseSelector id={course} set={setCourse} disabled={!!active}/>
      <Field label={t("Study notes","学习备注")}><textarea value={notes} onChange={e=>setNotes(e.target.value)} maxLength={16000} rows={3}/></Field>
    </div>
  </div>;
}
export default function Study(){
  const {data,t,remove}=useHub();
  const [focus,setFocus]=useState(false);
  useEffect(()=>{
    if(!focus)return;
    function escape(e:KeyboardEvent){
      if(e.key==="Escape"&&!document.querySelector(".modal"))setFocus(false);
    }
    document.addEventListener("keydown",escape);
    return ()=>document.removeEventListener("keydown",escape);
  },[focus]);
  const [manual,setManual]=useState(false);
  const active=data.sessions.find(s=>s.status!=="Completed");
  const {profile:p}=data;
  const history=data.sessions.filter(s=>s.endedAt).sort((a,b)=>b.endedAt!.localeCompare(a.endedAt!));
  const total=history.filter(s=>dayKey(s.endedAt!,p.timezone)===today(p.timezone)).reduce((n,s)=>n+s.durationSeconds,0);
  useEffect(()=>{
    if(location.hash)document.getElementById(location.hash.slice(1))?.scrollIntoView({block:"center"});
  },[]);
  return <div className={focus?"study-room immersive stack":"study-room stack"}>
    <PageHeader title={t("Study Tracker","学习计时")} subtitle={`${t("Today","今天")} · ${duration(total,p.locale)} / ${duration(p.dailyGoal*60,p.locale)}`}>
      <button className="btn" aria-pressed={focus} onClick={()=>setFocus(!focus)}>
        {focus?<Minimize2 size={16}/>:<Maximize2 size={16}/>}{focus?t("Exit focus","退出专注"):t("Focus mode","专注模式")}
      </button>
      {!focus&&<button className="btn" onClick={()=>setManual(true)}><Plus size={16}/>{t("Manual entry","手动补录")}</button>}
    </PageHeader>
    <Tracker key={active?.id||"inactive"} active={active}/>
    <section className="panel"><h2>{t("Session history","学习历史")}</h2>
      {history.length?history.map(s=>{
        const course=data.courses.find(c=>c.id===s.courseId);
        return <div key={s.id} className="history-entry row" id={s.id}>
          <div><b>{course?`${course.code} · ${course.name}`:t("Independent study","自主学习")}</b>
            {s.manual && <span className="badge">{t("Manual entry","手动补录")}</span>}
            <p className="subtle">{[s.startedAt,s.endedAt!].map(a=>formatDate(a,p.timezone,p.locale,{dateStyle:"medium",timeStyle:"short"})).join(" – ")}</p>
            <p>{s.notes}</p></div><b>{duration(s.durationSeconds,p.locale)}</b>
          <Tip label={t("Delete session","删除学习记录")}><button className="icon-btn" aria-label={t("Delete session","删除学习记录")} onClick={()=>remove("sessions",s.id)}><Trash2 size={16}/></button></Tip>
        </div>;
      }):<Empty title={t("No sessions recorded yet","暂无计时记录")} icon={Timer}/>}</section>
    {manual && <Manual close={()=>setManual(false)}/>}
  </div>;
}
