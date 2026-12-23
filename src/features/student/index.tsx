"use client";

import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {tools} from "@/lib/student-tools";
import {useHub} from "@/lib/store";
import {Lab} from "./lab";
import {Challenges,Family,Portfolio,Schedule,Scholarships} from "./life";
import {Mobile} from "./mobile";
import "./student.css";

export default function Student(){
  const {t}=useHub();
  const current=useSearchParams().get("tool");
  const [tool,en,zh]=tools.find(([key])=>key===current)??tools[0];
  return <div className="student stack">
    <h1>{t(en,zh)}</h1>
    <nav>{tools.map(([key,a,b])=><Link key={key} aria-current={key===tool?"page":undefined} href={"/student?tool="+key}>{t(a,b)}</Link>)}
      <Link href="/applications">{t("Admission analysis","大学录取分析")} ↗</Link>
    </nav>
    {tool==="family"?<Family/>:tool==="portfolio"?<Portfolio/>:tool==="scholarships"?<Scholarships/>:
      tool==="achievements"?<Challenges/>:tool==="schedule"?<Schedule/>:tool==="mobile"?<Mobile/>:<Lab key={tool} tool={tool}/>}
  </div>;
}
