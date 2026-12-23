import {useState} from "react";
import {api,useHub} from "@/lib/store";

export function Mobile(){
  const {t,user}=useHub();
  const [status,show]=useState("");
  async function push(enabled:boolean){
    try{
      if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window))throw Error(t("Push is unavailable in this browser.","当前浏览器不支持推送。"));
      if(enabled&&await Notification.requestPermission()!=="granted")throw Error(t("Notification permission required","请授予通知权限"));
      const reg=await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const existing=await reg.pushManager.getSubscription();
      if(!enabled){
        await api("push",{action:"off"},"POST",user.id);
        await existing?.unsubscribe();
      }else{
        const {publicKey}=await api<{publicKey:string}>("push",{action:"key"},"POST",user.id);
        const sub=existing??await reg.pushManager.subscribe({applicationServerKey:publicKey,userVisibleOnly:true});
        await api("push",{action:"subscribe",sub:sub.toJSON()},"POST",user.id);
      }
      show(enabled?t("Subscribed","已订阅"):t("Push disabled","已关闭推送"));
    }catch(e){show((e as Error).message);}
  }
  return <section className="panel stack">
    <h2>{t("Take ScholarOS with you","随身使用 ScholarOS")}</h2>
    <p>{t("Use Install app in the browser menu or Share → Add to Home Screen on iPhone. After an online visit, you can run a private offline focus timer. Academic records require a connection.","在浏览器菜单选择安装应用，iPhone 请使用分享 → 添加到主屏幕。联网访问后可离线使用专注计时器，学业数据需要联网。")}</p>
    <a href="/offline.html">{t("Open offline timer","打开离线计时器")} ↗</a>
    <p>{t("Push on one device per account for class start, end and assignments due in one hour. Requires server configuration.","每个账户支持一台设备接收上课、下课及作业提前一小时提醒。需服务器配置。")}</p>
    <div className="actions"><button className="btn primary" onClick={()=>push(true)}>{t("Enable push","开启推送")}</button><button className="btn" onClick={()=>push(false)}>{t("Disable push","关闭推送")}</button></div>
    <p role="status">{status}</p>
  </section>;
}
