"use client";

import Link from "next/link";
import {useEffect,useState} from "react";
import {useSearchParams} from "next/navigation";
import {api,useHub} from "@/lib/store";
import {usePreference} from "./preference";

type Settings={map:Record<string,string>;auto:boolean};
const defaults:Settings={map:{},auto:false};
type Course={id:string;name:string;section?:string;descriptionHeading?:string;room?:string;alternateLink?:string;courseState?:string};
type Connection={configured:boolean;connected:boolean;account:{email:string;hostedDomain:string|null}|null;lastSyncedAt:string|null;syncError:string|null;reconnectRequired:boolean};
type Result={connected:boolean;assignments:number;notes:number;ignoredMappings?:number};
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
        await refresh();
      }catch{toast(t("Check Classroom connection","请检查 Google 课堂连接"));}
      finally{running=false;}
    }
    void run();
    const timer=setInterval(run,900000);
    return ()=>clearInterval(timer);
  },[settings,user.id,refresh,t,toast]);
  return null;
}

function statusMessage(status:string,t:(en:string,zh:string)=>string){
  switch(status){
    case "connected":return t("Google account connected. Classroom courses are ready to map below.","Google 账号已连接，可以在下方匹配 Google 课堂课程。");
    case "cancelled":return t("Google authorization was cancelled.","Google 授权已取消。");
    case "admin-restricted":return t("Your Google Workspace administrator restricted Classroom access. Ask your school administrator to allow ScholarOS for your account, then connect again.","学校 Google Workspace 管理员限制了课堂访问。请联系管理员允许该账号使用 ScholarOS，然后重新连接。");
    case "access-denied":return t("Google Classroom denied access. Ask your school administrator to allow the Classroom API for this account.","Google 课堂拒绝了访问。请联系学校管理员为该账号允许 Classroom API。");
    case "reauth":return t("Google authorization expired. Reconnect your Google Classroom account.","Google 授权已过期，请重新连接 Google 课堂账号。");
    case "failed":return t("Authorization failed. Check your Google account and try again.","授权失败，请检查 Google 账号后重试。");
    default:return "";
  }
}

