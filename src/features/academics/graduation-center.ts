import type { State } from "@/lib/model";
import { planDraft } from "../semester-options";
import { previewGraduation } from "./graduation-preview";
import { audit, type Rule } from "./requirements";
import { semesterSummaries } from "./semesters";

export const graduationLabels: Record<string, string> = {
  English: "英语", Mathematics: "数学", Science: "科学",
  "Technological education (Grade 9 or 10)": "技术教育（9 或 10 年级）",
  "Canadian history": "加拿大历史", "Canadian geography": "加拿大地理",
  Arts: "艺术", "Health and physical education": "健康与体育",
  "French as a second language": "法语作为第二语言",
  "Career studies": "职业规划", "Civics and citizenship": "公民教育",
  "STEM-related course group": "STEM 课程组", "Group 1": "第 1 类课程",
  "Group 2": "第 2 类课程", "Group 3": "第 3 类课程", Electives: "选修学分",
  "Literacy requirement": "读写能力要求", "40 hours of community involvement": "40 小时社区服务",
  "2 online learning credits or exemption": "2 个在线学习学分或豁免",
  "Financial literacy requirement": "财务素养要求",
};

export function graduationCenter(data: State, rule: Rule) {
  const records = audit(data, rule);
  const current = previewGraduation(data, planDraft(null), rule);
  const earnedByRequirement = new Map(current.rows.map(row => [row.name, row.earned]));
  const creditRows = [...records.mandatory, records.electives].map(row => ({
    ...row, earned: earnedByRequirement.get(row.name) ?? 0,
  }));
  const creditGaps = creditRows.filter(row => row.earned + 1e-8 < (row.required ?? 0) || row.status === "Needs Verification");
  const otherGaps = records.other.filter(row => row.status !== "Completed");
  const semesters = semesterSummaries(data.profile.semesterPlan, data.courses);
  const plan = previewGraduation(data, planDraft(data.profile.semesterPlan), rule);
  const scheduled = semesters.flatMap(semester => semester.courses).filter(course =>
    course.status === "Not Started" || course.status === "In Progress");
  const latestEnd = scheduled.length && scheduled.every(course => course.endDate)
    ? scheduled.map(course => course.endDate).sort().at(-1) : undefined;
  return {
    current, plan, semesters, assignments: records.assignments, creditRows, other: records.other,
    creditGaps, otherGaps, estimatedCourseEnd: current.remaining > 0 && plan.remaining === 0 ? latestEnd : undefined,
    ready: current.remaining === 0 && !creditGaps.length && !otherGaps.length,
  };
}
