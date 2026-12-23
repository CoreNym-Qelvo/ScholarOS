"use client";
import {useEffect,useState} from "react";
import type {familyView} from "@/lib/student";
import {api} from "@/lib/store";

export default function Family(){
  const [view,set]=useState<ReturnType<typeof familyView>>();
  useEffect(()=>{
    let live=true;
    const token=location.hash.slice(1);
    const load=()=>api<ReturnType<typeof familyView>>("family",{action:"read",token}).then(v=>{if(live)set(v);}).catch(()=>{if(live)set(null);});
    void load();
    const timer=setInterval(load,60000);
    return ()=>{live=false;clearInterval(timer);};
  },[]);
  return <main className="stack" style={{maxWidth:720,margin:"5vh auto",padding:20}}>
    <h1>ScholarOS · Family / 家长端</h1>
    {!view?<p>{view===null?"Link unavailable or expired / 链接无效或已过期":"Loading… / 加载中…"}</p>:<>
      <small>Read only · Updates every minute / 只读 · 每分钟刷新</small>
      {view.grades&&<section className="panel stack"><h2>Grades / 成绩</h2>{view.grades.map((c,i)=><div className="between" key={i}>{c.code}<b>{c.mark===null?"—":c.mark.toFixed(1)+"%"}</b></div>)}</section>}
      {view.work&&<section className="panel stack"><h2>Assignments / 作业</h2>{view.work.map((a,i)=><p key={i}>{a.done?"✓":"○"} {a.title} · {a.due}</p>)}</section>}
      {view.study&&<section className="panel stack"><h2>Study / 学习</h2><p>Today / 今天 · {view.study.minutes} min</p><p>Streak / 连续学习 · {view.study.currentStreak} days</p></section>}
    </>}
  </main>;
}
