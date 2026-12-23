import {createHash} from "node:crypto";
import {z} from "zod";
import type {State} from "@/lib/model";
import {createId,saveRecord} from "./mutations";
import {HttpError} from "./http";

const identifier=z.string().regex(/^[\w-]{1,80}$/);
export const mapping=z.record(identifier,z.uuid()).refine(m=>Object.keys(m).length<=20);
const post=z.object({
  id:identifier,title:z.string(),description:z.string().optional(),alternateLink:z.string().optional(),
  dueDate:z.object({year:z.number(),month:z.number(),day:z.number()}).optional(),
  dueTime:z.object({hours:z.number().default(0),minutes:z.number().default(0),seconds:z.number().default(0)}).optional()
});
type Post=z.infer<typeof post>;
type Feed={remote:string;courseId:string;work:Post[];materials:Post[]};

const noteHash=(title:string,content:string)=>createHash("sha256").update(JSON.stringify([title,content])).digest("hex");

export function importFeed(state:State,owner:string,feeds:Feed[]){
  let assignments=0,notes=0;
  for(const {remote,courseId,work,materials} of feeds){
    if(!state.courses.some(c=>c.id===courseId))throw new HttpError(409,"Choose a current course.");
    for(const item of [...work,...materials]){
      const title=item.title.trim().slice(0,180)||"Classroom";
      const link=item.alternateLink?.startsWith("https://classroom.google.com/")?item.alternateLink:"";
      const description=[link,item.description].filter(Boolean).join("\n\n").slice(0,16000);
      const kind=work.includes(item)?"work":"materials";
      const id=createId(owner,"classroom."+remote+"."+kind,item.id);
      const date=item.dueDate,time=item.dueTime;
      if(date){
        const dueDate=new Date(Date.UTC(date.year,date.month-1,date.day,time?.hours??0,time?.minutes??0,time?.seconds??0)).toISOString();
        const prior=state.assignments.find(a=>a.id===id);
        if(prior?.dueDate===dueDate&&prior.title===title&&prior.courseId===courseId)continue;
        saveRecord(state,"assignments",id,{title,courseId,dueDate,...(!prior?{description}:{})},!prior);
        assignments++;
      }else{
        const prior=state.notes.find(n=>n.id===id);
        const content=description.replace(/[<>\[\]!*_`#]/g,"\\$&");
        if(prior&&(prior.classroomHash!==noteHash(prior.title,prior.content)||prior.content===content&&prior.title===title&&prior.courseId===courseId))continue;
        saveRecord(state,"notes",id,{courseId,title,content,classroomHash:noteHash(title,content),...(!prior?{tags:["Classroom"]}:{})},!prior);
        notes++;
      }
    }
  }
  return {assignments,notes};
}

export function classroomClient(token:string, signal:AbortSignal){
  async function list<T>(path:string,key:string,schema:z.ZodType<T>){
    const rows:T[]=[];
    let page="";
    do{
      const url=new URL("https://classroom.googleapis.com/v1/courses"+path);
      if(!path){url.searchParams.set("studentId","me");url.searchParams.set("courseStates","ACTIVE");}
      if(page)url.searchParams.set("pageToken",page);
      const response=await fetch(url,{headers:{Authorization:"Bearer "+token},redirect:"error",cache:"no-store",signal});
      if(!response.ok)throw new HttpError(502,"Classroom sync failed. Check permissions and course access.");
      const body=await response.json();
      rows.push(...z.array(schema).parse(body[key]??[]));
      page=body.nextPageToken??"";
    }while(page);
    return rows;
  }
  return {
    courses:()=>list("","courses",z.object({id:identifier,name:z.string()})),
    async feeds(map:Record<string,string>){
      const feeds:Feed[]=[];
      for(const [remote,courseId] of Object.entries(mapping.parse(map))){
        const [work,materials]=await Promise.all([
          list("/"+remote+"/courseWork","courseWork",post),
          list("/"+remote+"/courseWorkMaterials","courseWorkMaterial",post)
        ]);
        feeds.push({remote,courseId,work,materials});
      }
      return feeds;
    }
  };
}
