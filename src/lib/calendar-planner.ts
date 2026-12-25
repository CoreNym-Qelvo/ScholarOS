import { gradeFor } from "./metrics";
import { z } from "zod";
import { addDays, dayKey, localInput, toUTC } from "./dates";
import { availabilitySchema, studyDifficulties, type State } from "./model";

export type Availability = z.infer<typeof availabilitySchema>;
export const estimatesSchema = z.array(z.object({
  key: z.string().max(64),
  minutes: z.number().int().min(15).max(1440),
})).max(60);
type Estimate = z.infer<typeof estimatesSchema>[number];

const minute = 60_000;
const deadlineTypes = new Set(["Exam", "Quiz", "Assignment Deadline", "University Application Deadline"]);
export type Task = {
  key: string; title: string; type: string; due: string; courseId: string;
  difficulty: typeof studyDifficulties[number]; minutes?: number;
};
type Block = {
  sourceKey: string; title: string; type: "Study" | "Review"; courseId: string; startAt: string; endAt: string;
};

export function studyTasks(state: State, from: string, availability: Availability): Task[] {
  const tz = state.profile.timezone;
  const until = toUTC(`${addDays(dayKey(from, tz), availability.days)}T00:00`, tz);
  const tasks: Task[] = [
    ...state.assignments.filter(a => a.status !== "Submitted" && a.status !== "Graded").map(a => ({
      key: `assignment:${a.id}`, title: a.title, type: a.type, due: a.dueDate, courseId: a.courseId,
      difficulty: a.difficulty ?? a.priority, minutes: a.studyMinutes ?? undefined,
    })),
    ...state.calendar.filter(event => deadlineTypes.has(event.type)).map(event => ({
      key: `calendar:${event.id}`, title: event.title, type: event.type,
      due: event.allDay ? toUTC(`${event.allDay.start}T00:00`,tz) : event.startAt, courseId: event.courseId,
      difficulty: event.type === "Exam" ? "High" as const : "Medium" as const,
    })),
  ];
  return tasks.filter(task => Date.parse(task.due) > Date.parse(from) && Date.parse(task.due) <= Date.parse(until))
    .sort((a, b) => Date.parse(a.due) - Date.parse(b.due) ||
      studyDifficulties.indexOf(b.difficulty) - studyDifficulties.indexOf(a.difficulty) || a.key.localeCompare(b.key));
}

type Interval = { start: number; end: number };
function interval(start: string, end: string): Interval {
  return { start: Date.parse(start), end: Date.parse(end) };
}

function freeIntervals(start: number, end: number, busy: Interval[]) {
  const free: Interval[] = [];
  let cursor = start;
  for (const block of busy) {
    if (block.end <= cursor) continue;
    if (block.start >= end) break;
    if (block.start > cursor) free.push({ start: cursor, end: Math.floor(block.start / minute) * minute });
    cursor = Math.max(cursor, Math.ceil(block.end / minute) * minute);
  }
  if (cursor < end) free.push({ start: cursor, end });
  return free;
}

export const focusSchema = z.object({
  courseId: z.union([z.uuid(),z.literal("")]).default(""),
  area: z.enum(["all","exam","work","review"]).default("all"),
  priority: z.array(z.string().max(64)).max(5).default([]),
});
export type Focus = z.infer<typeof focusSchema>;
export function inFocus(task: Task, focus: Focus) {
  if (focus.courseId && task.courseId !== focus.courseId) return false;
  if (focus.area === "review") return task.key.startsWith("concept:");
  if (focus.area === "exam") return ["Exam","Quiz"].includes(task.type);
  if (focus.area === "work") return task.key.startsWith("assignment:");
  return true;
}

