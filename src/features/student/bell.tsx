import {useEffect} from "react";
import {useHub} from "@/lib/store";
import {localInput} from "@/lib/dates";
import {lessonsFor} from "@/lib/student";

export function ClassBell(){
  const {data:{profile:{rotation,timezone,reminders}},toast,t}=useHub();
  useEffect(()=>{
    if(!rotation||!reminders)return;
    let previous="";
    function check(){
      const stamp=localInput(new Date().toISOString(),timezone);
      if(stamp===previous||document.hidden)return;
      previous=stamp;
      const [date,time]=stamp.split("T");
      const lines=lessonsFor(rotation,date).filter(l=>l.start===time||l.end===time)
        .map(l=>(l.start===time?t("Class starts","上课"):t("Class ends","下课"))+" · "+l.course+" "+l.room);
      if(lines.length)toast(lines.join(" / "));
    }
    check();
    const timer=setInterval(check,15000);
    return ()=>clearInterval(timer);
  },[rotation,timezone,reminders,t,toast]);
  return null;
}
