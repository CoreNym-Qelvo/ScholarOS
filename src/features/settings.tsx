"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { BookOpen, CalendarRange, Check, CircleUserRound, GraduationCap, Languages, LibraryBig, Moon, Plug, Settings2, ShieldCheck, Sparkles, Sun, Trash2, Upload } from "lucide-react";
import { Avatar } from "@/components/shell";
import { PersonalFields } from "@/components/personal-fields";
import { Field, PageHeader } from "@/components/ui";
import { api, useHub } from "@/lib/store";
import { profileSchema, type Profile } from "@/lib/model";
import { AcademicFields, profileError } from "./academic-profile";
import { SemesterPlanner } from "./semester-planner";
import { LegalLinks } from "./legal";
import GoogleServices from "./google-services";
import "./personal.css";

export default function Settings(){
  const {data:{profile:p},t,user,local,localPostgres,aiAvailable,update,toast,upload,ask}=useHub();
  const tabs=[
    {key:"profile",icon:CircleUserRound,label:t("Profile","个人资料")},
    {key:"academic",icon:BookOpen,label:t("Academic settings","学业设置")},
    {key:"semesters",icon:CalendarRange,label:t("Semester plan","学期规划")},
    {key:"ai",icon:Sparkles,label:t("AI settings","AI 设置")},
    {key:"integrations",icon:Plug,label:t("Integrations","集成")},
    {key:"preferences",icon:Settings2,label:t("Preferences","偏好设置")},
  ];
  const param=useSearchParams().get("tab");
  const tab=tabs.find(item=>item.key===param)?.key||"profile";
  const [changes,setChanges]=useState<Partial<Profile>>({});
  const draft={...p,...changes};
  const [busy,setBusy]=useState(false);
  const [saved,setSaved]=useState(false);
  const [showErrors,setShowErrors]=useState(false);
  const change=(v:Partial<Profile>)=>{
    setSaved(false);
    setChanges(prev=>({...prev,...v}));
  };
  useEffect(()=>{
    if(!saved)return;
    const timer=setTimeout(()=>setSaved(false),4400);
    return ()=>clearTimeout(timer);
  },[saved]);
  useEffect(()=>{
    setChanges(prev=>{
      if (!prev.locale) return prev;
      const {locale,...rest}=prev;
      return rest;
    });
  },[p.locale]);
  function selectTab(key:string){
    setSaved(false);
    window.history.replaceState(null,"",`/settings?tab=${key}`);
  }
  const zones=[...new Set([p.timezone,"UTC","Asia/Shanghai","America/Toronto",...Intl.supportedValuesOf("timeZone")])];
  async function save(event:FormEvent){
    event.preventDefault();
    const result=profileSchema.safeParse(draft);
    if(!result.success){
      const issue=result.error.issues[0];
      if(["schoolWebsite","expectedGraduation","enrollmentDate"].includes(String(issue.path[0]))){
        selectTab("academic");
        setShowErrors(true);
        requestAnimationFrame(()=>document.querySelector<HTMLElement>(".academic-fields [aria-invalid=true]")?.focus());
      }else toast(profileError(issue,t));
      return;
    }
    setSaved(false);
    setBusy(true);
    try{
      const diff=Object.fromEntries(Object.entries(result.data).filter(([k,v])=>Object.hasOwn(changes,k)&&v!==p[k as keyof Profile]));
      await update(diff);
      setChanges({});
      setShowErrors(false);
      setSaved(true);
    }catch{/* Handled by workspace. */}finally{setBusy(false);}
  }
  async function deleteAccount(){
    if(!await ask(t("Permanently delete your account, files and all learning records? This cannot be undone.","确认永久删除账号、文件和全部学习记录吗？此操作无法撤销。")))return;
    try{await api("auth/delete",{},"POST",user.id);location.replace("/login");}catch(err){if(err instanceof Error)toast(err.message);}
  }
  async function avatar(file:File){
    setBusy(true);
    try{
      const picture=await upload(file,{title:file.name,category:"Other"});
      const avatar=`/api/uploads/${picture.id}`;
      await update({avatar});
    }catch{/* Handled by workspace. */}finally{setBusy(false);}
  }
  return <div className="stack personal">
    <PageHeader title={t("Settings","设置")}>
      {user.role==="admin" && <Link className="btn violet" href="/admin"><ShieldCheck size={16}/>{t("Admin Panel","管理后台")}</Link>}
    </PageHeader>
    <div className="tabs settings-tabs">{tabs.map(({key,label,icon:Icon})=><button key={key} aria-pressed={tab===key} className={tab===key?"active":""} onClick={()=>selectTab(key)}><Icon size={16}/>{label}</button>)}</div>
    {tab==="semesters" ? <SemesterPlanner/> : tab==="integrations" ? <GoogleServices/> : <form className="panel stack" onSubmit={save} noValidate={tab==="academic"}>
      <h2>{tab==="academic"?t("My Academic Profile","我的学业资料"):tabs.find(item=>item.key===tab)?.label}</h2>
      {tab==="profile" && <>
        <div className="row"><Avatar/><label className="btn small"><Upload size={14}/>{t("Change photo","更换头像")}<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(e.target.files?.[0])void avatar(e.target.files[0]);}}/></label></div>
        <Field label={t("Display name","昵称")}><input value={draft.name} maxLength={180} required onChange={e=>change({name:e.target.value})}/></Field>
        {!user.guest && <PersonalFields locale={p.locale} value={draft} change={change} timezone={draft.timezone}/>}
        <div className="between"><span className="subtle">{user.guest ? t("Local guest account","本地访客账号") : user.email}</span>
          {user.guest && <div className="actions"><Link className="btn small" href="/login">{t("Sign in","登录")}</Link><Link className="btn small" href="/register">{t("Create account","注册账号")}</Link></div>}</div>
        <Field label={t("Time zone","时区")}><select value={draft.timezone} onChange={e=>change({timezone:e.target.value})}>{zones.map(z=><option key={z}>{z}</option>)}</select></Field>
        <p className="subtle">{local
          ? `${t("Local storage","本地存储")} · ${localPostgres ? "PostgreSQL" : "SQLite"}`
          : t("Cloud storage · Supabase","云端存储 · Supabase")}</p>
      </>}
      {tab==="academic" && <>
        <AcademicFields profile={draft} change={change} showErrors={showErrors}/>
        <div className="actions profile-links">
          <Link href="/settings?tab=semesters" className="setting-link"><CalendarRange size={16}/>{t("Four-semester plan","四学期规划")}</Link>
          <Link href="/courses?tab=templates" className="setting-link"><LibraryBig size={16}/>{t("School templates","学校课程模板")}</Link>
          <Link href="/graduation" className="setting-link"><GraduationCap size={17}/>{t("Graduation requirements","毕业要求")}</Link>
        </div>
        <h3 className="profile-goals">{t("Semester and study goals","学期与学习目标")}</h3>
        <Field label={t("Current semester","当前学期")}><input value={draft.semester} placeholder={t("Automatic","自动")} maxLength={160} onChange={e=>change({semester:e.target.value})}/></Field>
        <div className="form-grid">
          <Field label={t("Daily goal (minutes)","每日目标（分钟）")}><input type="number" min={1} max={1440} required value={draft.dailyGoal || ""} onChange={e=>change({dailyGoal:+e.target.value})}/></Field>
          <Field label={t("Weekly goal (hours)","每周目标（小时）")}><input type="number" min={0} max={168} step="any" required value={draft.weeklyGoal} onChange={e=>change({weeklyGoal:+e.target.value})}/></Field>
        </div>
      </>}
      {tab==="ai" && <>
        <div className="subtle">{aiAvailable?t("AI service available for this workspace.","工作区可使用 AI 服务。"):t("AI service is not currently available for this workspace.","当前工作区无法使用 AI 服务。")}</div>
        {!aiAvailable && <p className="muted">{t(
          "The AI service is configured by an administrator in Admin Panel → AI Management. You can still enable your own AI consent below; you will be notified when a model is available.",
          "AI 服务由管理员在“管理后台 → AI 管理”中配置。你仍可在下方开启自己的 AI 授权；模型可用后会正常生效。"
        )}</p>}
        <label className="row"><input type="checkbox" checked={draft.aiEnabled} onChange={e=>change({
          aiEnabled:e.target.checked,aiDocuments:e.target.checked&&draft.aiDocuments,
          aiGrades:e.target.checked&&draft.aiGrades,aiGraduation:e.target.checked&&draft.aiGraduation,
        })}/>{t("Allow questions to be sent to the AI provider","允许向 AI 服务商发送问题")}</label>
        <label className="row"><input type="checkbox" checked={draft.aiDocuments} disabled={!draft.aiEnabled} onChange={e=>change({aiDocuments:e.target.checked})}/>{t("Share selected study materials and notes with the AI provider","与 AI 服务商共享选定的资料和笔记")}</label>
        <label className="row"><input type="checkbox" checked={draft.aiGrades} disabled={!draft.aiEnabled} onChange={e=>change({aiGrades:e.target.checked})}/>{t("Allow AI to read my GradePilot grades, goals and assessment history","允许 AI 读取我的 GradePilot 成绩、目标与考核记录")}</label>
        <label className="row"><input type="checkbox" checked={draft.aiGraduation} disabled={!draft.aiEnabled} onChange={e=>change({aiGraduation:e.target.checked})}/>
          {t("Share grades, graduation progress and semester plans with the AI Graduation Advisor",
            "允许 AI 毕业顾问使用成绩、毕业进度和学期规划")}</label>
        <Field label={t("Explanation language","讲解语言")}><select value={draft.aiLanguage} onChange={e=>change({aiLanguage:e.target.value as Profile["aiLanguage"]})}>
          {profileSchema.shape.aiLanguage.unwrap().options.map((v,i)=><option value={v} key={v}>{t(v,["标准英语","基础英语","中文讲解"][i])}</option>)}</select></Field>
      </>}
      {tab==="preferences" && <>
        <Field label={<span className="row"><Languages size={16}/>{t("Language","语言")}</span>}>
          <select value={draft.locale} onChange={e=>change({locale:e.target.value as Profile["locale"]})}><option value="en">English</option><option value="zh">简体中文</option></select>
        </Field>
        <div className="tabs">
          <button type="button" className={draft.theme==="dark"?"active":""} onClick={()=>change({theme:"dark"})}><Moon size={15}/>{t("Dark","深色")}</button>
          <button type="button" className={draft.theme==="light"?"active":""} onClick={()=>change({theme:"light"})}><Sun size={15}/>{t("Light","浅色")}</button>
        </div>
        <label className="row"><input type="checkbox" checked={draft.reminders} onChange={e=>change({reminders:e.target.checked})}/>
          {t("Assignment and graduation reminders","作业及毕业提醒")}</label>
      </>}
      <div className="actions">
        {saved && <span className="settings-saved" role="status">{t("Settings saved.","设置已保存。")}</span>}
        <button className="btn primary" disabled={busy}><Check size={16}/>{t("Save changes","保存更改")}</button>
      </div>
    </form>}
    {tab==="profile" && <>
      <div className="actions"><button className="btn danger" onClick={deleteAccount}><Trash2 size={15}/>{t("Delete account","删除账号")}</button></div>
      <LegalLinks locale={p.locale} className="settings-legal"/>
    </>}
  </div>;
}
