"use client";

import Link from "next/link";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { formatDate } from "@/lib/dates";
import type { GraduationAdvice } from "@/lib/graduation-advice";
import { api, useHub } from "@/lib/store";
import { graduationLabels } from "./graduation-center";

export function GraduationAdvisor({ pathwayConfirmed }: { pathwayConfirmed: boolean }) {
  const { data: { profile }, user, aiAvailable, t } = useHub();
  const [advice, setAdvice] = useState<GraduationAdvice>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const enabled = profile.aiEnabled && profile.aiGraduation;
  async function generate() {
    if (busy || !enabled || !pathwayConfirmed || !aiAvailable) return;
    setBusy(true);
    setError("");
    setAdvice(undefined);
    try {
      setAdvice(await api<GraduationAdvice>("graduation/advice", {}, "POST", user.id));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not generate a roadmap.", "暂时无法生成毕业路线。"));
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel stack" aria-label={t("AI Graduation Advisor", "AI 毕业顾问")}>
    <div className="acad-toolbar">
      <h2 className="row"><Sparkles size={19}/>{t("AI Graduation Advisor", "AI 毕业顾问")}</h2>
      {enabled && aiAvailable && <button className="btn primary" disabled={busy || !pathwayConfirmed} onClick={() => void generate()}>
        {busy ? t("Generating…", "正在生成…") : t("Generate roadmap", "生成毕业路线")}
      </button>}
    </div>
    <p className="muted">{t("Get next steps based on your grades, graduation record and saved semester plan.",
      "根据成绩、毕业记录和已保存的学期规划，整理接下来要完成的步骤。")}</p>
    {!enabled && <Link className="acad-link" href="/settings?tab=ai">{t("Enable graduation data sharing", "开启毕业数据授权")}</Link>}
    {enabled && !aiAvailable && <p className="muted">{t("AI service is unavailable for this workspace.", "当前工作区暂无可用的 AI 服务。")}</p>}
    {enabled && aiAvailable && !pathwayConfirmed && <p className="muted">{t("Select your Grade 9 entry cohort to generate a roadmap.", "选择 9 年级入学届别后才能生成路线。")}</p>}
    {busy && <p role="status" className="muted">{t("Preparing your roadmap…", "正在整理毕业路线…")}</p>}
    {error && <p role="alert" className="acad-warn">{error}</p>}
    {enabled && advice && <div className="stack graduation-advice-results" aria-live="polite">
      <p>{advice.summary}</p>
      <ol>
        {advice.steps.map((step, index) => <li key={index}>
          <strong>{step.title}</strong>
          {(step.requirement || step.courseCodes.length > 0) && <div className="acad-hint">
            {[step.requirement && t(step.requirement, graduationLabels[step.requirement] ?? step.requirement), ...step.courseCodes]
              .filter(Boolean).join(" · ")}
          </div>}
          <p>{step.action}</p>
        </li>)}
      </ol>
      {advice.questionsForSchool.length > 0 && <div>
        <h3>{t("Questions for your school", "建议向学校确认")}</h3>
        <ul>{advice.questionsForSchool.map((question, index) => <li key={index}>{question}</li>)}</ul>
      </div>}
      <p className="acad-hint">{t("Generated", "生成于")} {formatDate(advice.generatedAt,profile.timezone,profile.locale,{dateStyle:"medium",timeStyle:"short"})}</p>
    </div>}
  </section>;
}
