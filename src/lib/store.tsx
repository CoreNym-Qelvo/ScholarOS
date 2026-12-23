"use client";

import {LegacyImport,useWrites} from "@/features/preference";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Provider as TooltipProvider } from "@radix-ui/react-tooltip";
import { X } from "lucide-react";
import { LocaleContext, Modal } from "@/components/ui";
import { requestError, syncLanguage } from "./language";
import type { Profile, Resource, State } from "./model";
import type { User } from "@/server/config";

type Params={id?:string;courseId?:string;date?:string;templateId?:string};
type Dialog=Params & {kind:string};
type Question={message:string;resolve:(result:boolean)=>void};
type Hub=ReturnType<typeof useWrites> & {
  data:State;user:User;local:boolean;localPostgres:boolean;aiAvailable:boolean;dialog:Dialog|null;
  t:(en:string,zh:string)=>string;
  open:(kind:string,params?:Params)=>void;
  close:()=>void;
  save:<T=unknown>(collection:string,item:object)=>Promise<T>;
  update:(changes:Partial<Profile>)=>Promise<void>;
  remove:(collection:string,id:string,message?:string)=>Promise<boolean>;
  ask:(message:string)=>Promise<boolean>;
  toast:(message:string)=>void;
  refresh:()=>Promise<void>;
  upload:(file:File,meta:Record<string,string>,onProgress?:(n:number)=>void)=>Promise<Resource>;
  command:<T=unknown>(endpoint:string,item?:object,method?:string)=>Promise<T>;
};
const Context=createContext<Hub|null>(null);
export function useHub(){
  const hub=useContext(Context);
  if(!hub) throw new Error("Missing workspace");
  return hub;
}
const sessionSignal="ossd:session-change";
export async function api<T>(path:string,body?:object,method=body?"POST":"GET",workspace?:string):Promise<T>{
  const headers:Record<string,string>={};
  if(workspace)headers["X-OSSD-Workspace"]=workspace;
  if (body) headers["Content-Type"]="application/json";
  if(method==="POST") headers["Idempotency-Key"]=crypto.randomUUID();
  const encoded=body?JSON.stringify(body):undefined;
  const keepalive=(path==="applications"||path.startsWith("preferences/"))&&!!encoded&&encoded.length<15000;
  const res=await fetch(`/api/${path}`,{method,body:encoded,headers,cache:"no-store",keepalive})
    .catch(()=>{throw requestError("Failed to fetch");});
  const payload=await res.json().catch(()=>null);
  if(!res.ok){
    if(res.status===401 && (workspace || !path.startsWith("auth/"))) location.replace("/login");
    throw Object.assign(requestError(payload?.error || `Request failed (${res.status})`,res.status),{latest:payload?.latest,status:res.status});
  }
  if(path.startsWith("auth/") && payload?.redirect){
    try{localStorage.setItem(sessionSignal,String(Date.now()));}catch{/* Storage may be disabled. */}
  }
  return payload;
}
export function HubProvider({initial,user,local,localPostgres,aiAvailable,children}:{
  initial:State;user:User;local:boolean;localPostgres:boolean;aiAvailable:boolean;children:ReactNode;
}) {
  const [data,setData]=useState(initial);
  const [dialog,setDialog]=useState<Dialog|null>(null);
  const [message,setMessage]=useState("");
  const [question,setQuestion]=useState<Question|null>(null);
  const timeout=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const generation=useRef(0);
  const t=useCallback((en:string,zh:string)=>data.profile.locale==="zh"?zh:en,[data.profile.locale]);
  const toast=useCallback((text:string)=>{
    clearTimeout(timeout.current);
    setMessage(text);
    timeout.current=setTimeout(()=>setMessage(""),4400);
  },[]);
  const writes=useWrites(user.id,(key,record)=>{
    setData(old=>{
      if(old.profile.synced[key]?.revision>=record.revision)return old;
      return {...old,profile:{...old.profile,synced:{...old.profile.synced,[key]:record}}};
    });
  },toast);
  const failed=Object.keys(writes.drafts).find(k=>writes.drafts[k].failed);
  const [minimized,minimize]=useState(false);
  const [conflict,showConflict]=useState<unknown>();
  const refresh=useCallback(async()=>{
    const n=++generation.current;
    const result=await api<State>("state",undefined,"GET",user.id);
    if(n===generation.current)setData(old=>{
      for(const [key,row] of Object.entries(old.profile.synced)){
        if(row.revision>(result.profile.synced[key]?.revision??0))result.profile.synced[key]=row;
      }
      return result;
    });
  },[user.id]);
  useEffect(()=>{
    function focus(){refresh().catch(e=>toast(e.message));}
    function changed(e:StorageEvent){if(e.key===sessionSignal)location.reload();}
    // A reload can start server rendering before the last keepalive write
    // finishes. Revalidate the snapshot after hydration in that case.
    if((performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming)?.type==="reload")focus();
    const poll=setInterval(()=>{if(!document.hidden)focus();},60000);
    window.addEventListener("focus",focus);
    window.addEventListener("storage",changed);
    return ()=>{
      clearInterval(poll);
      window.removeEventListener("focus",focus);
      window.removeEventListener("storage",changed);
    };
  },[refresh,toast]);
  useEffect(()=>{
    document.documentElement.dataset.theme=data.profile.theme;
    syncLanguage(data.profile.locale);
  },[data.profile.theme,data.profile.locale]);
  const ask=useCallback((message:string)=>new Promise<boolean>(resolve=>setQuestion({message,resolve})),[]);
  function answer(result:boolean){question?.resolve(result);setQuestion(null);}
  const pending=useRef(new Map<string,Promise<unknown>>());
  const command=useCallback(async <T,>(endpoint:string,item:object={},method="POST"):Promise<T>=>{
    const key=method+endpoint+JSON.stringify(item);
    const existing=pending.current.get(key);
    if(existing) return existing as Promise<T>;
    const task=api<T>(endpoint,item,method,user.id).then(async result=>{
      await refresh().catch(()=>toast(t("Saved. Refresh to load changes.","已保存，请刷新查看更改。")));
      return result;
    }).catch(err=>{toast(err.message);throw err;}).finally(()=>pending.current.delete(key));
    pending.current.set(key,task);
    return task;
  },[refresh,t,toast,user.id]);
  const save=useCallback(<T,>(collection:string,item:object)=>{
    const {id,...body}=item as {id?:string};
    if(collection==="profile") return command<T>("profile",{...body,baseRevisions:Object.fromEntries(
      ["deck","portfolio","rotation","awards","readNotifications"].map(k=>[k,data.profile.revisions[k]??0])
    )},"PATCH").catch(e=>{if(e.status===409&&e.latest)showConflict({draft:body,latest:e.latest});throw e;});
    return id?command<T>(`${collection}/${id}`,body,"PATCH"):command<T>(collection,body);
  },[command,data.profile.revisions]);
  const update=useCallback(async(changes:Partial<Profile>)=>{await save("profile",changes);},[save]);
  const remove=useCallback(async(collection:string,id:string,message?:string)=>{
    if(!await ask(message || t("Delete this item permanently?","永久删除这条记录吗？")))return false;
    try{await command(`${collection}/${id}`,{},"DELETE");return true;}catch{return false;}
  },[ask,command,t]);
  const upload=useCallback(async(file:File,meta:Record<string,string>,onProgress?:(n:number)=>void)=>{
    const body=new FormData();
    Object.entries(meta).forEach(([k,v])=>body.set(k,v));
    body.set("file",file);
    try {
      const result=await new Promise<Resource>((resolve,reject)=>{
        const xhr=new XMLHttpRequest();
        xhr.open("POST","/api/uploads");
        xhr.setRequestHeader("Idempotency-Key",crypto.randomUUID());
        xhr.setRequestHeader("X-OSSD-Workspace",user.id);
        xhr.responseType="json";
        xhr.upload.onprogress=e=>{if(e.lengthComputable) onProgress?.(Math.round(100*e.loaded/e.total));};
        xhr.onload=()=>{
          if(xhr.status===401)location.replace("/login");
          if(xhr.status>=200 && xhr.status<300)resolve(xhr.response);
          else reject(requestError(xhr.response?.error || "Upload failed",xhr.status));
        };
        xhr.onerror=()=>reject(new Error(t("Connection failed","网络连接失败")));
        xhr.send(body);
      });
      await refresh();
      return result;
    } catch(error){if(error instanceof Error) toast(error.message);throw error;}
  },[refresh,t,toast,user.id]);
  const close=useCallback(()=>setDialog(null),[]);
  const open=useCallback((kind:string,params:Params={})=>setDialog({kind,...params}),[]);
  return <Context.Provider value={{...writes,data,user,local,localPostgres,aiAvailable,t,toast,dialog,open,close,save,update,ask,remove,refresh,upload,command}}>
    <LocaleContext.Provider value={data.profile.locale}><TooltipProvider delayDuration={350}>
      <div data-theme={data.profile.theme} className="workspace">{children}</div>
      <LegacyImport/>
      {failed&&minimized&&<button className="toast" onClick={()=>minimize(false)}>{t("Unsynced draft","未同步草稿")} · {failed}</button>}
      {failed && !minimized && <Modal title={t("Not synced","尚未同步")+" · "+failed} onClose={()=>minimize(true)}>
        <p>{t("Copy your draft before reloading the server copy.","加载服务器版本前，请复制保留下方草稿。")}</p>
        <textarea readOnly value={JSON.stringify(writes.drafts[failed].value,null,2)}/>
        <button className="btn" onClick={()=>writes.preference(failed,writes.drafts[failed].value,writes.drafts[failed].revision)}>{t("Retry","重试")}</button>
        <button className="btn" onClick={()=>refresh().then(()=>writes.discard(failed)).catch(e=>toast(e.message))}>{t("Discard draft and reload","丢弃草稿并重新加载")}</button>
      </Modal>}
      {!!conflict&&<Modal title={t("Version conflict","版本冲突")} onClose={()=>showConflict(undefined)}>
        <p>{t("Copy the draft and compare with the latest version before editing again.","请复制草稿，与最新版本核对后重新编辑。")}</p>
        <textarea readOnly value={JSON.stringify(conflict,null,2)}/>
        <button className="btn" onClick={()=>refresh().then(()=>showConflict(undefined)).catch(e=>toast(e.message))}>{t("Reload","重新加载")}</button>
      </Modal>}
      {question && <Modal title={t("Confirm","确认操作")} onClose={()=>answer(false)}>
        <p>{question.message}</p><div className="actions end"><button className="btn" onClick={()=>answer(false)}>{t("Cancel","取消")}</button>
        <button className="btn primary" onClick={()=>answer(true)}>{t("Confirm","确认")}</button></div>
      </Modal>}
      {message && <div className="toast" role="status">{message}<button onClick={()=>setMessage("")} aria-label={t("Close","关闭")}><X size={16}/></button></div>}
    </TooltipProvider></LocaleContext.Provider>
  </Context.Provider>;
}
