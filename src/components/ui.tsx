"use client";

import { createContext, useContext, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Tooltip from "@radix-ui/react-tooltip";
import { Inbox, Languages, X, type LucideIcon } from "lucide-react";
import type { Locale } from "@/lib/language";

export const LocaleContext = createContext<Locale>("en");

export function LanguageSwitch({locale,onSwitch,disabled,compact}:{locale:Locale;onSwitch:(locale:Locale)=>void;disabled?:boolean;compact?:boolean}){
  const next = locale === "en" ? "zh" : "en";
  const label = next === "zh" ? "简体中文" : "English";
  const button = <button type="button" className="language-switch" disabled={disabled} lang={next}
    aria-label={label} onClick={()=>onSwitch(next)}><Languages size={18}/><span>{label}</span></button>;
  return compact ? <Tip label={label}>{button}</Tip> : button;
}

export function PageHeader({title,subtitle,children}:{title:ReactNode;subtitle?:ReactNode;children?:ReactNode}) {
  return <div className="page-heading between"><div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>
    {children && <div className="actions">{children}</div>}</div>;
}
export function Empty({title,description,icon:Icon=Inbox,children}:{title:ReactNode;description?:ReactNode;icon?:LucideIcon;children?:ReactNode}) {
  return <div className="blank-state"><Icon size={30} strokeWidth={1.5}/><strong>{title}</strong>
    {description && <p className="muted">{description}</p>}{children}</div>;
}
export function Modal({title,onClose,wide,children}:{title:ReactNode;onClose:()=>void;wide?:boolean;children:ReactNode}){
  const locale=useContext(LocaleContext);
  return <Dialog.Root open onOpenChange={open=>{if(!open) onClose();}}>
    <Dialog.Portal><Dialog.Overlay className="shade"/>
      <Dialog.Content aria-describedby={undefined} className={`modal ${wide?"wide":""}`}>
        <div className="between modal-head"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-btn" aria-label={locale==="zh"?"关闭":"Close"}><X size={19}/></Dialog.Close></div>
        {children}
      </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
export function Field({label,children,full}:{label:ReactNode;children:ReactNode;full?:boolean}){
  return <label className={`field ${full?"full":""}`}><span>{label}</span>{children}</label>;
}
export function Tip({label,children}:{label:string;children:ReactNode}){
  return <Tooltip.Root><Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal><Tooltip.Content sideOffset={6} className="tooltip">{label}</Tooltip.Content></Tooltip.Portal>
  </Tooltip.Root>;
}
export function Loading(){
  const locale=useContext(LocaleContext);
  return <div className="loading" role="status" aria-label={locale==="zh"?"加载中":"Loading"}><i/><i/><i/></div>;
}
