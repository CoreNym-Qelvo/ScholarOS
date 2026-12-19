"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, CalendarCheck, ChartNoAxesColumn, ChevronRight, Clock3, Flame, Grid2X2, History, Trophy } from "lucide-react";
import { Empty, Modal, PageHeader } from "@/components/ui";
import { useHub } from "@/lib/store";
import { activities, activityTypes, byDate, heatmapRange, levelFor, summarize, type Activity } from "@/lib/metrics";
import { addDays, duration, formatDate, today } from "@/lib/dates";
import "./heatmap.css";

function useLabels(){
  const {t}=useHub();
  return {
    study_session:t("Study session","学习计时"),assignment_completed:t("Assignment","作业"),
    quiz_completed:t("Quiz","测验"),note_created:t("Note","笔记"),review_completed:t("Review","复习"),
  };
}
function ActivityList({list,onClose}:{list:Activity[];onClose?:()=>void}){
  const {t,data,open}=useHub();
  const labels=useLabels();
  const router=useRouter();
  const [limit,setLimit]=useState(30);
  function go(a:Activity){
    onClose?.();
    if(a.type==="study_session") router.push(`/study#${a.sourceId}`);
    else if(a.type==="note_created")open("note",{id:a.sourceId});
    else if(a.type==="review_completed"){
      if(data.plans.some(p=>p.id===a.sourceId))open("plan",{id:a.sourceId});
      else router.push(`/esl#${a.sourceId}`);
    }else router.push(`/assignments/${a.sourceId}`);
  }
  return <div className="activity-items">{list.slice(0,limit).map(a=>
    <button key={a.id} className="between" onClick={()=>go(a)}>
      <span><small>{labels[a.type]} {data.courses.find(c=>c.id===a.courseId)?.code}</small>
        <b>{a.type==="study_session" && !data.sessions.find(s=>s.id===a.sourceId)?.notes
          ? a.title==="Manual entry"?t("Manual entry","手动补录"):labels.study_session
          : a.title}</b></span>
      <span className="row">{a.seconds>0 && duration(a.seconds,data.profile.locale)}
        <small>{formatDate(a.at,data.profile.timezone,data.profile.locale,{dateStyle:"medium",timeStyle:"short"})}</small><ChevronRight size={15}/></span>
    </button>)}
    {list.length>limit && <button className="btn small" onClick={()=>setLimit(n=>n+30)}>{t("Show more","查看更多")}</button>}
    {!list.length && <Empty title={t("No activity recorded","暂无学习记录")} icon={History}/>}</div>;
}
function Details({date,items}:{date:string;items:Activity[]}){
  const {data:{profile:p},t}=useHub();
  const labels=useLabels();
  return <>
    <b>{formatDate(date,p.timezone,p.locale,{dateStyle:"long"})}</b>
    <span>{items.length} {t(items.length===1?"contribution":"contributions","次贡献")} · {duration(items.reduce((n,a)=>n+a.seconds,0),p.locale)}</span>
    {activityTypes.map(type=><div key={type} className="between"><span>{labels[type]}</span>
      <strong>{items.filter(a=>a.type===type).length}</strong></div>)}
  </>;
}
export function Heatmap({full=false}:{full?:boolean}){
  const {data,t}=useHub();
  const {profile:p}=data;
  const now=today(p.timezone);
  const list=useMemo(()=>activities(data),[data]);
  const dates=useMemo(()=>byDate(list),[list]);
  const [year,setYear]=useState(0);
  const [selected,setSelected]=useState("");
  const [hover,setHover]=useState<{day:string;left:number;top:number}|null>(null);
  const scroll=useRef<HTMLDivElement>(null);
  const {start,end,days}=useMemo(()=>heatmapRange(now,year),[year,now]);
  const dayLabels=useMemo(()=>days.map(d=>formatDate(d,"UTC",p.locale,{dateStyle:"long"})),[days,p.locale]);
  const stats=useMemo(()=>summarize(list.filter(a=>a.date>=start && a.date<=end),now),[list,start,end,now]);
  const all=useMemo(()=>summarize(list,now),[list,now]);
  const selectedItems=dates.get(selected)||[];
  const years=[...new Set([Number(now.slice(0,4)),Number(now.slice(0,4))-1,...list.map(a=>Number(a.date.slice(0,4)))])].sort((a,b)=>b-a);
  useEffect(()=>{
    const viewport=scroll.current;
    if(!viewport)return;
    let width=0;
    const align=()=>{
      const next=viewport.scrollWidth-viewport.clientWidth;
      if(next===width)return;
      // Keep the most recent week visible when the grid switches to touch sizing.
      if(!year && (!width || viewport.scrollLeft>=width-1))viewport.scrollLeft=next;
      width=next;
    };
    viewport.scrollLeft=0;
    align();
    const observer=new ResizeObserver(align);
    observer.observe(viewport);
    observer.observe(viewport.firstElementChild!);
    return ()=>observer.disconnect();
  },[year]);
  const statsItems=[
    {name:t("Current streak","连续学习"),n:all.currentStreak,icon:Flame,color:"peach"},
    {name:t("Longest streak","最长连续"),n:all.longestStreak,icon:Trophy,color:"lilac"},
    {name:t("Active days","活跃天数"),n:stats.activeDays,icon:CalendarCheck,color:"mint"},
  ];
  function show(day:string,el:HTMLElement){
    const rect=el.getBoundingClientRect();
    setHover({day,left:Math.min(window.innerWidth-220,Math.max(5,rect.left-94)),top:rect.top>225?rect.top-218:rect.bottom+6});
  }
  return <section className={`panel heat ${full?"full-heat":""}`}>
    <div className="between heat-heading">
      <h2 className="row"><Grid2X2 size={18}/>{t("Study Contributions","学习贡献")}</h2>
      {full?<select aria-label={t("Time range","时间范围")} value={year} onChange={e=>setYear(Number(e.target.value))}>
        <option value="0">{t("Last 365 days","最近 365 天")}</option>{years.map(y=><option key={y} value={y}>{t(String(y),`${y} 年`)}</option>)}</select>
        :<Link className="view-link" href="/contributions">{t("View all","查看全部")}<ArrowUpRight size={15}/></Link>}
    </div>
    <div className="between heat-sub">
      <span><b>{stats.total}</b> {t(`${stats.total===1?"contribution":"contributions"} in ${year||"the last year"}`,year?`次贡献 · ${year} 年`:"次贡献 · 最近一年")}</span>
      <div className="row legend">{t("Less","少")}{[0,1,2,3,4].map(n=><i key={n} data-level={n}/>)}{t("More","多")}</div>
    </div>
    <div className="heat-viewport" ref={scroll} onScroll={()=>setHover(null)}>
      <div className="calendar-grid" style={{"--weeks":days.length/7} as CSSProperties}>
        {days.map((d,i)=>i%7===0 && Number(d.slice(8))<=7 && i<days.length-12 && (
          <small key={d} style={{gridColumn:`${2+i/7} / span ${Math.min(3,(days.length-i)/7)}`,gridRow:1}}>{formatDate(d,"UTC",p.locale,{month:"short"})}</small>))}
        {(p.locale==="en"?["Mon","Wed","Fri","Sun"]:["一","三","五","日"]).map((s,i)=><small key={s} className="day-label" style={{gridRow:2+i*2,gridColumn:1}}>{s}</small>)}
        {days.map((day,i)=>{
          if(day<start||day>end)return null;
          const count=dates.get(day)?.length||0;
          return <button key={day} className={`day-cell ${day===now?"is-today":""}`} data-level={levelFor(count)}
            data-date={day} aria-label={t(`${dayLabels[i]}, ${count} ${count===1?"contribution":"contributions"}`,`${dayLabels[i]}，${count} 次贡献`)} disabled={day>now}
            tabIndex={day===(year?start:now)?0:-1}
            onKeyDown={e=>{
              const offset={ArrowUp:-1,ArrowDown:1,ArrowLeft:-7,ArrowRight:7}[e.key];
              if(!offset)return;
              e.preventDefault();
              scroll.current?.querySelector<HTMLButtonElement>(`[data-date="${addDays(day,offset)}"]`)?.focus();
            }}
            style={{gridRow:2+i%7,gridColumn:2+Math.floor(i/7)}}
            onClick={()=>{setHover(null);setSelected(day);}} onMouseEnter={e=>show(day,e.currentTarget)} onMouseLeave={()=>setHover(null)}
            onFocus={e=>show(day,e.currentTarget)} onBlur={()=>setHover(null)}/>;
        })}
      </div>
    </div>
    <div className="heat-numbers">
      {statsItems.map(({name,n,icon:Icon,color})=><div className="row" key={name}>
        <Icon size={17} style={{color:`var(--${color})`}}/><span>{name}</span><b>{n}{t(n===1?" day":" days"," 天")}</b>
      </div>)}
      {full && <div className="row"><Clock3 size={17}/><span>{t("Study time","学习时长")}</span><b>{duration(stats.seconds,p.locale)}</b></div>}
    </div>
    {hover && !selected && <div role="tooltip" className="heat-tip" style={{top:hover.top,left:hover.left}}><Details date={hover.day} items={dates.get(hover.day)||[]}/></div>}
    {selected && <Modal title={formatDate(selected,"UTC",p.locale,{dateStyle:"long"})} onClose={()=>setSelected("")}>
      <div className="muted">{selectedItems.length} {t(selectedItems.length===1?"contribution":"contributions","次贡献")} · {duration(selectedItems.reduce((n,a)=>n+a.seconds,0),p.locale)}</div>
      <ActivityList list={selectedItems} onClose={()=>setSelected("")}/>
    </Modal>}
  </section>;
}
export function Contributions(){
  const {data,t}=useHub();
  const labels=useLabels();
  const [date,setDate]=useState(""),[course,setCourse]=useState(""),[type,setType]=useState("");
  const list=activities(data);
  const totalTime=duration(summarize(list,today(data.profile.timezone)).seconds,data.profile.locale);
  const filtered=list.filter(a=>(!course||a.courseId===course)&&(!date||a.date===date)&&(!type||a.type===type));
  return <div className="stack">
    <PageHeader title={t("Contributions","学习贡献")} subtitle={t(`${list.length} total ${list.length===1?"contribution":"contributions"} · ${totalTime} studied`,`共 ${list.length} 次贡献 · 累计学习 ${totalTime}`)}>
      <Link className="btn" href="/analytics"><ChartNoAxesColumn size={16}/>{t("Analytics","数据分析")}</Link>
    </PageHeader>
    <Heatmap full/>
    <section className="panel stack">
      <div className="between activity-head"><h2>{t("Activity history","学习记录")}</h2>
        <div className="actions">
          <input type="date" aria-label={t("Date","日期")} value={date} onChange={e=>setDate(e.target.value)}/>
          <select aria-label={t("Course","课程")} value={course} onChange={e=>setCourse(e.target.value)}>
            <option value="">{t("All courses","所有课程")}</option>
            {data.courses.map(c=><option value={c.id} key={c.id}>{c.code}</option>)}
          </select>
          <select aria-label={t("Activity","活动类型")} value={type} onChange={e=>setType(e.target.value)}>
            <option value="">{t("All activities","所有活动")}</option>
            {activityTypes.map(type=><option value={type} key={type}>{labels[type]}</option>)}
          </select>
        </div></div>
      <ActivityList list={filtered}/>
    </section>
  </div>;
}
