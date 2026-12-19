"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { GraduationCap } from "lucide-react";
import { api, useHub } from "@/lib/store";
import { previewGraduation } from "./academics/graduation-preview";
import { type Rule } from "./academics/requirements";
import { type SemesterDraft } from "./semester-options";

const labels: Record<string, string> = {
  English: "英语", Mathematics: "数学", Science: "科学",
  "Technological education (Grade 9 or 10)": "技术教育（9 或 10 年级）",
  "Canadian history": "加拿大历史", "Canadian geography": "加拿大地理",
  Arts: "艺术", "Health and physical education": "健康与体育",
  "French as a second language": "法语作为第二语言",
  "Career studies": "职业规划", "Civics and citizenship": "公民教育",
  "STEM-related course group": "STEM 课程组", "Group 1": "第 1 类课程",
  "Group 2": "第 2 类课程", "Group 3": "第 3 类课程", Electives: "选修课",
  "Literacy requirement": "读写能力要求", "40 hours of community involvement": "40 小时社区服务",
  "2 online learning credits or exemption": "2 个在线学习学分或豁免",
  "Financial literacy requirement": "财务素养要求",
};

export function SemesterGraduationPreview({ draft, setup, disabled }: {
  draft: SemesterDraft[]; setup: boolean; disabled?: boolean;
}) {
  const { data, user, t, update } = useHub();
  const [rules, setRules] = useState<Rule[]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    let active = true;
    api<Rule[]>("graduation/rules", undefined, "GET", user.id).then(items => {
      if (active) {
        setRules(items);
        setFailed(!items.length);
      }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [user.id, retry]);

  const title = t("Graduation requirements preview", "毕业要求预览");
  const rule = rules?.find(item => item.id === data.profile.ruleId) ?? rules?.[0];
  const preview = rule && previewGraduation(data, draft, rule);
  const coveredByPlan = preview?.rows.filter(row => row.planned > 0 && row.remaining === 0) ?? [];
  const label = (name: string) => t(name, labels[name] ?? name);
  const credit = (amount: number) => t(`${amount} ${amount === 1 ? "credit" : "credits"}`, `${amount} 学分`);

  return <section className="semester-graduation panel stack" aria-label={title}>
    <div className="between semester-graduation-heading">
      <h3 className="row"><GraduationCap size={20}/>{title}</h3>
      {rule && rules && <select aria-label={t("Graduation pathway", "毕业路径")}
        value={rule.id} disabled={disabled || changing} onChange={event => {
          setChanging(true);
          void update({ ruleId: event.target.value }).catch(() => {}).finally(() => setChanging(false));
        }}>
        {rules.map(item => <option key={item.id} value={item.id}>{item.pathway}</option>)}
      </select>}
    </div>
    {failed ? <div className="between">
      <p className="muted" role="status">{t("Graduation rules are unavailable.", "暂时无法获取毕业规则。")}</p>
      <button type="button" className="btn small" onClick={() => { setFailed(false); setRetry(n => n + 1); }}>
        {t("Retry", "重试")}
      </button>
    </div> : !preview || !rule ? <p className="muted" role="status">{t("Loading graduation rules…", "正在加载毕业规则…")}</p>
      : <>
        <dl className="semester-graduation-totals" aria-live="polite">
          <div><dt>{t("Credits earned", "已获学分")}</dt><dd>{preview.earned} / {rule.requiredCredits}</dd></div>
          <div><dt>{t("Selected, still to earn", "已选但尚未获得")}</dt><dd>{credit(preview.selected)}</dd></div>
          <div><dt>{t("Credit requirements still open", "规划后还缺的学分")}</dt><dd>{credit(preview.remaining)}</dd></div>
        </dl>
        {coveredByPlan.length > 0 && <dl className="semester-graduation-covered-by-plan">
          <dt>{t("Requirements covered by these selections", "当前选课预计覆盖的要求")}</dt>
          <dd>{coveredByPlan.map(row => label(row.name)).join(t(", ", "、"))}</dd>
        </dl>}
        <p className="muted">{t(
          "This estimate includes your completed courses and current selections. Confirm your pathway and any exceptions with your school.",
          "预览根据已修课程和当前选课估算。适用路径和特殊课程计入方式以学校确认结果为准。")}</p>
        <details>
          <summary>{t("See course coverage and remaining requirements", "查看选课覆盖情况和缺项")}</summary>
          <div className="semester-graduation-detail stack">
            <ul>
              {preview.rows.map(row => <li key={row.name}>
                <div><strong>{label(row.name)}</strong>
                  {!!row.plannedCodes.length && <small className="muted">{row.plannedCodes.join(", ")}</small>}
                </div>
                <span>{t(`${row.earned} earned + ${row.planned} planned / ${row.required}`,
                  `已获 ${row.earned} + 计划 ${row.planned} / ${row.required}`)}</span>
                <span className={row.remaining > 0 ? "semester-graduation-gap" : "semester-graduation-covered"}>
                  {row.remaining > 0 ? t(`${credit(row.remaining)} still needed`, `还缺 ${row.remaining} 学分`)
                    : row.planned > 0 ? t("Covered by plan", "预计覆盖") : t("Covered", "已覆盖")}
                </span>
              </li>)}
            </ul>
            {!!preview.other.length && <div>
              <h4>{t("Other graduation requirements", "其他毕业要求")}</h4>
              <ul>
                {preview.other.map(row => <li key={row.name}>
                  <strong>{label(row.name)}</strong>
                  <span>{row.status === "Completed" ? t("Marked complete", "已标记完成")
                    : row.status === "Needs Verification" ? t("Needs verification", "待核实")
                    : row.status === "In Progress" ? t("In progress", "进行中") : t("Still open", "尚未完成")}</span>
                </li>)}
              </ul>
            </div>}
            {!!preview.review.length && <div>
              <h4>{t("Credits to confirm with your school", "需与学校确认归属的课程")}</h4>
              <p className="muted">{preview.review.join(", ")}</p>
            </div>}
          </div>
        </details>
        <div className="actions">
          <a href={rule.source} target="_blank" rel="noopener noreferrer">{t("Official requirements", "官方毕业要求")}</a>
          {!setup && <Link href="/graduation">{t("Manage graduation records", "管理毕业记录")}</Link>}
        </div>
      </>}
  </section>;
}
