import {createHash,randomBytes} from "node:crypto";
import {z} from "zod";
import {encryptSecret} from "./ai-secrets";
import {getPrivate,putPrivate} from "./mobile-private";
import {HttpError,json,readBody} from "./http";
import {localMode,type User} from "./config";
import {readUserAccess} from "./user-access";
import {startLocalSessionById,type LocalSession} from "./local-auth";
import {cookies} from "next/headers";

export const binding=z.object({
  challenge:z.string().regex(/^[\w-]{43}$/),
  state:z.string().regex(/^[\w-]{22,128}$/)
});
export type Binding=z.infer<typeof binding>;
export function mobileRedirect(){
  const target=URL.parse(process.env.MOBILE_REDIRECT_URI??"");
  if(!localMode||!target||target.protocol!=="https:"||target.search||target.hash||target.username||target.password)return null;
  return target;
}
const hash=(key:string)=>createHash("sha256").update(key).digest("base64url");
export async function handoff(id:string,mobile:Binding){
  const target=mobileRedirect();
  if(!target)throw new HttpError(503,"Mobile login unavailable.");
  const code=randomBytes(32).toString("base64url");
  await putPrivate(id,"oauth:"+hash(code+":"+mobile.challenge),"1",Date.now()+90000);
  target.search=new URLSearchParams({userId:id,code,state:mobile.state}).toString();
  return target.href;
}
export async function exchange(request:Request,signIn:(commit:(session:LocalSession)=>Promise<void>)=>Promise<void>){
  const {userId,code,verifier}=z.object({userId:z.uuid(),code:z.string().regex(/^[\w-]{43}$/),
    verifier:z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/)}).parse(await readBody(request));
  if(!mobileRedirect()||!await getPrivate(userId,"oauth:"+hash(code+":"+hash(verifier)),true)
     ||(await readUserAccess({id:userId}))?.status!=="active")throw new HttpError(401,"Invalid or expired mobile login.");
  await signIn(session=>startLocalSessionById(userId,session));
  return json({userId});
}

const installation="scholar_installation";
export async function unregister(user:User,deviceId?:string){
  const jar=await cookies();
  const id=deviceId??jar.get(installation)?.value;
  if(id)await getPrivate(user.id,"device:"+z.uuid().parse(id),true);
  if(id===jar.get(installation)?.value)jar.delete(installation);
}
export async function device(request:Request,user:User,id:string){
  const deviceId=z.uuid().parse(id);
  if(request.method==="DELETE")await unregister(user,deviceId);
  else if(request.method==="PUT"){
    const data=z.discriminatedUnion("platform",[
      z.object({platform:z.literal("apns"),token:z.string().regex(/^[a-fA-F0-9]{64,512}$/)}),
      z.object({platform:z.literal("fcm"),token:z.string().regex(/^[\w:.-]{16,4096}$/)})
    ]).parse(await readBody(request));
    const slot="device:"+deviceId;
    await putPrivate(user.id,slot,encryptSecret(JSON.stringify(data),user.id+":"+slot),Date.now()+30*86400000);
    (await cookies()).set(installation,deviceId,{httpOnly:true,path:"/",sameSite:"lax",secure:process.env.APP_URL?.startsWith("https:"),maxAge:30*86400});
  }else throw new HttpError(405,"Method not allowed.");
  return json({deviceId,registered:request.method==="PUT"});
}
