import { fromZonedTime } from "date-fns-tz";

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(locale:string,tz:string,options:Intl.DateTimeFormatOptions) {
  const key = `${locale}:${tz}:${JSON.stringify(options)}`;
  if (!formatters.has(key)) {
    if (formatters.size > 128) formatters.clear();
    formatters.set(key,new Intl.DateTimeFormat(locale,{...options,timeZone:tz}));
  }
  return formatters.get(key)!;
}

export function dayKey(iso:string|Date,tz:string):string {
  if (typeof iso==="string" && iso.length===10) return iso;
  return formatter("sv-SE",tz,{year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(iso));
}
export const today=(tz:string)=>dayKey(new Date(),tz);
export function localInput(iso:string,tz:string) {
  if (iso.length===10) return `${iso}T00:00`;
  return `${dayKey(iso,tz)}T${formatter("en-GB",tz,{hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(iso))}`;
}
export function toUTC(input:string,tz:string) {
  return fromZonedTime(input,tz).toISOString();
}
export function addDays(day:string,n:number) {
  const date=new Date(`${day.slice(0,10)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate()+n);
  return date.toISOString().slice(0,10);
}
export function formatDate(iso:string,tz:string,locale="en",options:Intl.DateTimeFormatOptions={month:"short",day:"numeric",year:"numeric"}) {
  return formatter(locale,iso.length===10 ? "UTC" : tz,options).format(new Date(iso));
}
export function duration(seconds:number,locale="en") {
  const s=Math.max(0,Math.floor(seconds));
  const m=Math.floor(s/60)%60;
  if (locale==="zh") return s>=3600 ? `${Math.floor(s/3600)}小时${m?` ${m}分钟`:""}` : s>=60 ? `${m}分钟` : `${s}秒`;
  return s>=3600 ? `${Math.floor(s/3600)}h${m?` ${m}m`:""}` : s>=60 ? `${m}m` : `${s}s`;
}
export function clock(seconds:number) {
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,Math.floor(seconds)%60].map(v=>String(v).padStart(2,"0")).join(":");
}
export function monthGrid(month:string,weekStart=0) {
  const first=`${month.slice(0,7)}-01`;
  const offset=(new Date(first).getUTCDay()+7-weekStart)%7;
  const last=new Date(Date.UTC(Number(first.slice(0,4)),Number(first.slice(5,7)),0)).getUTCDate();
  return Array.from({length:Math.ceil((last+offset)/7)*7},(_,i)=>addDays(first,i-offset));
}
