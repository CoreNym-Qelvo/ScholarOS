"use client";

import dynamic from "next/dynamic";
import { Dashboard } from "@/features/dashboard";
import { Loading } from "./ui";

const Academics=dynamic(()=>import("@/features/academics").then(m=>m.Academics),{loading:Loading});
const Learning=dynamic(()=>import("@/features/learning").then(m=>m.Learning),{loading:Loading});
const Assistant=dynamic(()=>import("@/features/assistant").then(m=>m.Assistant),{loading:Loading});
const Study=dynamic(()=>import("@/features/study"),{loading:Loading});
const Contributions=dynamic(()=>import("@/features/contributions").then(m=>m.Contributions),{loading:Loading});
const Analytics=dynamic(()=>import("@/features/analytics"),{loading:Loading});
const Graduation=dynamic(()=>import("@/features/graduation"),{loading:Loading});
const Applications=dynamic(()=>import("@/features/applications"),{loading:Loading});
const Classroom=dynamic(()=>import("@/features/classroom"),{loading:Loading});
const Student=dynamic(()=>import("@/features/student"),{loading:Loading});
const Settings=dynamic(()=>import("@/features/settings"),{loading:Loading});

export function WorkspacePage({page,id}:{page:string;id?:string}){
  switch(page){
    case "dashboard":return <Dashboard/>;
    case "study":return <Study/>;
    case "ai-learning":return <Assistant/>;
    case "contributions":return <Contributions/>;
    case "analytics":return <Analytics/>;
    case "graduation":return <Graduation/>;
    case "applications":return <Applications/>;
    case "classroom":return <Classroom/>;
    case "student":return <Student/>;
    case "settings":return <Settings/>;
    case "tutor":case "resources":case "notes":case "esl":return <Learning key={page} page={page}/>;
    default:return <Academics page={page} id={id}/>;
  }
}
