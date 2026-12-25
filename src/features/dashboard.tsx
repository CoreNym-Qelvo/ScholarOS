"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ArrowUpRight, BookOpen, BrainCircuit, CalendarDays, CalendarPlus, CalendarRange, ChartNoAxesCombined, CheckCheck, ChevronDown, ChevronLeft, ChevronRight, CircleCheckBig, ClipboardCheck, Clock3, GraduationCap, ListChecks, Moon, Pencil, Play, Plus, RefreshCw, Sun, Sunrise, Target, Timer } from "lucide-react";
import { useRouter } from "next/navigation";
import { api, useHub } from "@/lib/store";
import type { AssistantOverview, Concept } from "@/lib/assistant";
import { averageGrade, credits, elapsed, gradeFor, isDone } from "@/lib/metrics";
import { addDays, dayKey, duration, formatDate, localInput, monthGrid, today } from "@/lib/dates";
import { Tip } from "@/components/ui";
import { term as academicTerm } from "./academics/shared";
import { weekSummary } from "./academics/week";
import { Heatmap } from "./contributions";
import { GradePilotDashboard } from "./gradepilot/dashboard-card";
import "./dashboard.css";

function Welcome(){
  const {data:{profile:p},t,open,user}=useHub();
  const router=useRouter();
  const [menu,setMenu]=useState(false);
  const now=new Date().toISOString();
  const hour=Number(localInput(now,p.timezone).slice(11,13));
  const Icon=hour<6||hour>=18?Moon:hour<12?Sunrise:Sun;
  const hello=hour<6||hour>=18?t("Good evening","晚上好"):hour<12?t("Good morning","早上好"):t("Good afternoon","下午好");
  const month=Number(dayKey(now,p.timezone).slice(5,7));
  const year=today(p.timezone).slice(0,4);
  const term=month>=9?t("Fall","秋季"):month>=7?t("Summer","夏季"):month>=2?t("Spring","春季"):t("Winter","冬季");
  useEffect(()=>{
    function hit(e:KeyboardEvent){if(e.key==="Escape")setMenu(false);}
    document.addEventListener("keydown",hit);
    return ()=>document.removeEventListener("keydown",hit);
  },[]);
  return <div className="between welcome">
    <div><h1>{hello}{t(", ","，")}{user.guest && p.name==="Student"?t("Student","同学"):p.name}<Icon size={25}/></h1>
      <div className="welcome-meta">{formatDate(now,p.timezone,p.locale,{dateStyle:"full"})}
        <i/>{p.semester || t(`${term} ${year}`,`${year} 年${term}学期`)}
        <Link className="row" href={p.semesterPlan && !p.semesterDraft ? "/courses?tab=semesters" : "/settings?tab=semesters"}>
          <CalendarRange size={15}/>{p.semesterDraft ? t("Continue semester draft","继续学期草稿") :
            p.semesterPlan ? t("Semester plan","学期规划") : t("Plan four semesters","规划四个学期")}
        </Link></div></div>
    <div className="quick">
      <button className="btn violet" aria-expanded={menu} onClick={()=>setMenu(!menu)}><Plus size={17}/>{t("Quick add","快速添加")}<ChevronDown size={15}/></button>
      {menu && <><button className="menu-close" aria-label={t("Close","关闭")} onClick={()=>setMenu(false)}/>
        <div className="popover quick-options">
          {[
            {kind:"course",label:t("Add course","添加课程"),icon:BookOpen},
            {kind:"assignment",label:t("Add assignment","添加作业"),icon:ClipboardCheck},
            {kind:"study",label:t("Start studying","开始学习"),icon:Timer},
            {kind:"calendar",label:t("Add event","添加日程"),icon:CalendarPlus},
            {kind:"plan",label:t("Add study task","添加学习任务"),icon:ListChecks},
          ].map(({kind,label,icon:Icon})=><button key={kind} onClick={()=>{setMenu(false);if(kind==="study")router.push("/study");else open(kind);}}><Icon size={16}/>{label}</button>)}
        </div></>}
    </div>
  </div>;
}
function Overview(){
  const {data,t}=useHub();
  const grade=averageGrade(data);
  return <div className="overview">
    {[
      {label:t("Active courses","在学课程"),value:data.courses.filter(c=>c.status==="In Progress").length,icon:BookOpen,href:"courses"},
      {label:t("Average grade","平均成绩"),value:grade===null?"\u2013":`${+grade.toFixed(1)}%`,icon:ChartNoAxesCombined,href:"gradebook"},
      {label:t("Earned credits","已获学分"),value:+credits(data).toFixed(2),icon:GraduationCap,href:"graduation"},
      {label:t("Completed assignments","已完成作业"),value:data.assignments.filter(isDone).length,icon:CircleCheckBig,href:"assignments"},
    ].map(({label,value,icon:Icon,href})=><Link key={href} href={`/${href}`} className="metric-tile">
      <div className="row"><Icon size={19}/>{label}</div>
      <strong>{value}</strong>
      <div className="tile-art" aria-hidden>{Array.from({length:10},(_,i)=><i key={i} style={{"--i":i} as CSSProperties}/>)}</div>
    </Link>)}
  </div>;
}
function useEvents(){
  const {data,t}=useHub();
  const tz=data.profile.timezone;
  return [
    ...data.assignments.map(a=>({id:a.id,title:a.title,kind:"assignment",at:a.dueDate,done:isDone(a),courseId:a.courseId,type:a.type,graded:a.status==="Graded"})),
    ...data.plans.map(p=>({id:p.id,title:p.title,kind:"plan",at:p.startAt,done:p.status==="Completed",courseId:p.courseId,type:t("Plan","计划")})),
    ...data.calendar.map(c=>({id:c.id,title:c.title,kind:"calendar",at:c.startAt,done:false,courseId:c.courseId,type:c.type})),
  ].map(e=>({...e,day:dayKey(e.at,tz)})).sort((a,b)=>a.at.localeCompare(b.at));
}
function TaskCheck({task}:{task:ReturnType<typeof useEvents>[number]}){
  const {save}=useHub();
  const [pending,setPending]=useState<boolean|null>(null);
  async function toggle(next:boolean){
    setPending(next);
    const plan=task.kind==="plan";
    const status=plan?(next?"Completed":"Not Started"):(next?"Submitted":"In Progress");
    try{await save(plan?"plans":"assignments",{id:task.id,status});}
    catch{/* The server error is shown by the workspace. */}
    finally{setPending(null);}
  }
  return <input type="checkbox" aria-label={task.title} checked={pending??task.done} disabled={pending!==null || ("graded" in task && !!task.graded)}
    onChange={e=>toggle(e.target.checked)}/>;
}
function Tasks(){
  const {data:{courses,profile:p},t,open}=useHub();
  const [upcoming,setUpcoming]=useState(false);
  const [course,setCourse]=useState("");
  const now=today(p.timezone);
  const events=useEvents().filter(a=>a.kind!=="calendar" || ["Assignment Deadline","Quiz","Exam","Study Session"].includes(a.type));
  const tasks=events.filter(a=>upcoming?(a.day>now && a.day<=addDays(now,7) && !a.done && (!course||a.courseId===course)):a.day===now);
  return <section className="panel task-panel">
    <div className="between task-tabs">
      <div className="row">
        <button aria-pressed={!upcoming} onClick={()=>setUpcoming(false)}>{t("Today's tasks","今日任务")}</button>
        <button aria-pressed={upcoming} onClick={()=>setUpcoming(true)}>{t("Upcoming deadlines","即将截止")}</button>
      </div>
      <Tip label={t("Add study task","添加学习任务")}><button className="icon-btn" aria-label={t("Add study task","添加学习任务")} onClick={()=>open("plan")}><Plus size={18}/></button></Tip>
    </div>
    {upcoming && !!courses.length && <select aria-label={t("Course","课程")} value={course} onChange={e=>setCourse(e.target.value)}>
      <option value="">{t("All courses","所有课程")}</option>{courses.map(c=><option key={c.id} value={c.id}>{c.code}</option>)}</select>}
    {tasks.length ? tasks.map(a=>{
      const c=courses.find(c=>c.id===a.courseId);
      return <div key={a.id} className="task-line row">
        {a.kind==="calendar"?<CalendarDays size={17}/>:<TaskCheck task={a}/>}
        <div className="task-text" data-done={a.done}>
          {a.kind==="assignment"?<Link href={`/assignments/${a.id}`}>{a.title}</Link>:<button onClick={()=>open(a.kind,{id:a.id})}>{a.title}</button>}
          <small>{c && <Link href={`/courses/${c.id}`} style={{"--course":c.color} as CSSProperties}>{c.code} · </Link>}{academicTerm(t,a.type)}</small>
        </div>
        <small className="muted">{formatDate(a.at,p.timezone,p.locale,upcoming?{month:"short",day:"numeric"}:{timeStyle:"short"})}</small>
        <button className="icon-btn" aria-label={t("Edit","编辑")} onClick={()=>open(a.kind,{id:a.id})}><Pencil size={15}/></button>
      </div>;
    }):<div className="task-empty"><CheckCheck size={29}/>
      <span>{upcoming?t("No deadlines in the next 7 days","未来 7 天暂无截止事项"):t("No tasks scheduled for today","今天还没有任务")}</span>
      <button onClick={()=>open(upcoming?"assignment":"plan")}><Plus size={15}/>{upcoming?t("Add assignment","添加作业"):t("Add task","添加任务")}</button>
    </div>}
  </section>;
}
function MiniCalendar(){
  const {t,data:{profile:p},open}=useHub();
  const now=today(p.timezone);
  const [selected,setSelected]=useState(now);
  const days=monthGrid(selected);
  const events=useEvents();
  const picked=events.filter(a=>a.day===selected);
  const prev=addDays(`${selected.slice(0,8)}01`,-1);
  const next=addDays(`${selected.slice(0,8)}01`,32).slice(0,8)+"01";
  return <section className="panel mini-calendar">
    <div className="between"><Link href={`/calendar?date=${selected}`}><h2>{formatDate(selected,"UTC",p.locale,{month:"long",year:"numeric"})}</h2></Link>
      <div className="row">
        <button className="icon-btn" aria-label={t("Previous month","上个月")} title={t("Previous month","上个月")} onClick={()=>setSelected(prev)}><ChevronLeft size={18}/></button>
        <button className="icon-btn" aria-label={t("Next month","下个月")} title={t("Next month","下个月")} onClick={()=>setSelected(next)}><ChevronRight size={18}/></button>
      </div>
    </div>
    <div className="mini-month">
      {(p.locale==="en"?["Su","Mo","Tu","We","Th","Fr","Sa"]:["日","一","二","三","四","五","六"]).map(d=><small key={d}>{d}</small>)}
      {days.map(d=><button key={d} aria-label={formatDate(d,"UTC",p.locale,{dateStyle:"full"})} onClick={()=>setSelected(d)} aria-pressed={d===selected}
        className={`${d.slice(0,7)!==selected.slice(0,7)?"outside":""} ${d===now?"now":""}`}>
        {Number(d.slice(8))}{events.some(a=>a.day===d)&&<i/>}</button>)}
    </div>
    <div className="between picked-date">
      <Link href={`/calendar?date=${selected}`}>{selected===now?t("Today","今天"):formatDate(selected,"UTC",p.locale,{weekday:"short",month:"short",day:"numeric"})}</Link>
      <Tip label={t("Add event","添加日程")}><button onClick={()=>open("calendar",{date:selected})} className="icon-btn" aria-label={t("Add event","添加日程")}><Plus size={17}/></button></Tip>
    </div>
    {picked.length?picked.map(a=><button className="between picked-event" key={a.id} onClick={()=>open(a.kind,{id:a.id})}>{a.title}
      <small>{formatDate(a.at,p.timezone,p.locale,{timeStyle:"short"})}</small></button>):<p className="subtle">{t("No events scheduled","暂无日程")}</p>}
  </section>;
}
function Goal(){
  const {data,t}=useHub();
  const {profile:p}=data;
  const running=data.sessions.find(s=>s.status!=="Completed");
  const [time,setTime]=useState(0);
  useEffect(()=>{
    if(running?.status!=="Running")return;
    setTime(Date.now());
    const id=setInterval(()=>setTime(Date.now()),1000);
    return ()=>clearInterval(id);
  },[running]);
  const now=today(p.timezone);
  const week=useMemo(()=>weekSummary(data,now),[data,now]);
  const live=running?elapsed(running,time):0;
  const seconds=(week.byDay.get(now)||0)+live;
  const percent=Math.min(100,Math.floor(seconds/(p.dailyGoal*60)*100));
  const total=week.total+live;
  const daily=week.days.map(d=>(week.byDay.get(d)||0)+(d===now?live:0));
  const peak=Math.max(p.dailyGoal*60,...daily);
  return <section className="panel goal">
    <div className="between"><h2 className="row"><Target size={19}/>{t("Daily study goal","每日学习目标")}</h2>
      <Link href="/settings?tab=academic" className="icon-btn" title={t("Edit goal","修改目标")}><Pencil size={15}/></Link></div>
    <div className="between goal-summary"><span suppressHydrationWarning>{seconds?duration(seconds,p.locale):t("0m","0分钟")} <small>/ {duration(p.dailyGoal*60,p.locale)}</small></span>
      <b suppressHydrationWarning>{percent}%</b></div>
    <progress value={percent} max={100} aria-label={t("Daily study goal","每日学习目标")}/>
    <div className="between week-summary">
      <Link className="view-link" href="/analytics">{t("This week","本周学习")}<ArrowUpRight size={14}/></Link>
      <span suppressHydrationWarning>{total?duration(total,p.locale):t("0m","0分钟")}{p.weeklyGoal>0 && <small> / {duration(p.weeklyGoal*3600,p.locale)}</small>}</span>
    </div>
    {total>0 && <div className="week-bars">{week.days.map((day,i)=>{
      const label=`${formatDate(day,p.timezone,p.locale,{month:"short",day:"numeric"})} · ${duration(daily[i],p.locale)}`;
      return <Tip key={day} label={label}>
        <Link href={`/calendar?date=${day}`} aria-label={label} aria-current={day===now?"date":undefined}>
          <span><i style={{height:`${daily[i]?Math.max(7,daily[i]/peak*100):0}%`}}/></span>
          {formatDate(day,p.timezone,p.locale,{weekday:"narrow"})}
        </Link>
      </Tip>;
    })}</div>}
    <Link href="/study" className="btn primary"><Play size={15} fill="currentColor"/>{running?t("Return to timer","返回计时"):t("Start studying","开始学习")}</Link>
  </section>;
}
function Courses(){
  const {data,t,open}=useHub();
  return <section className="panel course-overview">
    <div className="between"><h2>{t("Course overview","课程概览")}</h2>
      <Link className="view-link" href="/courses">{t("View all","查看全部")}<ArrowUpRight size={15}/></Link></div>
    {data.courses.length?data.courses.slice(0,5).map(c=>{
      const next=data.assignments.filter(a=>a.courseId===c.id&&!isDone(a)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate))[0];
      const grade=gradeFor(data,c.id);
      return <Link className="course-line" key={c.id} href={`/courses/${c.id}`}>
        <BookOpen style={{color:c.color}} size={18}/><div><b>{c.code} · {c.name}</b><small>{academicTerm(t,c.status)}</small></div>
        <small>{next && <><Clock3 size={13}/>{next.title} · {formatDate(next.dueDate,data.profile.timezone,data.profile.locale,{month:"short",day:"numeric"})}</>}</small>
        <div><b>{grade===null?"\u2013":`${+grade.toFixed(1)}%`}</b>
          <small>{t("Target","目标")} {c.targetGrade!==null?`${c.targetGrade}%`:"\u2013"}</small></div>
      </Link>;
    }):<button className="add-course" onClick={()=>open("course")}><Plus size={17}/>{t("Add your first course","添加第一门课程")}</button>}
  </section>;
}
function useAssistantOverview(){
  const {user,data}=useHub();
  const [overview,setOverview]=useState<AssistantOverview|null>(null);
  const [error,setError]=useState("");
  const [attempt,setAttempt]=useState(0);
  useEffect(()=>{
    if(!data.courses.length)return;
    let active=true;
    setError("");
    // Refresh after other workspace changes too, so a quiz taken elsewhere is reflected here.
    api<AssistantOverview>("assistant/overview",{},"POST",user.id).then(result=>{
      if(active)setOverview(result);
    }).catch(e=>{
      if(active)setError(e instanceof Error?e.message:"");
    });
    return ()=>{active=false;};
  },[attempt,data.courses,user.id]);
  return {overview,error,retry:()=>setAttempt(n=>n+1)};
}
function AiLearning({summary}:{summary:ReturnType<typeof useAssistantOverview>}){
  const {data:{courses,profile},t}=useHub();
  const {overview,error,retry}=summary;
  if(!courses.length)return null;
  const now=today(profile.timezone);
  const find=(id:string)=>courses.find(course=>course.id===id);
  const href=(courseId:string,tab:string)=>`/ai-learning?course=${courseId}&tab=${tab}`;
  const statusLabel=(status:Concept["status"])=>
    status==="Mastered"?t("Mastered","已掌握"):status==="Learning"?t("Learning","学习中"):t("Not started","未开始");
  const due=overview?.due??[];
  const weak=overview?.weak??[];
  return <section className="panel ai-dash" aria-busy={!overview&&!error}>
    <div className="between">
      <h2 className="row"><BrainCircuit size={19}/>{t("AI learning","AI 学习")}</h2>
      <Link className="view-link" href="/ai-learning">{t("Open","打开")}<ArrowUpRight size={15}/></Link>
    </div>
    {error ? <div className="actions ai-dash-error">
      <p role="alert">{error||t("Unable to load.","加载失败。")}</p>
      <button type="button" className="btn small" onClick={retry}><RefreshCw size={14}/>{t("Retry","重试")}</button>
    </div> : !overview ? <p className="subtle ai-dash-note">{t("Loading learning summary…","正在加载学习概览…")}</p> : <>
      <div className="ai-dash-stats">
        <Link href={due[0]?href(due[0].courseId,"review"):"/ai-learning"}>
          <small>{t("Due today","今日待复习")}</small><strong>{overview.totals.due}</strong>
        </Link>
        <Link href={weak[0]?href(weak[0].courseId,"review"):"/ai-learning"}>
          <small>{t("Weak concepts","薄弱知识点")}</small><strong>{overview.totals.weak}</strong>
        </Link>
        <Link href={overview.lastQuiz?href(overview.lastQuiz.courseId,"quiz"):"/ai-learning"}>
          <small>{t("Last quiz","最近测试")}</small><strong>{overview.lastQuiz?`${overview.lastQuiz.score}%`:"\u2013"}</strong>
        </Link>
      </div>
      {due.length ? <div className="ai-dash-list">
        <h3>{t("Today's review","今日复习")}</h3>
        {due.slice(0,3).map(item=>{
          const course=find(item.courseId);
          const late=item.nextReview&&item.nextReview<now?Math.round((Date.parse(now)-Date.parse(item.nextReview))/86400000):0;
          return <Link key={`${item.courseId}:${item.conceptId}`} className="ai-dash-line" href={href(item.courseId,"review")}>
            <span>{item.title}</span>
            <small>{course?.code&&`${course.code} · `}{late?t(`${late}d overdue`,`逾期 ${late} 天`):t("Due today","今天")}</small>
          </Link>;
        })}
      </div> : <p className="ai-dash-note subtle"><CalendarDays size={15}/>{t("No reviews due today.","今日没有待复习内容。")}</p>}
      {!!weak.length && <p className="ai-dash-note"><Target size={15}/>{t("Weak","薄弱")} · {weak.slice(0,2).map(item=>item.title).join(" · ")}</p>}
      {!!overview.recent.length && <div className="ai-dash-recent">
        <h3>{t("Recently studied","最近学习")}</h3>
        <div className="ai-dash-chips">
          {overview.recent.slice(0,4).map(item=>{
            const course=find(item.courseId);
            return <Link key={`${item.courseId}:${item.conceptId}`} className="ai-dash-chip" href={href(item.courseId,"tree")}>
              <span data-status={item.status}>{statusLabel(item.status)}</span>{item.title}{course&&` · ${course.code}`}
            </Link>;
          })}
        </div>
      </div>}
    </>}
  </section>;
}
import { StudyPlanDialog } from "./academics/smart-calendar";
import { ClassroomSync } from "./classroom";
import { usePreference } from "./preference";

