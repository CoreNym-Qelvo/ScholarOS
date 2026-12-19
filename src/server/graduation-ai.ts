import { z } from "zod";
import { graduationCenter } from "@/features/academics/graduation-center";
import { trackedGraduationRequirements } from "@/lib/graduation-policy";
import { calculateCourseGrade } from "@/lib/gradepilot-engine";
import { gradeFor } from "@/lib/metrics";
import type { GraduationAdvice } from "@/lib/graduation-advice";
import type { Profile } from "@/lib/model";
import type { User } from "./config";
import { readGradePilotRecords } from "./gradepilot-store";
import { HttpError } from "./http";
import { getRules } from "./rules";
import { getState } from "./store";
import { studyAI, translator } from "./study-ai";

const adviceSchema = z.object({
  summary: z.string().trim().min(1).max(1500),
  steps: z.array(z.object({
    title: z.string().trim().min(1).max(160),
    action: z.string().trim().min(1).max(800),
    requirement: z.string().max(180).nullable(),
    courseCodes: z.array(z.string().max(24)).max(10),
  })).min(1).max(8),
  questionsForSchool: z.array(z.string().trim().min(1).max(400)).max(6),
});

function checkConsent(profile: Profile) {
  if (profile.aiEnabled && profile.aiGraduation) return;
  throw new HttpError(403, translator(profile.locale)(
    "Enable AI and graduation data sharing in Settings to use the advisor.",
    "请在设置中开启 AI，并允许毕业顾问使用学业数据。"));
}

export async function generateGraduationAdvice(user: User, signal: AbortSignal): Promise<GraduationAdvice> {
  const state = await getState(user);
  const { profile } = state;
  checkConsent(profile);
  const t = translator(profile.locale);
  const rule = (await getRules(user)).find(item => item.id === profile.ruleId);
  if (!rule) throw new HttpError(422, t(
    "Select your Grade 9 entry cohort before generating a roadmap.",
    "请先选择 9 年级入学届别，再生成毕业路线。"));

  const overview = graduationCenter(state, rule);
  const policy = trackedGraduationRequirements(rule);
  const assessmentGroups = Map.groupBy((await readGradePilotRecords(user)).assessments, item => item.courseId);
  const round = (value: number | null) => value === null ? null : +value.toFixed(2);
  const courses = state.courses.filter(course => course.status !== "Dropped").slice(0, 140).map(course => ({
    code: course.code, status: course.status, credits: course.credits,
    gradebookGrade: round(gradeFor(state, course.id)),
    gradePilotGrade: round(calculateCourseGrade(assessmentGroups.get(course.id) ?? []).currentGrade),
    endDate: course.endDate || null,
  }));
  const credits = overview.current.rows.map(row => ({
    name: row.name, earned: row.earned, required: row.required,
    remainingAfterPlan: overview.plan.rows.find(item => item.name === row.name)?.remaining ?? row.remaining,
  }));
  const other = overview.other.map(row => ({
    name: row.name, status: row.status,
    communityHours: row.record?.communityHours, literacyRoute: row.record?.literacyMethod,
    onlineCredits: row.record?.onlineCredits, onlineOptOut: row.record?.onlineOptOut,
  }));
  const snapshot = {
    pathway: { title: rule.pathway, version: rule.version, requiredCredits: rule.requiredCredits, tracking: policy },
    expectedGraduation: profile.expectedGraduation || null,
    earnedCredits: overview.current.earned, creditGap: overview.current.remaining,
    credits, other, courses,
    semesters: overview.semesters.map(semester => ({
      semester: semester.semester, courseCodes: semester.courses.map(course => course.code),
    })),
    coursesToConfirm: overview.current.review,
  };

  const ai = studyAI(user, profile, signal, async () => {
    const latest = (await getState(user)).profile;
    checkConsent(latest);
    if (latest.ruleId !== rule.id) throw new HttpError(409, t("Your graduation pathway changed. Generate again.", "毕业路径已变更，请重新生成。"));
  }, { documents: false });
  const instructions = [
    t("Write the graduation roadmap in English.", "使用简体中文撰写毕业路线。"),
    "Use only the supplied pathway, credit check, tracked requirements, grade summaries and saved semesters. Keep earned and planned credits separate.",
    "Prioritize remaining requirements and courses with weaker recorded grades. Treat missing grades as unknown, and distinct gradebook and GradePilot results as separate measures.",
    "Never promise graduation, infer an exemption, invent school deadlines, or declare that a planned course has earned credit. For school-dependent outcomes give questions to ask.",
    "Suggest subject and grade level for any additional course, but only cite course codes already in the snapshot. Use exact requirement names from the snapshot.",
    'Return {"summary":"...", "steps":[{"title":"...", "action":"...", "requirement":null, "courseCodes":[]}], "questionsForSchool":["..."]}. Use 1 to 8 ordered steps and up to 6 school questions.',
  ].join("\n");
  const result = adviceSchema.safeParse(await ai.generate(instructions, snapshot));
  const knownRequirements = new Set([...credits, ...other].map(row => row.name));
  const knownCodes = new Set([...courses.map(course => course.code), ...snapshot.semesters.flatMap(term => term.courseCodes)]);
  if (!result.success || result.data.steps.some(step =>
    (step.requirement !== null && !knownRequirements.has(step.requirement)) ||
    step.courseCodes.some(code => !knownCodes.has(code)))) throw ai.invalid();
  return { ...result.data, generatedAt: new Date().toISOString() };
}
