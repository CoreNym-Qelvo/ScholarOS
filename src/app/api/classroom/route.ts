import {getPrivate,putPrivate} from "@/server/mobile-private";
import {cookies} from "next/headers";
import {z} from "zod";
import {requireUser} from "@/server/auth";
import {beginGoogleConsent,beginNativeGoogleConsent,googleConfig,googleConsentCode,tokenRequest} from "@/server/calendar-google";
import {encryptSecret,decryptSecret} from "@/server/ai-secrets";
import {errorResponse,HttpError,json,readBody,validOrigin} from "@/server/http";
import {classroomClient,importFeed,mapping} from "@/server/classroom";
import {writeState} from "@/server/store";
import {nativeOAuthCallback,nativeOAuthUser,readNativeOAuthState} from "@/server/native-oauth";
import {
  assertStudentClassroomAccount, clearGoogleServiceAccount, getGoogleServiceAccount, GoogleAccountError,
  googleAccountErrorCode, googleAccountProfile, recordGoogleSync, saveGoogleServiceAccount,
} from "@/server/google-accounts";
import type {User} from "@/server/config";

const path="/api/classroom",oauth="scholar_classroom_state",session="scholar_classroom";
const scopes=[
  "openid","email",
  "https://www.googleapis.com/auth/classroom.courses.readonly",
  "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
  "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
  "https://www.googleapis.com/auth/classroom.student-submissions.me.readonly",
];
const context=(id:string)=>"classroom:"+id;
export const maxDuration=60;

function redirect(status:string){
  return new Response(null,{status:303,headers:{location:"/classroom?status="+status,"cache-control":"no-store","referrer-policy":"no-referrer"}});
}

function oauthErrorStatus(code:string|null){
  if(code==="admin_policy_enforced")return "admin-restricted";
  if(code==="access_denied")return "cancelled";
  return "failed";
}

async function classroomConnection(user:User,configured:boolean){
  if(user.guest)return {configured,connected:false,account:null,lastSyncedAt:null,syncError:null,reconnectRequired:false};
  const [account,encrypted]=await Promise.all([
    getGoogleServiceAccount(user,"classroom"),
    getPrivate(user.id,"classroom"),
  ]);
  const connected=!!encrypted&&!!account;
  return {
    configured,
    connected,
    account:connected&&account?{email:account.email,hostedDomain:account.hostedDomain??null}:null,
    lastSyncedAt:account?.lastSyncedAt??null,
    syncError:account?.syncError??null,
    reconnectRequired:!!encrypted&&!account,
  };
}

async function connectClassroom(user:User,token:{access_token:string;refresh_token?:string;scope?:string}){
  if(!token.refresh_token||!scopes.every(scope=>token.scope?.split(" ").includes(scope))){
    throw new GoogleAccountError("failed","Allow Google Classroom read access for your Google account.");
  }
  const profile=await googleAccountProfile(token.access_token);
  await assertStudentClassroomAccount(user,profile);
  const previous=await getGoogleServiceAccount(user,"classroom");
  if(previous&&previous.sub!==profile.sub)await revokeClassroom(user).catch(()=>{});
  await putPrivate(user.id,"classroom",encryptSecret(token.refresh_token,context(user.id)));
  await saveGoogleServiceAccount(user,"classroom",profile);
}

async function classroomAccessToken(user:User,config:ReturnType<typeof googleConfig>){
  if(!config)throw new HttpError(503,"Google Classroom is not configured.");
  const encrypted=await getPrivate(user.id,"classroom");
  if(!encrypted)throw new HttpError(409,"Connect your Google Classroom account first.");
  let refresh_token:string;
  try{refresh_token=decryptSecret(encrypted,context(user.id));}catch{
    throw new GoogleAccountError("reauth","Reconnect your Google Classroom account and try again.",409);
  }
  const token=await tokenRequest(config,{grant_type:"refresh_token",refresh_token},undefined,"Google Classroom");
  return token.access_token;
}

async function revokeClassroom(user:User){
  const encrypted=await getPrivate(user.id,"classroom");
  if(encrypted){
    let token="";
    try{token=decryptSecret(encrypted,context(user.id));}catch{}
    if(token){
      const response=await fetch("https://oauth2.googleapis.com/revoke",{
        method:"POST",body:new URLSearchParams({token}),redirect:"error",signal:AbortSignal.timeout(10_000),
      });
      if(!response.ok&&response.status!==400)throw new HttpError(502,"Google Classroom could not be disconnected. Try again.");
    }
  }
  await putPrivate(user.id,"classroom","",0);
  await clearGoogleServiceAccount(user,"classroom");
}

