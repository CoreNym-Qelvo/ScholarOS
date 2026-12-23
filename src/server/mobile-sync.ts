import {createHash,randomUUID} from "node:crypto";
import {z} from "zod";
import {schemas,semesterDraftSchema,type Profile,type State,type Collection} from "@/lib/model";
import {mapping} from "./classroom";
import {HttpError,json,readBody} from "./http";
import {getPrivate,putPrivate} from "./mobile-private";
import {getState,writeState} from "./store";
import type {User} from "./config";

const names=z.array(z.string().max(100)).max(200);
const app=z.object({id:z.uuid(),name:z.string().max(500),required:z.string().max(2000),include:z.boolean(),
  url:z.union([z.literal(""),z.url({protocol:/^https$/})]),stage:z.int().min(0).max(5),
  deadline:z.union([z.literal(""),z.iso.date()]),notes:z.string().max(50000)}).strict();
type Entry=z.infer<typeof app>;
const applications=z.array(app).max(500).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length);
const prefs={
  "sidebar-mini":z.boolean(),dashboard:names,
  "appearance-v2":z.object({palette:z.enum(["iris","lake","rose","pine"]),background:z.enum(["glow","grid","plain","photo"]),
    paper:z.string().max(5200000).regex(/^(?:data:image\/jpeg;base64,[a-zA-Z0-9+/=]+)?$/),hidden:names,pins:names,dock:names}),
  classroom:z.object({auto:z.boolean(),map:mapping}),
  "semester-draft":semesterDraftSchema
};
const practice=z.object({quizId:z.uuid(),responses:z.record(z.uuid(),z.string().max(50000))});
function validator(id:string){
  if(id.startsWith("practice:")&&z.uuid().safeParse(id.slice(9)).success)return practice;
  if(Object.hasOwn(prefs,id))return prefs[id as keyof typeof prefs];
  throw new HttpError(404,"Unknown preference.");
}
export function replaceValue(profile:Profile,id:string,value:unknown,revision:unknown){
  const latest=profile.synced[id];
  if(revision!==(latest?.revision??0))throw new Conflict(latest??null);
  if(!latest&&Object.keys(profile.synced).length>=512)throw new HttpError(413,"Too many preferences.");
  const next={revision:(latest?.revision??0)+1,updatedAt:new Date().toISOString(),value};
  if(Buffer.byteLength(JSON.stringify({...profile.synced,[id]:next}))>12_000_000)throw new HttpError(413,"Workspace preferences too large.");
  profile.synced[id]=next;
  return next;
}
export class Conflict extends Error{constructor(public latest:unknown){super("Newer changes available. Keep your draft and merge.");}}
export function checkShared(profile:Profile,body:Record<string,unknown>){
  const keys=(["rotation","portfolio","deck","awards","readNotifications"] as const).filter(k=>Object.hasOwn(body,k));
  if(!keys.length)return;
  const versions=z.record(z.string(),z.int()).parse(body.baseRevisions??{});
  for(const key of keys){
    const revision=profile.revisions[key]??0;
    if(versions[key]!==revision)throw new Conflict({id:key,revision,value:profile[key]});
    profile.revisions[key]=revision+1;
  }
}
export function changeApplications(profile:Profile,method:string,id:string|undefined,body:Record<string,unknown>){
  const old=profile.synced.applications;
  const list=(old?.value??[]) as Entry[];
  const current=list.find(row=>row.id===id);
  if(id&&!current)throw new HttpError(404,"Application not found.");
  if(method==="GET")return {...(old??{revision:0,updatedAt:null,value:[]}),...(id?{value:current}:{})};
  const {revision,...fields}=body;
  if(revision!==(old?.revision??0))throw new Conflict(old??{revision:0,value:[]});
  let next:Entry[];
  if(!id&&method==="POST")next=[app.parse({id:randomUUID(),...fields}),...list];
  else if(!id&&method==="PUT")next=applications.parse(fields.value);
  else if(id&&method==="PATCH")next=list.map(row=>row.id===id?app.parse({...row,...fields,id}):row);
  else if(id&&method==="DELETE")next=list.filter(row=>row.id!==id);
  else throw new HttpError(405,"Method not allowed.");
  return replaceValue(profile,"applications",applications.parse(next),revision);
}
export async function settings(request:Request,user:User,section:string,id?:string){
  const method=request.method;
  const body=method==="GET"?{}:await readBody(request,6_000_000);
  function execute({profile}:State){
    if(section==="applications")return changeApplications(profile,method,id,body);
    if(!id&&method==="GET"){
      const {applications,...rest}=profile.synced;
      return rest;
    }
    if(!id)throw new HttpError(400,"Missing preference name.");
    const schema=validator(id);
    if(method==="GET")return profile.synced[id]??{revision:0,value:null,updatedAt:null};
    if(!["PUT","DELETE"].includes(method))throw new HttpError(405,"Method not allowed.");
    return replaceValue(profile,id,method==="DELETE"?null:schema.parse(body.value),body.revision);
  }
  return json(method==="GET"?execute(await getState(user)):await writeState(user,section+"."+method,execute));
}

// Compare against the last acknowledged inventory. Intermediate pages advance
// only the returned keys, so concurrent mutations cannot slip past a cursor.
const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("base64url");
export async function delta(user:User,url:URL){
  const limit=z.coerce.number().int().min(1).max(200).parse(url.searchParams.get("limit")??100);
  const cursor=url.searchParams.get("cursor");
  const raw=cursor?await getPrivate(user.id,"sync:"+z.uuid().parse(cursor)):"{}";
  if(!raw)throw new HttpError(410,"Cursor expired. Restart full sync.");
  const previous:Record<string,string>=JSON.parse(raw);
  const state=await getState(user);
  const {synced,...profile}=state.profile;
  const rows=new Map<string,unknown>([["profile/self",profile]]);
  for(const [id,record] of Object.entries(synced))rows.set("synced/"+id,record);
  for(const key of Object.keys(schemas) as Collection[])for(const item of state[key])rows.set(key+"/"+item.id,item);
  const changes=[];
  for(const key of new Set([...rows.keys(),...Object.keys(previous)])){
    const value=rows.get(key);
    const hash=value===undefined?undefined:digest(value);
    if(previous[key]===hash)continue;
    const [collection,id]=key.split("/");
    const reset=collection==="synced"&&synced[id]?.value===null;
    changes.push({collection,id,deleted:!hash||reset,value});
    if(hash)previous[key]=hash;else delete previous[key];
    if(changes.length===limit)break;
  }
  const next=changes.length?randomUUID():cursor;
  if(next&&changes.length)await putPrivate(user.id,"sync:"+next,JSON.stringify(previous),Date.now()+7*86400000);
  return json({changes,cursor:next,hasMore:changes.length===limit});
}
