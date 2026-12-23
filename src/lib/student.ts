import {z} from "zod";
import {addDays,dayKey,today} from "./dates";
import type {State} from "./model";
import {activities,gradeFor,isDone,summarize} from "./metrics";

const name=z.string().trim().min(1).max(180);
const time=z.iso.time({precision:-1});
export const studentFields={
  portfolio:z.array(z.object({id:z.uuid(),kind:z.enum(["service","club","award","competition"]),title:name,day:z.iso.date(),hours:z.number().min(0).max(10000),detail:z.string().max(2000)})).max(300).default([]),
  rotation:z.object({
    anchor:z.iso.date(),skip:z.array(z.iso.date()).max(365),
    lessons:z.array(z.object({id:z.uuid(),day:z.enum(["1","2"]),course:name,room:z.string().max(100),teacher:z.string().max(120),start:time,end:time}).refine(v=>v.end>v.start)).max(50)
  }).optional(),
  deck:z.array(z.object({id:z.uuid(),front:name,back:z.string().trim().min(1).max(4000),due:z.iso.date(),interval:z.int().min(0).max(120)})).max(500).default([]),
  familyShare:z.object({id:z.uuid(),expires:z.iso.datetime(),grades:z.boolean(),work:z.boolean(),study:z.boolean()}).optional().nullable(),
  awards:z.array(z.object({id:z.uuid(),title:name,amount:z.number().nonnegative(),minimum:z.number().min(0).max(100),criteria:z.string().max(1200),deadline:z.iso.date()})).max(100).default([])
};
export function cycle(anchor:string,date:string,skip:string[]){
  const off=new Set(skip);
  const school=(d:string)=>![0,6].includes(new Date(d).getUTCDay())&&!off.has(d);
  if(!school(date))return null;
  const [a,b]=[anchor,date].sort();
  const days=(Date.parse(b)-Date.parse(a))/86400000;
  let count=Math.floor(days/7)*5;
  for(let i=0;i<days%7;i++)if(![0,6].includes(new Date(addDays(a,i)).getUTCDay()))count++;
  for(const d of off)if(d>=a&&d<b&&![0,6].includes(new Date(d).getUTCDay()))count--;
  return count%2?"2":"1";
}
export function lessonsFor(rotation:State["profile"]["rotation"],day:string){
  if(!rotation)return [];
  const number=cycle(rotation.anchor,day,rotation.skip);
  return rotation.lessons.filter(l=>l.day===number).sort((a,b)=>a.start.localeCompare(b.start));
}
export function reviewInterval(previous:number,correct:boolean){
  return correct?Math.min(120,previous?previous*3:1):0;
}
export function progress(data:State){
  const day=today(data.profile.timezone),list=activities(data),stats=summarize(list,day);
  const xp=stats.total*10+Math.floor(stats.seconds/60);
  return {...stats,xp,level:1+Math.floor(xp/250),minutes:Math.floor(list.filter(a=>a.date===day).reduce((n,a)=>n+a.seconds,0)/60)};
}
export function familyView(state:State){
  const {familyShare:s,timezone}=state.profile;
  if(!s||Date.parse(s.expires)<=Date.now())return null;
  return {
    grades:s.grades?state.courses.filter(c=>c.status!=="Dropped").map(c=>({code:c.code,mark:gradeFor(state,c.id)})):undefined,
    work:s.work?state.assignments.map(a=>({title:a.title,due:dayKey(a.dueDate,timezone),done:isDone(a)})):undefined,
    study:s.study?progress(state):undefined
  };
}
export const aiResult={
  homework:z.object({rubric:z.string(),steps:z.array(z.string()).min(1).max(30),feedback:z.string()}),
  report:z.object({courses:z.array(z.object({code:z.string().regex(/^[a-zA-Z0-9-]{2,24}$/),grade:z.number().min(0).max(100).nullable(),credits:z.number().min(0).max(30).nullable(),name:name})).min(1).max(100)}),
  cards:z.object({cards:z.array(z.object({front:name,back:z.string().min(1).max(4000)})).min(1).max(30)}),
  lecture:z.object({summary:z.string(),points:z.array(z.string()),subtitles:z.array(z.object({en:z.string(),zh:z.string()}))})
};
export type StudyResult={ [K in keyof typeof aiResult]:z.infer<typeof aiResult[K]> };
