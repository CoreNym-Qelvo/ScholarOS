import {useState} from "react";
import {useHub} from "@/lib/store";
import {today} from "@/lib/dates";
import {progress,cycle,lessonsFor} from "@/lib/student";
import {topSix,programs} from "@/lib/admissions";
import {gradeFor} from "@/lib/metrics";
import type {Profile} from "@/lib/model";

export function Portfolio(){
  const {data:{profile:p},update,t,ask}=useHub();
  const kinds={service:t("Service","志愿服务"),competition:t("Competition","竞赛"),club:t("Club","社团"),award:t("Award","获奖")};
  return <>
    <form className="panel stack" onSubmit={async e=>{
      e.preventDefault();
      const form=e.currentTarget,v=new FormData(form);
      const entry={id:crypto.randomUUID(),title:String(v.get("title")),kind:v.get("kind") as keyof typeof kinds,day:String(v.get("day")),hours:Number(v.get("hours")),detail:String(v.get("detail"))};
      try{await update({portfolio:[entry,...p.portfolio]});form.reset();}catch{}
    }}>
      <div className="student-grid">
        <label>{t("Category","类别")}<select name="kind">{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label>{t("Title","活动名称")}<input required name="title" maxLength={180}/></label>
        <label>{t("Date","日期")}<input type="date" name="day" defaultValue={today(p.timezone)} required/></label>
        <label>{t("Hours","小时")}<input type="number" step=".25" min={0} max={10000} name="hours" defaultValue="0"/></label>
      </div>
      <label>{t("Role and impact","职责与成果")}<textarea name="detail" maxLength={2000}/></label>
      <button className="btn primary">{t("Add experience","添加经历")}</button>
    </form>
    <section className="panel stack resume">
      <div className="between"><h2>{p.name} · {t("Résumé","个人简历")}</h2><button className="btn" onClick={()=>window.print()}>{t("Print / Save PDF","打印或保存 PDF")}</button></div>
      <p>{p.schoolName} · {t("Service hours","志愿服务时长")} {p.portfolio.filter(a=>a.kind==="service").reduce((s,a)=>s+a.hours,0)}</p>
      {p.portfolio.map(a=><article key={a.id}>
        <div className="between"><b>{a.title} · {kinds[a.kind]}</b><button className="btn small" onClick={async()=>{if(await ask(t("Delete entry?","删除经历？")))void update({portfolio:p.portfolio.filter(x=>x.id!==a.id)}).catch(()=>{});}}>{t("Delete","删除")}</button></div>
        <small>{a.day} · {a.hours} h</small><p>{a.detail}</p>
      </article>)}
    </section>
  </>;
}

export function Challenges(){
  const {data,t}=useHub(),s=progress(data);
  const badges=[
    [t("First step","初次学习"),s.total,1],[t("Seven-day streak","连续七天"),s.longestStreak,7],
    [t("Ten focused hours","专注十小时"),Math.floor(s.seconds/60),600],[t("Daily minutes","今日分钟挑战"),s.minutes,data.profile.dailyGoal],
    [t("Ten active days","累计学习十天"),s.activeDays,10]
  ] as const;
  return <section className="stack panel">
    <h2>Lv. {s.level} · {s.xp} XP</h2><progress max={250} value={s.xp%250}/>
    <p>{t("10 XP per contribution and 1 per completed study minute. Level up every 250 XP.","每条学习贡献 10 XP，已完成的学习每分钟 1 XP，每 250 XP 升一级。")}</p>
    <strong>{t("Current streak","连续学习")} · {s.currentStreak} {t("days","天")}</strong>
    <div className="student-grid">{badges.map(([title,n,max])=><article key={title} className="panel stack">
      <h3>{n>=max?"★":"☆"} {title}</h3><progress value={Math.min(n,max)} max={max}/>{n} / {max}
    </article>)}</div>
  </section>;
}

export function Family(){
  const {data:{profile},t,command,toast}=useHub();
  const [link,set]=useState("");
  const share=profile.familyShare;
  return <section className="panel stack">
    <p>{t("Anyone with the link can read selected data for seven days. Share privately. A new link revokes the old one.","持链接者可在七天内查看所选数据，请私下分享。新链接会使旧链接失效。")}</p>
    <form className="stack" onSubmit={async e=>{
      e.preventDefault();
      const v=new FormData(e.currentTarget);
      if(!v.has("work")&&!v.has("study")&&!v.has("grades"))return toast(t("Select a category","请选择分享范围"));
      try{
        const {token}=await command<{token:string}>("family",{action:"create",work:v.has("work"),grades:v.has("grades"),study:v.has("study")});
        set(location.origin+"/family#"+token);
      }catch{}
    }}>
      {(["grades","work","study"] as const).map((k,i)=><label key={k}><input name={k} type="checkbox" defaultChecked={share?.[k]}/> {[t("Course grades","课程成绩"),t("Assignment titles, dates and completion","作业标题、日期与完成状态"),t("Study progress","学习进度")][i]}</label>)}
      <button className="btn primary">{t("Authorize read-only access","授权只读访问")}</button>
    </form>
    {link&&<input aria-label={t("Family link","家长链接")} value={link} readOnly onFocus={e=>e.target.select()}/>}
    {share&&<><p>{t("Expires","到期")} · {new Date(share.expires).toLocaleString(profile.locale)}</p>
      <button className="btn" onClick={()=>command("family",{action:"revoke"}).then(()=>set("")).catch(()=>{})}>{t("Revoke access","撤销授权")}</button></>}
  </section>;
}

export function Scholarships(){
  const {data,t,update}=useHub();
  const [required,choose]=useState(programs[0].required);
  const {average,missing}=topSix(data.courses.filter(c=>c.status!=="Dropped").map(c=>({code:c.code,grade:gradeFor(data,c.id)})),required,true);
  const p=data.profile;
  return <section className="panel stack">
    <label>{t("Include required courses in Top 6","Top 6 必修课代码")}<input value={required} onChange={e=>choose(e.target.value)}/></label>
    <strong>Top 6 · {average===null?"— "+missing.join(" "):average.toFixed(1)+"%"}</strong>
    <a href="https://uwaterloo.ca/future-students/financing/scholarships" target="_blank" rel="noreferrer">Waterloo · {t("Entrance scholarships","入学奖学金")} ↗</a>
    <p>{t("Automatic consideration for first-time, full-time September entrants. Check offer acceptance deadlines and enrolment conditions. Grade matches only.","首次全日制秋季入学自动评估，请核对录取通知的接受期限与注册条件。这里只匹配成绩。")}</p>
    {["Merit","President’s","President’s Distinction"].map((name,i)=><div className="between" key={name}>
      <b>{name} · {[85,90,95][i]}%+</b><span>{i? "CAD 2,000":"CAD 1,000"} {average!==null&&average>=85+i*5&&average<(i===2?101:90+i*5)?"✓":""}</span>
    </div>)}
    <h2>{t("Track more awards","跟踪其他奖学金")}</h2>
    <form className="student-grid" onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget,v=new FormData(form);
      const entry={id:crypto.randomUUID(),title:String(v.get("title")),amount:Number(v.get("amount")),minimum:Number(v.get("minimum")),deadline:String(v.get("deadline")),criteria:String(v.get("criteria"))};
      try{await update({awards:[...p.awards,entry]});form.reset();}catch{}
    }}>
      <label>{t("Name","名称")}<input name="title" required maxLength={180}/></label>
      <label>{t("Amount","金额")} CAD<input name="amount" required type="number" min={0}/></label>
      <label>{t("Minimum average","最低均分")} %<input name="minimum" type="number" min="0" max="100" step=".1" required/></label>
      <label>{t("Deadline","截止日期")}<input name="deadline" type="date" required/></label>
      <label>{t("Criteria","申请条件")}<input name="criteria" maxLength={1200}/></label>
      <button className="btn">{t("Track","添加跟踪")}</button>
    </form>
    {[...p.awards].sort((a,b)=>a.deadline.localeCompare(b.deadline)).map(a=><article key={a.id}>
      <div className="between"><b>{a.title} · CAD {a.amount}</b><button className="btn small" onClick={()=>void update({awards:p.awards.filter(x=>x.id!==a.id)}).catch(()=>{})}>{t("Remove","移除")}</button></div>
      {a.deadline} · {a.deadline<today(p.timezone)?t("Closed","已截止"):average===null?"—":average>=a.minimum?t("Grade match","成绩匹配"):t("Below minimum","未达分数线")} · {a.minimum}% · {a.criteria}
    </article>)}
  </section>;
}