export function Dashboard(){
  const {data,t}=useHub();
  const summary=useAssistantOverview();
  const [planning,plan]=useState(false);
  const [hidden,setHidden]=usePreference<string[]>("dashboard",[]);
  const now=today(data.profile.timezone);
  const due=data.assignments.filter(a=>!isDone(a)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const exams=data.calendar.filter(e=>["Exam","Quiz"].includes(e.type)&&dayKey(e.startAt,data.profile.timezone)>=now)
    .sort((a,b)=>a.startAt.localeCompare(b.startAt));
  const gaps=data.courses.flatMap(c=>{
    const g=gradeFor(data,c.id);
    return c.status==="In Progress" && g!==null && c.targetGrade!==null && g<c.targetGrade ?
      [{code:c.code,gap:c.targetGrade-g}]:[];
  }).sort((a,b)=>b.gap-a.gap);
  const topic=summary.overview?.weak[0]??summary.overview?.due[0];
  const nextBlock = data.plans.filter(p=>p.status!=="Completed" && p.type!=="Weekly Goal" && Date.parse(p.endAt)>Date.now() && dayKey(p.startAt,data.profile.timezone)===now)
    .sort((a,b)=>a.startAt.localeCompare(b.startAt))[0];
  const focus=<section className="panel stack coach">
    <div className="between"><h2>{t("Study coach · Today","智能学习管家 · 今日建议")}</h2>
      <button className="btn primary" onClick={()=>plan(true)}>{t("Plan my time","智能排程")}</button></div>
    <div className="between"><strong>{t("Student Agent","学生 Agent")}</strong>
      <Link href="/ai-learning?tab=exam">{t("AI mock exam","AI 模拟考试")} ↗</Link></div>
    {nextBlock && <Link href={nextBlock.type==="Review" && nextBlock.courseId ? "/ai-learning?tab=exam&course="+nextBlock.courseId :
      nextBlock.sourceKey?.startsWith("assignment:") ? "/assignments/"+nextBlock.sourceKey.slice(11) : "/calendar"}>
      {t("Next study block","今日学习时段")} · {localInput(nextBlock.startAt,data.profile.timezone).slice(11)} · {nextBlock.title} ↗</Link>}
    {due[0]&&<Link href={"/assignments/"+due[0].id}>{dayKey(due[0].dueDate,data.profile.timezone)<now?t("Overdue","已逾期"):t("Next deadline","优先完成")} · {due[0].title} · {dayKey(due[0].dueDate,data.profile.timezone)}</Link>}
    {exams[0]&&<Link href={exams[0].courseId?"/ai-learning?tab=exam&course="+exams[0].courseId:"/calendar"}>{t("Prepare for","准备考试")} · {exams[0].title} · {dayKey(exams[0].startAt,data.profile.timezone)}</Link>}
    {topic&&<Link href={"/ai-learning?tab=exam&course="+topic.courseId}>{t("Review","重点复习")} · {topic.title} ↗</Link>}
    {gaps.length>0&&<Link href="/gradebook">{t("Below target","距离目标")} · {gaps.map(g=>g.code+" −"+g.gap.toFixed(1)).join(" / ")}</Link>}
    <small className="subtle">{t("Plan around deadlines and leave extra time for courses below target.","根据截止日期安排任务，为低于目标分的课程多留备考时间。")}</small>
  </section>;
  const widgets=[
    ["overview",t("Overview","概览"),<Overview/>],["coach",t("Study coach","学习管家"),focus],
    ["heat",t("Activity","贡献图"),<Heatmap/>],["tasks",t("Tasks","任务"),<Tasks/>],
    ["ai",t("Review","复习"),<AiLearning summary={summary}/>],["grades","GradePilot",<GradePilotDashboard/>],
    ["courses",t("Courses","课程"),<Courses/>],["calendar",t("Calendar","日历"),<MiniCalendar/>],["goal",t("Goal","目标"),<Goal/>]
  ] as const;
  const show=(i:number)=>!hidden.includes(widgets[i][0])&&widgets[i][2];
  return <div className="dashboard">
    <ClassroomSync/><Welcome/>
    <details><summary style={{cursor:"pointer"}}>{t("Customize dashboard","编辑首页组件")}</summary>
      <div className="row" style={{flexWrap:"wrap"}}>{widgets.map(([key,label])=><label key={key}>
        <input type="checkbox" checked={!hidden.includes(key)} onChange={()=>setHidden(hidden.includes(key)?hidden.filter(k=>k!==key):[...hidden,key])}/> {label}
      </label>)}</div></details>
    {show(0)}
    <div className="dash-main" style={![7,8].some(show)?{gridTemplateColumns:"1fr"}:undefined}>
      <div className="dash-column">{show(1)}{show(2)}{show(3)}{show(4)}{show(5)}{show(6)}</div>
      <div className="dash-column">{show(7)}{show(8)}</div>
    </div>
    {planning&&<StudyPlanDialog onClose={()=>plan(false)}/>}
  </div>;
}
