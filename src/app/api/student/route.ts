import {z} from "zod";
import {requireUser} from "@/server/auth";
import {getState} from "@/server/store";
import {boundedBody,errorResponse,HttpError,json,readBody,validOrigin} from "@/server/http";
import {fileType} from "@/server/files";
import {extractMaterial} from "@/server/extract";
import {checkSharing,studyAI} from "@/server/study-ai";
import {allLearningRows} from "@/server/learning-store";
import {aiResult} from "@/lib/student";

export const maxDuration=120;
const prompts={
  homework:'Extract rubric criteria and weights, break work into practical steps and critique the draft against each criterion. Flag missing information. Do not write the submission. Return {"rubric":"...","steps":["..."],"feedback":"..."}.',
  report:'Read ONLY course rows. Ignore student identity and other personal information. Copy earned credits and final grades, use null if missing. Do not infer. Return {"courses":[{"code":"ENG4U","grade":null,"credits":null,"name":"..."}]}.',
  cards:'Create up to 12 concise study cards grounded in the text. Return {"cards":[{"front":"question","back":"answer"}]}.',
  lecture:'Summarize the lecture and extract key points. Translate each spoken segment into parallel English and Chinese captions. Return {"summary":"...","points":["..."],"subtitles":[{"en":"...","zh":"..."}]}.'
};
export async function POST(request:Request){
  try{
    if(!validOrigin(request))throw new HttpError(403,"Invalid origin");
    const user=await requireUser(request);
    const {profile,courses,resources}=await getState(user);
    const action=new URL(request.url).searchParams.get("action");
    if(action==="topics"){
      const rows=await allLearningRows(user);
      const valid=new Map(resources.map(r=>[r.id,r.courseId]));
      return json(rows.materials.flatMap(m=>courses.some(c=>c.id===m.courseId)?
        m.concepts.filter(c=>valid.get(c.source.resourceId)===m.courseId).map(c=>({course:m.courseId,id:c.id,title:c.title,detail:c.detail.slice(0,4000)})):[]));
    }
    const authorize=async()=>checkSharing((await getState(user)).profile);
    checkSharing(profile);
    const ai=studyAI(user,profile,request.signal,authorize);
    if(action==="extract"){
      const bytes=Buffer.from(await boundedBody(request,4000000));
      const mime=fileType(new URL(request.url).searchParams.get("name")||"",bytes);
      const result=await extractMaterial(bytes,mime,async(image,type)=>{
        const answer=await ai.generate('Transcribe the image exactly. Return {"text":"..."}.',{}, {bytes:image,mime:type},"vision_ocr");
        return z.object({text:z.string()}).parse(answer).text;
      });
      return json({text:result.passages.map(p=>p.text).join("\n"),warnings:result.warnings});
    }
    const task=z.enum(["homework","report","cards","lecture"]).parse(action);
    const input=z.object({text:z.string().trim().min(1).max(60000),draft:z.string().max(30000).optional()}).parse(await readBody(request));
    const raw=await ai.generate(prompts[task]+(profile.locale==="zh"?" Respond in Chinese, preserve source names and bilingual captions.":" Respond in English, preserve source names and bilingual captions."),input);
    const checked=aiResult[task].safeParse(raw);
    if(!checked.success)throw ai.invalid();
    return json(checked.data);
  }catch(error){return errorResponse(error);}
}
