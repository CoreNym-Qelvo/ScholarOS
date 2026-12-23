import {readUserAccess} from "@/server/user-access";
import {z} from "zod";
import {requireUser} from "@/server/auth";
import {encryptSecret,decryptSecret} from "@/server/ai-secrets";
import {getState,writeState} from "@/server/store";
import {json,errorResponse,validOrigin,readBody,HttpError} from "@/server/http";
import {familyView} from "@/lib/student";
import {randomUUID} from "node:crypto";

export async function POST(req:Request){
  try{
    if(!validOrigin(req))throw new HttpError(403,"Invalid origin");
    const body=await readBody(req);
    if(body.action==="read"){
      let grant:{id:string;nonce:string};
      try{
        grant=z.object({id:z.uuid(),nonce:z.uuid()}).parse(JSON.parse(decryptSecret(z.string().max(1024).parse(body.token),"family-v1")));
      }catch{throw new HttpError(404,"Unavailable");}
      const {id,nonce}=grant;
      if((await readUserAccess({id}))?.status==="active"){
        const state=await getState({id,email:"",name:"Student",guest:false});
        const view=familyView(state);
        if(view&&state.profile.familyShare?.id===nonce)return json(view);
      }
      throw new HttpError(404,"Unavailable");
    }
    const user=await requireUser(req);
    if(body.action==="revoke"){
      await writeState(user,"family.revoke",state=>{state.profile.familyShare=null;});
      return json({});
    }
    const scope=z.object({grades:z.boolean(),study:z.boolean(),work:z.boolean()}).refine(v=>v.grades||v.work||v.study).parse(body);
    const nonce=randomUUID(),expires=new Date(Date.now()+7*86400000).toISOString();
    const token=encryptSecret(JSON.stringify({id:user.id,nonce}),"family-v1");
    await writeState(user,"family.create",state=>{state.profile.familyShare={...scope,id:nonce,expires};});
    return json({token});
  }catch(e){return errorResponse(e);}
}
