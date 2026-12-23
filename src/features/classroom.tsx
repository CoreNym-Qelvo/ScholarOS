"use client";

import {useEffect,useState} from "react";
import {useSearchParams} from "next/navigation";
import {api,useHub} from "@/lib/store";
import {usePreference} from "./preference";

type Settings={map:Record<string,string>;auto:boolean};
const defaults:Settings={map:{},auto:false};
type Result={connected:boolean;assignments:number;notes:number};
const sync=(id:string,map:Settings["map"])=>api<Result>("classroom",{action:"sync",map},"POST",id);

export function ClassroomSync(){
  const {user,refresh,toast,t}=useHub();
  const [settings]=usePreference("classroom",defaults);
  useEffect(()=>{
    if(!settings.auto||!Object.keys(settings.map).length)return;
    const key="classroom-time:"+user.id;
    let running=false;
    async function run(){
      if(running||document.hidden||Date.now()-Number(localStorage.getItem(key))<900000)return;
      running=true;
      try{
        const result=await sync(user.id,settings.map);
        if(!result.connected)throw new Error();
        localStorage.setItem(key,String(Date.now()));
        if(result.assignments||result.notes)await refresh();
      }catch{toast(t("Check Classroom connection","请检查 Google 课堂连接"));}
      finally{running=false;}
    }
    void run();
    const timer=setInterval(run,900000);
    return ()=>clearInterval(timer);
  },[settings,user.id,refresh,t,toast]);
  return null;
}

export default function Classroom(){
  const {data,user,t,refresh}=useHub();
  const [settings,save]=usePreference("classroom",defaults);
  const [courses,setCourses]=useState<{id:string;name:string}[]>();
  const [busy,setBusy]=useState(false);
  const [message,show]=useState("");
  const status=useSearchParams().get("status");
  useEffect(()=>{
    let live=true;
    api<{courses?:typeof courses}>("classroom",{action:"courses"},"POST",user.id)
      .then(r=>{if(live)setCourses(r.courses);}).catch(e=>{if(live)show(e.message);});
    return ()=>{live=false;};
  },[user.id]);
  async function act(action:"start"|"sync"|"disconnect"){
    setBusy(true);show("");
    try{
      if(action==="sync"){
        const r=await sync(user.id,settings.map);
        if(!r.connected)throw new Error(t("Reconnect Classroom","请重新连接 Google 课堂"));
        await refresh();
        show(t("Changes","更新")+" · "+r.assignments+t(" assignments"," 项作业")+" / "+r.notes+t(" notes"," 条笔记"));
      }else{
        const r=await api<{url:string}>("classroom",{action},"POST",user.id);
        save(defaults);
        if(action==="start")location.assign(r.url);
        else setCourses(undefined);
      }
    }catch(e){show((e as Error).message);}
    finally{setBusy(false);}
  }
  return <div className="stack">
    <h1>{t("Google Classroom","Google 课堂")}</h1>
    <section className="panel stack">
      <h2>{t("Connect your courses","关联你的课程")}</h2>
      <p>{t("Read-only import. Dated work goes to Assignments. Materials and undated posts go to Notes with Classroom links. Local grades are preserved.","只读导入。有截止时间的任务进入作业，资料和无截止时间的任务以原文链接保存到笔记。保留本地成绩。")}</p>
      {status==="failed"&&<p role="alert">{t("Authorization failed","授权失败")}</p>}
      {courses?.map(c=><label key={c.id}>{c.name}
        <select disabled={busy} value={settings.map[c.id]??""} onChange={e=>{
          const map={...settings.map};
          if(e.target.value)map[c.id]=e.target.value;else delete map[c.id];
          save({...settings,map});
        }}>
          <option value="">{t("Skip","跳过")}</option>
          {data.courses.map(course=><option key={course.id} value={course.id}>{course.code} · {course.name}</option>)}
        </select>
      </label>)}
      {courses?.length===0&&<p>{t("No active student courses","没有在读课程")}</p>}
      {courses&&<>
        <label><input type="checkbox" checked={settings.auto} onChange={e=>save({...settings,auto:e.target.checked})}/> {t("Sync every 15 minutes while Dashboard is visible","首页打开并可见时每 15 分钟同步")}</label>
        <button className="btn primary" disabled={busy||!Object.keys(settings.map).length} onClick={()=>act("sync")}>{t("Sync now","立即同步")}</button>
      </>}
      <button className="btn" disabled={busy} onClick={()=>act(courses?"disconnect":"start")}>{courses?t("Disconnect this browser","断开此浏览器"):t("Connect Classroom","连接 Google 课堂")}</button>
      <p role="status">{busy?t("Working…","处理中…"):message}</p>
    </section>
  </div>;
}
