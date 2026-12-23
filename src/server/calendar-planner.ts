import { learningOverview } from "./assistant";
import { addDays, dayKey, toUTC } from "@/lib/dates";
import type { Task } from "@/lib/calendar-planner";
import { createHash } from "node:crypto";
import { z } from "zod";
import { estimatesSchema, scheduleStudy, studyTasks, type StudyPreview } from "@/lib/calendar-planner";
import { availabilitySchema } from "@/lib/model";
import type { User } from "./config";
import { HttpError } from "./http";
import { createId, saveRecord } from "./mutations";
import { getState, writeState } from "./store";
import { checkSharing, studyAI, translator } from "./study-ai";

async function reviewTasks(user:User, from:string, days:number, tz:string):Promise<Task[]> {
  const {due,weak}=await learningOverview(user);
  const deadline=toUTC(addDays(dayKey(from,tz),Math.min(days,2))+"T00:00",tz);
  const topics=new Map([...due,...weak].map(item=>[item.conceptId,item]));
  return Array.from(topics.values(),item=>({
    key:"concept:"+createId(user.id,"review",item.conceptId), title:item.title.slice(0,180),
    courseId:item.courseId, type:"Quiz", difficulty:"Medium", minutes:20, due:deadline
  }));
}

const previewSchema = z.object({ availability: availabilitySchema, ai: z.boolean().default(false) });
const applySchema = z.object({
  availability: availabilitySchema, from: z.iso.datetime(), estimates: estimatesSchema,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), count: z.number().int().min(1).max(2880),
});

function fingerprint(preview: ReturnType<typeof scheduleStudy>, timezone: string) {
  return createHash("sha256").update(JSON.stringify([timezone, preview])).digest("hex");
}

export async function previewStudy(user: User, input: unknown, signal: AbortSignal): Promise<StudyPreview> {
  const { availability, ai } = previewSchema.parse(input);
  const state = await getState(user);
  const from = new Date(Math.ceil(Date.now() / 300_000) * 300_000).toISOString();
  const tasks = studyTasks(state, from, availability).filter(task => !task.minutes).slice(0, 60);
  let estimates: StudyPreview["estimates"] = [];
  if (ai && tasks.length) {
    const authorize = async () => checkSharing((await getState(user)).profile, { documents: false });
    const assistant = studyAI(user, state.profile, signal, authorize, { documents: false });
    const answer = await assistant.generate([
      "Estimate total preparation minutes (15 to 1440) for each task from its title, kind, and difficulty.",
      "Consider the deadline and availability to judge scope. Do not fit estimates to the available time when more work is needed.",
      'Return {"estimates": [{"key": "<supplied key>", "minutes": 60}]} with each supplied key at most once.',
    ].join("\n"), {
      availability, timezone: state.profile.timezone, tasks: tasks.map(({ key, title, type, due, difficulty }) =>
        ({ key, title, type, due, difficulty })),
    }, undefined, "study_planning");
    const parsed = estimatesSchema.safeParse((answer as { estimates?: unknown } | null)?.estimates);
    if (!parsed.success) throw assistant.invalid();
    const keys = new Set(tasks.map(task => task.key));
    estimates = parsed.data.filter(estimate => keys.delete(estimate.key));
  }
  const reviews = await reviewTasks(user,from,availability.days,state.profile.timezone);
  const preview = scheduleStudy(state, availability, from, estimates, reviews);
  return { ...preview, from, availability, estimates, fingerprint: fingerprint(preview, state.profile.timezone) };
}

export async function applyStudy(user: User, input: unknown) {
  const { availability, from, estimates, fingerprint: expected, count } = applySchema.parse(input);
  const reviews = await reviewTasks(user,from,availability.days,(await getState(user)).profile.timezone);
  return writeState(user, "calendar.plan.apply", state => {
    const ids = Array.from({ length: count }, (_, index) => createId(user.id, "calendar.plan", `${expected}:${index}`));
    const existing = new Set(state.plans.map(plan => plan.id));
    if (ids.every(id => existing.has(id))) return { count };
    const preview = scheduleStudy(state, availability, from, estimates, reviews);
    if (preview.blocks.length !== count || fingerprint(preview, state.profile.timezone) !== expected ||
        Date.parse(preview.blocks[0].startAt) < Date.now() || Date.parse(from) > Date.now() + 300_000) {
      const t = translator(state.profile.locale);
      throw new HttpError(409, t("The schedule changed. Generate a fresh preview.", "日程已变化，请重新生成预览。"));
    }
    preview.blocks.forEach((block, index) => saveRecord(state, "plans", ids[index], block, true));
    state.profile.studyAvailability = availability;
    return { count };
  });
}
