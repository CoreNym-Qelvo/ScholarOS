"use client";

import { useEffect, useState } from "react";
import { RefreshCw, WifiOff } from "lucide-react";
import Link from "next/link";

export default function ErrorPage({reset}:{reset:()=>void}){
  const [zh,setZh]=useState(false);
  useEffect(()=>setZh(document.documentElement.lang.startsWith("zh")),[]);
  return <div className="workspace-error">
    <WifiOff size={30}/>
    <h1>{zh?"暂时无法加载工作区":"Could not load your workspace"}</h1>
    <p className="muted">{zh?"请检查网络连接。如果问题持续，请检查服务器配置。":"Check your connection. If the problem persists, check the server configuration."}</p>
    <div className="actions">
      <button className="btn primary" onClick={reset}><RefreshCw size={16}/>{zh?"重试":"Try again"}</button>
      <Link href="/dashboard" className="btn">{zh?"返回概览":"Dashboard"}</Link>
    </div>
  </div>;
}
