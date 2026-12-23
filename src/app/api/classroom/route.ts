import {cookies} from "next/headers";
import {z} from "zod";
import {requireUser} from "@/server/auth";
import {beginGoogleConsent,googleConfig,googleConsentCode,tokenRequest} from "@/server/calendar-google";
import {encryptSecret,decryptSecret} from "@/server/ai-secrets";
import {errorResponse,HttpError,json,readBody,validOrigin} from "@/server/http";
import {classroomClient,importFeed,mapping} from "@/server/classroom";
import {writeState} from "@/server/store";

const path="/api/classroom",oauth="scholar_classroom_state",session="scholar_classroom";
const scopes=["courses","coursework.me","courseworkmaterials"].map(s=>"https://www.googleapis.com/auth/classroom."+s+".readonly");
const context=(id:string)=>"classroom:"+id;
export const maxDuration=60;
export async function GET(request:Request){
  let status="failed";
  try{
    const user=await requireUser(request);
    const config=googleConfig(path);
    if(!config)throw new Error();
    const {code,verifier}=await googleConsentCode(user,new URL(request.url),config,oauth,path);
    const token=await tokenRequest(config,{code,code_verifier:verifier,grant_type:"authorization_code",redirect_uri:config.redirect});
    if(!token.refresh_token||!scopes.every(scope=>token.scope?.split(" ").includes(scope)))throw new Error();
    (await cookies()).set(session,encryptSecret(token.refresh_token,context(user.id)),{
      path,httpOnly:true,sameSite:"lax",secure:config.redirect.startsWith("https:"),maxAge:2592000
    });
    status="connected";
  }catch{}
  return new Response(null,{status:303,headers:{location:"/classroom?status="+status,"cache-control":"no-store","referrer-policy":"no-referrer"}});
}
export async function POST(request:Request){
  try{
    if(!validOrigin(request))throw new HttpError(403,"Invalid origin");
    const user=await requireUser(request);
    const input=z.object({action:z.enum(["start","disconnect","courses","sync"]),map:mapping.optional()}).parse(await readBody(request));
    const config=googleConfig(path),jar=await cookies();
    if(user.guest)throw new HttpError(403,"Sign in to connect Classroom.");
    if(input.action==="disconnect"){
      jar.set(session,"",{path,maxAge:0,httpOnly:true});
      return json({});
    }
    if(!config)throw new HttpError(503,"Google Classroom is not configured.");
    if(input.action==="start")return json(await beginGoogleConsent(user,config,scopes.join(" "),oauth,path));
    const encrypted=jar.get(session)?.value;
    if(!encrypted)return json({connected:false});
    let refresh_token:string;
    try{refresh_token=decryptSecret(encrypted,context(user.id));}catch{return json({connected:false});}
    const {access_token}=await tokenRequest(config,{grant_type:"refresh_token",refresh_token});
    const client=classroomClient(access_token,AbortSignal.timeout(45000));
    if(input.action==="courses")return json({connected:true,courses:await client.courses()});
    const feeds=await client.feeds(mapping.parse(input.map));
    const result=await writeState(user,"classroom.sync",state=>importFeed(state,user.id,feeds));
    return json({connected:true,...result});
  }catch(error){return errorResponse(error);}
}
