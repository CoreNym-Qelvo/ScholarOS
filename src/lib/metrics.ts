import type { Assignment, Session, State } from "./model";
import { addDays, dayKey } from "./dates";

export const isDone=(a:Assignment)=>a.status==="Submitted" || a.status==="Graded";
export const gradeItems=(data:State,id:string)=>[...data.grades,...data.assignments].filter(g=>g.courseId===id);
export function completedWeight(data:State,id:string) {
  return gradeItems(data,id).reduce((sum,g)=>g.status==="Graded" && g.score!==null ? sum+g.weight : sum,0);
}
export function gradeFor(data:State,id:string) {
  const weight=completedWeight(data,id);
  if (!weight) return null;
  const sum=gradeItems(data,id).reduce((total,g)=>g.status==="Graded" && g.score!==null ? total+g.score/g.maxScore*g.weight : total,0);
  return sum/weight*100;
}
export function averageGrade(data:State) {
  const grades=data.courses.filter(c=>c.status!=="Dropped").map(c=>gradeFor(data,c.id)).filter(g=>g!==null);
  return grades.length ? grades.reduce((a,b)=>a+b,0)/grades.length : null;
}
export function requiredGrade(current:number,weight:number,target:number) {
  return weight>=100 || weight<0 ? null : Math.max(0,(target*100-current*weight)/(100-weight));
}
export const credits=(data:State)=>data.courses.filter(c=>c.status==="Completed").reduce((sum,c)=>sum+c.credits,0);
export function elapsed(s:Session,now=Date.now()){
  return s.durationSeconds+(s.status==="Running" && s.resumedAt ? Math.max(0,Math.floor((now-Date.parse(s.resumedAt))/1000)) : 0);
}
export const activityTypes=["study_session","assignment_completed","quiz_completed","note_created","review_completed"] as const;
export type Activity={
  id:string;sourceId:string;courseId:string;type:(typeof activityTypes)[number];title:string;at:string;date:string;seconds:number;
};
export function activities(data:State):Activity[]{
  const records=new Map<string,Activity>();
  function push(type:Activity["type"],source:{id:string;courseId:string},title:string,at:string,seconds=0){
    const id=`${type}:${source.id}`;
    records.set(id,{type,id,sourceId:source.id,courseId:source.courseId,title,at,date:dayKey(at,data.profile.timezone),seconds});
  }
  for(const s of data.sessions) {
    if (s.status==="Completed" && s.endedAt && s.durationSeconds>0 && s.durationSeconds<=Math.ceil((Date.parse(s.endedAt)-Date.parse(s.startedAt))/1000)) {
      push("study_session",s,s.notes || (s.manual?"Manual entry":"Study session"),s.endedAt,s.durationSeconds);
    }
  }
  for(const a of data.assignments) if(isDone(a)&&a.submittedAt) push(a.type==="Quiz"?"quiz_completed":"assignment_completed",a,a.title,a.submittedAt);
  for(const n of data.notes) if(n.content.replace(/[\s#*_`>~-]/g,"")) push("note_created",n,n.title,n.createdAt);
  for(const p of data.plans) if(p.status==="Completed" && p.completedAt && p.type==="Review") push("review_completed",p,p.title,p.completedAt);
  for(const r of data.reviews) push("review_completed",r,r.title,r.createdAt);
  return [...records.values()].sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
}
export function byDate(list:Activity[]) {
  const result=new Map<string,Activity[]>();
  for(const a of list) {
    if (!result.has(a.date)) result.set(a.date,[]);
    result.get(a.date)!.push(a);
  }
  return result;
}
export const levelFor=(n:number,thresholds=[1,2,4,7])=>thresholds.filter(t=>n>=t).length;
export function summarize(list:Activity[],today:string) {
  const dates=[...new Set(list.map(a=>a.date))].sort();
  let currentStreak=0,longestStreak=0;
  let previous="";
  for(const date of dates){
    currentStreak=previous && date===addDays(previous,1) ? currentStreak+1 : 1;
    longestStreak=Math.max(longestStreak,currentStreak);
    previous=date;
  }
  if (previous<addDays(today,-1)) currentStreak=0;
  return {total:list.length,seconds:list.reduce((sum,a)=>sum+a.seconds,0),activeDays:dates.length,currentStreak,longestStreak};
}
export function heatmapRange(now:string,year?:number){
  const start=year?`${year}-01-01`:addDays(now,-364);
  const end=year?`${year}-12-31`:now;
  const offset=(new Date(start).getUTCDay()+6)%7;
  const count=Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;
  const days=Array.from({length:Math.ceil((count+offset)/7)*7},(_,i)=>addDays(start,i-offset));
  return {start,end,days};
}
