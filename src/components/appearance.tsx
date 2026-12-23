import { useEffect, useState } from "react";
import { Pin, RotateCcw } from "lucide-react";
import { navItems } from "@/lib/navigation";
import { useHub } from "@/lib/store";
import { usePreference } from "@/features/preference";
import { Modal } from "./ui";

const palettes = [
  ["iris","Iris","鸢尾","#ad8df5","#65cba3"],
  ["lake","Lagoon","碧湖","#4093de","#39b6b0"],
  ["rose","Sunset","落霞","#d17894","#ea935f"],
  ["pine","Forest","松林","#509876","#c5a454"],
] as const;
const defaults = {
  palette:"iris", background:"glow", paper:"", hidden:[] as string[], pins:[] as string[],
  dock:["dashboard","assignments","calendar","study"]
};
type Look = typeof defaults;

export function useAppearance(){
  const [look,save]=usePreference("appearance-v2",defaults);
  useEffect(()=>{
    const root=document.documentElement;
    root.dataset.palette=look.palette;
    return ()=>{delete root.dataset.palette;};
  },[look.palette]);
  return {look,save};
}

export function Appearance({look,save,close}:{look:Look;save:(value:Look)=>void;close:()=>void}){
  const {t,data,update,toast}=useHub();
  const [loading,setLoading]=useState(false);
  const change=(fields:Partial<Look>)=>save({...look,...fields});
  const toggle=(keys:string[],key:string)=>keys.includes(key)?keys.filter(k=>k!==key):[...keys,key];
  async function upload(file:File){
    setLoading(true);
    try{
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>12000000)throw Error();
      const image=await createImageBitmap(file);
      const canvas=document.createElement("canvas");
      const scale=Math.min(1,1600/Math.max(image.width,image.height));
      canvas.width=Math.max(1,Math.round(image.width*scale));
      canvas.height=Math.max(1,Math.round(image.height*scale));
      canvas.getContext("2d")!.drawImage(image,0,0,canvas.width,canvas.height);
      image.close();
      change({paper:canvas.toDataURL("image/jpeg",.72),background:"photo"});
    }catch{toast(t("Choose a JPG, PNG or WebP under 12 MB.","请选择小于 12 MB 的 JPG、PNG 或 WebP 图片。"));}
    finally{setLoading(false);}
  }
  return <Modal title={t("Customize workspace","个性化工作区")} onClose={close}>
    <div className="stack appearance">
      <div className="between"><h3>{t("Color palette","主题配色")}</h3>
        <button className="btn small" onClick={()=>void update({theme:data.profile.theme==="dark"?"light":"dark"}).catch(()=>{})}>
          {data.profile.theme==="dark"?t("Light mode","浅色模式"):t("Dark mode","深色模式")}
        </button>
      </div>
      <div className="swatches">{palettes.map(([id,en,zh,a,b])=>
        <button key={id} aria-pressed={look.palette===id} onClick={()=>change({palette:id})}>
          <i style={{background:"linear-gradient(120deg,"+a+" 55%,"+b+" 55%)"}}/>{t(en,zh)}
        </button>)}</div>
      <label>{t("Background","工作区背景")}
        <select value={look.background} onChange={e=>change({background:e.target.value})}>
          <option value="glow">{t("Soft gradient","柔光渐变")}</option>
          <option value="grid">{t("Graph paper","方格纸")}</option>
          <option value="plain">{t("Solid","纯色")}</option>
          {look.paper&&<option value="photo">{t("My image","我的图片")}</option>}
        </select>
      </label>
      <label>{t("Local image · only on this browser","自定义图片 · 仅保存在此浏览器")}
        <input type="file" disabled={loading} accept="image/jpeg,image/png,image/webp" onChange={e=>{
          const file=e.target.files?.[0];if(file)void upload(file);e.target.value="";
        }}/>
      </label>
      {look.paper&&<button className="btn" onClick={()=>change({paper:"",background:"glow"})}>{t("Remove image","移除背景图片")}</button>}
      <details><summary>{t("Mobile navigation","手机底部导航")}</summary>
        {look.dock.map((key,i)=><label key={i}>{t("Shortcut","快捷入口")} {i+1}
          <select value={key} onChange={e=>change({dock:look.dock.map(k=>k===key?e.target.value:k===e.target.value?key:k)})}>
            {navItems.map(n=><option key={n.key} value={n.key}>{t(n.en,n.zh)}</option>)}
          </select>
        </label>)}
      </details>
      <details><summary>{t("Sidebar · show and pin","侧边栏 · 显示与置顶")}</summary>
        {navItems.map(({key,en,zh})=><div key={key} className="between">
          <label><input type="checkbox" checked={!look.hidden.includes(key)} onChange={()=>change({hidden:toggle(look.hidden,key)})}/> {t(en,zh)}</label>
          <button className="icon-btn" aria-label={t("Pin ","置顶 ")+t(en,zh)} aria-pressed={look.pins.includes(key)}
            onClick={()=>change({pins:toggle(look.pins,key),hidden:look.hidden.filter(k=>k!==key)})}><Pin size={16}/></button>
        </div>)}
      </details>
      <button className="btn" disabled={loading} onClick={()=>save(defaults)}><RotateCcw size={15}/>{t("Reset appearance and navigation","重置外观与导航")}</button>
    </div>
  </Modal>;
}
