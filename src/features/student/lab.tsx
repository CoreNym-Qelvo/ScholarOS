import {useEffect,useState} from "react";
import {api,useHub} from "@/lib/store";
import {today,addDays} from "@/lib/dates";
import {completedCoursePreview,importError} from "@/lib/completed-courses";
import {reviewInterval,type StudyResult} from "@/lib/student";
import {AccessNotice} from "../learning/common";
import {Recording} from "./recording";

function Deck(){
  const {data:{profile:{deck,timezone}},update,t,ask}=useHub();
  const day=today(timezone);
  const due=deck.filter(c=>c.due<=day).sort((a,b)=>a.due.localeCompare(b.due));
  const [face,flip]=useState(false);
  const [busy,set]=useState(false);
  const card=due[0];
  async function review(ok:boolean){
    const interval=reviewInterval(card.interval,ok);
    set(true);
    try{
      await update({deck:[...deck.filter(c=>c.id!==card.id),{...card,interval,due:addDays(day,interval)}]});
      flip(false);
    }catch{}finally{set(false);}
  }
  return <section className="panel stack">
    <h2>{t("Due today","今日待复习")} · {due.length} / {deck.length}</h2>
    {card?<><button disabled={busy} className="study-card" onClick={()=>flip(!face)}>
      <small>{face?t("Answer","答案"):t("Question","问题")} · {t("Tap to flip","点击翻面")}</small>
      {face?card.back:card.front}
    </button>
    {face&&<div className="actions">
      <button className="btn" disabled={busy} onClick={()=>review(false)}>{t("Again","再来一次")}</button>
      <button className="btn primary" disabled={busy} onClick={()=>review(true)}>{t("Remembered","已记住")} · {reviewInterval(card.interval,true)} {t("days","天")}</button>
    </div>}</>:deck.length>0&&<p>{t("Next review","下次复习")} · {deck.map(c=>c.due).sort()[0]}</p>}
    <details><summary>{t("Manage cards","管理卡片")}</summary>
      {deck.map(c=><div className="between" key={c.id}>{c.front}<button className="btn small" onClick={async()=>{
        if(await ask(t("Remove this card?","删除这张卡片？")))void update({deck:deck.filter(v=>v.id!==c.id)}).catch(()=>{});
      }}>{t("Delete","删除")}</button></div>)}
    </details>
  </section>;
}