export default function Classroom(){
  const {data,user,t,refresh}=useHub();
  const [settings,save]=usePreference("classroom",defaults);
  const [connection,setConnection]=useState<Connection>();
  const [courses,setCourses]=useState<Course[]>();
  const [busy,setBusy]=useState(false);
  const [message,show]=useState("");
  const status=useSearchParams().get("status");
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    let live=true;
    async function load(){
      try{
        const next=await api<Connection>("classroom",{action:"status"},"POST",user.id);
        if(!live)return;
        setConnection(next);
        if(!next.connected){setCourses(undefined);return;}
        const result=await api<{connected:boolean;courses?:Course[]}>("classroom",{action:"courses"},"POST",user.id);
        if(!live)return;
        setCourses(result.connected?result.courses:undefined);
      }catch(error){if(live)show((error as Error).message);}
    }
    void load();
    return ()=>{live=false;};
  },[user.id,reload]);
  async function act(action:"start"|"sync"|"disconnect"){
    setBusy(true);show("");
    try{
      if(action==="sync"){
        const r=await sync(user.id,settings.map);
        if(!r.connected)throw new Error(t("Reconnect Classroom","请重新连接 Google 课堂"));
        await refresh();
        setReload(value=>value+1);
        show(t("Changes","更新")+" · "+r.assignments+t(" assignments"," 项作业")+" / "+r.notes+t(" notes"," 条笔记")+(r.ignoredMappings?` · ${t(`${r.ignoredMappings} old course mappings skipped`, `已忽略 ${r.ignoredMappings} 项旧课程匹配`)}`:""));
      }else{
        const r=await api<{url:string}>("classroom",{action},"POST",user.id);
        if(action==="start")location.assign(r.url);
        else {save(defaults);setCourses(undefined);setConnection(undefined);setReload(value=>value+1);}
      }
    }catch(e){show((e as Error).message);}
    finally{setBusy(false);}
  }
  const banner=status?statusMessage(status,t):"";
  return <div className="stack">
    <h1>{t("Google Classroom","Google 课堂")}</h1>
    {banner&&<p role={status==="connected"?"status":"alert"}>{banner}</p>}
    <section className="panel stack">
      <h2>{t("Connect your Google Classroom account","连接 Google 课堂账号")}</h2>
      <p>{t("Google Classroom is a separate authorization that works with any Google account, including the same account you use to sign in to OSSD Hub and sync Calendar. You can change it at any time.","Google 课堂是独立的授权，可使用任意 Google 账号，也可以与登录 OSSD Hub 和同步日历的个人账号相同。你可以随时更换账号。")}</p>
      <p>{t("Read-only import. Dated work goes to Assignments. Materials and undated posts go to Notes with Classroom links. Bound course status, assignment details, exam/quiz types, submission status and assigned grades follow Google Classroom; local grades are preserved.","只读导入。有截止时间的任务进入作业，资料和无截止时间的任务以原文链接保存到笔记。已绑定的课程状态、作业信息、考试/测验类型、提交状态和教师给分以 Google Classroom 为准；本地成绩保留。")}</p>
      {connection?.connected&&connection.account&&<p className="row"><span className="badge">{t("Connected","已连接")}</span><strong>{connection.account.email}</strong></p>}
      {connection?.lastSyncedAt&&<p className="subtle">{t("Last synced","上次同步")} · {new Date(connection.lastSyncedAt).toLocaleString(data.profile.locale==="zh"?"zh-CN":"en-US")}</p>}
      {connection?.reconnectRequired&&<p role="alert">{t("Reconnect your Google Classroom account. This connection was made before the account was verified.","请重新连接 Google 课堂账号。此连接建立于账号校验之前。")}</p>}
      {connection?.syncError&&<p role="status">{statusMessage(connection.syncError,t)||t("The last Classroom sync failed. Reconnect the Google Classroom account or check the course mapping.","上次 Google 课堂同步失败，请重新连接 Google 课堂账号或检查课程匹配。")}</p>}
      {connection?.configured===false&&<p className="muted">{t("Google Classroom is not configured on this server.","此服务器尚未配置 Google 课堂。")}</p>}
      {courses?.map(c=><label key={c.id}>{c.name}{c.section?` · ${c.section}`:""}
        {c.courseState&&c.courseState!=="ACTIVE"?<span className="muted"> · {c.courseState==="ARCHIVED"?t("Archived","已归档"):c.courseState==="PROVISIONED"?t("Not active","未启用"):c.courseState}</span>:null}
        <select disabled={busy} value={settings.map[c.id]??""} onChange={e=>{
          const map={...settings.map};
          if(e.target.value)map[c.id]=e.target.value;else delete map[c.id];
          save({...settings,map});
        }}>
          <option value="">{t("Skip","跳过")}</option>
          {data.courses.map(course=><option key={course.id} value={course.id}>{course.code} · {course.name}</option>)}
        </select>
      </label>)}
      {courses?.length===0&&<p>{t("No student courses found","没有找到学生课程")}</p>}
      {courses&&<>
        <label><input type="checkbox" checked={settings.auto} onChange={e=>save({...settings,auto:e.target.checked})}/> {t("Sync every 15 minutes while Dashboard is visible","首页打开并可见时每 15 分钟同步")}</label>
        <button className="btn primary" disabled={busy||!Object.keys(settings.map).length} onClick={()=>act("sync")}>{t("Sync now","立即同步")}</button>
      </>}
      <div className="actions">
        {connection?.connected&&<button className="btn" disabled={busy} onClick={()=>act("start")}>{t("Reconnect account","重新连接账号")}</button>}
        <button className="btn" disabled={busy} onClick={()=>act(connection?.connected?"disconnect":"start")}>{connection?.connected?t("Disconnect account","断开账号连接"):t("Connect Classroom","连接 Google 课堂")}</button>
        <Link className="btn" href="/settings?tab=integrations">{t("Google Services settings","Google 服务设置")}</Link>
      </div>
      <p role="status">{busy?t("Working…","处理中…"):message}</p>
    </section>
  </div>;
}
