import {createHash} from "node:crypto";
import {z} from "zod";
import type {State} from "@/lib/model";
import {createId,saveRecord} from "./mutations";
import {HttpError} from "./http";
import {GoogleAccountError} from "./google-accounts";

const identifier=z.string().regex(/^[\w-]{1,80}$/);
export const mapping=z.record(identifier,z.uuid()).refine(m=>Object.keys(m).length<=20);
const submission=z.object({
  id:identifier.optional(),state:z.string().min(1).max(40).optional(),late:z.boolean().optional(),
  assignedGrade:z.number().nonnegative().nullable().optional(),
});
const post=z.object({
  id:identifier,title:z.string(),description:z.string().optional(),alternateLink:z.string().optional(),
  maxPoints:z.number().nonnegative().optional(),submission:submission.optional(),workType:z.string().max(64).optional(),
  dueDate:z.object({year:z.number(),month:z.number(),day:z.number()}).optional(),
  dueTime:z.object({hours:z.number().default(0),minutes:z.number().default(0),seconds:z.number().default(0)}).optional()
});
const course=z.object({
  id:identifier,name:z.string(),section:z.string().optional(),descriptionHeading:z.string().optional(),
  room:z.string().optional(),alternateLink:z.string().optional(),courseState:z.string().optional(),
});
type Post=z.infer<typeof post>;
type Feed={remote:string;courseId:string;courseState?:string;work:Post[];materials:Post[]};

export function classroomCourseStatus(courseState:string|undefined){
  if(courseState==="ACTIVE")return "In Progress";
  if(courseState==="ARCHIVED")return "Completed";
  if(courseState==="PROVISIONED")return "Not Started";
  return undefined;
}

const examPattern=/(?:^|\b)(?:exam|midterm|final exam|unit test|test|assessment)(?:\b|$)|考试|期中|期末|测验|测试/i;
const quizPattern=/(?:^|\b)quiz(?:\b|$)|小测|随堂测/i;
export function classroomAssignmentType(item:{title:string;workType?:string}){
  const workType=item.workType?.toUpperCase();
  if(workType==="MULTIPLE_CHOICE_QUESTION"||workType==="SHORT_ANSWER_QUESTION")return "Quiz";
  if(quizPattern.test(item.title))return "Quiz";
  if(examPattern.test(item.title))return "Exam";
  return "Assignment";
}

function classroomRecord(item:Post){
  if(!item.submission)return undefined;
  return {
    state:item.submission.state??"NEW",late:item.submission.late??false,
    assignedGrade:item.submission.assignedGrade??null,maxPoints:item.maxPoints??null,
    ...(item.workType?{workType:item.workType}:{}),
  };
}

const noteHash=(title:string,content:string)=>createHash("sha256").update(JSON.stringify([title,content])).digest("hex");

export function importFeed(state:State,owner:string,feeds:Feed[]){
  let assignments=0,notes=0;
  for(const {remote,courseId,courseState,work,materials} of feeds){
    const course=state.courses.find(c=>c.id===courseId);
    if(!course)throw new HttpError(409,"Choose a current course.");
    const nextCourseStatus=classroomCourseStatus(courseState);
    if(nextCourseStatus&&course.status!==nextCourseStatus){
      saveRecord(state,"courses",courseId,{status:nextCourseStatus},false);
    }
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
        const classroom=classroomRecord(item);
        const type=classroomAssignmentType(item) as "Assignment"|"Quiz"|"Exam";
        const changed=!prior||prior.dueDate!==dueDate||prior.title!==title||prior.courseId!==courseId||prior.type!==type;
        const classroomChanged=classroom!==undefined&&JSON.stringify(prior?.classroom??null)!==JSON.stringify(classroom);
        if(!changed&&!classroomChanged)continue;
        saveRecord(state,"assignments",id,{
          ...(changed?{title,courseId,dueDate,type,...(!prior?{description}:{})}:{}),
          ...(classroomChanged?{classroom}:{}),
        },!prior);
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

async function classroomFailure(response:Response){
  const detail=await response.text().catch(()=> "");
  if(response.status===401)throw new GoogleAccountError("reauth","Google Classroom authorization expired. Reconnect your Google Classroom account and retry.",409);
  if(response.status===403){
    const restricted=/admin|policy|restrict|domain|disabled/i.test(detail);
    throw new GoogleAccountError(
      restricted?"admin-restricted":"access-denied",
      restricted
        ?"Your Google Workspace administrator has restricted Google Classroom access for this account. Ask your school administrator to allow ScholarOS, then reconnect your Google Classroom account."
        :"Google Classroom access was denied. Check that your Google account has access to these courses; if it is a school Workspace account, ask your administrator to allow the Classroom API.",
      403,
    );
  }
  throw new HttpError(502,"Classroom sync failed. Check permissions and course access.");
}

export function classroomClient(token:string, signal:AbortSignal){
  async function list<T>(path:string,key:string,schema:z.ZodType<T>,query?:Record<string,string>){
    const rows:T[]=[];
    let page="";
    do{
      const url=new URL("https://classroom.googleapis.com/v1/courses"+path);
      if(!path){
        url.searchParams.set("studentId","me");
        for(const courseState of ["ACTIVE","ARCHIVED","PROVISIONED"])url.searchParams.append("courseStates",courseState);
      }
      for(const [name,value] of Object.entries(query??{}))url.searchParams.set(name,value);
      if(page)url.searchParams.set("pageToken",page);
      const response=await fetch(url,{headers:{Authorization:"Bearer "+token},redirect:"error",cache:"no-store",signal});
      if(!response.ok)throw await classroomFailure(response);
      const body=await response.json();
      rows.push(...z.array(schema).parse(body[key]??[]));
      page=body.nextPageToken??"";
    }while(page);
    return rows;
  }
  return {
    courses:()=>list("","courses",course),
    async feeds(map:Record<string,string>,courses?:readonly {id:string;courseState?:string}[]){
      const feeds:Feed[]=[];
      const states=new Map(courses?.map(course=>[course.id,course.courseState])??[]);
      for(const [remote,courseId] of Object.entries(mapping.parse(map))){
        const [work,materials]=await Promise.all([
          list("/"+remote+"/courseWork","courseWork",post),
          list("/"+remote+"/courseWorkMaterials","courseWorkMaterial",post)
        ]);
        const submissions=await Promise.all(work.map(item=>list(
          "/"+remote+"/courseWork/"+item.id+"/studentSubmissions","studentSubmissions",submission,{userId:"me"},
        )));
        work.forEach((item,index)=>{if(submissions[index]?.[0])item.submission=submissions[index][0];});
        feeds.push({remote,courseId,work,materials,...(states.get(remote)?{courseState:states.get(remote)}:{})});
      }
      return feeds;
    }
  };
}