export function Lab({tool}:{tool:keyof StudyResult}){
  const {user,t,data,command,save,toast,aiAvailable,update}=useHub();
  const [text,edit]=useState(""),[draft,write]=useState(""),[course,select]=useState("");
  const [answer,result]=useState(""),[rows,preview]=useState(""),[busy,set]=useState(false),[error,warn]=useState("");
  const [cards,generate]=useState<StudyResult["cards"]["cards"]>([]);
  const [ready,hydrate]=useState(false);
  useEffect(()=>hydrate(true),[]);
  const enabled=ready&&data.profile.aiEnabled&&data.profile.aiDocuments&&aiAvailable;
  const title={report:t("Report card","成绩单识别"),lecture:t("Lecture notes","双语课堂笔记"),cards:t("Flashcards","记忆卡片"),homework:t("Assignment coach","作业助手")}[tool];
  const parsed=completedCoursePreview(rows,data.courses);
  async function run(fn:()=>Promise<void>){
    set(true);warn("");
    try{await fn();}catch(e){warn((e as Error).message);}finally{set(false);}
  }
  function extract(file:File){
    return run(async()=>{
      if(file.size>4000000)throw Error(t("Choose a file under 4 MB.","文件不能超过 4 MB。"));
      const ext=file.name.split(".").pop();
      const res=await fetch("/api/student?action=extract&name=file."+encodeURIComponent(ext??""),{method:"POST",headers:{"X-OSSD-Workspace":user.id},body:file});
      const body=await res.json();
      if(!res.ok)throw Error(body.error);
      edit(v=>[v,body.text].filter(Boolean).join("\n"));warn(body.warnings.join("\n"));
    });
  }
  async function analyze(){
    const r=await api<StudyResult[keyof StudyResult]>("student?action="+tool,{text,draft},"POST",user.id);
    if("courses" in r)preview(r.courses.map(c=>[c.code,c.grade??"",c.credits??"",c.name.replace(/[\t\r\n]/g," ")].join("\t")).join("\n"));
    if("cards" in r)generate(r.cards);
    if("rubric" in r)result(["## Rubric",r.rubric,"## "+t("Steps","任务清单"),...r.steps.map(s=>"- [ ] "+s),"## "+t("Draft feedback","草稿反馈"),r.feedback].join("\n\n"));
    if("summary" in r)result([r.summary,...r.points.map(p=>"• "+p),...r.subtitles.map(s=>s.en+"\n"+s.zh)].join("\n\n"));
  }
  return <>
    {tool==="cards"&&<Deck/>}
    <section className="panel stack">
      <h2>{title}</h2>
      {tool==="lecture"&&<Recording append={line=>edit(v=>v+line+"\n")}/>}
      <AccessNotice documents/>
      <small>{t("Only upload material you may share. Redact personal identifiers first. Images and scans may go to the AI provider during extraction.","仅上传获准分享的资料，请先遮盖身份信息。提取时图片及扫描件可能发送至 AI 服务商。")}</small>
      {tool==="homework"&&<select aria-label={t("Assignment","作业")} defaultValue="" onChange={e=>{
        const a=data.assignments.find(a=>a.id===e.target.value);if(a){select(a.courseId);edit(a.title+"\n"+a.description);}
      }}><option value="">{t("Use an assignment","选择已有作业")}</option>{data.assignments.map(a=><option value={a.id} key={a.id}>{a.title}</option>)}</select>}
      {tool!=="lecture"&&<label>{t("Append file · up to 4 MB","追加文件 · 最大 4 MB")}<input type="file" disabled={busy||!enabled} accept=".txt,.pdf,.docx,.jpg,.jpeg,.png,.md,.pptx" onChange={e=>{
        const f=e.target.files?.[0];if(f)void extract(f);e.target.value="";
      }}/></label>}
      <label>{tool==="homework"?t("Instructions and rubric","作业要求与评分标准"):t("Source text","原文")}<textarea rows={6} maxLength={60000} value={text} onChange={e=>edit(e.target.value)}/></label>
      {tool==="homework"&&<label>{t("Draft (optional)","草稿（选填）")}<textarea rows={5} value={draft} maxLength={30000} onChange={e=>write(e.target.value)}/></label>}
      <button className="btn primary" disabled={!enabled||busy||!text.trim()} onClick={()=>run(analyze)}>{busy?t("Processing…","处理中…"):t("Send text to AI","发送文本给 AI")}</button>
      {error&&<p role="alert">{error}</p>}
      {answer&&<>
        <textarea rows={15} aria-label={title} value={answer} onChange={e=>result(e.target.value)}/>
        <select aria-label={t("Course","课程")} value={course} onChange={e=>select(e.target.value)}><option value="">{t("General","通用")}</option>{data.courses.map(c=><option key={c.id} value={c.id}>{c.code}</option>)}</select>
        <button className="btn" disabled={busy} onClick={()=>run(async()=>{await save("notes",{title,courseId:course,content:answer});toast(t("Saved","已保存"));})}>{t("Save to notes","保存到笔记")}</button>
      </>}
      {!!cards.length&&<>
        {cards.map((c,i)=><details key={i}><summary>{c.front}</summary>{c.back}</details>)}
        <button className="btn" disabled={busy} onClick={()=>run(async()=>{
          const deck=[...data.profile.deck];
          for(const c of cards)if(!deck.some(d=>d.front===c.front))deck.push({...c,id:crypto.randomUUID(),due:today(data.profile.timezone),interval:0});
          await update({deck});generate([]);
        })}>{t("Add to deck","加入卡组")}</button>
      </>}
      {tool==="report"&&<>
        <label>{t("Review completed courses only · code, final grade, credits, name","仅导入已完成课程 · 核对代码、总评、学分、名称")}<textarea rows={5} maxLength={24000} value={rows} onChange={e=>preview(e.target.value)}/></label>
        {parsed.map(r=><p key={r.line}>{r.line} · {"error" in r?importError(r.error,data.profile.locale):r.course.code+" · "+(r.course.score??"—")+" · "+r.course.credits+" "+t("credits","学分")+(r.existing?t(" · skipped"," · 已存在，跳过"):"")}</p>)}
        <button className="btn" disabled={busy||parsed.some(r=>"error" in r)||!parsed.some(r=>"course" in r&&!r.existing)} onClick={()=>run(async()=>{
          const r=await command<{imported:number}>("courses/import",{text:rows});toast(t("Imported","已导入")+" "+r.imported);preview("");
        })}>{t("Confirm import","确认导入")}</button>
      </>}
    </section>
  </>;
}