export function Schedule(){
  const {data,t,update,toast}=useHub();
  const now=today(data.profile.timezone);
  const [date,setDate]=useState(now);
  const r=data.profile.rotation??{anchor:now,skip:[],lessons:[]};
  const [anchor,setAnchor]=useState(r.anchor),[skip,exclude]=useState(r.skip.join(", "));
  const day=cycle(r.anchor,date,r.skip);
  const store=(rotation:Profile["rotation"])=>update({rotation}).then(()=>toast(t("Saved","已保存"))).catch(()=>{});
  return <section className="panel stack">
    <small>{t("With reminders enabled, an alert appears when ScholarOS is open. For background alerts enable push.","开启提醒后，前台会显示上下课提示。后台提醒请开启推送。")}</small>
    <a href="/student?tool=mobile">{t("Set up start and end reminders","设置上下课提醒")} ↗</a>
    <div className="student-grid">
      <label>{t("First Day 1","第一个 Day 1")}<input type="date" value={anchor} onChange={e=>setAnchor(e.target.value)}/></label>
      <label>{t("Holidays · YYYY-MM-DD, …","放假日期 · YYYY-MM-DD, …")}<input value={skip} onChange={e=>exclude(e.target.value)}/></label>
      <button className="btn" disabled={!anchor} onClick={()=>store({...r,anchor,skip:skip.split(/[,，\s]+/).filter(Boolean)})}>{t("Save rotation","保存轮换")}</button>
    </div>
    <label>{t("View date","查看日期")} · {data.profile.timezone}<input type="date" value={date} onChange={e=>{if(e.target.value)setDate(e.target.value);}}/></label>
    <h2>{day?"Day "+day:t("No school","休息日")}</h2>
    {lessonsFor(r,date).map(l=><p key={l.id}>{l.start}–{l.end} · {l.course} · {l.room} · {l.teacher}</p>)}
    <form className="student-grid" onSubmit={async e=>{
      e.preventDefault();const form=e.currentTarget,v=new FormData(form);
      const lesson={id:crypto.randomUUID(),day:v.get("day") as "1"|"2",course:String(v.get("course")),teacher:String(v.get("teacher")),room:String(v.get("room")),start:String(v.get("start")),end:String(v.get("end"))};
      if(lesson.end<=lesson.start||r.lessons.some(x=>x.day===lesson.day&&x.start<lesson.end&&x.end>lesson.start))return toast(t("Check overlapping or invalid times","时间无效或课程冲突"));
      await store({...r,anchor,skip:skip.split(/[,，\s]+/).filter(Boolean),lessons:[...r.lessons,lesson]});
    }}>
      <label>{t("Rotation","轮换")}<select name="day"><option value="1">Day 1</option><option value="2">Day 2</option></select></label>
      <label>{t("Course","课程")}<input list="subjects" name="course" required maxLength={180}/></label>
      <datalist id="subjects">{data.courses.map(c=><option key={c.id}>{c.code}</option>)}</datalist>
      <label>{t("Room","教室")}<input name="room" maxLength={100}/></label>
      <label>{t("Teacher","教师")}<input name="teacher" maxLength={120}/></label>
      <label>{t("Starts","上课")}<input name="start" type="time" required/></label>
      <label>{t("Ends","下课")}<input name="end" type="time" required/></label>
      <button className="btn primary">{t("Add lesson","添加课程")}</button>
    </form>
    {r.lessons.map(l=><div className="between" key={l.id}>Day {l.day} · {l.start}–{l.end} · {l.course} · {l.room} · {l.teacher}
      <button className="btn small" onClick={()=>store({...r,lessons:r.lessons.filter(x=>x.id!==l.id)})}>{t("Remove","移除")}</button>
    </div>)}
  </section>;
}
