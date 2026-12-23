import {useEffect,useState} from "react";
import {useHub} from "@/lib/store";

export function usePreference<T>(name:string,initial:T){
  const {user,toast,t}=useHub();
  const key="scholar:"+user.id+":"+name;
  const [value,set]=useState(initial);
  useEffect(()=>{
    try{const raw=localStorage.getItem(key);if(raw)set(JSON.parse(raw));}catch{}
  },[key]);
  return [value,(next:T)=>{
    set(next);
    try{localStorage.setItem(key,JSON.stringify(next));}
    catch{toast(t("Could not save on this device","无法保存到本设备"));}
  }] as const;
}