export async function GET(request:Request){
  const callbackUrl=new URL(request.url);
  const state=callbackUrl.searchParams.get("state");
  if(state?.startsWith("native.")){
    const consent=readNativeOAuthState(state,"classroom");
    const user=consent?await nativeOAuthUser(consent.userId):null;
    const code=callbackUrl.searchParams.get("code");
    if(!consent||!user||!code)return nativeOAuthCallback("classroom","failed");
    try{
      const config=googleConfig(path);
      if(!config)throw new Error();
      const token=await tokenRequest(config,{code,code_verifier:consent.verifier,grant_type:"authorization_code",redirect_uri:config.redirect},undefined,"Google Classroom");
      await connectClassroom(user,token);
      return nativeOAuthCallback("classroom","connected");
    }catch{
      return nativeOAuthCallback("classroom","failed");
    }
  }
  let status="failed";
  try{
    const user=await requireUser(request);
    const config=googleConfig(path);
    if(!config)throw new Error();
    const oauthError=callbackUrl.searchParams.get("error");
    if(oauthError){
      (await cookies()).set(oauth,"",{path,maxAge:0,httpOnly:true});
      status=oauthErrorStatus(oauthError);
      return redirect(status);
    }
    const {code,verifier}=await googleConsentCode(user,callbackUrl,config,oauth,path);
    const token=await tokenRequest(config,{code,code_verifier:verifier,grant_type:"authorization_code",redirect_uri:config.redirect},undefined,"Google Classroom");
    await connectClassroom(user,token);
    (await cookies()).set(session,"",{path,maxAge:0,httpOnly:true});
    status="connected";
  }catch(error){status=googleAccountErrorCode(error)??"failed";}
  return redirect(status);
}

export async function POST(request:Request){
  try{
    if(!validOrigin(request))throw new HttpError(403,"Invalid origin");
    const user=await requireUser(request);
    const input=z.object({action:z.enum(["start","disconnect","courses","sync","migrate","status"]),map:mapping.optional(),native:z.boolean().optional()}).parse(await readBody(request));
    const config=googleConfig(path),jar=await cookies();
    if(user.guest&&input.action!=="status")throw new HttpError(403,"Sign in to connect Classroom.");
    if(input.action==="disconnect"){
      await revokeClassroom(user);
      jar.set(session,"",{path,maxAge:0,httpOnly:true});
      return json({connected:false});
    }
    const legacy=jar.get(session)?.value;
    if(legacy){
      let valid=false;
      try{decryptSecret(legacy,context(user.id));valid=true;}catch{}
      if(valid){
        await putPrivate(user.id,"classroom",legacy,undefined,true);
        jar.set(session,"",{path,maxAge:0,httpOnly:true});
      }
    }
    if(input.action==="migrate")return json({});
    if(input.action==="status")return json(await classroomConnection(user,!!config));
    if(user.guest)throw new HttpError(403,"Sign in to connect Classroom.");
    if(!config)throw new HttpError(503,"Google Classroom is not configured.");
    if(input.action==="start")return json(input.native
      ?await beginNativeGoogleConsent(user,config,scopes.join(" "),"classroom","select_account consent")
      :await beginGoogleConsent(user,config,scopes.join(" "),oauth,path,"select_account consent"));
    const connection=await classroomConnection(user,true);
    if(!connection.connected)return json(connection);
    try{
      const access_token=await classroomAccessToken(user,config);
      const client=classroomClient(access_token,AbortSignal.timeout(45000));
      if(input.action==="courses")return json({...connection,courses:await client.courses()});
      const requested=mapping.parse(input.map);
      const remoteCourses=await client.courses();
      const available=new Set(remoteCourses.map(course=>course.id));
      const valid=Object.fromEntries(Object.entries(requested).filter(([remote])=>available.has(remote)));
      const feeds=await client.feeds(valid,remoteCourses);
      const result=await writeState(user,"classroom.sync",state=>importFeed(state,user.id,feeds));
      await recordGoogleSync(user,"classroom",null);
      return json({
        ...connection,lastSyncedAt:new Date().toISOString(),syncError:null,...result,
        ignoredMappings:Object.keys(requested).length-Object.keys(valid).length,
      });
    }catch(error){
      const code=googleAccountErrorCode(error)??"failed";
      await recordGoogleSync(user,"classroom",code).catch(()=>{});
      throw error;
    }
  }catch(error){return errorResponse(error);}
}
