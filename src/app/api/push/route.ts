import {readUserAccess} from "@/server/user-access";
import {timingSafeEqual} from "node:crypto";
import {sql} from "drizzle-orm";
import * as webpush from "web-push";
import {z} from "zod";
import {requireUser} from "@/server/auth";
import {sqliteMode} from "@/server/config";
import {sqlite,pg} from "@/server/db";
import {encryptSecret,decryptSecret} from "@/server/ai-secrets";
import {getState} from "@/server/store";
import {calendarJobSecret} from "@/server/calendar-google";
import {json,HttpError,errorResponse,validOrigin,readBody} from "@/server/http";
import {localInput} from "@/lib/dates";
import {lessonsFor} from "@/lib/student";
import {isDone} from "@/lib/metrics";

const subscription=z.object({
  endpoint:z.url().max(2048).refine(value=>{
    const u=new URL(value);
    return !u.username&&!u.password&&!u.port&&u.protocol==="https:"&&
      /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/.test(u.hostname);
  }),
  keys:z.object({p256dh:z.string().max(160),auth:z.string().max(80)})
});
async function remove(id:string){
  if(sqliteMode)sqlite().prepare("delete from student_push where user_id=?").run(id);
  else await pg().execute(sql`delete from student_push where user_id=${id}`);
}
export async function POST(req:Request){
  try{
    if(!validOrigin(req))throw new HttpError(403,"Invalid origin");
    const {action,sub}=await readBody(req);
    const publicKey=process.env.VAPID_PUBLIC_KEY,privateKey=process.env.VAPID_PRIVATE_KEY,subject=process.env.VAPID_SUBJECT;
    if(action==="job"){
      const secret=calendarJobSecret(),expected=Buffer.from("Bearer "+secret),actual=Buffer.from(req.headers.get("authorization")??"");
      if(!secret||actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new HttpError(403,"Forbidden");
      if(!publicKey||!privateKey||!subject)throw new HttpError(503,"Push unavailable");
      const now=new Date(),slot=now.toISOString().slice(0,16);
      const rows=sqliteMode?sqlite().prepare("select p.* from student_push p join user_access a using(user_id) where a.status='active' and last_slot<>?").all(slot):
        await pg().execute(sql`select * from student_push where last_slot<>${slot}`);
      let sent=0,failed=0;
      for(const row of rows){
        const id=String(row.user_id);
        try{
          if(!sqliteMode&&(await readUserAccess({id}))?.status!=="active")continue;
          const state=await getState({id,name:"",email:"",guest:false});
          const {timezone,rotation,locale}=state.profile;
          const [date,time]=localInput(now.toISOString(),timezone).split("T");
          const zh=locale==="zh";
          const messages:string[]=lessonsFor(rotation,date).filter(l=>l.start===time||l.end===time)
            .map(l=>l.start===time?(zh?"上课时间到了":"Class starts now"):(zh?"本节课结束":"Class ends now"));
          if(state.assignments.some(a=>!isDone(a)&&a.dueDate.slice(0,16)===new Date(+now+3600000).toISOString().slice(0,16)))messages.push(zh?"有作业将在一小时后截止":"Assignment due in one hour");
          if(!messages.length)continue;
          const target=subscription.parse(JSON.parse(decryptSecret(String(row.subscription),"push:"+id)));
          const claimed=sqliteMode?sqlite().prepare("update student_push set last_slot=? where user_id=? and last_slot<>?").run(slot,id,slot).changes:
            (await pg().execute(sql`update student_push set last_slot=${slot} where user_id=${id} and last_slot<>${slot} returning user_id`)).length;
          if(!claimed)continue;
          await webpush.sendNotification(target,JSON.stringify({body:messages.join(" · ")}),{TTL:120,timeout:7000,vapidDetails:{subject,publicKey,privateKey}});
          sent++;
        }catch(e){failed++;if(e instanceof webpush.WebPushError&&[404,410].includes(e.statusCode))await remove(id);}
      }
      return json({sent,failed});
    }
    const user=await requireUser(req);
    if(action==="off"){await remove(user.id);return json({});}
    if(!publicKey||!privateKey||!subject||!calendarJobSecret())throw new HttpError(503,"Push unavailable");
    if(action==="key")return json({publicKey});
    if(action!=="subscribe")throw new HttpError(400,"Invalid action");
    const encrypted=encryptSecret(JSON.stringify(subscription.parse(sub)),"push:"+user.id);
    if(sqliteMode)sqlite().prepare("insert into student_push(user_id,subscription) values(?,?) on conflict(user_id) do update set subscription=excluded.subscription").run(user.id,encrypted);
    else await pg().execute(sql`insert into student_push(user_id,subscription) values(${user.id},${encrypted}) on conflict(user_id) do update set subscription=excluded.subscription`);
    return json({});
  }catch(e){return errorResponse(e);}
}
