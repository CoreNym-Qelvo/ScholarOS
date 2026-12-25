import { useEffect, useRef, useState } from "react";
import { Plus, Send, X } from "lucide-react";
import Link from "next/link";
import { useHub } from "@/lib/store";
import { AccessNotice, AiStatus, Prose, useAssistant } from "@/features/learning/common";
import "@/features/learning/learning.css";

export default function QuickTutor({close,visible}:{close:()=>void;visible:boolean}){
  const {data,t,aiAvailable,refresh,toast}=useHub();
  const ai=useAssistant();
  const [prompt,setPrompt]=useState("");
  const [thread,setThread]=useState("");
  const [pending,setPending]=useState("");
  const log=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLTextAreaElement>(null);
  const messages=data.messages.filter(m=>thread&&m.conversationId===thread)
    .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||Number(a.role==="assistant")-Number(b.role==="assistant"));
  useEffect(()=>{if(visible)input.current?.focus();},[visible]);
  useEffect(()=>{
    if(log.current)log.current.scrollTop=log.current.scrollHeight;
  },[messages.length,ai.delta,pending,visible]);
  async function send(){
    if(!prompt.trim()||pending)return;
    setPending(prompt);
    try{
      const answer=await ai.ask({prompt,conversationId:thread,language:data.profile.aiLanguage});
      if(answer){
        await refresh();
        setThread(answer.conversationId);
        setPrompt("");
      }
    }catch{toast(t("Refresh to see saved messages.","请刷新查看已保存的对话。"));}
    finally{setPending("");}
  }
  const title=t("Quick tutor","随身 AI 助手");
  return <section className="quick-tutor panel" role="dialog" aria-label={title} hidden={!visible}
    onKeyDown={e=>{if(e.key==="Escape")close();}}>
    <div className="between"><h2>{title}</h2><div className="row">
      <button className="icon-btn" disabled={!!pending} aria-label={t("New chat","新建对话")} onClick={()=>{setThread("");setPrompt("");input.current?.focus();}}><Plus size={18}/></button>
      <button className="icon-btn" aria-label={t("Minimize","最小化")} onClick={close}><X size={18}/></button>
    </div></div>
    <div className="tutor-log stack" ref={log}>
      <Link className="btn" href="/calendar?agent=plan" onClick={close}>{t("Student Agent · plan my work","学生 Agent · 安排学习任务")} ↗</Link>
      {!messages.length&&!pending&&<p>{t("What are you working on? Ask a question or paste a passage. Your screen stays private.","正在学什么？可以提问或粘贴一段原文。助手不会读取当前屏幕。")}</p>}
      {messages.map(m=><article key={m.id} data-role={m.role}><Prose>{m.content}</Prose></article>)}
      {pending&&<article data-role="user">{pending}</article>}
      <AiStatus ai={ai}/>
      <AccessNotice/>
      <Link className="subtle" href="/tutor" onClick={close}>{t("Open tutor history","打开导师历史记录")} ↗</Link>
    </div>
    <form className="row" onSubmit={e=>{e.preventDefault();void send();}}>
      <textarea ref={input} rows={2} maxLength={16000} disabled={!!pending||!aiAvailable||!data.profile.aiEnabled}
        aria-label={t("Question","问题")} placeholder={t("Ask a question…","输入问题…")} value={prompt} onChange={e=>setPrompt(e.target.value)}
        onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>
      <button className="btn primary" disabled={!!pending||!prompt.trim()||!aiAvailable||!data.profile.aiEnabled} aria-label={t("Send","发送")}><Send size={17}/></button>
    </form>
  </section>;
}