export function scheduleStudy(state: State, availability: Availability, from: string, estimates: Estimate[], reviews: Task[] = [], focus: Focus = focusSchema.parse({})) {
  const tz = state.profile.timezone;
  const firstDay = dayKey(from, tz);
  const plans = state.plans.filter(plan => plan.type !== "Weekly Goal");
  const planIntervals = plans.map(p => interval(p.startAt, p.endAt)).sort((a, b) => a.start - b.start);
  const busy = [
    ...state.calendar.map(e => e.allDay ?
      interval(toUTC(`${e.allDay.start}T00:00`,tz),toUTC(`${e.allDay.end}T00:00`,tz)) : interval(e.startAt,e.endAt)),
    ...planIntervals,
    ...state.sessions.flatMap(s => s.endedAt ? [interval(s.startedAt, s.endedAt)] : []),
  ].sort((a, b) => a.start - b.start);
  const days = Array.from({ length: availability.days }, (_, index) => {
    const day = addDays(firstDay, index);
    const weekday = (new Date(day).getUTCDay() + 6) % 7;
    const wallStart = `${day}T${availability.start}`;
    const wallEnd = `${day}T${availability.end}`;
    const startAt = toUTC(wallStart, tz), endAt = toUTC(wallEnd, tz);
    const valid = localInput(startAt, tz) === wallStart && localInput(endAt, tz) === wallEnd;
    const dayStart = Date.parse(toUTC(`${day}T00:00`, tz));
    const dayEnd = Date.parse(toUTC(`${addDays(day, 1)}T00:00`, tz));
    // Merge overlapping plans when accounting for minutes already committed that day.
    const unused = freeIntervals(dayStart, dayEnd, planIntervals);
    const committed = (dayEnd - dayStart - unused.reduce((sum, slot) => sum + slot.end - slot.start, 0)) / minute;
    return {
      budget: Math.max(0, Math.floor(availability.minutes[weekday] - committed)),
      free: valid ? freeIntervals(Math.max(Date.parse(startAt), Date.parse(from)), Date.parse(endAt), busy) : [],
    };
  });
  const estimateByKey = new Map(estimates.map(item => [item.key, item.minutes]));
  const blocks: Block[] = [];
  const remaining: { key: string; title: string; due: string; minutes: number }[] = [];
  const gaps = new Set(state.courses.filter(c => c.targetGrade !== null && (gradeFor(state,c.id) ?? 100) < c.targetGrade).map(c=>c.id));
  const tasks = [...studyTasks(state, from, availability), ...reviews].filter(task => inFocus(task,focus));
  const priority = (task: Task) => {
    const index = focus.priority.indexOf(task.key);
    return index < 0 ? Infinity : index;
  };
  tasks.sort((a,b) => dayKey(a.due,tz).localeCompare(dayKey(b.due,tz)) ||
    priority(a) - priority(b) || Date.parse(a.due)-Date.parse(b.due) ||
    Number(gaps.has(b.courseId))-Number(gaps.has(a.courseId)));
  for (const task of tasks) {
    const due = Date.parse(task.due);
    const estimated = task.minutes ?? estimateByKey.get(task.key) ?? ({ Low: 30, Medium: 60, High: 120 }[task.difficulty]);
    const planned = plans.filter(p => p.sourceKey === task.key &&
      (p.status === "Completed" || p.endAt > from) &&
      (!task.key.startsWith("concept:") || dayKey(p.startAt,tz) >= firstDay)).reduce((sum, p) => sum +
      Math.max(0, Math.min(due, Date.parse(p.endAt)) - Date.parse(p.startAt)) / minute, 0);
    const extra = gaps.has(task.courseId) && !task.minutes ? Math.ceil(estimated / 60) * 15 : 0;
    let left = Math.max(0, Math.ceil(estimated + extra - planned));
    const maxBlock = { Low: 30, Medium: 45, High: 60 }[task.difficulty];
    for (const day of days) {
      for (const slot of day.free) {
        while (day.budget > 0 && left > 0) {
          const length = Math.min(maxBlock, day.budget, left, Math.floor((Math.min(slot.end, due) - slot.start) / minute));
          if (length < Math.min(left, 15)) break;
          const end = slot.start + length * minute;
          blocks.push({
            sourceKey: task.key, title: task.title, courseId: task.courseId,
            type: task.type === "Exam" || task.type === "Quiz" ? "Review" : "Study",
            startAt: new Date(slot.start).toISOString(), endAt: new Date(end).toISOString(),
          });
          slot.start = end;
          day.budget -= length;
          left -= length;
        }
        if (left === 0) break;
      }
      if (left === 0) break;
    }
    if (left > 0) remaining.push({ key: task.key, title: task.title, due: task.due, minutes: left });
  }
  blocks.sort((a, b) => a.startAt.localeCompare(b.startAt));
  return { blocks, remaining };
}
export type StudyPreview = ReturnType<typeof scheduleStudy> & {
  focus: Focus;
  steps: {key: string; title: string; action: string}[];
  availability: Availability; from: string; estimates: Estimate[]; fingerprint: string;
};
