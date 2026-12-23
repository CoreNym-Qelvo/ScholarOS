"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { LayoutDashboard, BookOpen, CalendarDays, ClipboardCheck, GraduationCap, Timer, CalendarRange, FolderOpen, BrainCircuit, Sparkles, NotebookPen, Languages, ChartColumn, Settings2, Grid2X2, PanelLeft, Search, Bell, X, Menu, BookMarked, ChevronDown, LogOut, CheckCheck, Sun, Moon, UserRound, CircleUserRound, ArrowUpRight, Target, Shield, FileText } from "lucide-react";
import { api, useHub } from "@/lib/store";
import { pageTitle } from "@/lib/brand";
import { navItems } from "@/lib/navigation";
import { addDays, clock, dayKey, formatDate, today } from "@/lib/dates";
import { isDone, elapsed } from "@/lib/metrics";
import { Empty, LanguageSwitch, Modal, Tip } from "./ui";
import { Brand } from "./brand";

const AcademicDialogs=dynamic(()=>import("@/features/academics/dialogs").then(m=>m.AcademicDialogs));
const LearningDialogs=dynamic(()=>import("@/features/learning").then(m=>m.LearningDialogs));
const icons=[LayoutDashboard,BookOpen,ClipboardCheck,CalendarDays,BookMarked,Target,Timer,CalendarRange,FolderOpen,BrainCircuit,Sparkles,NotebookPen,Languages,Grid2X2,GraduationCap,ChartColumn,GraduationCap,BookOpen,Settings2];

