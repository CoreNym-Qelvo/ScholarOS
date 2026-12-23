import {useEffect,useRef,useState} from "react";
import {api,useHub} from "@/lib/store";
import type {Profile} from "@/lib/model";

type RecordValue=Profile["synced"][string];
const path=(name:string)=>name==="applications"?name:"preferences/"+name;
const write=(user:string,name:string,value:unknown,revision:number)=>
  api<RecordValue>(path(name),{value,revision},value==null?"DELETE":"PUT",user);

export function usePreference<T>(name:string,initial:T){
  const hub=useHub();
  const saved=hub.data.profile.synced[name];
  const pending=hub.drafts[name];
  const value=pending?pending.value:saved?.value;
  return [(value??initial) as T,(next:T)=>hub.preference(name,next,saved?.revision??0)] as const;
}

type Draft={value:unknown;revision:number;failed?:boolean};
export function useWrites(user:string,commit:(name:string,record:RecordValue)=>void,toast:(s:string)=>void){
  const acknowledged=useRef<Record<string,number>>({});
  const inFlight=useRef<Record<string,unknown>>({});
  const prefix="scholar-pending:"+user+":";
  function forget(name:string){
    try{sessionStorage.removeItem(prefix+name);}catch{}
  }
  const queue=useRef<Record<string,Draft>>({});
  const [drafts,render]=useState<Record<string,Draft>>({});
  const publish=()=>render({...queue.current});
  async function flush(name:string){
    const items=queue.current;
    while(items[name]){
      const draft=items[name];
      try{
        inFlight.current[name]=draft.value;
        const record=await write(user,name,draft.value,draft.revision);
        acknowledged.current[name]=record.revision;
        commit(name,record);
        if(items[name]===draft){delete items[name];forget(name);}
        else items[name].revision=record.revision;
      }catch(error){
        items[name].failed=true;
        if(error instanceof Error)toast(error.message);
        publish();
        return;
      }
      publish();
    }
  }
  function preference(name:string,value:unknown,revision:number){
    const old=queue.current[name];
    // React can still show an optimistic edit for a frame after the server
    // acknowledges it. Only our own successful writes may advance that base.
    queue.current[name]={value,revision:old?.revision??Math.max(revision,acknowledged.current[name]??0)};
    publish();
    if(!old||old.failed)void flush(name);
  }
  useEffect(()=>{
    // Keep only interrupted writes in this tab. Never resurrect a confirmed
    // value or silently rebase over a different device's edit.
    function preserve(){
      for(const [name,draft] of Object.entries(queue.current)){
        try{sessionStorage.setItem(prefix+name,JSON.stringify({...draft,sent:inFlight.current[name]}));}catch{}
      }
    }
    let disposed=false;
    async function restore(name:string,raw:string){
      const saved=JSON.parse(raw);
      const remote=await api<RecordValue>(path(name),undefined,"GET",user);
      if(disposed||queue.current[name])return;
      if(canonical(remote.value)===canonical(saved.value??null)){
        commit(name,remote);forget(name);return;
      }
      const continuation=remote.revision===saved.revision+1&&canonical(remote.value)===canonical(saved.sent??null);
      if(remote.revision!==saved.revision&&!continuation){
        queue.current[name]={...saved,failed:true};publish();return;
      }
      preference(name,saved.value,remote.revision);
    }
    try{
      for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix)){
        const name=key.slice(prefix.length);
        void restore(name,sessionStorage.getItem(key)!).catch(e=>{if(!disposed)toast(e.message);});
      }
    }catch{}
    function warn(e:BeforeUnloadEvent){
      preserve();
      if(Object.keys(queue.current).length){e.preventDefault();e.returnValue=true;}
    }
    window.addEventListener("beforeunload",warn);
    window.addEventListener("pagehide",preserve);
    return ()=>{disposed=true;window.removeEventListener("pagehide",preserve);window.removeEventListener("beforeunload",warn);};
  },[]);
  return {drafts,preference,discard:(key:string)=>{delete queue.current[key];forget(key);publish();}};
}

function canonical(value:unknown):string{
  return JSON.stringify(value,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
}
export function LegacyImport(){
  const {user,ask,t,toast,refresh}=useHub();
  const started=useRef(false);
  useEffect(()=>{
    if(started.current)return;
    started.current=true;
    const id=user.id;
    if(!user.guest)void api("classroom",{action:"migrate"},"POST",id).catch(()=>toast(t("Retry Classroom migration on reload.","刷新后重试课堂授权迁移。")));
    async function migrate(){
      const keys:[Storage,string,string][]=["applications","dashboard","sidebar-mini","appearance-v2","classroom"]
        .map(name=>[localStorage,"scholar:"+id+":"+name,name]);
      keys.push([sessionStorage,"ossd:semester-draft:"+id,"semester-draft"]);
      const prefix="practice:"+id+":";
      for(const key of Object.keys(sessionStorage))if(key.startsWith(prefix))keys.push([sessionStorage,key,"practice:"+key.slice(prefix.length)]);
      let failed=false;
      for(const [storage,key,name] of keys){
        const raw=storage.getItem(key);
        if(!raw)continue;
        try{
          let value=JSON.parse(raw);
          const read=()=>api<RecordValue>(path(name),undefined,"GET",id);
          const remote=await read();
          let summary=name;
          if(name==="applications"){
            const rows=remote.value as {id:string;name:string}[];
            const merged=new Map(rows.map(row=>[row.id,row]));
            for(const row of value){
              const existing=merged.get(row.id);
              if(existing&&canonical(existing)!==canonical(row))throw Error();
              merged.set(row.id,row);
            }
            value=[...merged.values()];
            summary+=" · +"+(merged.size-rows.length)+" · "+value.slice(0,5).map((row:{name:string})=>row.name).join(", ");
          }else if(remote.revision&&canonical(value)!==canonical(remote.value))throw Error();
          if(canonical(remote.value)!==canonical(value)){
            if(!await ask(t("Sync browser data to this account? ","将浏览器数据同步到当前账号？ ")+summary))continue;
            await write(id,name,value,remote.revision);
          }
          if(canonical((await read()).value)!==canonical(value))throw Error();
          if(storage.getItem(key)===raw)storage.removeItem(key);
          await refresh();
        }catch{failed=true;}
      }
      if(failed)toast(t("Conflicting or unreadable browser data was kept. Reload to retry.","发现冲突或无法读取的数据，已保留浏览器原件。刷新后重试。"));
    }
    void migrate().catch(()=>toast(t("Storage unavailable.","无法读取浏览器存储。")));
  },[user,ask,t,toast,refresh]);
  return null;
}
