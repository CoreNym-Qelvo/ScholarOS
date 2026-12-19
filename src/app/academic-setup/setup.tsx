"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CalendarRange, GraduationCap, LoaderCircle } from "lucide-react";
import { Brand } from "@/components/brand";
import { LanguageSwitch } from "@/components/ui";
import { AcademicFields } from "@/features/academic-profile";
import { SemesterPlanner } from "@/features/semester-planner";
import { pageTitle } from "@/lib/brand";
import { profileSchema, type Profile } from "@/lib/model";
import { setupTitle } from "@/lib/navigation";
import { useHub } from "@/lib/store";
import "../login/auth.css";
import "./setup.css";

export default function AcademicSetup() {
  const { data: { profile }, t, update } = useHub();
  const [changes, setChanges] = useState<Partial<Profile>>({});
  const [pending, setPending] = useState<"save" | "skip" | "language" | "back" | "plan">();
  const [showErrors, setShowErrors] = useState(false);
  const draft = { ...profile, ...changes };
  const planning = profile.semesterSetupStarted || pending === "plan";
  const title = setupTitle(planning, profile.locale);
  const Icon = planning ? CalendarRange : GraduationCap;
  useEffect(() => { document.title = pageTitle(title); }, [title]);
  useEffect(() => { window.scrollTo(0, 0); }, [planning]);
  useEffect(() => {
    if (!profile.academicSetupPending && !pending) location.replace("/dashboard");
  }, [profile.academicSetupPending, pending]);

  async function advance(action: "save" | "skip" | "back") {
    if (pending) return;
    if (action === "save" && !profileSchema.safeParse(draft).success) {
      setShowErrors(true);
      return;
    }
    setPending(action);
    try {
      await update({ ...(action === "save" ? changes : {}), semesterSetupStarted: action !== "back" });
      setChanges({});
      setShowErrors(false);
    } catch { /* The workspace displays the server error. */ }
    finally { setPending(undefined); }
  }

  return <main className="auth-screen setup-screen">
    <header className="between">
      <Brand/>
      <LanguageSwitch locale={profile.locale} disabled={!!pending} onSwitch={locale=>{
        setPending("language");
        update({locale}).catch(()=>{}).finally(()=>setPending(undefined));
      }}/>
    </header>
    <section className={`setup-content${planning ? " setup-planning" : ""}`}>
      <div className="setup-heading between">
        <h1 className="row"><Icon size={29}/>{title}</h1>
        <span className="setup-progress" data-step={planning ? 2 : 1}>
          {planning ? t("Step 2 of 2", "第 2 / 2 步") : t("Step 1 of 2", "第 1 / 2 步")}
        </span>
      </div>
      {planning ? <SemesterPlanner setup={{
        disabled:!!pending,
        onBack:()=>void advance("back"),
        onSaving:value=>setPending(value ? "plan" : undefined),
      }}/> : <>
      <p className="muted">{t("Set up your academic profile to personalize your learning experience.",
        "完善学业资料，让课程和学习计划更贴合你的学习进度。")}</p>
      <form noValidate onSubmit={event=>{event.preventDefault();void advance("save");}}>
        <fieldset disabled={!!pending}>
          <AcademicFields profile={draft} setup showErrors={showErrors} change={patch=>setChanges(prev=>({...prev,...patch}))}/>
        </fieldset>
        <p className="subtle">{t("All fields are optional. You can update your profile in Settings.",
          "所有信息均可跳过，之后可在设置中补充。")}</p>
        <div className="between">
          <button className="setup-skip" type="button" onClick={()=>advance("skip")} disabled={!!pending}>
            {t("Skip for now", "暂时跳过")}
          </button>
          <button className="btn primary" type="submit" disabled={!!pending}>
            {t("Save and continue", "保存并继续")}
            {pending==="save" ? <LoaderCircle className="auth-spin" size={17}/> : <ArrowRight size={17}/>}
          </button>
        </div>
      </form>
      </>}
    </section>
  </main>;
}