export function Avatar(){
  const {data:{profile},user}=useHub();
  return <span className="avatar">{profile.avatar?<img alt="" src={profile.avatar}/>:user.guest && profile.name==="Student"?<UserRound size={21}/>:profile.name.slice(0,1).toUpperCase()}</span>;
}
function Sidebar({hide}:{hide:()=>void}){
  const path=usePathname();
  const {t,data}=useHub();
  const groups:Record<string,string>={courses:t("Academics","学业"),study:t("Learning","学习"),contributions:t("Progress","进展")};
  const active=data.sessions.find(s=>s.status!=="Completed");
  const [,tick]=useState(0);
  useEffect(()=>{
    if(!active)return;
    const id=setInterval(()=>tick(i=>i+1),1000);
    return ()=>clearInterval(id);
  },[active]);
  return <aside className="sidebar">
    <div className="wordmark between"><Brand href="/dashboard"/><button className="icon-btn mobile-only" aria-label={t("Close","关闭")} onClick={hide}><X size={18}/></button></div>
    <nav>
      {navItems.map(({key,en,zh},i)=>{
        const Icon=icons[i];
        return <div key={key} className={`nav-${key}`}>
          {groups[key] && <h4>{groups[key]}</h4>}
          <Link href={`/${key}`} prefetch={false} title={t(en,zh)} aria-current={path.split("/")[1]===key?"page":undefined} onClick={hide}>
            <Icon size={18}/><span>{t(en,zh)}</span>
            {key==="study" && active && <em className="live-time" suppressHydrationWarning>{clock(elapsed(active))}</em>}
          </Link>
        </div>;
      })}
    </nav>
  </aside>;
}
function SearchDialog({onClose}:{onClose:()=>void}){
  const {data,t,open}=useHub();
  const [q,setQ]=useState("");
  const router=useRouter();
  const results=[
    ...navItems.map(n=>({label:t(n.en,n.zh),section:t("Page","页面"),go:()=>router.push(`/${n.key}`)})),
    {label:t("My Academic Profile","我的学业资料"),section:t("Settings","设置"),go:()=>router.push("/settings?tab=academic")},
    {label:t("Four-semester plan","四学期规划"),section:t("Settings","设置"),go:()=>router.push("/settings?tab=semesters")},
    {label:t("School templates","学校课程模板"),section:t("My Courses","我的课程"),go:()=>router.push("/courses?tab=templates")},
    ...data.courses.map(c=>({label:`${c.code} ${c.name}`,section:t("Course","课程"),go:()=>router.push(`/courses/${c.id}`)})),
    ...data.assignments.map(a=>({label:a.title,section:t("Assignment","作业"),go:()=>router.push(`/assignments/${a.id}`)})),
    ...data.notes.map(n=>({label:n.title,section:t("Note","笔记"),go:()=>open("note",{id:n.id})})),
    ...data.plans.map(p=>({label:p.title,section:t("Plan","计划"),go:()=>open("plan",{id:p.id})})),
    ...data.calendar.map(e=>({label:e.title,section:t("Event","日程"),go:()=>open("calendar",{id:e.id})})),
    ...data.resources.map(r=>({label:r.title,section:t("File","文件"),go:()=>window.open(`/api/uploads/${r.id}`,"_blank","noopener")})),
  ].filter(r=>r.label.toLocaleLowerCase().includes(q.toLocaleLowerCase().trim())).slice(0,40);
  return <Modal title={t("Search workspace","搜索工作区")} onClose={onClose}>
    <input type="search" autoFocus placeholder={t("Search courses, assignments, notes...","搜索课程、作业、笔记…")} value={q} onChange={e=>setQ(e.target.value)} onKeyDown={e=>{if(e.key==="Enter" && results[0]){onClose();results[0].go();}}}/>
    <div className="search-list">{results.map((r,i)=><button className="between" key={i} onClick={()=>{onClose();r.go();}}>{r.label}<small className="muted">{r.section}</small></button>)}
      {!results.length && <Empty title={t("No results","没有结果")} icon={Search}/>}</div>
  </Modal>;
}
export function Shell({children}:{children:ReactNode}){
  const [mini,setMini]=useState(false);
  const [drawer,setDrawer]=useState(false);
  const [ready,setReady]=useState(false);
  const [switching,setSwitching]=useState(false);
  const [menu,setMenu]=useState("");
  const [graduationAttention,setGraduationAttention]=useState(false);
  const {data,user,t,dialog,update,toast,ask}=useHub();
  const {profile:p}=data;
  const path=usePathname();
  const [now,setNow]=useState(()=>today(p.timezone));
  const page=navItems.find(n=>n.key===path.split("/")[1]) || navItems[0];
  const reminders=p.reminders?data.assignments.filter(a=>!isDone(a) && [0,1,3].some(n=>addDays(now,n)===dayKey(a.dueDate,p.timezone))).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)):[];
  const key=(id:string)=>`${id}:${now}`;
  const unread=reminders.filter(a=>!p.readNotifications.includes(key(a.id)));
  const graduationDue=!!(p.reminders&&p.expectedGraduation&&p.expectedGraduation<=addDays(now,30));
  const graduationKey=key(`graduation:${p.expectedGraduation}`);
  const graduationReminder=graduationDue&&graduationAttention;
  const graduationUnread=graduationReminder&&!p.readNotifications.includes(graduationKey);
  const unreadKeys=[...unread.map(a=>key(a.id)),...(graduationUnread?[graduationKey]:[])];
  function markRead(ids:string[]){
    return update({readNotifications:[...new Set([...p.readNotifications,...ids])].slice(-2000)}).catch(()=>{});
  }
  useEffect(()=>{
    let active=true;
    if(graduationDue) api<{needsAttention:boolean}>("graduation/check",undefined,"GET",user.id)
      .then(result=>{if(active)setGraduationAttention(result.needsAttention);})
      .catch(()=>{if(active)setGraduationAttention(false);});
    else setGraduationAttention(false);
    return ()=>{active=false;};
  },[data.courses,data.graduation,graduationDue,p.expectedGraduation,p.ruleId,user.id]);
  const toggle=()=>update({theme:p.theme==="dark"?"light":"dark"}).catch(()=>{});
  useEffect(()=>{document.title=pageTitle(page[p.locale]);},[page,p.locale]);
  useEffect(()=>{
    setReady(true);
    const updateDay=()=>setNow(today(p.timezone));
    updateDay();
    const id=setInterval(updateDay,30000);
    const keydown=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){setDrawer(false);setMenu("");}
      if((e.ctrlKey || e.metaKey)&&e.key.toLowerCase()==="k" && !dialog){e.preventDefault();setMenu("search");}
    };
    document.addEventListener("keydown",keydown);
    return ()=>{document.removeEventListener("keydown",keydown);clearInterval(id);};
  },[p.timezone,dialog]);
  async function logout(){
    setMenu("");
    if(user.guest && !await ask(t("Signing out ends guest access. Register first to keep your work. Sign out?","退出后将无法再访问访客数据。注册可以保留记录。仍要退出吗？")))return;
    try{await api("auth/logout",{},"POST",user.id);location.replace("/login");}catch(e){if(e instanceof Error) toast(e.message);}
  }
  return <div aria-busy={!ready} className={`frame ${mini?"mini":""} ${drawer?"drawer":""}`}>
    {drawer && <button aria-label={t("Close","关闭")} className="scrim" onClick={()=>setDrawer(false)}/>}
    <Sidebar hide={()=>setDrawer(false)}/>
    <div className="workspace-body">
      <header className="topbar">
        <div className="row">
          <Tip label={t("Toggle sidebar","切换侧栏")}><button aria-label={t("Toggle sidebar","切换侧栏")} className="icon-btn desktop-only" onClick={()=>setMini(!mini)}><PanelLeft size={19}/></button></Tip>
          <button className="icon-btn mobile-only" aria-label={t("Menu","菜单")} onClick={()=>setDrawer(true)}><Menu size={21}/></button>
          <span className="bar-rule"/><strong>{t(page.en,page.zh)}</strong>
        </div>
        <div className="row tools">
          <button aria-label={t("Search","搜索")} className="search-trigger" onClick={()=>setMenu("search")}><Search size={17}/><span>{t("Search...","搜索…")}</span><kbd>Ctrl K</kbd></button>
          <LanguageSwitch compact locale={p.locale} disabled={switching} onSwitch={locale=>{
            setSwitching(true);
            update({locale}).catch(()=>{}).finally(()=>setSwitching(false));
          }}/>
          <Tip label={t("Switch theme","切换主题")}><button className="icon-btn theme-toggle" aria-label={t("Switch theme","切换主题")} onClick={toggle}>{p.theme==="dark"?<Sun size={19}/>:<Moon size={19}/>}</button></Tip>
          <Tip label={t("Notifications","通知")}><button className="icon-btn bell" aria-label={t("Notifications","通知")} onClick={()=>setMenu("inbox")}><Bell size={19}/>{!!unreadKeys.length && <i/>}</button></Tip>
          <span className="bar-rule"/>
          <button className="row account" aria-label={t("Account","账户")} onClick={()=>setMenu("account")}><Avatar/><ChevronDown size={15}/></button>
        </div>
      </header>
      <main className="content" key={`${path}:${now}`}>{children}</main>
    </div>
    {menu==="search" && <SearchDialog onClose={()=>setMenu("")}/>}
    {menu && menu!=="search" && <>
      <button className="menu-close" aria-label={t("Close","关闭")} onClick={()=>setMenu("")}/>
      {menu==="account"?<div className="popover account-menu" onClick={()=>setMenu("")}>
        <div className="profile-summary"><b>{user.guest&&p.name==="Student"?t("Student","同学"):p.name}</b><small>{user.email || t("Local guest","本地访客")}</small></div>
        <Link href="/settings"><CircleUserRound size={17}/>{t("Profile & settings","个人设置")}</Link>
        <Link href="/privacy"><Shield size={17}/>{t("Privacy Policy","隐私协议")}</Link>
        <Link href="/terms"><FileText size={17}/>{t("Terms of Use","用户协议")}</Link>
        {user.guest && <><Link href="/register"><ArrowUpRight size={17}/>{t("Create account","注册账户")}</Link><Link href="/login"><UserRound size={17}/>{t("Sign in","登录")}</Link></>}
        <button onClick={logout}><LogOut size={17}/>{t("Sign out","退出登录")}</button>
      </div>:<div className="popover inbox">
        <div className="between"><b>{t("Notifications","通知")}</b>
          {!!unreadKeys.length && <button className="icon-btn" title={t("Mark all read","全部已读")} onClick={()=>void markRead(unreadKeys)}><CheckCheck size={17}/></button>}</div>
        {graduationReminder && <Link href="/graduation" onClick={()=>{setMenu("");void markRead([graduationKey]);}}>
          <strong>{t("Review graduation requirements","检查毕业要求")}{graduationUnread?" •":""}</strong>
          <small>{t("Expected graduation","预计毕业时间")} {formatDate(p.expectedGraduation,p.timezone,p.locale,{dateStyle:"medium"})}</small>
        </Link>}
        {reminders.map(a=><Link href={`/assignments/${a.id}`} key={a.id} onClick={()=>{setMenu("");void markRead([key(a.id)]);}}>
          <strong>{a.title}{unread.includes(a)?" •":""}</strong><small>{formatDate(a.dueDate,p.timezone,p.locale,{dateStyle:"medium",timeStyle:"short"})}</small></Link>)}
        {!graduationReminder&&!reminders.length && <Empty icon={Bell} title={t("No new reminders","没有新提醒")}/>}
      </div>}
    </>}
    {dialog && ["resource","note"].includes(dialog.kind)?<LearningDialogs/>:dialog?<AcademicDialogs/>:null}
  </div>;
}
