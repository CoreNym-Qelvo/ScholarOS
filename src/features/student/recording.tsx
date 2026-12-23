import {useEffect,useRef,useState} from "react";
import {useHub} from "@/lib/store";

type Speech={
  lang:string;continuous:boolean;start:()=>void;stop:()=>void;
  onresult:(e:{results:SpeechRecognitionResultList;resultIndex:number})=>void;
  onend:()=>void;onerror:()=>void;
};
export function Recording({append}:{append:(text:string)=>void}){
  const {t,ask}=useHub();
  const [lang,choose]=useState("en-CA");
  const [audio,setAudio]=useState("");
  const [active,set]=useState(false);
  const [error,warn]=useState("");
  const stop=useRef<()=>void>(()=>{});
  const mounted=useRef(false);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;stop.current();};},[]);
  useEffect(()=>()=>{if(audio)URL.revokeObjectURL(audio);},[audio]);
  async function start(){
    if(!await ask(t("Record only with everyone's permission. Browser speech recognition may send audio to its provider. Continue?","请确认已取得所有在场人员同意。浏览器语音识别可能将音频发送给其服务商。继续吗？")))return;
    warn("");
    const w=window as Window & {SpeechRecognition?:new()=>Speech;webkitSpeechRecognition?:new()=>Speech};
    const Engine=w.SpeechRecognition??w.webkitSpeechRecognition;
    let stream:MediaStream|undefined;
    try{
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      const release=()=>stream?.getTracks().forEach(track=>track.stop());
      if(!mounted.current)return release();
      const recorder=new MediaRecorder(stream);
      const parts:Blob[]=[];
      let running=true;
      const speech=Engine?new Engine():null;
      const fallback=()=>warn(t("Automatic captions unavailable. Paste the transcript below.","自动字幕不可用，可在下方粘贴转写文本。"));
      recorder.ondataavailable=e=>parts.push(e.data);
      recorder.onstop=()=>{
        running=false;speech?.stop();release();
        if(mounted.current){set(false);setAudio(URL.createObjectURL(new Blob(parts,{type:recorder.mimeType})));}
      };
      stop.current=()=>{running=false;if(recorder.state!=="inactive")recorder.stop();release();speech?.stop();};
      recorder.start(1000);set(true);
      if(!speech)return fallback();
      speech.lang=lang;speech.continuous=true;
      speech.onresult=e=>{
        for(let i=e.resultIndex;i<e.results.length;i++)if(e.results[i].isFinal)append(e.results[i][0].transcript);
      };
      speech.onerror=()=>{running=false;fallback();};
      speech.onend=()=>{if(running&&mounted.current)try{speech.start();}catch{fallback();}};
      try{speech.start();}catch{fallback();}
    }catch{stream?.getTracks().forEach(track=>track.stop());warn(t("Microphone or recording unavailable","无法使用麦克风或录音功能"));}
  }
  return <div className="stack">
    <p>{t("Download before leaving. Audio stays in this tab. Review captions before sending text for bilingual notes.","离开前请下载录音。录音文件仅保留在本页。请先核对字幕，再发送文字生成双语笔记。")}</p>
    <select aria-label={t("Spoken language","授课语言")} disabled={active} value={lang} onChange={e=>choose(e.target.value)}><option value="en-CA">English</option><option value="zh-CN">中文</option></select>
    <button className="btn" type="button" onClick={()=>active?stop.current():void start()}>{active?t("Stop recording","停止录音"):t("Record lecture","课堂录音")}</button>
    {error&&<p role="alert">{error}</p>}
    {audio&&<><audio controls src={audio}/><a download="lecture" href={audio}>{t("Download audio","下载录音")} ↓</a></>}
  </div>;
}
